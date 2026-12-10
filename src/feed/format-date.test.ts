import { describe, expect, it } from 'vitest';
import { formatDateTime } from './format-date';

describe('formatDateTime（ローカルタイムゾーンの YYYY-MM-DD HH:mm）', () => {
  it('テスト環境が Asia/Tokyo（UTC+9）である（ガード）', () => {
    expect(new Date(0).getHours()).toBe(9);
  });

  it('UTC の日時を日本時間に変換して書式化する', () => {
    expect(formatDateTime(new Date('2024-03-05T14:07:00Z'))).toBe('2024-03-05 23:07');
  });

  it('UTC ではなくローカル時刻を使う（日付も繰り上がる）', () => {
    expect(formatDateTime(new Date('2024-03-05T15:30:00Z'))).toBe('2024-03-06 00:30');
  });

  it('オフセット付きの日時を同じ瞬間のローカル時刻で書式化する', () => {
    expect(formatDateTime(new Date('2024-03-05T00:00:00+09:00'))).toBe('2024-03-05 00:00');
    expect(formatDateTime(new Date('2024-03-05T00:00:00-05:00'))).toBe('2024-03-05 14:00');
  });

  it('年をまたぐ（2024-12-31T15:00:00Z は翌年の 0 時）', () => {
    expect(formatDateTime(new Date('2024-12-31T15:00:00Z'))).toBe('2025-01-01 00:00');
  });

  it('月・日・時・分を 0 埋めする', () => {
    expect(formatDateTime(new Date('2024-01-02T00:03:00Z'))).toBe('2024-01-02 09:03');
    expect(formatDateTime(new Date('2024-09-09T15:09:00Z'))).toBe('2024-09-10 00:09');
  });

  it('24 時間表記で、12 時と 23 時を正しく出す', () => {
    expect(formatDateTime(new Date('2024-06-15T03:00:00Z'))).toBe('2024-06-15 12:00');
    expect(formatDateTime(new Date('2024-06-15T14:59:00Z'))).toBe('2024-06-15 23:59');
  });

  it('秒とミリ秒は含めず、丸めずに切り捨てる', () => {
    expect(formatDateTime(new Date('2024-03-05T14:07:59.999Z'))).toBe('2024-03-05 23:07');
    expect(formatDateTime(new Date('2024-03-05T14:07:30Z'))).toBe('2024-03-05 23:07');
  });

  it('タイムゾーンの接尾辞や区切りの T を含まない', () => {
    expect(formatDateTime(new Date('2024-03-05T14:07:00Z'))).toMatch(
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/,
    );
  });

  it('うるう日を扱える', () => {
    expect(formatDateTime(new Date('2024-02-29T10:00:00Z'))).toBe('2024-02-29 19:00');
  });

  it('エポックと 1970 年より前の時刻を扱える', () => {
    expect(formatDateTime(new Date(0))).toBe('1970-01-01 09:00');
    expect(formatDateTime(new Date('1969-12-31T14:59:00Z'))).toBe('1969-12-31 23:59');
  });

  it('年は 4 桁に 0 埋めし、5 桁以上の年もそのまま出す', () => {
    const early = new Date('2000-01-01T00:00:00Z');
    early.setFullYear(999);
    expect(formatDateTime(early)).toBe('0999-01-01 09:00');
    expect(formatDateTime(new Date('+010000-01-01T00:00:00Z'))).toBe('10000-01-01 09:00');
  });

  it('扱える最大の日時でも例外を投げない', () => {
    expect(formatDateTime(new Date(8.64e15))).toBe('275760-09-13 09:00');
  });

  it('Invalid Date は空文字列を返す（例外を投げない）', () => {
    expect(formatDateTime(new Date(Number.NaN))).toBe('');
  });

  it('ロケールに依存しない（toLocale 系が使われても結果が変わらない）', () => {
    const original = Date.prototype.toLocaleString;
    const originalDate = Date.prototype.toLocaleDateString;
    const originalTime = Date.prototype.toLocaleTimeString;
    const poison = (): string => 'LOCALE-DEPENDENT';
    Date.prototype.toLocaleString = poison;
    Date.prototype.toLocaleDateString = poison;
    Date.prototype.toLocaleTimeString = poison;
    try {
      expect(formatDateTime(new Date('2024-03-05T14:07:00Z'))).toBe('2024-03-05 23:07');
    } finally {
      Date.prototype.toLocaleString = original;
      Date.prototype.toLocaleDateString = originalDate;
      Date.prototype.toLocaleTimeString = originalTime;
    }
  });
});
