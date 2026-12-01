// 200件のテストデータを入れる（テスト一覧 No.61・62 の準備。05-05。決まりの一覧 C-13・C-14、開発ルールの詳細 3）
// API を200回呼ばず、Admin SDK（firebase-admin）で Firestore に直接入れる（API の登録は1回ごとに、そのユーザーのサブスク〔最大200件〕を読むので、
// 200回呼ぶと読み取りが約2万回になり、無料枠〔1日5万回〕を使い切りかねないため）
//
//   subwatch/ で：
//     Emulator：npx tsx --tsconfig ./tsconfig.json scripts/seed-200.ts --emulator --email （テスト用アカウントのメールアドレス）
//     本番（人が行う。AI は実行しない）：
//       FIREBASE_SERVICE_ACCOUNT_JSON="$(cat ~/secrets/key-base64.txt)" npx tsx --tsconfig ./tsconfig.json scripts/seed-200.ts --email （メールアドレス）
//
//   --email     必須。テスト用アカウント（画面で登録して users があり、サブスクが0件のもの）のメールアドレス
//   --emulator  Emulator に入れる（FIRESTORE_EMULATOR_HOST・FIREBASE_AUTH_EMULATOR_HOST を使う。無ければ 127.0.0.1:8080・127.0.0.1:9099）
//   --yes       確認の入力を省く（Emulator の測定を1つのコマンドで動かすとき用。本番では付けない）
//
// 入れる値：サービス名は「テスト 001」〜「テスト 200」。項目は API の登録（POST /api/subscriptions）と同じ（validateSubscriptionFields で
// 確かめてから入れる。DB設計書 テーブル定義書(No2)）。ID は自動の ID（collection().doc()）。subscriptionNotificationEnabled は false
// （本番の Cron に通知を作らせないため）。nextBillingDate は lib/billing.ts の nextBillingDate で計算する（式を書き写さない）。
// 請求額・周期・請求日・カテゴリーは番号からばらして、請求日が月の中に散らばるようにする（毎回同じ値になる）。
// users/{uid} の subscriptionCount は、同じ batch で 200 にする（updatedAt は変えない。DB設計書 テーブル定義書(No1) の updatedAt）。
// 200件を消すときは、F-07（S-09 のアカウント削除）でテスト用のアカウントごと消す
import { createInterface } from 'node:readline/promises';
import { Timestamp } from 'firebase-admin/firestore';
import { addDays, daysInMonth, isEndOfMonth, nextBillingDate } from '@/lib/billing';
import { todayJST } from '@/lib/clock';
import { adminAuth, adminDb } from '@/lib/firebase-admin';
import { SUBSCRIPTION_LIMITS } from '@/lib/subscriptions';
import type { BillingCycle, BillingDayMode, Category, DateString, SubscriptionDoc } from '@/lib/types';
import { validateSubscriptionCrossFields, validateSubscriptionFields, type SubscriptionValues } from '@/lib/validation';

const COUNT = SUBSCRIPTION_LIMITS.maxCount; // 200（1人の上限）
const BATCH_LIMIT = 500; // Firestore の batch の上限

function fail(message: string): never {
  console.error(`エラー：${message}`);
  process.exit(1);
}

interface Args {
  email: string;
  emulator: boolean;
  yes: boolean;
}

function parseArgs(argv: string[]): Args {
  let email: string | null = null;
  let emulator = false;
  let yes = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--emulator') emulator = true;
    else if (arg === '--yes') yes = true;
    else if (arg === '--email') {
      email = argv[i + 1] ?? null;
      i += 1;
    } else if (arg.startsWith('--email=')) email = arg.slice('--email='.length);
    else fail(`知らない引数です：${arg}（使えるのは --email・--emulator・--yes）`);
  }
  if (!email || !email.includes('@')) fail('--email （テスト用アカウントのメールアドレス）を付けてください');
  return { email, emulator, yes };
}

// 接続先を決める。Emulator と本番が混ざらないようにする（混ざっていたら止める）
function prepareConnection(args: Args): void {
  if (args.emulator) {
    if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) fail('--emulator のときは FIREBASE_SERVICE_ACCOUNT_JSON を空にしてください');
    process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
    process.env.FIREBASE_AUTH_EMULATOR_HOST ||= '127.0.0.1:9099';
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ||= 'demo-subwatch';
    return;
  }
  if (process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST) {
    fail('FIRESTORE_EMULATOR_HOST・FIREBASE_AUTH_EMULATOR_HOST があります。Emulator に入れるときは --emulator を付け、本番に入れるときは消してください');
  }
  if (!process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    fail('FIREBASE_SERVICE_ACCOUNT_JSON（サービスアカウントキーの JSON を Base64 にした1行）がありません。Emulator に入れるときは --emulator を付けてください');
  }
}

// ---- 入れる値（番号 n は 1〜200。毎回同じ値になる） ----

const CATEGORIES: Category[] = ['video', 'music', 'cloud', 'learning', 'ai', 'game', 'news', 'work', 'other'];
const MONTHLY_PRICES = [120, 290, 480, 550, 680, 980, 1080, 1290, 1490, 1590, 1990, 2490, 2980, 3300];
const PLAN_NAMES = [null, 'ベーシック', 'スタンダード', 'プレミアム'];
const PAYMENT_METHODS = [null, 'クレジットカード', 'PayPay', 'キャリア決済', 'Apple ID'];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

// today の月から months か月前の月の day 日（その月に無い日は月末日）
function dateInPastMonth(today: DateString, months: number, day: number): DateString {
  let year = Number(today.slice(0, 4));
  let month = Number(today.slice(5, 7)) - months;
  while (month < 1) {
    month += 12;
    year -= 1;
  }
  const last = daysInMonth(year, month);
  return `${year}-${pad2(month)}-${pad2(Math.min(day, last))}`;
}

function lastDayOfPastMonth(today: DateString, months: number): DateString {
  return dateInPastMonth(today, months, 31);
}

// API の登録の本文と同じ形（POST /api/subscriptions。confirmDuplicate は付けない）
function bodyOf(n: number, today: DateString): Record<string, unknown> {
  // 周期：月額7割、3か月・6か月・年額が1割ずつ
  const cycleKey = n % 10;
  const billingCycle: BillingCycle = cycleKey <= 6 ? 'monthly' : cycleKey === 7 ? 'quarterly' : cycleKey === 8 ? 'semiAnnual' : 'yearly';
  const monthly = MONTHLY_PRICES[n % MONTHLY_PRICES.length];
  const price = billingCycle === 'monthly' ? monthly : billingCycle === 'quarterly' ? monthly * 3 : billingCycle === 'semiAnnual' ? monthly * 6 : monthly * 10;

  // 請求日：1〜31日に散らす（その月に無い日は月末日）。13件に1件は「毎月末日」。最初の請求は1〜11か月前
  let firstBillingDate: DateString;
  let billingDayMode: BillingDayMode = 'fixedDay';
  const monthsAgo = 1 + (n % 11);
  if (n % 13 === 0) {
    firstBillingDate = lastDayOfPastMonth(today, monthsAgo);
    billingDayMode = 'endOfMonth';
  } else {
    firstBillingDate = dateInPastMonth(today, monthsAgo, ((n * 7) % 31) + 1);
  }

  // 無料トライアル：20件に1件（10件）。最初の請求日は今日から3〜27日後、最終無料日はその前日
  let trialEnabled = false;
  let trialEndDate: DateString | null = null;
  if (n % 20 === 5) {
    trialEnabled = true;
    firstBillingDate = addDays(today, 3 + (n % 25));
    billingDayMode = 'fixedDay';
    trialEndDate = addDays(firstBillingDate, -1);
  }

  const number = String(n).padStart(3, '0');
  return {
    serviceName: `テスト ${number}`,
    planName: PLAN_NAMES[n % PLAN_NAMES.length],
    price,
    billingCycle,
    firstBillingDate,
    billingDayMode,
    category: CATEGORIES[n % CATEGORIES.length],
    trialEnabled,
    trialEndDate,
    websiteUrl: n % 4 === 0 ? `https://www.example.com/service-${number}` : null,
    cancelUrl: n % 8 === 0 ? `https://www.example.com/service-${number}/cancel` : null,
    paymentMethod: PAYMENT_METHODS[n % PAYMENT_METHODS.length],
    memo: 'seed-200 のテストデータ（No.61・62 の測定用）',
    subscriptionNotificationEnabled: false,
  };
}

// API の登録と同じ検証を通し、同じ形のドキュメントにする（lib/subscriptions.ts の createSubscription と同じ項目）
function docOf(n: number, uid: string, subscriptionId: string, today: DateString, createdAt: Timestamp): SubscriptionDoc {
  const { values, errors } = validateSubscriptionFields(bodyOf(n, today), 'create');
  if (errors.length > 0) throw new Error(`テスト ${n} の値が正しくありません：${errors.map((e) => e.field).join('、')}`);
  const v = values as SubscriptionValues;
  const crossErrors = validateSubscriptionCrossFields(v);
  if (crossErrors.length > 0) throw new Error(`テスト ${n} の値が正しくありません：${crossErrors.map((e) => e.field).join('、')}`);
  if (v.billingDayMode === 'endOfMonth' && !isEndOfMonth(v.firstBillingDate)) throw new Error(`テスト ${n} の請求日が月末日ではありません`);
  return {
    ...v,
    trialEndDate: v.trialEnabled ? v.trialEndDate : null,
    subscriptionId,
    uid,
    nextBillingDate: nextBillingDate(v.firstBillingDate, v.billingCycle, v.billingDayMode, today),
    createdAt,
    updatedAt: createdAt,
  };
}

async function confirm(projectId: string, email: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(`プロジェクト ${projectId} の ${email} に、${COUNT}件を書き込みます。よければ yes と入力してください：`);
    return answer.trim() === 'yes';
  } finally {
    rl.close();
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  prepareConnection(args);

  const auth = adminAuth();
  const db = adminDb();
  const projectId = auth.app.options.projectId ?? '（不明）';
  console.log(`接続先：${args.emulator ? 'Emulator' : '本番'}（プロジェクトID：${projectId}）`);
  console.log(`メールアドレス：${args.email}`);
  if (!args.yes && !(await confirm(projectId, args.email))) fail('中止しました（何も書き込んでいません）');

  // 1. uid を求める
  let uid: string;
  try {
    uid = (await auth.getUserByEmail(args.email)).uid;
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : '';
    if (code === 'auth/user-not-found') fail('このメールアドレスのアカウントがありません（画面で登録してから実行してください）');
    throw error;
  }

  // 2. users/{uid} があり、サブスクが0件であること（limit(1) で1回読む）
  const userRef = db.collection('users').doc(uid);
  if (!(await userRef.get()).exists) fail('users のドキュメントがありません（画面で登録を終えてから実行してください）');
  const subscriptions = userRef.collection('subscriptions');
  if (!(await subscriptions.limit(1).get()).empty) fail('このアカウントには、すでにサブスクがあります（サブスクが0件のテスト用アカウントを使ってください）');

  // 3. 200件と subscriptionCount を1つの batch で書く（200件＋1件で500件以下）
  if (COUNT + 1 > BATCH_LIMIT) throw new Error('1つの batch に入りません');
  const today = todayJST();
  const base = Date.now();
  const batch = db.batch();
  for (let n = 1; n <= COUNT; n += 1) {
    const ref = subscriptions.doc(); // 自動の ID
    // 作成日時は1ミリ秒ずつずらす（一覧の作成日時の順が 001〜200 になる）
    batch.set(ref, docOf(n, uid, ref.id, today, Timestamp.fromMillis(base + n)));
  }
  batch.update(userRef, { subscriptionCount: COUNT });
  await batch.commit();

  // 4. 入った件数を数えて表示する
  const counted = (await subscriptions.count().get()).data().count;
  console.log(`入れた件数：${COUNT}件（Firestore で数えた件数：${counted}件。基準日 ${today}）`);
  if (counted !== COUNT) process.exit(1);
}

main().catch((error: unknown) => {
  const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : '';
  console.error(`エラー：${error instanceof Error ? error.message : '不明なエラー'}${code ? `（${code}）` : ''}`);
  process.exit(1);
});
