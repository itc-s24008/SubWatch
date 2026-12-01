// F-09 料金・プラン履歴（決まりの一覧 C-21）の API のテスト（Emulator）
//   POST で「登録」の1件、PATCH で料金・プラン名・請求周期が変わったときだけ1件足す。履歴の無い古いサブスクは「記録の開始」から始める。
//   GET・PATCH /api/subscriptions/:id だけが priceHistory を返し、一覧には付けない。1件につき最新の50件まで
import { Timestamp } from 'firebase-admin/firestore';
import { beforeEach, describe, expect, it } from 'vitest';
import { GET as getOne, PATCH } from '@/app/api/subscriptions/[id]/route';
import { GET as getList, POST } from '@/app/api/subscriptions/route';
import { adminDb } from '@/lib/firebase-admin';
import { PRICE_HISTORY_LIMIT } from '@/lib/subscriptions';
import { callRoute, resetEmulators, seedSubscriptions, seedUser, signUpUser } from './helpers';

const BASE = { serviceName: 'Netflix', price: 1490, billingCycle: 'monthly', firstBillingDate: '2026-10-08', billingDayMode: 'fixedDay', category: 'video', planName: 'ベーシック' };

async function newUser() {
  const user = await signUpUser();
  await seedUser(user.uid, { email: user.email });
  return user;
}

async function create(token: string) {
  const res = await callRoute(POST, { method: 'POST', token, body: BASE });
  expect(res.status).toBe(201);
  return res.body!.data.subscription.subscriptionId as string;
}

function patch(token: string, id: string, body: Record<string, unknown>) {
  return callRoute(PATCH, { method: 'PATCH', token, body, params: { id }, path: `/api/subscriptions/${id}` });
}

function getHistory(token: string, id: string) {
  return callRoute(getOne, { token, params: { id }, path: `/api/subscriptions/${id}` }).then((res) => res.body!.data.subscription.priceHistory);
}

beforeEach(async () => {
  await resetEmulators();
});

describe('F-09 料金・プラン履歴（API）', () => {
  it('登録すると「登録」の1件ができ、GET /api/subscriptions/:id が返す（一覧には付けない）', async () => {
    const user = await newUser();
    const id = await create(user.token);
    const history = await getHistory(user.token, id);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ kind: 'created', price: 1490, planName: 'ベーシック', billingCycle: 'monthly' });
    expect(Number.isNaN(Date.parse(history[0].recordedAt))).toBe(false);
    const list = await callRoute(getList, { token: user.token, path: '/api/subscriptions' });
    expect(list.body!.data.items[0]).not.toHaveProperty('priceHistory');
  });

  it('料金・プラン名・請求周期を変えるたびに、変わった後の値を1件足す（PATCH の応答にも付く）', async () => {
    const user = await newUser();
    const id = await create(user.token);
    const first = await patch(user.token, id, { planName: 'スタンダード' });
    expect(first.status).toBe(200);
    expect(first.body!.data.subscription.priceHistory).toHaveLength(2);
    await patch(user.token, id, { price: 1590 });
    await patch(user.token, id, { billingCycle: 'yearly', price: 15900 });
    const history = await getHistory(user.token, id);
    expect(history.map((h: { kind: string; price: number; planName: string | null; billingCycle: string }) => [h.kind, h.price, h.planName, h.billingCycle])).toEqual([
      ['created', 1490, 'ベーシック', 'monthly'],
      ['changed', 1490, 'スタンダード', 'monthly'],
      ['changed', 1590, 'スタンダード', 'monthly'],
      ['changed', 15900, 'スタンダード', 'yearly'],
    ]);
  });

  it('料金・プラン名・請求周期が変わらない編集（メモ・カテゴリー、同じ料金を送る）では足さない', async () => {
    const user = await newUser();
    const id = await create(user.token);
    await patch(user.token, id, { memo: '家族で使う', category: 'music' });
    await patch(user.token, id, { price: 1490, planName: 'ベーシック' });
    expect(await getHistory(user.token, id)).toHaveLength(1);
  });

  it('この機能より前に登録したサブスク（priceHistory が無い）：変えていなければ「登録」、初めて変えると「記録の開始」（変える前の値）＋変更の2件', async () => {
    const user = await newUser();
    const created = Timestamp.fromMillis(Date.parse('2026-10-01T00:00:00Z'));
    const updated = Timestamp.fromMillis(Date.parse('2026-11-01T00:00:00Z'));
    const [untouched, edited] = await seedSubscriptions(user.uid, [
      { serviceName: '前からのA', price: 980, createdAt: created, updatedAt: created },
      { serviceName: '前からのB', price: 980, createdAt: created, updatedAt: updated },
    ]);
    expect((await getHistory(user.token, untouched.subscriptionId))[0]).toMatchObject({ kind: 'created', price: 980, recordedAt: '2026-10-01T00:00:00.000Z' });
    expect((await getHistory(user.token, edited.subscriptionId))[0]).toMatchObject({ kind: 'baseline', price: 980, recordedAt: '2026-11-01T00:00:00.000Z' });

    await patch(user.token, edited.subscriptionId, { price: 1080 });
    const history = await getHistory(user.token, edited.subscriptionId);
    expect(history.map((h: { kind: string; price: number }) => [h.kind, h.price])).toEqual([
      ['baseline', 980],
      ['changed', 1080],
    ]);
  });

  it(`1件のサブスクにつき最新の ${PRICE_HISTORY_LIMIT} 件まで（古いものから消す）`, async () => {
    const user = await newUser();
    const id = await create(user.token);
    const ref = adminDb().collection('users').doc(user.uid).collection('subscriptions').doc(id);
    const many = Array.from({ length: PRICE_HISTORY_LIMIT }, (_, i) => ({
      kind: i === 0 ? 'created' : 'changed',
      price: 1000 + i,
      planName: null,
      billingCycle: 'monthly',
      recordedAt: Timestamp.fromMillis(Date.parse('2026-01-01T00:00:00Z') + i * 1000),
    }));
    await ref.update({ priceHistory: many, price: 1000 + PRICE_HISTORY_LIMIT - 1, planName: null });
    await patch(user.token, id, { price: 9999 });
    const history = await getHistory(user.token, id);
    expect(history).toHaveLength(PRICE_HISTORY_LIMIT);
    expect(history[0].price).toBe(1001); // いちばん古い1件（1000）が消えた
    expect(history.at(-1).price).toBe(9999);
  });

  it('他人のサブスクの履歴は読めない（404）', async () => {
    const owner = await newUser();
    const other = await newUser();
    const id = await create(owner.token);
    const res = await callRoute(getOne, { token: other.token, params: { id }, path: `/api/subscriptions/${id}` });
    expect(res.status).toBe(404);
  });
});
