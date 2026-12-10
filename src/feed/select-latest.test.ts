import { describe, expect, it } from 'vitest';
import { MAX_ITEMS, selectLatest } from './select-latest';
import type { FeedItem } from './types';

function item(order: number, date: string | null | Date, title = `t${order}`): FeedItem {
  return {
    title,
    url: `https://example.com/${order}`,
    date: date === null ? null : date instanceof Date ? date : new Date(date),
    order,
  };
}

function orders(items: readonly FeedItem[]): number[] {
  return items.map((i) => i.order);
}

describe('selectLatest: constants', () => {
  it('MAX_ITEMS is 10', () => {
    expect(MAX_ITEMS).toBe(10);
  });
});

describe('selectLatest: ordering', () => {
  it('returns [] for empty input', () => {
    expect(selectLatest([])).toEqual([]);
  });

  it('returns the single item', () => {
    const a = item(0, '2026-12-01T00:00:00Z');
    const result = selectLatest([a]);
    expect(result).toHaveLength(1);
    expect(result[0]).toBe(a);
  });

  it('sorts dated items newest first', () => {
    const a = item(0, '2026-12-01T00:00:00Z');
    const b = item(1, '2026-12-03T00:00:00Z');
    const c = item(2, '2026-12-02T00:00:00Z');
    expect(orders(selectLatest([a, b, c]))).toEqual([1, 2, 0]);
  });

  it('compares by instant across offsets', () => {
    // 2026-12-01T10:00+09:00 = 01:00Z; 2026-12-01T00:30Z is earlier than that
    const a = item(0, '2026-12-01T00:30:00Z');
    const b = item(1, '2026-12-01T10:00:00+09:00');
    expect(orders(selectLatest([a, b]))).toEqual([1, 0]);
  });

  it('breaks ties by order ascending, not by input position', () => {
    const t = '2026-12-01T00:00:00Z';
    const a = item(5, t);
    const b = item(2, new Date(t)); // distinct Date object, same instant
    const c = item(9, t);
    expect(orders(selectLatest([c, a, b]))).toEqual([2, 5, 9]);
  });

  it('works when order has gaps', () => {
    const a = item(3, null);
    const b = item(7, null);
    const c = item(1, '2026-12-01T00:00:00Z');
    expect(orders(selectLatest([b, a, c]))).toEqual([1, 3, 7]);
  });

  it('places undated items after dated ones, in order ascending', () => {
    const u2 = item(2, null);
    const d1 = item(1, '2020-01-01T00:00:00Z');
    const u0 = item(0, null);
    const d3 = item(3, '1970-01-01T00:00:00Z');
    const u4 = item(4, null);
    expect(orders(selectLatest([u2, d1, u4, u0, d3]))).toEqual([1, 3, 0, 2, 4]);
  });

  it('treats an item dated at epoch 0 as dated, not undated', () => {
    const u = item(0, null);
    const d = item(1, new Date(0));
    expect(orders(selectLatest([u, d]))).toEqual([1, 0]);
  });

  it('treats Invalid Date as undated', () => {
    const bad = item(0, new Date(NaN));
    const d = item(1, '2026-12-01T00:00:00Z');
    const u = item(2, null);
    const bad3 = item(3, new Date(NaN));
    expect(orders(selectLatest([bad3, u, bad, d]))).toEqual([1, 0, 2, 3]);
  });

  it('does not throw with only Invalid Dates', () => {
    const a = item(1, new Date(NaN));
    const b = item(0, new Date(NaN));
    expect(orders(selectLatest([a, b]))).toEqual([0, 1]);
  });
});

describe('selectLatest: limit', () => {
  function dated(n: number): FeedItem[] {
    return Array.from({ length: n }, (_, i) =>
      item(i, new Date(Date.UTC(2026, 0, 1) + i * 86_400_000)),
    );
  }

  it('returns exactly 10 for more than 10 items (the newest 10)', () => {
    const result = selectLatest(dated(15));
    expect(orders(result)).toEqual([14, 13, 12, 11, 10, 9, 8, 7, 6, 5]);
  });

  it('returns 10 for exactly 10 items', () => {
    expect(selectLatest(dated(10))).toHaveLength(10);
  });

  it('returns 11 -> 10 (off-by-one guard)', () => {
    expect(orders(selectLatest(dated(11)))).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
  });

  it('returns all items when fewer than 10', () => {
    expect(orders(selectLatest(dated(3)))).toEqual([2, 1, 0]);
  });

  it('keeps 9 dated + first undated out of 12 with 3 undated', () => {
    const items = [...dated(9), item(100, null), item(101, null), item(102, null)];
    expect(orders(selectLatest(items))).toEqual([8, 7, 6, 5, 4, 3, 2, 1, 0, 100]);
  });

  it('cuts undated items off when there are 11 dated items', () => {
    const items = [item(50, null), ...dated(11)];
    const result = selectLatest(items);
    expect(orders(result)).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
    expect(result.every((i) => i.date !== null)).toBe(true);
  });

  it('honors a custom max', () => {
    expect(orders(selectLatest(dated(5), 2))).toEqual([4, 3]);
    expect(orders(selectLatest(dated(15), 12))).toHaveLength(12);
  });

  it('max 0 returns []', () => {
    expect(selectLatest(dated(3), 0)).toEqual([]);
  });

  it('negative max is clamped to 0', () => {
    expect(selectLatest(dated(3), -5)).toEqual([]);
  });

  it('NaN max is treated as 0', () => {
    expect(selectLatest(dated(3), NaN)).toEqual([]);
  });

  it('non-integer max is floored', () => {
    expect(orders(selectLatest(dated(5), 2.7))).toEqual([4, 3]);
  });

  it('Infinity max returns everything', () => {
    expect(selectLatest(dated(25), Infinity)).toHaveLength(25);
  });
});

describe('selectLatest: purity', () => {
  it('does not mutate a frozen input, returns a new array with identical objects', () => {
    const a = Object.freeze(item(0, '2026-12-01T00:00:00Z'));
    const b = Object.freeze(item(1, '2026-12-03T00:00:00Z'));
    const c = Object.freeze(item(2, null));
    const input = Object.freeze([c, a, b]);
    const result = selectLatest(input);
    expect(result).not.toBe(input);
    expect(result[0]).toBe(b);
    expect(result[1]).toBe(a);
    expect(result[2]).toBe(c);
    expect(input[0]).toBe(c);
    expect(input[1]).toBe(a);
    expect(input[2]).toBe(b);
  });

  it('does not reorder a mutable input array', () => {
    const a = item(0, '2026-12-01T00:00:00Z');
    const b = item(1, '2026-12-03T00:00:00Z');
    const input = [a, b];
    selectLatest(input);
    expect(input[0]).toBe(a);
    expect(input[1]).toBe(b);
  });

  it('returns a new array even when nothing needs reordering or cutting', () => {
    const input = [item(0, '2026-12-03T00:00:00Z')];
    expect(selectLatest(input)).not.toBe(input);
  });
});

describe('selectLatest: large input with duplicate timestamps', () => {
  const items: FeedItem[] = Array.from({ length: 150 }, (_, i) => {
    const order = i * 2 + 1; // gaps
    if (i % 7 === 0) return item(order, null);
    return item(order, new Date(Date.UTC(2026, 5, 1) + (i % 5) * 3_600_000));
  });
  // deterministic shuffle: reverse the odd positions
  const shuffled = items.flatMap((_, i) => items[(i * 37) % items.length] ?? []);

  it('uses a full permutation as input', () => {
    expect(shuffled).toHaveLength(150);
  });

  it('matches an independent reference computation', () => {
    const dated = shuffled.filter((i) => i.date !== null);
    const undated = shuffled.filter((i) => i.date === null);
    const expected = [
      ...dated.toSorted((a, b) => {
        const ta = a.date?.getTime() ?? 0;
        const tb = b.date?.getTime() ?? 0;
        return ta === tb ? a.order - b.order : tb - ta;
      }),
      ...undated.toSorted((a, b) => a.order - b.order),
    ].slice(0, 10);
    const result = selectLatest(shuffled);
    expect(result).toHaveLength(10);
    result.forEach((r, i) => expect(r).toBe(expected[i]));
  });

  it('hard-coded expectations: newest slot (i%5==4) items, lowest orders first', () => {
    const result = selectLatest(shuffled);
    // newest timestamp = base + 4h, items with i%5==4 and i%7!=0; first by order are i=4,9,19,24,29,34,39,44,54,59
    expect(orders(result)).toEqual([9, 19, 39, 49, 59, 69, 79, 89, 109, 119]);
    expect(result.every((r) => r.date?.toISOString() === '2026-06-01T04:00:00.000Z')).toBe(true);
  });

  it('with no limit, undated come last in feed order', () => {
    const all = selectLatest(shuffled, Infinity);
    expect(all).toHaveLength(150);
    const tail = all.slice(all.length - 22);
    expect(tail.every((r) => r.date === null)).toBe(true);
    expect(orders(tail)).toEqual([
      1, 15, 29, 43, 57, 71, 85, 99, 113, 127, 141, 155, 169, 183, 197, 211, 225, 239, 253, 267,
      281, 295,
    ]);
  });
});
