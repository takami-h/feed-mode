import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractFeedLinks } from './extract-feed-links';

const BASE = 'https://example.com/dir/page.html';

/** 指定の HTML から、基準 URL 付きの文書を作って global の document に差し替えて実行する */
function run(html: string, url = BASE): ReturnType<typeof extractFeedLinks> {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  // jsdom の DOMParser 文書の baseURI は親ウィンドウのものになるため、base 要素で基準 URL を固定する
  if (doc.querySelector('base') === null) {
    const base = doc.createElement('base');
    base.setAttribute('href', url);
    doc.head.prepend(base);
  }
  vi.stubGlobal('document', doc);
  return extractFeedLinks();
}

function head(inner: string, body = ''): string {
  return `<!doctype html><html><head>${inner}</head><body>${body}</body></html>`;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('extractFeedLinks: type filter', () => {
  it('accepts rss and atom, with the matching format', () => {
    const result = run(
      head(
        `<link rel="alternate" type="application/rss+xml" href="/a.xml">
         <link rel="alternate" type="application/atom+xml" href="/b.xml">`,
      ),
    );
    expect(result).toEqual([
      { url: 'https://example.com/a.xml', title: null, format: 'rss' },
      { url: 'https://example.com/b.xml', title: null, format: 'atom' },
    ]);
  });

  it('ignores other types (html, json feed, application/xml, missing, empty)', () => {
    const result = run(
      head(
        `<link rel="alternate" type="text/html" href="/h">
         <link rel="alternate" type="application/feed+json" href="/j">
         <link rel="alternate" type="application/json" href="/j2">
         <link rel="alternate" type="application/xml" href="/x">
         <link rel="alternate" type="application/rss" href="/r">
         <link rel="alternate" href="/none">
         <link rel="alternate" type="" href="/empty">`,
      ),
    );
    expect(result).toEqual([]);
  });

  it('ignores case, whitespace and parameters in type', () => {
    const result = run(
      head(
        `<link rel="alternate" type=" Application/RSS+XML; charset=utf-8 " href="/a">
         <link rel="alternate" type="APPLICATION/ATOM+XML;charset=UTF-8" href="/b">`,
      ),
    );
    expect(result.map((f) => [f.url, f.format])).toEqual([
      ['https://example.com/a', 'rss'],
      ['https://example.com/b', 'atom'],
    ]);
  });
});

describe('extractFeedLinks: rel tokens', () => {
  it('matches the alternate token case-insensitively among several tokens', () => {
    const result = run(
      head(
        `<link rel="ALTERNATE" type="application/rss+xml" href="/a">
         <link rel="  home   Alternate  " type="application/rss+xml" href="/b">
         <link rel="alternate\tstylesheet" type="application/rss+xml" href="/c">`,
      ),
    );
    expect(result.map((f) => f.url)).toEqual([
      'https://example.com/a',
      'https://example.com/b',
      'https://example.com/c',
    ]);
  });

  it('does not match a token that merely contains alternate', () => {
    const result = run(
      head(
        `<link rel="notalternate" type="application/rss+xml" href="/a">
         <link rel="alternate-feed" type="application/rss+xml" href="/b">
         <link rel="alternates" type="application/rss+xml" href="/c">`,
      ),
    );
    expect(result).toEqual([]);
  });

  it('ignores links with other or missing rel', () => {
    const result = run(
      head(
        `<link rel="stylesheet" type="application/rss+xml" href="/a">
         <link type="application/rss+xml" href="/b">
         <link rel="" type="application/rss+xml" href="/c">`,
      ),
    );
    expect(result).toEqual([]);
  });
});

describe('extractFeedLinks: URL resolution', () => {
  const rss = (href: string): string =>
    `<link rel="alternate" type="application/rss+xml" href="${href}">`;

  it('resolves relative, root-relative, protocol-relative and absolute hrefs against the document', () => {
    const result = run(
      head(
        [
          rss('feed.xml'),
          rss('../up.xml'),
          rss('/root.xml'),
          rss('//cdn.example.org/p.xml'),
          rss('http://other.example/abs.xml'),
        ].join(''),
      ),
    );
    expect(result.map((f) => f.url)).toEqual([
      'https://example.com/dir/feed.xml',
      'https://example.com/up.xml',
      'https://example.com/root.xml',
      'https://cdn.example.org/p.xml',
      'http://other.example/abs.xml',
    ]);
  });

  it('honors an absolute base element', () => {
    const result = run(
      head(`<base href="https://base.example/x/y/">${rss('feed.xml')}${rss('/r.xml')}`),
    );
    expect(result.map((f) => f.url)).toEqual([
      'https://base.example/x/y/feed.xml',
      'https://base.example/r.xml',
    ]);
  });

  it('honors a relative base element resolved against the document URL', () => {
    // DOMParser の文書の URL は jsdom のウィンドウの URL（location.href）になる。base は注入しない
    const doc = new DOMParser().parseFromString(
      head(`<base href="/other/">${rss('feed.xml')}`),
      'text/html',
    );
    vi.stubGlobal('document', doc);
    expect(extractFeedLinks().map((f) => f.url)).toEqual([
      new URL('/other/feed.xml', window.location.href).href,
    ]);
  });

  it('resolves against the document URL when there is no base element', () => {
    const result = run(head(rss('f.xml')), 'https://example.com/a/b/c.html');
    expect(result.map((f) => f.url)).toEqual(['https://example.com/a/b/f.xml']);
  });

  it('keeps only http and https', () => {
    const result = run(
      head(
        [
          rss('javascript:alert(1)'),
          rss('data:application/rss+xml,<rss/>'),
          rss('mailto:a@example.com'),
          rss('ftp://example.com/feed.xml'),
          rss('file:///tmp/feed.xml'),
          rss('blob:https://example.com/uuid'),
          rss('/ok.xml'),
        ].join(''),
      ),
    );
    expect(result.map((f) => f.url)).toEqual(['https://example.com/ok.xml']);
  });

  it('drops empty, whitespace-only, missing and unresolvable hrefs', () => {
    const result = run(
      head(
        `${rss('')}${rss('   ')}
         <link rel="alternate" type="application/rss+xml">
         ${rss('http://')}${rss('https://[bad')}${rss('/ok.xml')}`,
      ),
    );
    expect(result.map((f) => f.url)).toEqual(['https://example.com/ok.xml']);
  });

  it('trims whitespace around href', () => {
    const result = run(head(rss('  /a.xml \n')));
    expect(result.map((f) => f.url)).toEqual(['https://example.com/a.xml']);
  });
});

describe('extractFeedLinks: de-duplication and order', () => {
  it('merges the same resolved URL keeping the first (title and format of the first)', () => {
    const result = run(
      head(
        `<link rel="alternate" type="application/rss+xml" href="/f.xml" title="First">
         <link rel="alternate" type="application/atom+xml" href="https://example.com/f.xml" title="Second">
         <link rel="alternate" type="application/rss+xml" href="/dir/../f.xml">`,
      ),
    );
    expect(result).toEqual([{ url: 'https://example.com/f.xml', title: 'First', format: 'rss' }]);
  });

  it('keeps distinct URLs in document order', () => {
    const result = run(
      head(
        `<link rel="alternate" type="application/rss+xml" href="/3">
         <link rel="alternate" type="application/atom+xml" href="/1">
         <link rel="alternate" type="application/rss+xml" href="/2">`,
        `<link rel="alternate" type="application/rss+xml" href="/4">`,
      ),
    );
    expect(result.map((f) => f.url)).toEqual([
      'https://example.com/3',
      'https://example.com/1',
      'https://example.com/2',
      'https://example.com/4',
    ]);
  });

  it('finds links in body as well as head', () => {
    const result = run(
      head('', `<div><link rel="alternate" type="application/atom+xml" href="/body.xml"></div>`),
    );
    expect(result).toEqual([{ url: 'https://example.com/body.xml', title: null, format: 'atom' }]);
  });
});

describe('extractFeedLinks: title', () => {
  const rss = (attrs: string): string =>
    `<link rel="alternate" type="application/rss+xml" href="/f.xml" ${attrs}>`;

  it('trims the title attribute', () => {
    expect(run(head(rss('title="  My Feed \n"')))[0]?.title).toBe('My Feed');
  });

  it('keeps inner whitespace and non-ASCII text', () => {
    expect(run(head(rss('title="新着  記事"')))[0]?.title).toBe('新着  記事');
  });

  it('is null when empty, whitespace-only or missing', () => {
    expect(run(head(rss('title=""')))[0]?.title).toBeNull();
    expect(run(head(rss('title="   "')))[0]?.title).toBeNull();
    expect(run(head(rss('')))[0]?.title).toBeNull();
  });
});

describe('extractFeedLinks: robustness and result shape', () => {
  it('returns [] when there are no links', () => {
    expect(run(head('<title>x</title>'))).toEqual([]);
  });

  it('does not throw on a non-HTML (XML) document', () => {
    const doc = new DOMParser().parseFromString('<root><item/></root>', 'application/xml');
    vi.stubGlobal('document', doc);
    expect(extractFeedLinks()).toEqual([]);
  });

  it('does not throw on an empty document', () => {
    vi.stubGlobal('document', new DOMParser().parseFromString('', 'text/html'));
    expect(extractFeedLinks()).toEqual([]);
  });

  it('returns plain data that survives structured cloning', () => {
    const result = run(
      head(`<link rel="alternate" type="application/rss+xml" href="/f.xml" title="T">`),
    );
    expect(structuredClone(result)).toEqual(result);
    expect(Object.keys(result[0] ?? {}).sort()).toEqual(['format', 'title', 'url']);
  });
});

describe('extractFeedLinks: injection constraints', () => {
  const html = head(
    `<link rel="alternate" type="application/rss+xml" href="/a.xml" title="A">
     <link rel="alternate" type="application/atom+xml" href="/a.xml">
     <link rel="alternate" type="application/atom+xml" href="/b.xml">`,
  );

  it('is self-contained: its source runs with no module scope, only the page globals', () => {
    // 注入時は関数のソース文字列だけがページに渡る。new Function で作った関数は、
    // このモジュールの変数（import、フラグ、ヘルパー）を見られず、グローバルだけを見られる。
    // 外側の識別子を 1 つでも参照していれば ReferenceError になる
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const base = doc.createElement('base');
    base.setAttribute('href', BASE);
    doc.head.prepend(base);
    const isolated = new Function('document', `return (${extractFeedLinks.toString()})();`);
    // document はグローバルではなく引数で渡す（ページのグローバル相当）
    const viaSource: unknown = isolated(doc);
    vi.stubGlobal('document', doc);
    expect(viaSource).toEqual(extractFeedLinks());
    expect(viaSource).toEqual([
      { url: 'https://example.com/a.xml', title: 'A', format: 'rss' },
      { url: 'https://example.com/b.xml', title: null, format: 'atom' },
    ]);
  });

  it('performs no network access (fetch and XMLHttpRequest throw if touched)', () => {
    const fetchSpy = vi.fn(() => {
      throw new Error('fetch must not be called');
    });
    const xhrSpy = vi.fn(function () {
      throw new Error('XMLHttpRequest must not be used');
    });
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('XMLHttpRequest', xhrSpy);
    vi.stubGlobal('WebSocket', xhrSpy);
    vi.stubGlobal('EventSource', xhrSpy);
    expect(run(html)).toHaveLength(2);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrSpy).not.toHaveBeenCalled();
  });

  it('does not use persistent storage or the chrome API', () => {
    const source = extractFeedLinks.toString();
    expect(source).not.toMatch(
      /localStorage|sessionStorage|indexedDB|chrome\.|fetch\s*\(|XMLHttpRequest|sendBeacon/,
    );
  });

  it('does not modify the document', () => {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const before = new XMLSerializer().serializeToString(doc);
    vi.stubGlobal('document', doc);
    extractFeedLinks();
    expect(new XMLSerializer().serializeToString(doc)).toBe(before);
  });
});
