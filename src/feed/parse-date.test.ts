import { describe, expect, it } from 'vitest';
import { parseFeedDate } from './parse-date';

function iso(value: string | null | undefined): string | null {
  const date = parseFeedDate(value);
  return date === null ? null : date.toISOString();
}

describe('parseFeedDate: RFC 822 / RFC 2822', () => {
  it.each([
    ['Wed, 10 Dec 2026 09:00:00 +0900', '2026-12-10T00:00:00.000Z'],
    ['Wed, 10 Dec 2026 09:00:00 -0500', '2026-12-10T14:00:00.000Z'],
    ['Wed, 10 Dec 2026 09:00:00 GMT', '2026-12-10T09:00:00.000Z'],
    ['Wed, 10 Dec 2026 09:00:00 UT', '2026-12-10T09:00:00.000Z'],
    ['Wed, 10 Dec 2026 09:00:00 EST', '2026-12-10T14:00:00.000Z'],
    ['Wed, 10 Dec 2026 09:00:00 PST', '2026-12-10T17:00:00.000Z'],
    ['10 Dec 2026 09:00:00 GMT', '2026-12-10T09:00:00.000Z'],
    ['Wed, 10 Dec 2026 09:00 GMT', '2026-12-10T09:00:00.000Z'],
    ['Wed, 10 Dec 26 09:00:00 GMT', '2026-12-10T09:00:00.000Z'],
  ])('%s -> %s', (input, expected) => {
    expect(iso(input)).toBe(expected);
  });

  it('tolerates surrounding whitespace', () => {
    expect(iso('  Wed, 10 Dec 2026 09:00:00 GMT \n')).toBe('2026-12-10T09:00:00.000Z');
  });
});

describe('parseFeedDate: RFC 3339 / ISO 8601', () => {
  it.each([
    ['2026-12-10T09:00:00+09:00', '2026-12-10T00:00:00.000Z'],
    ['2026-12-10T09:00:00Z', '2026-12-10T09:00:00.000Z'],
    ['2026-12-10T09:00:00z', '2026-12-10T09:00:00.000Z'],
    ['2026-12-10T09:00:00.123Z', '2026-12-10T09:00:00.123Z'],
    ['2026-12-10T09:00:00.5+09:00', '2026-12-10T00:00:00.500Z'],
    ['2026-12-10T09:00:00-05:00', '2026-12-10T14:00:00.000Z'],
  ])('%s -> %s', (input, expected) => {
    expect(iso(input)).toBe(expected);
  });
});

describe('parseFeedDate: W3CDTF', () => {
  it.each([
    // Date-only forms are UTC midnight (ECMAScript date-time string format).
    ['2026-12-10', '2026-12-10T00:00:00.000Z'],
    ['2026-12', '2026-12-01T00:00:00.000Z'],
    ['2026', '2026-01-01T00:00:00.000Z'],
    ['2026-12-10T09:00+09:00', '2026-12-10T00:00:00.000Z'],
    ['2026-12-10T09:00Z', '2026-12-10T09:00:00.000Z'],
  ])('%s -> %s', (input, expected) => {
    expect(iso(input)).toBe(expected);
  });
});

describe('parseFeedDate: named zone fallback', () => {
  it.each([
    ['JST', '2026-12-10T00:00:00.000Z'],
    ['KST', '2026-12-10T00:00:00.000Z'],
    ['CET', '2026-12-10T08:00:00.000Z'],
    ['CEST', '2026-12-10T07:00:00.000Z'],
    ['BST', '2026-12-10T08:00:00.000Z'],
    ['IST', '2026-12-10T03:30:00.000Z'],
    ['AEST', '2026-12-09T23:00:00.000Z'],
    ['AEDT', '2026-12-09T22:00:00.000Z'],
  ])('Wed, 10 Dec 2026 09:00:00 %s', (zone, expected) => {
    expect(iso(`Wed, 10 Dec 2026 09:00:00 ${zone}`)).toBe(expected);
  });

  it('is case-insensitive and ignores trailing whitespace', () => {
    expect(iso('Wed, 10 Dec 2026 09:00:00 jst  ')).toBe('2026-12-10T00:00:00.000Z');
  });

  it('does not touch month or day names that resemble zones', () => {
    // "Wed" / "Dec" are not zones; "Sat" / "Mon" etc. must stay intact.
    expect(iso('Sat, 12 Dec 2026 09:00:00 GMT')).toBe('2026-12-12T09:00:00.000Z');
  });
});

describe('parseFeedDate: zone-less strings', () => {
  it('interprets them as local time (TZ is Asia/Tokyo in tests)', () => {
    expect(iso('Wed, 10 Dec 2026 09:00:00')).toBe('2026-12-10T00:00:00.000Z');
    expect(iso('2026-12-10T09:00:00')).toBe('2026-12-10T00:00:00.000Z');
  });
});

describe('parseFeedDate: invalid input', () => {
  it.each([
    [''],
    ['   '],
    [null],
    [undefined],
    ['not a date'],
    ['2026-13-45'],
    ['Wed, 32 Dec 2026 09:00:00 GMT'],
    ['2026年12月10日'],
    // Strings that V8's legacy parser accepts but are not dates.
    ['hello 12'],
    ['foo 2020'],
    ['abc 1'],
    ['12'],
    ['1'],
    ['Dec 10'],
    ['2026-12-10 foo'],
  ])('%j -> null', (input) => {
    expect(parseFeedDate(input)).toBeNull();
  });

  it('never returns an Invalid Date', () => {
    for (const input of ['x', '2026-13-45', 'Wed, 10 Dec 2026 09:00:00 XYZ']) {
      const date = parseFeedDate(input);
      expect(date === null || !Number.isNaN(date.getTime())).toBe(true);
    }
  });
});
