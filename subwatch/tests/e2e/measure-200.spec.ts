// 成功基準④⑤のローカルの測定（テスト一覧 No.61・62。企画提案書「比較・市場・成功基準」B8）。
// MEASURE_200=1 のときだけ動く（ふだんの npm run test:e2e では飛ばす）。結果は docs/成功基準④⑤の測定（ローカル）.md
//
//   本番ビルドで測る（推奨）：Emulator と next start -p 3100 を先に起動し、
//     MEASURE_200=1 npx playwright test --config scripts/measure-200.config.ts
//   next dev で測る：MEASURE_200=1 npx playwright test measure-200（playwright.config.ts が Emulator と next dev を起動する。
//     最初に各画面を1回開いてコンパイルを済ませてから測る）
//
// 準備（beforeAll）：Auth Emulator に Google のアカウントを作り、POST /api/account/bootstrap で users を作り、
// scripts/seed-200.ts --emulator --yes で200件を入れる（MEASURE_200_EMAIL で、メールアドレスを決められる）
//
// ④（No.61）：Chrome DevTools の「Fast 4G」と同じ通信の制限（CDP の Network.emulateNetworkConditions）とキャッシュ無効で、
//   S-03（/）・S-04（/subscriptions）・S-07（/calendar）を3回ずつ開き、ページを開き始めてから（performance.now() の 0）
//   データが画面に出るまでの時間を測る。出たとみなす要素（要件定義書「3.1 測定方法」に合わせる）：S-03 は「今月の請求予定」の見出し
//   （「今月の予定額」の金額のカードと同時に出る）、S-04 は一覧の最後（200件目）のカード、S-07 は月のカレンダーの格子
//   （「12月の請求予定額」〔月間請求予定額〕のカードと同時に出る）
// ⑤（No.62）：GET /api/cron/daily を呼び、cronRuns/{runDate} の finishedAt − startedAt を読む。今日の分のほか、
//   ALLOW_CRON_RUNDATE_OVERRIDE=true（ローカルのダミーの値）で明日と35日後の runDate も試す（35日後は、月額のサブスクが全部
//   「古くなった次回請求日」になり、refresh_stale の更新が最も多くなる場合）。Firestore の回数は、件数から数えた見積もり
import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { adminDb } from '@/lib/firebase-admin';
import { addDays } from '@/lib/billing';
import { todayJST } from '@/lib/clock';
import { signInWithGoogleEmulator } from '../emulator/helpers';
import { signInWithGooglePopup } from './helpers';

// Chrome DevTools の「Fast 4G」（devtools-frontend の front_end/core/sdk/NetworkManager.ts の Fast4GConditions）
//   download：9 * 1000 * 1000 / 8 * .9 = 1,012,500 バイト/秒（8.1 Mbps）
//   upload：1.5 * 1000 * 1000 / 8 * .9 = 168,750 バイト/秒（1.35 Mbps）
//   latency：60 * 2.75 = 165 ミリ秒
const FAST_4G = { latency: 165, downloadThroughput: 1_012_500, uploadThroughput: 168_750 } as const;
const LIMIT_MS = 3_000; // 成功基準④
const CRON_LIMIT_MS = 240_000; // 成功基準⑤
const RUNS = 3;

// データが出たとみなす要素（パスごと）
const SHOWN_SELECTORS: Record<string, string> = {
  '/': '#home-month',
  '/subscriptions': 'ul[aria-label="サブスク一覧"] > li:nth-child(200)',
  '/calendar': 'ul[aria-label$="のカレンダー"]',
};
const PAGES = [
  { id: 'S-03', path: '/' },
  { id: 'S-04', path: '/subscriptions' },
  { id: 'S-07', path: '/calendar' },
] as const;

const EMAIL = process.env.MEASURE_200_EMAIL || `measure200-${Date.now()}@example.com`;

test.describe.configure({ mode: 'serial' });
test.skip(process.env.MEASURE_200 !== '1', '測定は MEASURE_200=1 のときだけ動かす');
// favicon.im へ通信しない（名前を引けなくして、頭文字の表示にする。page.route は全部の要求を横取りして時間に入るので使わない）
test.use({ launchOptions: { args: ['--host-resolver-rules=MAP a.favicon.im ~NOTFOUND'] } });

test.beforeAll(async ({}, testInfo) => {
  testInfo.setTimeout(300_000);
  const baseURL = testInfo.project.use.baseURL ?? 'http://127.0.0.1:3100';
  const signIn = await signInWithGoogleEmulator(EMAIL);
  expect(signIn.ok, 'Auth Emulator に Google のアカウントを作れません').toBe(true);
  const res = await fetch(`${baseURL}/api/account/bootstrap`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${signIn.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      termsAccepted: true,
      privacyAccepted: true,
      termsVersion: process.env.NEXT_PUBLIC_TERMS_VERSION,
      privacyVersion: process.env.NEXT_PUBLIC_PRIVACY_VERSION,
    }),
  });
  expect(res.status, 'bootstrap に失敗しました').toBeLessThan(300);
  execFileSync('npx', ['tsx', '--tsconfig', './tsconfig.json', 'scripts/seed-200.ts', '--emulator', '--yes', '--email', EMAIL], {
    stdio: 'inherit',
    env: { ...process.env, FIREBASE_SERVICE_ACCOUNT_JSON: '' },
  });
});

// ページを開き始めてから、データの要素が DOM に入るまでの時間（performance.now()。0 はページを開き始めた時刻）を記録する
async function recordShownAt(page: Page): Promise<void> {
  await page.addInitScript((selectors: Record<string, string>) => {
    const selector = selectors[location.pathname];
    if (!selector) return;
    const record = window as unknown as Record<string, number>;
    const observer = new MutationObserver(() => {
      if (record.__MEASURE_SHOWN_AT__ === undefined && document.querySelector(selector)) {
        record.__MEASURE_SHOWN_AT__ = performance.now();
        observer.disconnect();
      }
    });
    observer.observe(document, { childList: true, subtree: true });
  }, SHOWN_SELECTORS);
}

async function openAndMeasure(page: Page, path: string): Promise<number> {
  await page.goto('about:blank');
  await page.goto(path, { waitUntil: 'commit' });
  await expect(page.locator(SHOWN_SELECTORS[path]).first()).toBeVisible({ timeout: 60_000 });
  const shownAt = await page.evaluate(() => (window as unknown as Record<string, number>).__MEASURE_SHOWN_AT__);
  expect(typeof shownAt).toBe('number');
  return Math.round(shownAt);
}

test('No.61 成功基準④：200件で S-03・S-04・S-07 が Fast 4G で3秒以内に出る', async ({ page }) => {
  test.setTimeout(600_000);
  await recordShownAt(page);

  // ログイン（制限なし）。S-02 の［Googleでログイン］→ Auth Emulator のポップアップでアカウントを選ぶ
  await page.goto('/login');
  await signInWithGooglePopup(page, 'Googleでログイン', EMAIL);
  await expect(page.locator('#home-month')).toBeVisible({ timeout: 120_000 });
  await expect(page.getByText('200件', { exact: true }).first()).toBeVisible(); // 登録数

  // 制限なしで各画面を1回開く（next dev のコンパイルを済ませる。next start でも同じ手順にする）
  for (const { id, path } of PAGES) {
    const ms = await openAndMeasure(page, path);
    console.log(`MEASURE_200 ④ 制限なし（参考・1回目） ${id} ${path}：${(ms / 1000).toFixed(2)}秒`);
    if (path === '/subscriptions') await expect(page.locator('ul[aria-label="サブスク一覧"] > li')).toHaveCount(200); // 200件が全部並ぶ
  }

  // Fast 4G とキャッシュ無効（DevTools の「Disable cache」と同じ）
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, ...FAST_4G, connectionType: 'cellular4g' });
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });

  const results: { page: string; path: string; run: number; ms: number }[] = [];
  for (const { id, path } of PAGES) {
    for (let run = 1; run <= RUNS; run += 1) {
      const ms = await openAndMeasure(page, path);
      results.push({ page: id, path, run, ms });
      console.log(`MEASURE_200 ④ ${id} ${path} ${run}回目：${(ms / 1000).toFixed(2)}秒`);
    }
  }
  await test.info().attach('measure-200-pages.json', { body: JSON.stringify({ fast4G: FAST_4G, results }, null, 2), contentType: 'application/json' });
  for (const r of results) expect.soft(r.ms, `${r.page} ${r.run}回目`).toBeLessThan(LIMIT_MS);
});

// ---- ⑤ ----

interface CronMeasure {
  runDate: string;
  status: string;
  seconds: number;
  httpSeconds: number;
  stale: number; // 始める前の、nextBillingDate < runDate の件数（refresh_stale が更新する数）
  billingCandidates: number; // nextBillingDate が runDate+1・+7 の件数（実行の後に数える）
  trialCandidates: number; // trialEndDate が runDate+1・+7 の件数
  estimate: { reads: number; writes: number; deletes: number };
}

async function countWhere(field: string, op: FirebaseFirestore.WhereFilterOp, value: unknown): Promise<number> {
  return (await adminDb().collectionGroup('subscriptions').where(field, op, value).count().get()).data().count;
}

async function runCron(baseURL: string, runDate: string, override: boolean): Promise<CronMeasure> {
  const stale = await countWhere('nextBillingDate', '<', runDate);

  const started = Date.now();
  const res = await fetch(`${baseURL}/api/cron/daily${override ? `?runDate=${runDate}` : ''}`, {
    headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
  });
  const httpSeconds = (Date.now() - started) / 1000;
  expect(res.status, `Cron（${runDate}）の応答`).toBe(200);

  const run = (await adminDb().collection('cronRuns').doc(runDate).get()).data();
  expect(run, `cronRuns/${runDate} がありません`).toBeTruthy();
  const seconds = (run!.finishedAt.toMillis() - run!.startedAt.toMillis()) / 1000;
  // 候補の検索は refresh_stale の後に行われるので、件数は実行の後に数える（Cron は候補の nextBillingDate を変えない）
  const dates = [addDays(runDate, 1), addDays(runDate, 7)];
  const billingCandidates = await countWhere('nextBillingDate', 'in', dates);
  const trialCandidates = await countWhere('trialEndDate', 'in', dates);

  // Firestore の回数の見積もり（lib/cron.ts の手順から数える。0件の検索も1回の読み取りに数える。通知はオフなので通知イベントは作らない）
  //   読み取り：cronRuns の transaction 1 ＋ refresh_stale の検索（更新した件数。0件でも1）＋ 候補の検索2回（各件数。0件でも1）
  //            ＋ 候補があれば users 1 ＋ cleanup の検索2回（通知イベント・cronRuns。消すものが無ければ各1）
  //   書き込み：cronRuns の作成 1 ＋ refresh_stale の更新（件数）＋ cronRuns の完了 1。削除：期限切れの通知イベントと cronRuns（ここでは0）
  const reads = 1 + Math.max(1, stale) + Math.max(1, billingCandidates) + Math.max(1, trialCandidates) + (billingCandidates + trialCandidates > 0 ? 1 : 0) + 2;
  const writes = 1 + stale + 1;
  return { runDate, status: run!.status, seconds, httpSeconds, stale, billingCandidates, trialCandidates, estimate: { reads, writes, deletes: 0 } };
}

test('No.62 成功基準⑤：200件で Cron が240秒以内に終わる', async ({}, testInfo) => {
  test.setTimeout(900_000);
  const baseURL = testInfo.project.use.baseURL ?? 'http://127.0.0.1:3100';
  const today = todayJST();
  const results: CronMeasure[] = [];
  results.push(await runCron(baseURL, today, false));
  results.push(await runCron(baseURL, addDays(today, 1), true));
  results.push(await runCron(baseURL, addDays(today, 35), true));
  for (const r of results) {
    console.log(
      `MEASURE_200 ⑤ runDate=${r.runDate} status=${r.status} 実行時間=${r.seconds.toFixed(3)}秒（HTTP ${r.httpSeconds.toFixed(3)}秒）` +
        ` 更新=${r.stale}件 請求の候補=${r.billingCandidates}件 トライアルの候補=${r.trialCandidates}件` +
        ` 見積もり 読み取り=${r.estimate.reads} 書き込み=${r.estimate.writes} 削除=${r.estimate.deletes}`,
    );
  }
  await testInfo.attach('measure-200-cron.json', { body: JSON.stringify(results, null, 2), contentType: 'application/json' });
  for (const r of results) {
    expect.soft(r.status, `runDate=${r.runDate}`).toBe('completed');
    expect.soft(r.seconds * 1000, `runDate=${r.runDate}`).toBeLessThan(CRON_LIMIT_MS);
  }
});
