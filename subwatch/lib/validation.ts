// サブスクの入力の検証（04-07。ブラウザからも使うので firebase を import しない）
// 規則は機能設計書「API共通仕様」（B5・B15〜B20・B57〜B60・B63）と、要件定義書「共通ルール」の入力項目の表
//
//   hasCardLikeNumber(s)：カード番号様の数字を含むか。全角・半角をそろえ（NFKC）、日付（2025-12-01 など）と 0 で始まる電話番号
//     （090-1234-5678 など）を除いてから、数字が13桁以上並ぶか調べる（数字の間に空白・ハイフン・ダッシュ・点・スラッシュ・下線が2つまで。決まりの一覧 C-24）
//   hasHttpScheme(s)：http:// か https:// で始まるか（URL としての解釈はしない。S-06 がリンクにするかの判定に使う）
//   isHttpUrl(s)：保存してよい URL か（http(s) で始まり、空白・制御文字が無く、URL として読めて、ホスト名がある。C-24）
//   cleanText(s, multiline)：見えない文字（ゼロ幅スペース・向きを変える制御文字など）を除き、制御文字を空白にする（multiline では改行・タブは残す。C-24）
//   duplicateKey(name)：同名の判定と S-04 の検索に使う形（全角・半角をそろえ〔Unicode の NFKC。全角英数字は半角に、半角カナは全角に〕、
//     見えない文字を除き、ダッシュをハイフンにそろえ、空白〔全角を含む〕をすべて除き、英字 A-Z を小文字にする。決まりの一覧 C-17・C-24）
//   isSubscriptionId(s)：Firestore の自動 ID（英数字20文字）の形か
//   validateSubscriptionFields(body, mode)：項目ごとの検証（誤りを全部集める。1項目1件。型 → 長さ → カード番号様の順）
//   validateSubscriptionCrossFields(values)：項目の間の検証（項目ごとの誤りが無いときだけ呼ぶ）
import { isEndOfMonth, isValidDate } from '@/lib/billing';
import type { ApiFieldError, BillingCycle, BillingDayMode, Category, DateString } from '@/lib/types';

// ---- 部品（共通部品の形にある名前） ----

// 見えない文字：ソフトハイフン・モンゴル語の母音区切り・ゼロ幅スペース・単語結合子・BOM・向きを変える制御文字（埋め込み・上書き・分離・LRM・RLM・ALM）。
// ゼロ幅接合子（U+200D。絵文字の組み合わせに使う）と非接合子（U+200C）は残す
const INVISIBLE_CHARS = /[\u00AD\u061C\u180E\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;
const HAS_INVISIBLE_CHAR = new RegExp(INVISIBLE_CHARS.source); // g なし（test で lastIndex が残らないように）
const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F]/g;
const CONTROL_CHARS_EXCEPT_NEWLINE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;

export function cleanText(s: string, multiline = false): string {
  const visible = s.replace(INVISIBLE_CHARS, '');
  return multiline ? visible.replace(CONTROL_CHARS_EXCEPT_NEWLINE, '') : visible.replace(CONTROL_CHARS, ' ');
}

const DASHES = /[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g;
const DATE_LIKE = /(?<!\d)\d{4}[-/.](?:0?[1-9]|1[0-2])[-/.](?:0?[1-9]|[12]\d|3[01])(?!\d)/g;
const PHONE_LIKE = /(?<!\d)0\d{1,4}-\d{1,4}-\d{3,4}(?!\d)/g;

export function hasCardLikeNumber(s: string): boolean {
  const text = s.normalize('NFKC').replace(DASHES, '-').replace(DATE_LIKE, ' / ').replace(PHONE_LIKE, ' / ');
  return /\d(?:[\s\-./_]{0,2}\d){12,}/.test(text);
}

export function hasHttpScheme(s: string): boolean {
  return /^https?:\/\//i.test(s);
}

export function duplicateKey(name: string): string {
  return cleanText(name.normalize('NFKC'))
    .replace(DASHES, '-')
    .replace(/\s/g, '')
    .replace(/[A-Z]/g, (c) => c.toLowerCase());
}

export function isHttpUrl(s: string): boolean {
  if (!hasHttpScheme(s) || /[\s\u0000-\u001F\u007F-\u009F]/.test(s) || HAS_INVISIBLE_CHAR.test(s)) return false;
  try {
    return new URL(s).hostname !== '';
  } catch {
    return false;
  }
}

export function isSubscriptionId(s: unknown): s is string {
  return typeof s === 'string' && /^[A-Za-z0-9]{20}$/.test(s);
}

// ---- 項目 ----

export const BILLING_CYCLES: readonly BillingCycle[] = ['monthly', 'quarterly', 'semiAnnual', 'yearly'];
export const BILLING_DAY_MODES: readonly BillingDayMode[] = ['fixedDay', 'endOfMonth'];
export const CATEGORIES: readonly Category[] = ['video', 'music', 'cloud', 'learning', 'ai', 'game', 'news', 'work', 'other'];

// 入力項目の表の順（details の順もこの順。API共通仕様 B6 の 6）
export const SUBSCRIPTION_FIELD_ORDER = [
  'serviceName',
  'planName',
  'price',
  'billingCycle',
  'firstBillingDate',
  'billingDayMode',
  'category',
  'trialEnabled',
  'trialEndDate',
  'websiteUrl',
  'cancelUrl',
  'paymentMethod',
  'memo',
  'subscriptionNotificationEnabled',
] as const;

// POST /api/subscriptions が受け付けるキー（API一覧 No.7）と、PATCH が受け付けるキー（No.8。confirmDuplicate 以外）
export const CREATE_KEYS: readonly string[] = [...SUBSCRIPTION_FIELD_ORDER, 'confirmDuplicate'];
export const UPDATE_KEYS: readonly string[] = [...SUBSCRIPTION_FIELD_ORDER];

// POST の必須項目
export const REQUIRED_KEYS: readonly string[] = ['serviceName', 'price', 'billingCycle', 'firstBillingDate', 'billingDayMode', 'category'];

// 保存する値（検証と整形の後）
export interface SubscriptionValues {
  serviceName: string;
  planName: string | null;
  price: number;
  billingCycle: BillingCycle;
  firstBillingDate: DateString;
  billingDayMode: BillingDayMode;
  category: Category;
  trialEnabled: boolean;
  trialEndDate: DateString | null;
  websiteUrl: string | null;
  cancelUrl: string | null;
  paymentMethod: string | null;
  memo: string | null;
  subscriptionNotificationEnabled: boolean;
}

// 項目ごとの文（要件定義書「共通ルール」の入力項目の表。表に無い項目は「入力内容を確認してください」）
export const FIELD_MESSAGES = {
  serviceName: 'サービス名を入力してください',
  planName: 'プラン名は100文字以内で入力してください',
  price: '請求額は0〜10,000,000の整数で入力してください',
  billingCycle: '請求周期を選んでください',
  date: '正しい日付を選んでください',
  billingDayMode: '請求日方式を選んでください',
  category: 'カテゴリーを選んでください',
  url: 'http:// か https:// から始まるURLを入力してください',
  paymentMethod: '支払方法は80文字以内で入力してください',
  memo: 'メモは1000文字以内で入力してください',
  cardLike: 'カード番号は入力できません',
  other: '入力内容を確認してください',
  endOfMonth: '『毎月末日』は請求日が月末日のときだけ選べます',
  trialEndRequired: '最終無料日を入力してください',
  trialEndBefore: '最終無料日は請求日より前の日付を入力してください',
} as const;

const DATE_MIN = '2000-01-01';
const DATE_MAX = '2100-12-31';
const MAX_PRICE = 10_000_000;

// 文字数はコードポイントで数える（API共通仕様 B63）
function length(s: string): number {
  return Array.from(s).length;
}

type Check<T> = { ok: true; value: T } | { ok: false; error: ApiFieldError };

function fail(field: string, message: string, code = 'VALIDATION_ERROR'): { ok: false; error: ApiFieldError } {
  return { ok: false, error: { field, code, message } };
}

// 日付（文字列でない → VALIDATION_ERROR。文字列だが形・実在・範囲が不正 → INVALID_DATE。API共通仕様 B58）
function checkDate(field: string, value: unknown): Check<DateString> {
  if (typeof value !== 'string') return fail(field, FIELD_MESSAGES.date);
  if (!isValidDate(value) || value < DATE_MIN || value > DATE_MAX) return fail(field, FIELD_MESSAGES.date, 'INVALID_DATE');
  return { ok: true, value };
}

// 任意の文字列（null・空文字は null。見えない文字を除き〔cleanText〕、空白だけになったら null。前後の空白は取り除かない。C-24）
function checkOptionalText(field: string, value: unknown, max: number, message: string, cardCheck: boolean, multiline = false): Check<string | null> {
  if (value === null || value === '') return { ok: true, value: null };
  if (typeof value !== 'string') return fail(field, message);
  const cleaned = cleanText(value, multiline);
  if (cleaned.trim() === '') return { ok: true, value: null };
  if (length(cleaned) > max) return fail(field, message);
  if (cardCheck && hasCardLikeNumber(cleaned)) return fail(field, FIELD_MESSAGES.cardLike, 'CARD_LIKE_VALUE');
  return { ok: true, value: cleaned };
}

function checkOptionalUrl(field: string, value: unknown): Check<string | null> {
  if (value === null || value === '') return { ok: true, value: null };
  if (typeof value !== 'string' || length(value) > 2048 || !isHttpUrl(value)) return fail(field, FIELD_MESSAGES.url);
  return { ok: true, value };
}

function checkBoolean(field: string, value: unknown): Check<boolean> {
  if (typeof value !== 'boolean') return fail(field, FIELD_MESSAGES.other);
  return { ok: true, value };
}

// 1つの項目を検証して、保存する形にする
export function checkSubscriptionField(field: string, value: unknown): Check<unknown> {
  switch (field) {
    case 'serviceName': {
      if (typeof value !== 'string') return fail(field, FIELD_MESSAGES.serviceName);
      const trimmed = cleanText(value).trim();
      if (length(trimmed) < 1 || length(trimmed) > 100) return fail(field, FIELD_MESSAGES.serviceName);
      if (hasCardLikeNumber(trimmed)) return fail(field, FIELD_MESSAGES.cardLike, 'CARD_LIKE_VALUE');
      return { ok: true, value: trimmed };
    }
    case 'planName':
      return checkOptionalText(field, value, 100, FIELD_MESSAGES.planName, true);
    case 'price':
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > MAX_PRICE) return fail(field, FIELD_MESSAGES.price);
      return { ok: true, value };
    case 'billingCycle':
      if (!BILLING_CYCLES.includes(value as BillingCycle)) return fail(field, FIELD_MESSAGES.billingCycle);
      return { ok: true, value };
    case 'firstBillingDate':
      return checkDate(field, value);
    case 'billingDayMode':
      if (!BILLING_DAY_MODES.includes(value as BillingDayMode)) return fail(field, FIELD_MESSAGES.billingDayMode);
      return { ok: true, value };
    case 'category':
      if (!CATEGORIES.includes(value as Category)) return fail(field, FIELD_MESSAGES.category);
      return { ok: true, value };
    case 'trialEnabled':
    case 'subscriptionNotificationEnabled':
    case 'confirmDuplicate':
      return checkBoolean(field, value);
    case 'trialEndDate':
      if (value === null || value === '') return { ok: true, value: null };
      return checkDate(field, value);
    case 'websiteUrl':
    case 'cancelUrl':
      return checkOptionalUrl(field, value);
    case 'paymentMethod':
      return checkOptionalText(field, value, 80, FIELD_MESSAGES.paymentMethod, true);
    case 'memo':
      return checkOptionalText(field, value, 1000, FIELD_MESSAGES.memo, true, true);
    default:
      return fail(field, FIELD_MESSAGES.other);
  }
}

// 必須項目が無い・null のときの文
function missingError(field: string): ApiFieldError {
  if (field === 'firstBillingDate') return { field, code: 'VALIDATION_ERROR', message: FIELD_MESSAGES.date };
  const message = (FIELD_MESSAGES as Record<string, string>)[field] ?? FIELD_MESSAGES.other;
  return { field, code: 'VALIDATION_ERROR', message };
}

export interface FieldValidationResult {
  values: Partial<SubscriptionValues> & { confirmDuplicate?: boolean };
  errors: ApiFieldError[];
}

// 項目ごとの検証。mode 'create' は必須項目も調べ、省いた任意の項目に既定の値を入れる（文字列は null、trialEnabled は false、
// subscriptionNotificationEnabled は true）。'update' は送られた項目だけを調べる。誤りは入力項目の表の順に並べる
export function validateSubscriptionFields(body: Record<string, unknown>, mode: 'create' | 'update'): FieldValidationResult {
  const values: Record<string, unknown> = {};
  const errors: ApiFieldError[] = [];
  const order = mode === 'create' ? [...SUBSCRIPTION_FIELD_ORDER, 'confirmDuplicate'] : [...SUBSCRIPTION_FIELD_ORDER];
  for (const field of order) {
    const present = Object.prototype.hasOwnProperty.call(body, field) && body[field] !== undefined;
    if (!present) {
      if (mode === 'create' && REQUIRED_KEYS.includes(field)) errors.push(missingError(field));
      continue;
    }
    const value = body[field];
    if (value === null && REQUIRED_KEYS.includes(field)) {
      errors.push(missingError(field));
      continue;
    }
    const result = checkSubscriptionField(field, value);
    if (result.ok) values[field] = result.value;
    else errors.push(result.error);
  }
  if (mode === 'create' && errors.length === 0) {
    for (const key of ['planName', 'trialEndDate', 'websiteUrl', 'cancelUrl', 'paymentMethod', 'memo']) {
      if (!(key in values)) values[key] = null;
    }
    if (!('trialEnabled' in values)) values.trialEnabled = false;
    if (!('subscriptionNotificationEnabled' in values)) values.subscriptionNotificationEnabled = true;
  }
  return { values: values as FieldValidationResult['values'], errors };
}

// 項目の間の検証（API共通仕様 B19）。表の順：billingDayMode → trialEndDate。全部を返す
// trialEnabled が false のときは trialEndDate を見ない（保存する側が null にする）
export function validateSubscriptionCrossFields(values: Pick<SubscriptionValues, 'firstBillingDate' | 'billingDayMode' | 'trialEnabled' | 'trialEndDate'>): ApiFieldError[] {
  const errors: ApiFieldError[] = [];
  if (values.billingDayMode === 'endOfMonth' && !isEndOfMonth(values.firstBillingDate)) {
    errors.push({ field: 'billingDayMode', code: 'VALIDATION_ERROR', message: FIELD_MESSAGES.endOfMonth });
  }
  if (values.trialEnabled) {
    if (values.trialEndDate === null) {
      errors.push({ field: 'trialEndDate', code: 'VALIDATION_ERROR', message: FIELD_MESSAGES.trialEndRequired });
    } else if (values.trialEndDate >= values.firstBillingDate) {
      errors.push({ field: 'trialEndDate', code: 'VALIDATION_ERROR', message: FIELD_MESSAGES.trialEndBefore });
    }
  }
  return errors;
}
