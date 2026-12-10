import { describe, expect, it } from 'vitest';
import type { FeedItem, FeedLink, ParseFeedResult } from './types.ts';

describe('共有の型', () => {
  it('設計どおりの形で値を構築できる', () => {
    const link: FeedLink = { url: 'https://example.com/feed', title: null, format: 'rss' };
    const item: FeedItem = { title: 't', url: 'https://example.com/a', date: null, order: 0 };
    const ok: ParseFeedResult = { kind: 'ok', items: [item] };
    const invalid: ParseFeedResult = { kind: 'invalid' };
    expect([link.format, ok.kind, invalid.kind]).toEqual(['rss', 'ok', 'invalid']);
  });
});
