// Push を送ってから届くまでの時間を、この PC の Google Chrome で自動で何回も測る（実機・Emulator・本番の Firebase は使わない）
//
//   subwatch/ で：
//     npx tsx --tsconfig ./tsconfig.json scripts/push-latency.ts --count 100 --until 16:50
//     npx tsx --tsconfig ./tsconfig.json scripts/push-latency.ts --count 3 --interval 5      （試し）
//
//   --count N        送る回数（既定 100）
//   --interval 秒    送る間隔（既定 20）。--until があれば使わない
//   --until HH:MM    この時刻（日本時間）までに送り終える。間隔は「残りの時間 ÷ 回数」にする
//   --headed         Chrome の画面を出す（既定は画面なし。画面なしで購読できないときに使う）
//   --out ファイル    1回ごとの結果（CSV）。既定は ../test-results/push-latency-（日時）.csv（Git に入らない）
//
// 仕組み：
//   1. localhost に小さなページと Service Worker を置き、Chrome（channel: 'chrome'。Android の Chrome と同じ Google の Push サービス〔FCM〕を通る）で開いて購読する
//   2. 実行のたびに作る使い捨ての VAPID 鍵で、web-push から1回ずつ送る（中身は { seq, sentAt }）
//   3. Service Worker は push を受け取った時刻を localhost に知らせ、通知は出してすぐ閉じる
//   4. 届くまで ＝ 受け取った時刻 − 送り始めた時刻（同じ PC の時計なので、そのまま引ける）
// 分からないこと：iPhone（Apple の Push サービス）の速さ、スマホの省電力・圏外で遅れる分、本番の Cron が何時に動くか（scripts/push-timing.ts）
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';
import webpush, { type PushSubscription } from 'web-push';
import { describeMsStats, summarize } from './push-timing-stats';

function fail(message: string): never {
  console.error(`エラー：${message}`);
  process.exit(1);
}

interface Args {
  count: number;
  intervalSec: number;
  until: string | null;
  headed: boolean;
  out: string | null;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { count: 100, intervalSec: 20, until: null, headed: false, out: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = argv[i + 1];
    if (arg === '--headed') args.headed = true;
    else if (arg === '--count') {
      args.count = Number(value);
      if (!Number.isInteger(args.count) || args.count < 1 || args.count > 1000) fail('--count は 1〜1000');
      i += 1;
    } else if (arg === '--interval') {
      args.intervalSec = Number(value);
      if (!(args.intervalSec >= 1)) fail('--interval は1秒以上');
      i += 1;
    } else if (arg === '--until') {
      if (!/^\d{1,2}:\d{2}$/.test(value ?? '')) fail('--until は HH:MM（例：16:50）');
      args.until = value;
      i += 1;
    } else if (arg === '--out') {
      if (!value) fail('--out の後にファイル名を付けてください');
      args.out = value;
      i += 1;
    } else fail(`知らない引数です：${arg}（使えるのは --count・--interval・--until・--headed・--out）`);
  }
  return args;
}

// 今日（この PC の時刻）の HH:MM までの残りのミリ秒
function msUntil(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  const target = new Date();
  target.setHours(h, m, 0, 0);
  return target.getTime() - Date.now();
}

const PAGE = `<!doctype html><meta charset="utf-8"><title>Push の測定</title><p>Push の測定中です。この画面は閉じないでください。</p>`;

const SERVICE_WORKER = `
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('push', (event) => {
  const receivedAt = Date.now();
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) {}
  event.waitUntil((async () => {
    try {
      await fetch('/receive', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ seq: data.seq, receivedAt }) });
    } catch (e) {}
    await self.registration.showNotification('Push の測定', { body: String(data.seq), tag: 'push-latency', silent: true });
    const shown = await self.registration.getNotifications({ tag: 'push-latency' });
    shown.forEach((n) => n.close());
  })());
});
`;

interface Trial {
  seq: number;
  sentAt: number; // 送り始めた時刻（ms）
  acceptedMs: number | null; // Push サービスが受け取るまで（sendNotification の応答まで）
  status: number | null; // Push サービスの HTTP ステータス
  error: string | null;
  receivedAt: number | null; // Chrome の Service Worker が受け取った時刻
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

function stamp(ms: number): string {
  return new Date(ms).toLocaleTimeString('ja-JP', { hour12: false });
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const trials = new Map<number, Trial>();

  // ---- 1. localhost のページ ----
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    if (req.method === 'POST' && req.url === '/receive') {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        try {
          const { seq, receivedAt } = JSON.parse(body) as { seq: number; receivedAt: number };
          const trial = trials.get(seq);
          if (trial && trial.receivedAt === null) trial.receivedAt = receivedAt;
        } catch {
          // 壊れた知らせは数えない
        }
        res.writeHead(204).end();
      });
      return;
    }
    if (req.url === '/sw.js') {
      res.writeHead(200, { 'content-type': 'text/javascript', 'service-worker-allowed': '/' }).end(SERVICE_WORKER);
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PAGE);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://localhost:${(server.address() as AddressInfo).port}`;

  // ---- 2. Chrome で開いて購読する（使い捨てのプロフィールと VAPID 鍵） ----
  const vapid = webpush.generateVAPIDKeys();
  const profile = mkdtempSync(path.join(tmpdir(), 'push-latency-'));
  const context = await chromium.launchPersistentContext(profile, { channel: 'chrome', headless: !args.headed });
  let subscription: PushSubscription;
  try {
    await context.grantPermissions(['notifications'], { origin });
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(origin);
    subscription = (await page.evaluate(async (key: string) => {
      const registration = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      const sub = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      return sub.toJSON();
    }, vapid.publicKey)) as PushSubscription;
  } catch (error) {
    await context.close();
    rmSync(profile, { recursive: true, force: true });
    server.close();
    fail(`Chrome で Push を購読できませんでした（${error instanceof Error ? error.message.split('\n')[0] : error}）。画面なしで失敗するときは --headed を付けてください`);
  }
  const service = new URL(subscription.endpoint).host; // 送り先の Push サービスの名前だけ（endpoint の全体は出さない）

  // ---- 3. 送る ----
  let intervalMs = args.intervalSec * 1000;
  if (args.until) {
    const remaining = msUntil(args.until);
    if (remaining < args.count * 1000) fail(`${args.until} までの時間が足りません`);
    intervalMs = Math.floor(remaining / args.count);
  }
  const firstAt = Date.now();
  console.log(`送り先：${service}（Chrome・${args.headed ? '画面あり' : '画面なし'}）`);
  console.log(`${args.count}回、${(intervalMs / 1000).toFixed(1)}秒ごとに送ります（終わりの見込み ${stamp(firstAt + intervalMs * (args.count - 1))}）\n`);

  for (let seq = 1; seq <= args.count; seq += 1) {
    await sleep(firstAt + intervalMs * (seq - 1) - Date.now());
    const trial: Trial = { seq, sentAt: Date.now(), acceptedMs: null, status: null, error: null, receivedAt: null };
    trials.set(seq, trial);
    try {
      const result = await webpush.sendNotification(subscription, JSON.stringify({ seq, sentAt: trial.sentAt }), {
        vapidDetails: { subject: 'mailto:push-latency@example.com', publicKey: vapid.publicKey, privateKey: vapid.privateKey },
        TTL: 120,
        urgency: 'high',
        timeout: 30_000,
      });
      trial.acceptedMs = Date.now() - trial.sentAt;
      trial.status = result.statusCode;
    } catch (error) {
      trial.acceptedMs = Date.now() - trial.sentAt;
      trial.status = (error as { statusCode?: number }).statusCode ?? null;
      trial.error = trial.status === null ? 'network_error' : String(trial.status);
    }
    // 前の回が届いたかを、送った後に1行で出す（進み具合）
    const previous = trials.get(seq - 1);
    const previousText = previous ? (previous.receivedAt ? `${((previous.receivedAt - previous.sentAt) / 1000).toFixed(2)}秒で届いた` : 'まだ届いていない') : '';
    console.log(`${stamp(trial.sentAt)}  ${String(seq).padStart(3)}回目を送った（${trial.error ?? trial.status}）${previous ? `  ${seq - 1}回目は${previousText}` : ''}`);
  }

  // 最後の回が届くのを待つ（最大2分）
  const last = trials.get(args.count)!;
  for (let waited = 0; waited < 120_000 && [...trials.values()].some((t) => t.receivedAt === null && t.error === null); waited += 1000) {
    await sleep(1000);
  }
  console.log(`${stamp(Date.now())}  ${args.count}回目は${last.receivedAt ? `${((last.receivedAt - last.sentAt) / 1000).toFixed(2)}秒で届いた` : '届かなかった'}\n`);

  await context.close();
  rmSync(profile, { recursive: true, force: true });
  server.close();

  // ---- 4. 結果 ----
  const all = [...trials.values()];
  const received = all.filter((t) => t.receivedAt !== null);
  const failedToSend = all.filter((t) => t.error !== null);
  const lost = all.filter((t) => t.error === null && t.receivedAt === null);
  const latencies = received.map((t) => t.receivedAt! - t.sentAt);
  const accepted = all.filter((t) => t.error === null && t.acceptedMs !== null).map((t) => t.acceptedMs!);

  const out = args.out ?? path.join('..', 'test-results', `push-latency-${new Date(firstAt).toISOString().replace(/[:.]/g, '-')}.csv`);
  mkdirSync(path.dirname(out), { recursive: true });
  const rows = ['seq,sentAt,receivedAt,latencyMs,acceptedMs,status,error'].concat(
    all.map((t) =>
      [t.seq, new Date(t.sentAt).toISOString(), t.receivedAt ? new Date(t.receivedAt).toISOString() : '', t.receivedAt ? t.receivedAt - t.sentAt : '', t.acceptedMs ?? '', t.status ?? '', t.error ?? ''].join(','),
    ),
  );
  writeFileSync(out, rows.join('\n') + '\n');

  console.log('■ 結果');
  console.log(`  期間：${stamp(firstAt)} 〜 ${stamp(all[all.length - 1].sentAt)}（${args.count}回、${(intervalMs / 1000).toFixed(1)}秒ごと）。送り先：${service}`);
  console.log(`  届いた ${received.length}回・送れなかった ${failedToSend.length}回・送れたが届かなかった ${lost.length}回`);
  console.log(`  送ってから Chrome に届くまで：${describeMsStats(summarize(latencies))}`);
  console.log(`  送ってから Push サービスが受け取るまで：${describeMsStats(summarize(accepted))}`);
  if (failedToSend.length > 0) console.log(`  送れなかったときのコード：${failedToSend.map((t) => `${t.seq}回目 ${t.error}`).join('・')}`);
  console.log(`  1回ごとの結果：${out}`);
  console.log('※ ± は標準偏差（標本）。この PC の Chrome で測った値で、iPhone（Apple の Push サービス）や、スマホの省電力で遅れる分は入っていません。');
}

main().catch((error) => {
  console.error('エラー：', error instanceof Error ? error.message : error);
  process.exit(1);
});
