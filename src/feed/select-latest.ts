import type { FeedItem } from './types';

/** 既定の取得上限（4.3） */
export const MAX_ITEMS = 10;

/** 日時を持つ記事なら時刻（ms）、日時なし・Invalid Date なら null */
function timeOf(item: FeedItem): number | null {
  if (item.date === null) return null;
  const time = item.date.getTime();
  return Number.isNaN(time) ? null : time;
}

/**
 * 日時のある記事を新しい順（同時刻は order 昇順）、その後ろに日時のない記事を order 昇順で並べ、
 * 先頭 max 件を返す。入力は変更せず、要素は同一オブジェクトのまま新しい配列で返す。
 * Invalid Date は日時なしとして扱う。
 * max は小数なら切り捨て、負数・NaN は 0 件（[]）、Infinity は全件。
 */
export function selectLatest(items: readonly FeedItem[], max: number = MAX_ITEMS): FeedItem[] {
  const limit = Number.isNaN(max) ? 0 : Math.max(0, Math.floor(max));
  return [...items]
    .sort((a, b) => {
      const ta = timeOf(a);
      const tb = timeOf(b);
      if (ta !== null && tb !== null) {
        return tb - ta || a.order - b.order;
      }
      if (ta !== null) return -1;
      if (tb !== null) return 1;
      return a.order - b.order;
    })
    .slice(0, limit);
}
