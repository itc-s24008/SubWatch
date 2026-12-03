// Push を送った時刻の平均と ±（ばらつき）を出す。Firestore を読むだけで、何も書き込まない
//
//   subwatch/ で：
//     Emulator：npx tsx --tsconfig ./tsconfig.json scripts/push-timing.ts --emulator
//     本番（人が行う。AI は実行しない）：
//       FIREBASE_SERVICE_ACCOUNT_JSON="$(cat ~/secrets/key-base64.txt)" npx tsx --tsconfig ./tsconfig.json scripts/push-timing.ts
//
//   --from YYYY-MM-DD  この日（日本時間）から（無ければ、残っている全部。cronRuns と通知は90日で消える）
//   --to YYYY-MM-DD    この日まで
//   --emulator         Emulator を読む（127.0.0.1:8080）
//
// 読むもの：cronRuns の全部（1日1件）と、全員の users/{uid}/notificationEvents（collectionGroup。読むのは時刻と状態の項目だけ）。
//   読み取りの回数は「cronRuns の件数＋通知の件数」。無料枠（1日5万回）より十分少ない
// 出すもの：件数・時刻・状態だけ。uid・メールアドレス・サービス名は出さない
//
// 分かること・分からないこと：
//   - webPushSentAt は、サーバーが Push を送り終えた時刻（Google・Apple の Push のサーバーが受け取った時刻）。
//     スマホに表示された時刻は記録していない（ふつうは数秒の差。電源オフ・圏外・省電力のときは遅れる）
//   - cronRuns の startedAt は、その日の最後に始まった実行の時刻（partial で 11時台・18時台にやり直すと、上書きされる）
import { Timestamp } from 'firebase-admin/firestore';
import { adminAuth, adminDb } from '@/lib/firebase-admin';
import {
  countByHour,
  describeClockStats,
  describeDurationStats,
  formatClock,
  formatDuration,
  inRange,
  jstDateOf,
  jstMinutesOfDay,
  summarize,
} from './push-timing-stats';

function fail(message: string): never {
  console.error(`エラー：${message}`);
  process.exit(1);
}

interface Args {
  from: string | null;
  to: string | null;
  emulator: boolean;
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function parseArgs(argv: string[]): Args {
  const args: Args = { from: null, to: null, emulator: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--emulator') args.emulator = true;
    else if (arg === '--from' || arg === '--to') {
      const value = argv[i + 1] ?? '';
      if (!DATE_PATTERN.test(value)) fail(`${arg} の後に YYYY-MM-DD の日付を付けてください`);
      args[arg === '--from' ? 'from' : 'to'] = value;
      i += 1;
    } else fail(`知らない引数です：${arg}（使えるのは --from・--to・--emulator）`);
  }
  return args;
}

// 接続先を決める。Emulator と本番が混ざらないようにする（seed-200 と同じ）
function prepareConnection(args: Args): void {
  if (args.emulator) {
    if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) fail('--emulator のときは FIREBASE_SERVICE_ACCOUNT_JSON を空にしてください');
    process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ||= 'demo-subwatch';
    return;
  }
  if (process.env.FIRESTORE_EMULATOR_HOST) fail('FIRESTORE_EMULATOR_HOST があります。Emulator を読むときは --emulator を付け、本番を読むときは消してください');
  if (!process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    fail('FIREBASE_SERVICE_ACCOUNT_JSON（サービスアカウントキーの JSON を Base64 にした1行）がありません。Emulator を読むときは --emulator を付けてください');
  }
}

function dateOf(value: unknown): Date | null {
  return value instanceof Timestamp ? value.toDate() : null;
}

interface CronRow {
  runDate: string;
  status: string;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdCount: number;
  sentCount: number;
  failedCount: number;
}

interface EventRow {
  status: string;
  sentAt: Date | null;
  createdAt: Date | null;
  errorCode: string | null;
}

const SENT_STATUSES = new Set(['sent', 'partially_sent']);

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  prepareConnection(args);
  const db = adminDb();
  const projectId = adminAuth().app.options.projectId ?? '（不明）';
  console.log(`接続先：${args.emulator ? 'Emulator' : '本番'}（プロジェクトID：${projectId}）。読むだけで、書き込みはしません`);
  console.log(`期間：${args.from ?? '残っている最初の日'} 〜 ${args.to ?? '今日'}（日本時間）\n`);

  // ---- cronRuns ----
  const cronSnapshot = await db.collection('cronRuns').get();
  const cronRows: CronRow[] = cronSnapshot.docs
    .map((doc) => {
      const data = doc.data();
      return {
        runDate: String(data.runDate ?? doc.id),
        status: String(data.status ?? '?'),
        startedAt: dateOf(data.startedAt),
        finishedAt: dateOf(data.finishedAt),
        createdCount: Number(data.createdCount ?? 0) || 0,
        sentCount: Number(data.sentCount ?? 0) || 0,
        failedCount: Number(data.failedCount ?? 0) || 0,
      };
    })
    .filter((row) => inRange(row.runDate, args.from, args.to))
    .sort((a, b) => a.runDate.localeCompare(b.runDate));
  const cronByDate = new Map(cronRows.map((row) => [row.runDate, row]));

  console.log('■ Cron（cronRuns）：日ごと');
  if (cronRows.length === 0) console.log('  記録なし');
  for (const row of cronRows) {
    const started = row.startedAt ? formatClock(jstMinutesOfDay(row.startedAt)) : '―';
    const finished = row.finishedAt ? formatClock(jstMinutesOfDay(row.finishedAt)) : '―';
    const took = row.startedAt && row.finishedAt ? formatDuration((row.finishedAt.getTime() - row.startedAt.getTime()) / 60000) : '―';
    console.log(
      `  ${row.runDate}  ${row.status.padEnd(9)}  始まり ${started}  終わり ${finished}（${took}）  作成 ${row.createdCount}・送信 ${row.sentCount}・失敗 ${row.failedCount}`,
    );
  }
  const cronStarts = cronRows.flatMap((row) => (row.startedAt ? [jstMinutesOfDay(row.startedAt)] : []));
  console.log(`  → Cron が始まった時刻：${describeClockStats(summarize(cronStarts))}\n`);

  // ---- notificationEvents（全員分。時刻と状態の項目だけ読む） ----
  const eventSnapshot = await db
    .collectionGroup('notificationEvents')
    .select('webPushStatus', 'webPushSentAt', 'webPushLastErrorCode', 'createdAt')
    .get();
  const events: EventRow[] = eventSnapshot.docs
    .map((doc) => {
      const data = doc.data();
      return {
        status: String(data.webPushStatus ?? '?'),
        sentAt: dateOf(data.webPushSentAt),
        createdAt: dateOf(data.createdAt),
        errorCode: typeof data.webPushLastErrorCode === 'string' ? data.webPushLastErrorCode : null,
      };
    })
    .filter((event) => {
      const base = event.sentAt ?? event.createdAt;
      return base !== null && inRange(jstDateOf(base), args.from, args.to);
    });

  const statusCounts = new Map<string, number>();
  for (const event of events) statusCounts.set(event.status, (statusCounts.get(event.status) ?? 0) + 1);
  console.log(`■ 通知（notificationEvents）：${events.length}件`);
  console.log(`  状態：${[...statusCounts.entries()].map(([status, count]) => `${status} ${count}`).join('・') || '―'}`);
  const errorCounts = new Map<string, number>();
  for (const event of events) if (event.errorCode) errorCounts.set(event.errorCode, (errorCounts.get(event.errorCode) ?? 0) + 1);
  if (errorCounts.size > 0) console.log(`  失敗のコード：${[...errorCounts.entries()].map(([code, count]) => `${code} ${count}`).join('・')}`);

  const sent = events.filter((event) => SENT_STATUSES.has(event.status) && event.sentAt !== null) as Array<EventRow & { sentAt: Date }>;
  const byDate = new Map<string, Date[]>();
  for (const event of sent) {
    const date = jstDateOf(event.sentAt);
    byDate.set(date, [...(byDate.get(date) ?? []), event.sentAt]);
  }
  console.log('\n■ Push を送った時刻（sent・partially_sent）：日ごと');
  if (byDate.size === 0) console.log('  記録なし');
  for (const [date, times] of [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const minutes = times.map(jstMinutesOfDay).sort((a, b) => a - b);
    const range = minutes.length === 1 ? formatClock(minutes[0]) : `${formatClock(minutes[0])} 〜 ${formatClock(minutes[minutes.length - 1])}`;
    console.log(`  ${date}  ${times.length}件  ${range}`);
  }

  const sentMinutes = sent.map((event) => jstMinutesOfDay(event.sentAt));
  console.log(`\n  → 送った時刻（全部の通知）：${describeClockStats(summarize(sentMinutes))}`);
  const firstOfDay = [...byDate.values()].map((times) => Math.min(...times.map(jstMinutesOfDay)));
  console.log(`  → 送った時刻（1日の最初の1件）：${describeClockStats(summarize(firstOfDay))}`);
  const hours = countByHour(sentMinutes);
  if (hours.length > 0) console.log(`  → 時台ごと：${hours.map(({ hour, count }) => `${hour}時台 ${count}件`).join('・')}`);

  // Cron が始まってから送るまで（同じ日の cronRuns の startedAt より後に送ったものだけ。やり直しで上書きされた日は前の分を除く）
  const delays = sent.flatMap((event) => {
    const run = cronByDate.get(jstDateOf(event.sentAt));
    if (!run?.startedAt) return [];
    const delay = (event.sentAt.getTime() - run.startedAt.getTime()) / 60000;
    return delay >= 0 ? [delay] : [];
  });
  console.log(`  → Cron が始まってから送るまで：${describeDurationStats(summarize(delays))}`);

  console.log('\n※ 送った時刻は、サーバーが Push を送り終えた時刻（Google・Apple の Push のサーバーが受け取った時刻）です。');
  console.log('  スマホに表示された時刻は記録していません（ふつうは数秒の差。電源オフ・圏外・省電力のときは遅れます）。');
  console.log('※ ± は標準偏差（標本）。本番の Cron は Vercel の無料プランで、9:00〜9:59 のどこかで動きます（11時台・18時台は続きだけ）。');
}

main().catch((error) => {
  console.error('エラー：読み取りに失敗しました', error instanceof Error ? error.message : error);
  process.exit(1);
});
