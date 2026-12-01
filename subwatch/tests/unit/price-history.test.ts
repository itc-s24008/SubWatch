// lib/price-history.ts（F-09 料金・プラン履歴の表示の組み立て。決まりの一覧 C-21）の単体テスト
import { describe, expect, it } from 'vitest';
import { formatHistoryDate, historyEvents, historyItemsOf, priceWithUnit } from '@/lib/price-history';
import type { PriceHistoryItem, SubscriptionDto } from '@/lib/types';

function item(fields: Partial<PriceHistoryItem>): PriceHistoryItem {
  return { kind: 'changed', price: 1490, planName: 'スタンダード', billingCycle: 'monthly', recordedAt: '2026-10-01T03:00:00.000Z', ...fields };
}

describe('F-09 料金・プラン履歴の表示', () => {
  it('日付は日本時間の「2026/10/01」（UTC で前の日でも日本時間の日付）', () => {
    expect(formatHistoryDate('2026-09-30T15:30:00.000Z')).toBe('2026/10/01');
    expect(formatHistoryDate('壊れた値')).toBe('―');
  });

  it('料金は「¥1,490 / 月」の形（周期ごとの単位）', () => {
    expect(priceWithUnit(1490, 'monthly')).toBe('¥1,490 / 月');
    expect(priceWithUnit(12000, 'yearly')).toBe('¥12,000 / 年');
    expect(priceWithUnit(3000, 'quarterly')).toBe('¥3,000 / 3か月');
  });

  it('図 S-10 と同じ並び：新しい順に「料金変更」「プラン変更」「登録」', () => {
    const events = historyEvents([
      item({ kind: 'created', price: 1490, planName: 'ベーシック', recordedAt: '2026-04-01T03:00:00.000Z' }),
      item({ price: 1490, planName: 'スタンダード', recordedAt: '2026-07-01T03:00:00.000Z' }),
      item({ price: 1590, planName: 'スタンダード', recordedAt: '2026-10-01T03:00:00.000Z' }),
    ]);
    expect(events).toEqual([
      { kind: 'changed', date: '2026/10/01', title: '料金変更', detail: '¥1,490 → ¥1,590・スタンダード' },
      { kind: 'changed', date: '2026/07/01', title: 'プラン変更', detail: 'ベーシック → スタンダード' },
      { kind: 'created', date: '2026/04/01', title: '登録', detail: '¥1,490 / 月・ベーシック' },
    ]);
  });

  it('2つ以上変わったときは「料金・プランの変更」のように並べ、変わった項目だけを「前 → 後」で出す。プラン名が無いときは「プランなし」', () => {
    const [latest] = historyEvents([
      item({ kind: 'created', planName: null }),
      item({ price: 1980, planName: 'プレミアム', billingCycle: 'yearly' }),
    ]);
    expect(latest.title).toBe('料金・プラン・請求周期の変更');
    expect(latest.detail).toBe('¥1,490 → ¥1,980・プランなし → プレミアム・毎月 → 毎年');
  });

  it('請求周期だけの変更は「請求周期の変更」', () => {
    const [latest] = historyEvents([item({ kind: 'created' }), item({ billingCycle: 'semiAnnual' })]);
    expect(latest).toMatchObject({ title: '請求周期の変更', detail: '毎月 → 6か月ごと' });
  });

  it('この機能より前に登録したサブスクは、最初の1件が「記録の開始」', () => {
    const events = historyEvents([item({ kind: 'baseline', price: 980 }), item({ price: 1080 })]);
    expect(events.map((e) => e.title)).toEqual(['料金変更', '記録の開始']);
    expect(events[1].detail).toBe('¥980 / 月・スタンダード');
  });

  it('API に priceHistory が無いとき（仮データなど）は、今の値を「登録」の1件にする', () => {
    const subscription = { price: 600, planName: null, billingCycle: 'monthly', createdAt: '2026-11-01T00:00:00.000Z' } as SubscriptionDto;
    expect(historyItemsOf(subscription)).toEqual([
      { kind: 'created', price: 600, planName: null, billingCycle: 'monthly', recordedAt: '2026-11-01T00:00:00.000Z' },
    ]);
    expect(historyEvents(historyItemsOf(subscription))[0]).toMatchObject({ title: '登録', detail: '¥600 / 月' });
  });
});
