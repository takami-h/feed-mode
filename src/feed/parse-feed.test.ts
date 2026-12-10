import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractRawFeedItems, parseFeed } from './parse-feed';
import type { RawFeedItem } from './parse-feed';
import type { FeedItem } from './types';

function fixture(name: string): string {
  return readFileSync(join(process.cwd(), 'src/feed/__fixtures__', name), 'utf-8');
}

function extract(xml: string) {
  return extractRawFeedItems(xml, new DOMParser());
}

function okItems(xml: string): readonly RawFeedItem[] {
  const result = extract(xml);
  if (result.kind !== 'ok') throw new Error('expected ok');
  return result.items;
}

function iso(date: Date | null): string | null {
  return date === null ? null : date.toISOString();
}

const RSS2 = (body: string, ns = '') => `<rss version="2.0" ${ns}><channel>${body}</channel></rss>`;
const DC = 'xmlns:dc="http://purl.org/dc/elements/1.1/"';
const ATOM_NS = 'xmlns="http://www.w3.org/2005/Atom"';

describe('extractRawFeedItems: RSS 2.0', () => {
  const result = extract(fixture('rss2.xml'));

  it('detects the format and ignores items outside channel', () => {
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.format).toBe('rss2');
    expect(result.items.map((i) => i.title)).toEqual([
      'First & <b>post</b>',
      'Guid only',
      'Permalink guid',
      'No date',
    ]);
    expect(result.items.map((i) => i.order)).toEqual([0, 1, 2, 3]);
  });

  it('picks link, guid (non-false isPermaLink) and trims', () => {
    const items = okItems(fixture('rss2.xml'));
    expect(items.map((i) => i.link)).toEqual([
      'https://example.com/posts/1',
      null,
      'https://example.com/posts/3',
      'https://example.com/posts/4',
    ]);
  });

  it('prefers pubDate over dc:date and does not leak nested source dates', () => {
    const items = okItems(fixture('rss2.xml'));
    expect(iso(items[0]?.date ?? null)).toBe('2026-12-10T00:00:00.000Z');
    expect(iso(items[1]?.date ?? null)).toBe('2026-12-09T00:00:00.000Z');
    expect(iso(items[2]?.date ?? null)).toBe('2026-12-08T00:00:00.000Z');
    expect(items[3]?.date).toBeNull();
  });

  it('does not use nested source title for the item title', () => {
    expect(okItems(fixture('rss2.xml'))[0]?.title).not.toContain('Nested');
  });

  it('has null titleType and a baseChain without xml:base', () => {
    const item = okItems(fixture('rss2.xml'))[0];
    expect(item?.titleType).toBeNull();
    expect(item?.baseChain).toEqual([]);
  });

  it('treats isPermaLink case-insensitively and missing as permalink', () => {
    const items = okItems(
      RSS2(
        `<item><guid isPermaLink="FALSE">x</guid></item>
         <item><guid isPermaLink="true">https://e.com/t</guid></item>
         <item><link></link><guid>https://e.com/g</guid></item>`,
      ),
    );
    expect(items.map((i) => i.link)).toEqual([null, 'https://e.com/t', 'https://e.com/g']);
  });

  it('falls back to dc:date, then to none; empty title when missing', () => {
    const items = okItems(
      RSS2(
        `<item><dc:date>2026-12-08T00:00:00Z</dc:date></item><item><pubDate>junk</pubDate></item>`,
        DC,
      ),
    );
    expect(iso(items[0]?.date ?? null)).toBe('2026-12-08T00:00:00.000Z');
    expect(items[0]?.title).toBe('');
    expect(items[1]?.date).toBeNull();
  });

  it('records xml:base from root to item', () => {
    const items = okItems(
      `<rss version="2.0" xml:base="https://a.example/"><channel xml:base="x/"><item xml:base="y/"><link>z</link></item></channel></rss>`,
    );
    expect(items[0]?.baseChain).toEqual(['https://a.example/', 'x/', 'y/']);
  });

  it('returns an empty list for a feed with no items', () => {
    expect(extract(RSS2('<title>t</title>'))).toEqual({ kind: 'ok', format: 'rss2', items: [] });
  });
});

describe('extractRawFeedItems: RSS 1.0', () => {
  const items = okItems(fixture('rss1.xml'));

  it('takes only root-level items, not the channel', () => {
    const result = extract(fixture('rss1.xml'));
    expect(result.kind === 'ok' && result.format).toBe('rss1');
    expect(items.map((i) => i.title)).toEqual(['Item A', 'Item B', 'Item C']);
    expect(items.map((i) => i.order)).toEqual([0, 1, 2]);
  });

  it('uses link, else rdf:about, else null', () => {
    expect(items.map((i) => i.link)).toEqual([
      'https://example.com/a',
      'https://example.com/b',
      null,
    ]);
  });

  it('reads dc:date', () => {
    expect(iso(items[0]?.date ?? null)).toBe('2026-12-10T00:00:00.000Z');
    expect(items[1]?.date).not.toBeNull();
    expect(items[2]?.date).toBeNull();
  });
});

describe('extractRawFeedItems: Atom', () => {
  const items = okItems(fixture('atom.xml'));

  it('extracts entries and detects the format', () => {
    const result = extract(fixture('atom.xml'));
    expect(result.kind === 'ok' && result.format).toBe('atom');
    expect(items).toHaveLength(4);
    expect(items.map((i) => i.order)).toEqual([0, 1, 2, 3]);
  });

  it('chooses the alternate link over rel=self', () => {
    expect(items[0]?.link).toBe('https://example.com/entries/1');
  });

  it('chooses a rel-less link and never enclosure/replies', () => {
    expect(items[1]?.link).toBe('entries/2');
    expect(items[2]?.link).toBeNull();
  });

  it('prefers alternate over a rel-less link regardless of order', () => {
    const only = okItems(
      `<feed ${ATOM_NS}><entry><link href="plain"/><link rel="alternate" href="alt"/></entry></feed>`,
    );
    expect(only[0]?.link).toBe('alt');
  });

  it('prefers updated over published, and does not leak source/updated', () => {
    expect(iso(items[0]?.date ?? null)).toBe('2026-12-05T00:00:00.000Z');
  });

  it('falls back to published, or to published when updated is unparseable', () => {
    expect(iso(items[1]?.date ?? null)).toBe('2026-12-02T00:00:00.000Z');
    expect(iso(items[2]?.date ?? null)).toBe('2026-12-03T00:00:00.000Z');
    expect(items[3]?.date).toBeNull();
    const bad = okItems(
      `<feed ${ATOM_NS}><entry><updated>nope</updated><published>2026-12-02T00:00:00Z</published></entry></feed>`,
    );
    expect(iso(bad[0]?.date ?? null)).toBe('2026-12-02T00:00:00.000Z');
  });

  it('keeps raw title and its type, ignoring source/title', () => {
    expect(items[0]?.title).toBe('Both dates');
    expect(items[0]?.titleType).toBeNull();
    expect(items[1]?.title).toBe('<b>Bold</b> title');
    expect(items[1]?.titleType).toBe('html');
    expect(items[2]?.titleType).toBe('xhtml');
    expect(items[2]?.title).toBe('XH');
  });

  it('records xml:base chain including entry and link', () => {
    expect(items[0]?.baseChain).toEqual(['https://example.com/']);
    expect(items[2]?.baseChain).toEqual(['https://example.com/', 'sub/']);
    expect(items[3]?.baseChain).toEqual(['https://example.com/', 'https://other.example/dir/']);
  });
});

describe('extractRawFeedItems: namespaces by URI, not prefix', () => {
  it('handles non-standard prefixes for Atom', () => {
    const items = okItems(
      `<a:feed xmlns:a="http://www.w3.org/2005/Atom"><a:entry><a:title>T</a:title><a:link href="https://e.com/1"/><a:updated>2026-12-05T00:00:00Z</a:updated></a:entry></a:feed>`,
    );
    expect(items[0]?.title).toBe('T');
    expect(items[0]?.link).toBe('https://e.com/1');
    expect(iso(items[0]?.date ?? null)).toBe('2026-12-05T00:00:00.000Z');
  });

  it('handles non-standard prefix for Dublin Core and ignores wrong-namespace date', () => {
    const items = okItems(
      RSS2(
        `<item><x:date xmlns:x="http://purl.org/dc/elements/1.1/">2026-12-08T00:00:00Z</x:date></item>
         <item><date xmlns="http://example.com/other">2026-12-08T00:00:00Z</date></item>`,
      ),
    );
    expect(iso(items[0]?.date ?? null)).toBe('2026-12-08T00:00:00.000Z');
    expect(items[1]?.date).toBeNull();
  });

  it('does not treat RSS 2.0 elements in a namespace as RSS 2.0 items', () => {
    const items = okItems(
      `<rss version="2.0"><channel><item xmlns="http://example.com/x"><title>no</title></item></channel></rss>`,
    );
    expect(items).toEqual([]);
  });
});

describe('extractRawFeedItems: invalid input', () => {
  it.each([
    ['malformed XML', '<rss><channel><item></rss>'],
    ['empty string', ''],
    ['plain text', 'hello world'],
    ['html root', '<html><body><p>hi</p></body></html>'],
    ['svg root', '<svg xmlns="http://www.w3.org/2000/svg"/>'],
    ['unknown root', '<foo><item><title>x</title></item></foo>'],
    ['Atom 0.3 namespace', '<feed xmlns="http://purl.org/atom/ns#"><entry/></feed>'],
    ['Atom feed without namespace', '<feed><entry/></feed>'],
    ['rdf:RDF in wrong namespace', '<rdf:RDF xmlns:rdf="http://example.com/"/>'],
    ['rss in a namespace', '<rss xmlns="http://example.com/"/>'],
  ])('%s -> invalid', (_name, xml) => {
    expect(extract(xml)).toEqual({ kind: 'invalid' });
  });
});

describe('extractRawFeedItems: direct children only', () => {
  it('Atom: nested source before the direct elements does not win', () => {
    const items = okItems(
      `<feed ${ATOM_NS}><entry>
        <source><title>Nested</title><updated>2000-01-01T00:00:00Z</updated><link href="https://nested.example/"/></source>
        <title>Direct</title><updated>2026-12-05T00:00:00Z</updated><link href="https://direct.example/"/>
      </entry></feed>`,
    );
    expect(items[0]?.title).toBe('Direct');
    expect(iso(items[0]?.date ?? null)).toBe('2026-12-05T00:00:00.000Z');
    expect(items[0]?.link).toBe('https://direct.example/');
  });

  it('Atom: only nested title/updated/link yields nothing', () => {
    const items = okItems(
      `<feed ${ATOM_NS}><entry><source><title>Nested</title><updated>2000-01-01T00:00:00Z</updated><link href="https://nested.example/"/></source></entry></feed>`,
    );
    expect(items[0]?.title).toBe('');
    expect(items[0]?.date).toBeNull();
    expect(items[0]?.link).toBeNull();
  });

  it('Atom: an entry nested inside another element is not extracted', () => {
    const items = okItems(
      `<feed ${ATOM_NS}><wrapper><entry><title>Hidden</title></entry></wrapper><entry><title>Shown</title></entry></feed>`,
    );
    expect(items.map((i) => i.title)).toEqual(['Shown']);
  });

  it('RSS 2.0: nested source before the direct elements does not win', () => {
    const items = okItems(
      RSS2(
        `<item><source url="u"><title>Nested</title><link>https://nested.example/</link><pubDate>Mon, 01 Jan 2024 00:00:00 GMT</pubDate></source>
          <title>Direct</title><link>https://direct.example/</link><pubDate>Wed, 10 Dec 2026 09:00:00 +0900</pubDate></item>`,
      ),
    );
    expect(items[0]?.title).toBe('Direct');
    expect(items[0]?.link).toBe('https://direct.example/');
    expect(iso(items[0]?.date ?? null)).toBe('2026-12-10T00:00:00.000Z');
  });

  it('RSS 2.0: only nested title/link/guid/date yields nothing', () => {
    const items = okItems(
      RSS2(
        `<item><source><title>Nested</title><link>https://nested.example/</link><guid>https://nested.example/g</guid><pubDate>Mon, 01 Jan 2024 00:00:00 GMT</pubDate></source></item>`,
      ),
    );
    expect(items[0]?.title).toBe('');
    expect(items[0]?.link).toBeNull();
    expect(items[0]?.date).toBeNull();
  });

  it('RSS 2.0: an item nested in a wrapper inside channel is not extracted', () => {
    const items = okItems(
      RSS2(
        `<wrapper><item><title>Hidden</title></item></wrapper><item><title>Shown</title></item>`,
      ),
    );
    expect(items.map((i) => i.title)).toEqual(['Shown']);
  });

  it('RSS 1.0: nested elements and nested items are ignored', () => {
    const items = okItems(
      `<rdf:RDF xmlns:rdf="${'http://www.w3.org/1999/02/22-rdf-syntax-ns#'}" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
        <wrapper><item><title>Hidden</title></item></wrapper>
        <item rdf:about="https://direct.example/"><extra><title>Nested</title><link>https://nested.example/</link><dc:date>2000-01-01T00:00:00Z</dc:date></extra>
          <title>Direct</title><dc:date>2026-12-05T00:00:00Z</dc:date></item>
        <item><extra><title>Nested</title><link>https://nested.example/</link><dc:date>2000-01-01T00:00:00Z</dc:date></extra></item>
      </rdf:RDF>`,
    );
    expect(items).toHaveLength(2);
    expect(items[0]?.title).toBe('Direct');
    expect(items[0]?.link).toBe('https://direct.example/');
    expect(iso(items[0]?.date ?? null)).toBe('2026-12-05T00:00:00.000Z');
    expect(items[1]?.title).toBe('');
    expect(items[1]?.link).toBeNull();
    expect(items[1]?.date).toBeNull();
  });
});

const FEED_URL = 'https://feed.example/blog/feed.xml';

function parse(xml: string, feedUrl = FEED_URL) {
  return parseFeed(xml, feedUrl, new DOMParser());
}

function parsedItems(xml: string, feedUrl = FEED_URL): readonly FeedItem[] {
  const result = parse(xml, feedUrl);
  if (result.kind !== 'ok') throw new Error('expected ok');
  return result.items;
}

/** URLs of the kept items of an RSS 2.0 feed whose items only have a link. */
function rssUrls(links: readonly string[], opts: { feedUrl?: string; ns?: string } = {}) {
  const body = links.map((l) => `<item><title>t</title><link>${l}</link></item>`).join('');
  return parsedItems(RSS2(body, opts.ns), opts.feedUrl ?? FEED_URL).map((i) => i.url);
}

const ATOM = (entries: string, attrs = '') => `<feed ${ATOM_NS} ${attrs}>${entries}</feed>`;
const ENTRY = (inner: string, attrs = '') => `<entry ${attrs}><title>t</title>${inner}</entry>`;

function atomUrls(xml: string, feedUrl = FEED_URL): string[] {
  return parsedItems(xml, feedUrl).map((i) => i.url);
}

function assertPostconditions(items: readonly FeedItem[]) {
  for (const item of items) {
    const url = new URL(item.url);
    expect(['http:', 'https:']).toContain(url.protocol);
    expect(item.url).toBe(url.href);
    expect(item.title).not.toBe('');
    expect(item.date === null || item.date instanceof Date).toBe(true);
  }
}

describe('parseFeed: fixtures', () => {
  it('normalizes the RSS 2.0 fixture, dropping items without an http(s) link', () => {
    const items = parsedItems(fixture('rss2.xml'));
    expect(items.map((i) => [i.order, i.title, i.url])).toEqual([
      [0, 'First & <b>post</b>', 'https://example.com/posts/1'],
      [2, 'Permalink guid', 'https://example.com/posts/3'],
      [3, 'No date', 'https://example.com/posts/4'],
    ]);
    expect(iso(items[0]?.date ?? null)).toBe('2026-12-10T00:00:00.000Z');
    expect(items[2]?.date).toBeNull();
    assertPostconditions(items);
  });

  it('normalizes the RSS 1.0 fixture', () => {
    const items = parsedItems(fixture('rss1.xml'));
    expect(items.map((i) => [i.order, i.title, i.url])).toEqual([
      [0, 'Item A', 'https://example.com/a'],
      [1, 'Item B', 'https://example.com/b'],
    ]);
    assertPostconditions(items);
  });

  it('normalizes the Atom fixture: xml:base, link xml:base, html title', () => {
    const items = parsedItems(fixture('atom.xml'));
    expect(items.map((i) => [i.order, i.title, i.url])).toEqual([
      [0, 'Both dates', 'https://example.com/entries/1'],
      [1, 'Bold title', 'https://example.com/entries/2'],
      [3, 'Base on link', 'https://other.example/dir/3'],
    ]);
    assertPostconditions(items);
  });

  it('returns invalid exactly when the raw extraction does', () => {
    expect(parse('<rss><channel>')).toEqual({ kind: 'invalid' });
    expect(parse('<html><body/></html>')).toEqual({ kind: 'invalid' });
    expect(parse(RSS2(''))).toEqual({ kind: 'ok', items: [] });
  });

  it('keeps document order and does not sort or truncate', () => {
    const body = ['c', 'a', 'b']
      .map((n) => `<item><title>${n}</title><link>/${n}</link></item>`)
      .join('');
    const items = parsedItems(RSS2(body));
    expect(items.map((i) => [i.order, i.title])).toEqual([
      [0, 'c'],
      [1, 'a'],
      [2, 'b'],
    ]);
  });

  it('keeps the original order values when items are excluded', () => {
    const body = ['/a', 'javascript:x', '/c']
      .map((l) => `<item><title>t</title><link>${l}</link></item>`)
      .join('');
    expect(parsedItems(RSS2(body)).map((i) => [i.order, i.url])).toEqual([
      [0, 'https://feed.example/a'],
      [2, 'https://feed.example/c'],
    ]);
  });
});

describe('parseFeed: resolving against the feed URL', () => {
  it('resolves relative forms and keeps absolute links', () => {
    expect(
      rssUrls([
        '/path',
        'path',
        '../x',
        '?q=1',
        '//cdn.example/p',
        '#frag',
        'http://abs.example/a',
        'https://Abs.Example',
      ]),
    ).toEqual([
      'https://feed.example/path',
      'https://feed.example/blog/path',
      'https://feed.example/x',
      'https://feed.example/blog/feed.xml?q=1',
      'https://cdn.example/p',
      'https://feed.example/blog/feed.xml#frag',
      'http://abs.example/a',
      'https://abs.example/',
    ]);
  });

  it('gives a protocol-relative link the scheme of the feed URL', () => {
    expect(rssUrls(['//cdn.example/p'], { feedUrl: 'http://feed.example/f' })).toEqual([
      'http://cdn.example/p',
    ]);
  });

  it('trims whitespace around the link', () => {
    expect(rssUrls(['  \n /p \t '])).toEqual(['https://feed.example/p']);
  });

  it('excludes relative links when the feed URL is unusable but keeps absolute ones', () => {
    expect(rssUrls(['/p', 'https://ok.example/a'], { feedUrl: 'not a url' })).toEqual([
      'https://ok.example/a',
    ]);
    expect(rssUrls(['/p', 'https://ok.example/a'], { feedUrl: '' })).toEqual([
      'https://ok.example/a',
    ]);
  });

  it('excludes relative links when the feed URL is not http(s)', () => {
    expect(rssUrls(['/p', 'https://ok.example/a'], { feedUrl: 'ftp://feed.example/f' })).toEqual([
      'https://ok.example/a',
    ]);
  });

  it('does not throw on a hostile feed URL', () => {
    expect(() => parse(RSS2('<item><link>/p</link></item>'), 'http://[')).not.toThrow();
  });
});

describe('parseFeed: xml:base', () => {
  it('resolves against xml:base on the root (Atom feed)', () => {
    expect(atomUrls(ATOM(ENTRY('<link href="p"/>'), 'xml:base="https://root.example/d/"'))).toEqual(
      ['https://root.example/d/p'],
    );
  });

  it('resolves against xml:base on the RSS root element', () => {
    const xml = `<rss version="2.0" xml:base="https://root.example/d/"><channel><item><title>t</title><link>p</link></item></channel></rss>`;
    expect(parsedItems(xml).map((i) => i.url)).toEqual(['https://root.example/d/p']);
  });

  it('resolves against xml:base on the channel', () => {
    const xml = `<rss version="2.0"><channel xml:base="https://chan.example/c/"><item><title>t</title><link>p</link></item></channel></rss>`;
    expect(parsedItems(xml).map((i) => i.url)).toEqual(['https://chan.example/c/p']);
  });

  it('resolves against xml:base on the entry', () => {
    expect(atomUrls(ATOM(ENTRY('<link href="p"/>', 'xml:base="https://e.example/x/"')))).toEqual([
      'https://e.example/x/p',
    ]);
  });

  it('resolves against xml:base on the Atom link itself', () => {
    expect(atomUrls(ATOM(ENTRY('<link href="p" xml:base="https://l.example/y/"/>')))).toEqual([
      'https://l.example/y/p',
    ]);
  });

  it('chains relative xml:base values from the root down, in order', () => {
    const xml = ATOM(ENTRY('<link href="p" xml:base="d/"/>', 'xml:base="c/"'), 'xml:base="b/"');
    expect(atomUrls(xml)).toEqual(['https://feed.example/blog/b/c/d/p']);
  });

  it('lets an absolute xml:base override the ones above it', () => {
    const xml = ATOM(
      ENTRY('<link href="p"/>', 'xml:base="https://mid.example/m/"'),
      'xml:base="https://top.example/t/"',
    );
    expect(atomUrls(xml)).toEqual(['https://mid.example/m/p']);
  });

  it('applies a relative xml:base on a descendant to the absolute one above it', () => {
    const xml = ATOM(
      ENTRY('<link href="p"/>', 'xml:base="sub/"'),
      'xml:base="https://top.example/t/"',
    );
    expect(atomUrls(xml)).toEqual(['https://top.example/t/sub/p']);
  });

  it('ignores empty or whitespace-only xml:base values', () => {
    const xml = ATOM(ENTRY('<link href="p"/>', 'xml:base="   "'), 'xml:base=""');
    expect(atomUrls(xml)).toEqual(['https://feed.example/blog/p']);
  });

  it('trims xml:base values', () => {
    const xml = ATOM(ENTRY('<link href="p"/>'), 'xml:base="  https://t.example/d/  "');
    expect(atomUrls(xml)).toEqual(['https://t.example/d/p']);
  });

  it('ignores an unresolvable xml:base and keeps the previous base', () => {
    const xml = ATOM(
      ENTRY('<link href="p"/>', 'xml:base="http://["'),
      'xml:base="https://t.example/d/"',
    );
    expect(atomUrls(xml)).toEqual(['https://t.example/d/p']);
  });

  it('excludes the item when xml:base itself is not http(s)', () => {
    expect(atomUrls(ATOM(ENTRY('<link href="p"/>'), 'xml:base="ftp://x.example/"'))).toEqual([]);
    expect(atomUrls(ATOM(ENTRY('<link href="p"/>'), 'xml:base="javascript:void(0)//"'))).toEqual(
      [],
    );
  });

  it('still lets an absolute http(s) link win over a non-http xml:base', () => {
    const xml = ATOM(ENTRY('<link href="https://a.example/p"/>'), 'xml:base="ftp://x.example/"');
    expect(atomUrls(xml)).toEqual(['https://a.example/p']);
  });
});

describe('parseFeed: excluding unsuitable links', () => {
  it('drops non-http(s) schemes', () => {
    expect(
      rssUrls([
        'javascript:alert(1)',
        'JavaScript:alert(1)',
        'data:text/html,hi',
        'mailto:a@example.com',
        'ftp://x.example/f',
        'file:///etc/passwd',
        'blob:https://x.example/uuid',
        'about:blank',
        'vbscript:msgbox(1)',
        'https://ok.example/',
      ]),
    ).toEqual(['https://ok.example/']);
  });

  it('drops obfuscated javascript: links', () => {
    expect(rssUrls(['  java\tscript:alert(1)', 'java&#10;script:alert(1)'])).toEqual([]);
  });

  it('drops unparseable links', () => {
    expect(rssUrls(['http://', 'http://[', 'https://'])).toEqual([]);
  });

  it('drops items with no link at all', () => {
    expect(parsedItems(RSS2('<item><title>t</title></item>'))).toEqual([]);
    expect(atomUrls(ATOM(ENTRY('<link rel="enclosure" href="https://x.example/a.mp3"/>')))).toEqual(
      [],
    );
  });

  it('returns ok with no items when everything is excluded', () => {
    expect(parse(RSS2('<item><title>t</title><link>javascript:x</link></item>'))).toEqual({
      kind: 'ok',
      items: [],
    });
  });
});

describe('parseFeed: titles', () => {
  const titles = (xml: string) => parsedItems(xml).map((i) => i.title);
  const rssTitle = (inner: string) =>
    `<item><title>${inner}</title><link>https://a.example/p</link></item>`;
  const atomEntry = (title: string) => `<entry>${title}<link href="https://a.example/p"/></entry>`;

  it('collapses runs of whitespace and trims', () => {
    expect(titles(RSS2(rssTitle('  Hello \n\t  big\r\n world  ')))).toEqual(['Hello big world']);
  });

  it('treats NBSP and ideographic space as whitespace', () => {
    expect(titles(RSS2(rssTitle(' A  B　C ')))).toEqual(['A B C']);
  });

  it('falls back to the URL for an empty or blank title', () => {
    const body = [
      '<item><link>/a</link></item>',
      '<item><title></title><link>/b</link></item>',
      '<item><title> \n\t </title><link>/c</link></item>',
    ].join('');
    expect(parsedItems(RSS2(body)).map((i) => [i.title, i.url])).toEqual([
      ['https://feed.example/a', 'https://feed.example/a'],
      ['https://feed.example/b', 'https://feed.example/b'],
      ['https://feed.example/c', 'https://feed.example/c'],
    ]);
  });

  it('uses the resolved absolute URL when the Atom title is empty', () => {
    const xml = ATOM(
      `<entry><title type="html">  </title><link href="p"/></entry>`,
      'xml:base="https://t.example/d/"',
    );
    expect(titles(xml)).toEqual(['https://t.example/d/p']);
  });

  it('keeps markup in RSS titles as literal text (4.14)', () => {
    expect(titles(RSS2(rssTitle('&lt;b&gt;x&lt;/b&gt; &amp;amp; y')))).toEqual([
      '<b>x</b> &amp; y',
    ]);
    expect(titles(RSS2(rssTitle('<![CDATA[<b>x</b>]]>')))).toEqual(['<b>x</b>']);
  });

  it('keeps markup in Atom text and untyped titles as literal text', () => {
    expect(titles(ATOM(atomEntry('<title type="text">&lt;i&gt;x&lt;/i&gt;</title>')))).toEqual([
      '<i>x</i>',
    ]);
    expect(titles(ATOM(atomEntry('<title>&lt;i&gt;x&lt;/i&gt;</title>')))).toEqual(['<i>x</i>']);
  });

  it('extracts only the text of an Atom html title', () => {
    expect(
      titles(ATOM(atomEntry('<title type="html">&lt;b&gt;Bold&lt;/b&gt;  title</title>'))),
    ).toEqual(['Bold title']);
  });

  it('drops script and style contents from an html title', () => {
    const t = (v: string) => titles(ATOM(atomEntry(`<title type="html">${v}</title>`)));
    expect(t('&lt;script&gt;alert(1)&lt;/script&gt;Hello')).toEqual(['Hello']);
    expect(t('Hi &lt;style&gt;p{color:red}&lt;/style&gt;there')).toEqual(['Hi there']);
    expect(t('&lt;script&gt;alert(1)&lt;/script&gt;')).toEqual(['https://a.example/p']);
  });

  it('decodes entities once for XML and once for HTML', () => {
    expect(
      titles(
        ATOM(
          atomEntry(
            '<title type="html">Tom &amp;amp; Jerry &lt;b&gt;x&lt;/b&gt; &amp;lt;3 &amp;copy;</title>',
          ),
        ),
      ),
    ).toEqual(['Tom & Jerry x <3 ©']);
  });

  it('does not run or load anything while parsing an html title', () => {
    const g = globalThis as unknown as { __pwned?: number };
    g.__pwned = 0;
    const payload =
      '&lt;img src=x onerror=&quot;globalThis.__pwned=1&quot;&gt;' +
      '&lt;script&gt;globalThis.__pwned=2&lt;/script&gt;' +
      '&lt;svg onload=&quot;globalThis.__pwned=3&quot;&gt;&lt;/svg&gt;text';
    expect(titles(ATOM(atomEntry(`<title type="html">${payload}</title>`)))).toEqual(['text']);
    expect(g.__pwned).toBe(0);
    delete g.__pwned;
  });

  it('uses the child text of an xhtml title without HTML parsing', () => {
    const xml = ATOM(
      atomEntry(
        '<title type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml">X <b>H</b>\n  &amp;lt;i&amp;gt;</div></title>',
      ),
    );
    expect(titles(xml)).toEqual(['X H &lt;i&gt;']);
  });

  it('applies whitespace normalization to xhtml titles', () => {
    const xml = ATOM(
      atomEntry(
        '<title type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"> a \n b </div></title>',
      ),
    );
    expect(titles(xml)).toEqual(['a b']);
  });
});
