import { describe, expect, it } from 'vitest';

describe('テスト環境のタイムゾーン', () => {
  it('Asia/Tokyo に固定されている', () => {
    expect(new Date().getTimezoneOffset()).toBe(-540);
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('Asia/Tokyo');
  });

  it('jsdom 環境で実行されている', () => {
    expect(typeof document).toBe('object');
  });
});
