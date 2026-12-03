// Push を送った時刻の集計（scripts/push-timing.ts が使う。Firestore を読まない計算だけ。単体テスト：tests/unit/push-timing.test.ts）
//
//   時刻は日本時間の「0時からの分」（小数あり）で扱う。本番の Cron は 9時台・11時台・18時台にしか動かないので、日をまたぐ平均は考えない
//   ばらつき（±）は標準偏差（標本。n − 1 で割る）。1件だけのときは 0
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const MS_PER_MINUTE = 60 * 1000;

export interface TimeStats {
  count: number;
  mean: number; // 分
  sd: number; // 分
  median: number; // 分
  min: number; // 分
  max: number; // 分
}

// 日本時間の日付（YYYY-MM-DD）
export function jstDateOf(date: Date): string {
  return new Date(date.getTime() + JST_OFFSET_MS).toISOString().slice(0, 10);
}

// 日本時間の 0時からの分（例：9:30:30 → 570.5）
export function jstMinutesOfDay(date: Date): number {
  const ms = (date.getTime() + JST_OFFSET_MS) % (24 * 60 * MS_PER_MINUTE);
  return (ms < 0 ? ms + 24 * 60 * MS_PER_MINUTE : ms) / MS_PER_MINUTE;
}

// 分 → 「09:30:30」（秒は四捨五入）
export function formatClock(minutes: number): string {
  const total = Math.round(minutes * 60);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return [h, m, s].map((n) => String(n).padStart(2, '0')).join(':');
}

// 分の長さ → 「12分34秒」「45秒」（秒は四捨五入）
export function formatDuration(minutes: number): string {
  const total = Math.round(Math.abs(minutes) * 60);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m === 0 ? `${s}秒` : `${m}分${s}秒`;
}

export function summarize(values: number[]): TimeStats | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const count = sorted.length;
  const mean = sorted.reduce((sum, v) => sum + v, 0) / count;
  const variance = count < 2 ? 0 : sorted.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (count - 1);
  const middle = Math.floor(count / 2);
  const median = count % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  return { count, mean, sd: Math.sqrt(variance), median, min: sorted[0], max: sorted[count - 1] };
}

// 「平均 09:23:10 ± 12分5秒（中央値 09:20:00、いちばん早い 09:02:11、いちばん遅い 09:51:40、n＝10）」
export function describeClockStats(stats: TimeStats | null): string {
  if (stats === null) return '記録なし';
  return (
    `平均 ${formatClock(stats.mean)} ± ${formatDuration(stats.sd)}` +
    `（中央値 ${formatClock(stats.median)}、いちばん早い ${formatClock(stats.min)}、いちばん遅い ${formatClock(stats.max)}、n＝${stats.count}）`
  );
}

// 長さ（分）の集計の説明。「平均 35秒 ± 10秒（いちばん短い 5秒、いちばん長い 1分2秒、n＝12）」
export function describeDurationStats(stats: TimeStats | null): string {
  if (stats === null) return '記録なし';
  return (
    `平均 ${formatDuration(stats.mean)} ± ${formatDuration(stats.sd)}` +
    `（いちばん短い ${formatDuration(stats.min)}、いちばん長い ${formatDuration(stats.max)}、n＝${stats.count}）`
  );
}

// ミリ秒 → 「0.84秒」（小数2けた）
export function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(2)}秒`;
}

// ミリ秒の集計の説明（push-latency 用）。「平均 0.84秒 ± 0.21秒（中央値 0.80秒、いちばん短い 0.41秒、いちばん長い 1.90秒、n＝100）」
export function describeMsStats(stats: TimeStats | null): string {
  if (stats === null) return '記録なし';
  return (
    `平均 ${formatSeconds(stats.mean)} ± ${formatSeconds(stats.sd)}` +
    `（中央値 ${formatSeconds(stats.median)}、いちばん短い ${formatSeconds(stats.min)}、いちばん長い ${formatSeconds(stats.max)}、n＝${stats.count}）`
  );
}

// 時台ごとの件数（例：{ 9: 12, 11: 1 }）。表示は時の順
export function countByHour(values: number[]): Array<{ hour: number; count: number }> {
  const counts = new Map<number, number>();
  for (const v of values) {
    const hour = Math.floor(v / 60);
    counts.set(hour, (counts.get(hour) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => a[0] - b[0]).map(([hour, count]) => ({ hour, count }));
}

// 期間の指定（--from・--to）に入るか。どちらも YYYY-MM-DD（日本時間の日付）。指定が無ければ入る
export function inRange(date: string, from: string | null, to: string | null): boolean {
  if (from !== null && date < from) return false;
  if (to !== null && date > to) return false;
  return true;
}
