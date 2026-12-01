// F-09 料金・プラン履歴（S-10。決まりの一覧 C-21）の表示の組み立て。ブラウザから使う（firebase を import しない）
//
//   historyItemsOf(subscription)：API の priceHistory（古い順）。無いとき（仮データなど）は、今の値を「登録」の1件にする
//   historyEvents(items)：S-10 ③のタイムラインの行（新しい順）。1件ごとに、1つ前の記録と比べて何が変わったかの文を作る
//     登録：「登録」「¥1,490 / 月・スタンダード」
//     記録の開始：「記録の開始」「¥1,490 / 月・スタンダード」（この機能より前に登録したサブスク。それより前の変更は分からない）
//     変更：変わった項目が1つなら「料金変更」「プラン変更」「請求周期の変更」、2つ以上なら「料金・プランの変更」のように並べる。
//           文は変わった項目だけを「前 → 後」で並べる（料金「¥1,490 → ¥1,590」、プラン「ベーシック → スタンダード」、周期「毎月 → 毎年」）。
//           料金だけが変わったときは、後ろに今のプラン名を付ける（図 S-10 の「¥1,490 → ¥1,590 · スタンダード」と同じ）
//   formatHistoryDate(iso)：「2026/10/01」（日本時間）
import { BILLING_CYCLE_UNIT_LABELS, formatYen } from '@/lib/format';
import type { BillingCycle, PriceHistoryItem, SubscriptionDto } from '@/lib/types';

export const HISTORY_MESSAGES = {
  title: '料金・プラン履歴',
  currentPrice: '現在の料金',
  annual: '年額換算（参考）',
  heading: '変更履歴',
  changePrice: '料金を変更する',
  backToDetail: '詳細へ戻る',
  openFromDetail: '料金・プラン履歴を見る',
  note: '編集で料金・プラン名・請求周期を変えると、ここに記録されます（自動では調べません）。',
  baselineNote: 'この機能を入れる前の変更は記録されていません。',
} as const;

const CYCLE_WORDS: Record<BillingCycle, string> = {
  monthly: '毎月',
  quarterly: '3か月ごと',
  semiAnnual: '6か月ごと',
  yearly: '毎年',
};

export type HistoryEventKind = 'created' | 'baseline' | 'changed';

export interface HistoryEvent {
  kind: HistoryEventKind;
  date: string; // 「2026/10/01」
  title: string;
  detail: string;
}

export function historyItemsOf(subscription: SubscriptionDto): PriceHistoryItem[] {
  if (Array.isArray(subscription.priceHistory) && subscription.priceHistory.length > 0) return subscription.priceHistory;
  return [
    {
      kind: 'created',
      price: subscription.price,
      planName: subscription.planName,
      billingCycle: subscription.billingCycle,
      recordedAt: subscription.createdAt,
    },
  ];
}

// 「¥1,490 / 月」
export function priceWithUnit(price: number, cycle: BillingCycle): string {
  return `${formatYen(price)} / ${BILLING_CYCLE_UNIT_LABELS[cycle] ?? '―'}`;
}

function planLabel(planName: string | null): string {
  return planName && planName.trim() !== '' ? planName : 'プランなし';
}

// 「2026/10/01」（日本時間。読めない値は「―」）
export function formatHistoryDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '―';
  const parts = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}/${get('month')}/${get('day')}`;
}

function snapshotText(item: PriceHistoryItem): string {
  const plan = item.planName && item.planName.trim() !== '' ? `・${item.planName}` : '';
  return `${priceWithUnit(item.price, item.billingCycle)}${plan}`;
}

function changeEvent(before: PriceHistoryItem, after: PriceHistoryItem): Pick<HistoryEvent, 'title' | 'detail'> {
  const names: string[] = [];
  const parts: string[] = [];
  if (before.price !== after.price) {
    names.push('料金');
    parts.push(`${formatYen(before.price)} → ${formatYen(after.price)}`);
  }
  if ((before.planName ?? null) !== (after.planName ?? null)) {
    names.push('プラン');
    parts.push(`${planLabel(before.planName)} → ${planLabel(after.planName)}`);
  }
  if (before.billingCycle !== after.billingCycle) {
    names.push('請求周期');
    parts.push(`${CYCLE_WORDS[before.billingCycle] ?? '―'} → ${CYCLE_WORDS[after.billingCycle] ?? '―'}`);
  }
  if (names.length === 0) return { title: '変更', detail: snapshotText(after) }; // ふつうは記録されない（変わったときだけ記録する）
  if (names.length === 1 && names[0] === '料金' && after.planName) parts.push(after.planName); // 図 S-10 の「¥1,490 → ¥1,590 · スタンダード」
  const title = names.length === 1 ? (names[0] === '請求周期' ? '請求周期の変更' : `${names[0]}変更`) : `${names.join('・')}の変更`;
  return { title, detail: parts.join('・') };
}

export function historyEvents(items: PriceHistoryItem[]): HistoryEvent[] {
  const events: HistoryEvent[] = items.map((item, index) => {
    const date = formatHistoryDate(item.recordedAt);
    if (item.kind === 'created') return { kind: 'created', date, title: '登録', detail: snapshotText(item) };
    if (item.kind === 'baseline' || index === 0) return { kind: 'baseline', date, title: '記録の開始', detail: snapshotText(item) };
    return { kind: 'changed', date, ...changeEvent(items[index - 1], item) };
  });
  return events.reverse(); // 新しい順（図 S-10 と同じく、上が新しい）
}
