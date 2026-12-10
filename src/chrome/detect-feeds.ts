import type { FeedLink } from '../feed/types';
import { extractFeedLinks } from './extract-feed-links';

export type DetectFeedsResult =
  { readonly kind: 'ok'; readonly feeds: readonly FeedLink[] } | { readonly kind: 'unavailable' };

function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

function toFeedLink(value: unknown): FeedLink | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const { url, title, format } = value as Record<string, unknown>;
  if (typeof url !== 'string' || !isHttpUrl(url)) {
    return null;
  }
  if (title !== null && typeof title !== 'string') {
    return null;
  }
  if (format !== 'rss' && format !== 'atom') {
    return null;
  }
  return { url, title, format };
}

/**
 * アクティブタブのメインフレームに extractFeedLinks を注入して、宣言されたフィードを得る。
 * 注入に失敗した場合（内部ページ、ストアなど）や結果が配列でない場合は unavailable。
 * 形の不正な要素は捨てる。例外は投げない。
 */
export async function detectFeeds(tabId: number): Promise<DetectFeedsResult> {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: extractFeedLinks,
    });
    const raw: unknown = results[0]?.result;
    if (!Array.isArray(raw)) {
      return { kind: 'unavailable' };
    }
    const feeds: FeedLink[] = [];
    for (const entry of raw as unknown[]) {
      const feed = toFeedLink(entry);
      if (feed !== null) {
        feeds.push(feed);
      }
    }
    return { kind: 'ok', feeds };
  } catch {
    return { kind: 'unavailable' };
  }
}
