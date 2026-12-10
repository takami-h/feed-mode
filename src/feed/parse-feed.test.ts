import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractRawFeedItems } from './parse-feed';
import type { RawFeedItem } from './parse-feed';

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
