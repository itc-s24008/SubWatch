// scripts/push-timing-stats.ts（Push を送った時刻の集計）の単体テスト
import { describe, expect, it } from 'vitest';
import {
  countByHour,
  describeClockStats,
  describeDurationStats,
  describeMsStats,
  formatClock,
  formatSeconds,
  formatDuration,
  inRange,
  jstDateOf,
  jstMinutesOfDay,
  summarize,
} from '@/scripts/push-timing-stats';

describe('Push を送った時刻の集計', () => {
  it('日本時間の日付と、0時からの分（UTC では前の日でも、日本時間で数える）', () => {
    const date = new Date('2026-12-02T00:30:30Z'); // 日本時間 12/2 9:30:30
    expect(jstDateOf(date)).toBe('2026-12-02');
    expect(jstMinutesOfDay(date)).toBe(570.5);
    expect(jstDateOf(new Date('2026-12-01T15:00:00Z'))).toBe('2026-12-02'); // 日本時間 0:00
    expect(jstMinutesOfDay(new Date('2026-12-01T15:00:00Z'))).toBe(0);
  });

  it('時刻は「09:30:30」、長さは「12分34秒」「45秒」', () => {
    expect(formatClock(570.5)).toBe('09:30:30');
    expect(formatClock(0)).toBe('00:00:00');
    expect(formatDuration(12 + 34 / 60)).toBe('12分34秒');
    expect(formatDuration(0.75)).toBe('45秒');
  });

  it('平均・標準偏差（標本）・中央値・いちばん早い・遅い', () => {
    const stats = summarize([540, 560, 580, 600]);
    expect(stats).toMatchObject({ count: 4, mean: 570, median: 570, min: 540, max: 600 });
    expect(stats!.sd).toBeCloseTo(25.82, 2); // √(2000 / 3)
    expect(summarize([555])).toMatchObject({ count: 1, mean: 555, sd: 0, median: 555 });
    expect(summarize([])).toBeNull();
  });

  it('説明の文', () => {
    expect(describeClockStats(summarize([540, 600]))).toBe(
      '平均 09:30:00 ± 42分26秒（中央値 09:30:00、いちばん早い 09:00:00、いちばん遅い 10:00:00、n＝2）',
    );
    expect(describeDurationStats(summarize([0.5, 1.5]))).toBe('平均 1分0秒 ± 42秒（いちばん短い 30秒、いちばん長い 1分30秒、n＝2）');
    expect(describeClockStats(null)).toBe('記録なし');
  });

  it('ミリ秒の集計（送ってから届くまで）は「0.84秒」の形', () => {
    expect(formatSeconds(840)).toBe('0.84秒');
    expect(describeMsStats(summarize([400, 600]))).toBe('平均 0.50秒 ± 0.14秒（中央値 0.50秒、いちばん短い 0.40秒、いちばん長い 0.60秒、n＝2）');
    expect(describeMsStats(null)).toBe('記録なし');
  });

  it('時台ごとの件数と、期間の指定', () => {
    expect(countByHour([545, 590, 665, 1085])).toEqual([
      { hour: 9, count: 2 },
      { hour: 11, count: 1 },
      { hour: 18, count: 1 },
    ]);
    expect(inRange('2026-12-02', null, null)).toBe(true);
    expect(inRange('2026-12-02', '2026-12-02', '2026-12-02')).toBe(true);
    expect(inRange('2026-12-01', '2026-12-02', null)).toBe(false);
    expect(inRange('2026-12-03', null, '2026-12-02')).toBe(false);
  });
});
