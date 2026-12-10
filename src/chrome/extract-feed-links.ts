import type { FeedLink } from '../feed/types';

/**
 * タブのページに注入して、フィードの宣言（link 要素）を文書順に抽出する。
 * chrome.scripting.executeScript の func として関数のソースがシリアライズされるため、
 * import も外側の変数もヘルパーも参照してはならない（必要なものはすべて関数の内側に置く）。
 */
export function extractFeedLinks(): FeedLink[] {
  const feeds: FeedLink[] = [];
  try {
    const seen = new Set<string>();
    for (const link of Array.from(document.querySelectorAll('link'))) {
      const relTokens = (link.getAttribute('rel') ?? '').toLowerCase().split(/\s+/);
      if (!relTokens.includes('alternate')) {
        continue;
      }
      const mediaType = (link.getAttribute('type') ?? '').split(';')[0]?.trim().toLowerCase();
      let format: 'rss' | 'atom';
      if (mediaType === 'application/rss+xml') {
        format = 'rss';
      } else if (mediaType === 'application/atom+xml') {
        format = 'atom';
      } else {
        continue;
      }
      const href = (link.getAttribute('href') ?? '').trim();
      if (href === '') {
        continue;
      }
      let url: URL;
      try {
        url = new URL(href, document.baseURI);
      } catch {
        continue;
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        continue;
      }
      if (seen.has(url.href)) {
        continue;
      }
      seen.add(url.href);
      const title = (link.getAttribute('title') ?? '').trim();
      feeds.push({ url: url.href, title: title === '' ? null : title, format });
    }
  } catch {
    return [];
  }
  return feeds;
}
