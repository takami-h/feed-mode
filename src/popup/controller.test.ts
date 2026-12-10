import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeedItem, FeedLink } from '../feed/types';
import type { PendingRequest } from '../chrome/pending-store';
import type { FetchFeedResult } from '../net/fetch-feed';
import {
  startController,
  type ControllerDeps,
  type PopupActions,
  type PopupState,
} from './controller';

const rss: FeedLink = { url: 'https://example.com/a.xml', title: 'A', format: 'rss' };
const atom: FeedLink = { url: 'https://example.com/b.atom', title: null, format: 'atom' };

function makeDeps(overrides: Partial<ControllerDeps> = {}): ControllerDeps {
  return {
    getActiveTab: vi.fn().mockResolvedValue({ id: 7, url: 'https://example.com/post' }),
    detectFeeds: vi.fn().mockResolvedValue({ kind: 'ok', feeds: [rss] }),
    hasHostAccess: vi.fn(),
    requestHostAccess: vi.fn(),
    loadPending: vi.fn().mockResolvedValue(null),
    savePending: vi.fn().mockResolvedValue(undefined),
    clearPending: vi.fn().mockResolvedValue(undefined),
    // 5.1 のテストは起動までを見る。取得は終わらない Promise にして、状態が loading のままにする
    fetchFeed: vi.fn().mockReturnValue(new Promise(() => {})),
    openInNewTab: vi.fn().mockResolvedValue(undefined),
    createParser: vi.fn(),
    ...overrides,
  };
}

async function run(deps: ControllerDeps): Promise<{ states: PopupState[]; actions: PopupActions }> {
  const states: PopupState[] = [];
  let actions: PopupActions | undefined;
  await startController(deps, (state, a) => {
    states.push(state);
    actions = a;
  });
  if (actions === undefined) {
    throw new Error('onState was never called');
  }
  return { states, actions };
}

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  warn.mockRestore();
});

describe('startController: unavailable', () => {
  it.each([
    ['no tab', null],
    ['no url', { id: 1, url: null }],
    ['chrome:// page', { id: 1, url: 'chrome://extensions' }],
    ['file:// page', { id: 1, url: 'file:///tmp/a.html' }],
    ['malformed url', { id: 1, url: 'not a url' }],
  ])('%s -> unavailable, without detecting feeds', async (_name, tab) => {
    const deps = makeDeps({ getActiveTab: vi.fn().mockResolvedValue(tab) });
    const { states } = await run(deps);
    expect(states).toEqual([{ kind: 'unavailable' }]);
    expect(deps.detectFeeds).not.toHaveBeenCalled();
  });

  it('detectFeeds unavailable (e.g. the web store) -> unavailable', async () => {
    const deps = makeDeps({
      getActiveTab: vi.fn().mockResolvedValue({ id: 3, url: 'https://chromewebstore.google.com/' }),
      detectFeeds: vi.fn().mockResolvedValue({ kind: 'unavailable' }),
    });
    const { states } = await run(deps);
    expect(deps.detectFeeds).toHaveBeenCalledWith(3);
    expect(states).toEqual([{ kind: 'unavailable' }]);
  });
});

describe('startController: no feeds', () => {
  it('ok with zero feeds -> no-feeds', async () => {
    const deps = makeDeps({ detectFeeds: vi.fn().mockResolvedValue({ kind: 'ok', feeds: [] }) });
    const { states } = await run(deps);
    expect(states).toEqual([{ kind: 'no-feeds' }]);
  });
});

describe('startController: selecting the first feed', () => {
  it('one feed -> loading with that feed selected', async () => {
    const { states } = await run(makeDeps());
    expect(states).toEqual([{ kind: 'loading', context: { feeds: [rss], selected: rss } }]);
  });

  it('several feeds -> loading with the first selected and the whole list', async () => {
    const deps = makeDeps({
      detectFeeds: vi.fn().mockResolvedValue({ kind: 'ok', feeds: [rss, atom] }),
    });
    const { states } = await run(deps);
    expect(states).toEqual([{ kind: 'loading', context: { feeds: [rss, atom], selected: rss } }]);
  });

  it('treats tab id 0 as a valid tab', async () => {
    const deps = makeDeps({
      getActiveTab: vi.fn().mockResolvedValue({ id: 0, url: 'https://example.com/' }),
    });
    const { states } = await run(deps);
    expect(deps.detectFeeds).toHaveBeenCalledWith(0);
    expect(states).toHaveLength(1);
    expect(states[0]?.kind).toBe('loading');
  });
});

describe('startController: open article', () => {
  it.each([true, false])(
    'forwards url and background=%s to openInNewTab only',
    async (background) => {
      const deps = makeDeps();
      const { actions } = await run(deps);
      actions.onOpenItem('https://example.com/post/1', { background });
      expect(deps.openInNewTab).toHaveBeenCalledTimes(1);
      expect(deps.openInNewTab).toHaveBeenCalledWith('https://example.com/post/1', { background });
      // 起動時の取得の 1 回だけ。記事を開いても取得し直さない
      expect(deps.fetchFeed).toHaveBeenCalledTimes(1);
      expect(deps.requestHostAccess).not.toHaveBeenCalled();
    },
  );
});

describe('startController: unexpected exceptions', () => {
  it('getActiveTab rejecting -> fetch-failed and a console.warn with kind and url', async () => {
    const error = new Error('boom');
    const deps = makeDeps({ getActiveTab: vi.fn().mockRejectedValue(error) });
    const { states } = await run(deps);
    expect(states).toEqual([{ kind: 'fetch-failed', context: null, reason: 'network' }]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith('feed-mode: unexpected error', {
      kind: 'unexpected',
      url: null,
      error,
    });
  });

  it('detectFeeds throwing synchronously -> fetch-failed, warning carries the tab url', async () => {
    const error = new Error('sync boom');
    const deps = makeDeps({
      detectFeeds: vi.fn().mockImplementation(() => {
        throw error;
      }),
    });
    const { states } = await run(deps);
    expect(states).toEqual([{ kind: 'fetch-failed', context: null, reason: 'network' }]);
    expect(warn).toHaveBeenCalledWith('feed-mode: unexpected error', {
      kind: 'unexpected',
      url: 'https://example.com/post',
      error,
    });
  });
});

// ---- 5.2: 取得、状態の決定、切り替え、再試行 ----

function item(n: number): string {
  const day = String(n).padStart(2, '0');
  return `<item><title>T${n}</title><link>https://example.com/p/${n}</link><pubDate>2024-01-${day}T00:00:00Z</pubDate></item>`;
}

function rssXml(count: number): string {
  const items = Array.from({ length: count }, (_v, i) => item(i + 1)).join('');
  return `<?xml version="1.0"?><rss version="2.0"><channel><title>x</title>${items}</channel></rss>`;
}

function ok(text: string, finalUrl = rss.url): FetchFeedResult {
  return { kind: 'ok', text, finalUrl };
}

function fetchDeps(
  result: FetchFeedResult | Promise<FetchFeedResult>,
  overrides: Partial<ControllerDeps> = {},
): ControllerDeps {
  return makeDeps({
    fetchFeed: vi.fn().mockResolvedValue(result),
    hasHostAccess: vi.fn().mockResolvedValue(false),
    createParser: () => new DOMParser(),
    ...overrides,
  });
}

function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

const ctxA = { feeds: [rss], selected: rss };

describe('fetch pipeline: success', () => {
  it('same origin, 12 items -> ready with the 10 newest, newest first', async () => {
    const deps = fetchDeps(ok(rssXml(12)));
    const { states } = await run(deps);
    await flush();
    expect(states.map((s) => s.kind)).toEqual(['loading', 'ready']);
    const ready = states[1];
    if (ready?.kind !== 'ready') {
      throw new Error('not ready');
    }
    expect(ready.context).toEqual(ctxA);
    expect(ready.items.map((i: FeedItem) => i.title)).toEqual([
      'T12',
      'T11',
      'T10',
      'T9',
      'T8',
      'T7',
      'T6',
      'T5',
      'T4',
      'T3',
    ]);
    expect(deps.fetchFeed).toHaveBeenCalledTimes(1);
    expect(deps.fetchFeed).toHaveBeenCalledWith(rss.url);
    expect(deps.hasHostAccess).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('parses with the final url of the response', async () => {
    const xml =
      '<rss version="2.0"><channel><item><title>R</title><link>/rel</link></item></channel></rss>';
    const deps = fetchDeps(ok(xml, 'https://example.com/moved/feed.xml'));
    const { states } = await run(deps);
    await flush();
    const last = states[1];
    if (last?.kind !== 'ready') {
      throw new Error('not ready');
    }
    expect(last.items.map((i: FeedItem) => i.url)).toEqual(['https://example.com/rel']);
  });

  it('25 items -> first ready shows the 10 newest, total 25, added 0', async () => {
    const { states } = await run(fetchDeps(ok(rssXml(25))));
    await flush();
    expect(states.map((s) => s.kind)).toEqual(['loading', 'ready']);
    const ready = states[1];
    if (ready?.kind !== 'ready') {
      throw new Error('not ready');
    }
    expect(ready.items.map((i: FeedItem) => i.title)).toEqual(
      Array.from({ length: 10 }, (_v, i) => `T${String(25 - i)}`),
    );
    expect(ready.total).toBe(25);
    expect(ready.added).toBe(0);
  });

  it.each([10, 9])(
    '%i items -> ready shows all of them, total = items.length, added 0',
    async (count) => {
      const { states } = await run(fetchDeps(ok(rssXml(count))));
      await flush();
      const ready = states[1];
      if (ready?.kind !== 'ready') {
        throw new Error('not ready');
      }
      expect(ready.items).toHaveLength(count);
      expect(ready.total).toBe(count);
      expect(ready.items.length).toBe(ready.total);
      expect(ready.added).toBe(0);
    },
  );

  it('valid feed with zero items -> empty', async () => {
    const { states } = await run(fetchDeps(ok(rssXml(0))));
    await flush();
    expect(states).toEqual([
      { kind: 'loading', context: ctxA },
      { kind: 'empty', context: ctxA },
    ]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('not a feed -> parse-failed, warned with the feed url', async () => {
    const { states } = await run(fetchDeps(ok('<html><body>hi</body></html>')));
    await flush();
    expect(states).toEqual([
      { kind: 'loading', context: ctxA },
      { kind: 'parse-failed', context: ctxA },
    ]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith('feed-mode: parse failed', {
      kind: 'parse-failed',
      url: rss.url,
    });
  });

  it('startController resolves before the fetch finishes', async () => {
    const d = deferred<FetchFeedResult>();
    const { states } = await run(fetchDeps(d.promise));
    expect(states.map((s) => s.kind)).toEqual(['loading']);
    d.resolve(ok(rssXml(1)));
    await flush();
    expect(states.map((s) => s.kind)).toEqual(['loading', 'ready']);
  });
});

describe('fetch pipeline: failures', () => {
  it.each([
    [
      'timeout',
      { kind: 'timeout' } as FetchFeedResult,
      { kind: 'fetch-failed', context: ctxA, reason: 'timeout' },
      { kind: 'timeout', url: rss.url },
    ],
    [
      'http-error',
      { kind: 'http-error', status: 503 } as FetchFeedResult,
      { kind: 'fetch-failed', context: ctxA, reason: 'http', status: 503 },
      { kind: 'http-error', url: rss.url, status: 503 },
    ],
    [
      'redirect-blocked',
      { kind: 'redirect-blocked' } as FetchFeedResult,
      { kind: 'redirect-blocked', context: ctxA },
      { kind: 'redirect-blocked', url: rss.url },
    ],
  ])('%s -> mapped state and a warning', async (_name, result, expected, warned) => {
    const { states } = await run(fetchDeps(result));
    await flush();
    expect(states).toEqual([{ kind: 'loading', context: ctxA }, expected]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith('feed-mode: fetch failed', warned);
  });

  it('cross-origin, granted, network -> fetch-failed network (no permission prompt)', async () => {
    const deps = fetchDeps({ kind: 'network' }, { hasHostAccess: vi.fn().mockResolvedValue(true) });
    const { states } = await run(
      Object.assign(deps, {
        getActiveTab: vi.fn().mockResolvedValue({ id: 7, url: 'https://other.example/' }),
      }),
    );
    await flush();
    expect(states).toEqual([
      { kind: 'loading', context: ctxA },
      { kind: 'fetch-failed', context: ctxA, reason: 'network' },
    ]);
    expect(warn).toHaveBeenCalledWith('feed-mode: fetch failed', { kind: 'network', url: rss.url });
  });

  it('same origin, network, host access granted -> fetch-failed network', async () => {
    const deps = fetchDeps({ kind: 'network' }, { hasHostAccess: vi.fn().mockResolvedValue(true) });
    const { states } = await run(deps);
    await flush();
    expect(states).toEqual([
      { kind: 'loading', context: ctxA },
      { kind: 'fetch-failed', context: ctxA, reason: 'network' },
    ]);
    expect(deps.hasHostAccess).toHaveBeenCalledWith('https://example.com');
  });

  it('same origin, network, not granted -> needs-permission (no warning)', async () => {
    const deps = fetchDeps({ kind: 'network' });
    const { states } = await run(deps);
    await flush();
    expect(states).toEqual([
      { kind: 'loading', context: ctxA },
      { kind: 'needs-permission', context: ctxA, origin: 'https://example.com', denied: false },
    ]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('fetchFeed rejecting -> fetch-failed network and an unexpected-error warning', async () => {
    const error = new Error('boom');
    const deps = fetchDeps(ok(''), { fetchFeed: vi.fn().mockRejectedValue(error) });
    const { states } = await run(deps);
    await flush();
    expect(states).toEqual([
      { kind: 'loading', context: ctxA },
      { kind: 'fetch-failed', context: ctxA, reason: 'network' },
    ]);
    expect(warn).toHaveBeenCalledWith('feed-mode: unexpected error', {
      kind: 'unexpected',
      url: rss.url,
      error,
    });
  });

  it('createParser throwing -> fetch-failed network, no unhandled rejection', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const deps = fetchDeps(ok(rssXml(1)), {
        createParser: () => {
          throw new Error('no parser');
        },
      });
      const { states } = await run(deps);
      await flush();
      expect(states.map((s) => s.kind)).toEqual(['loading', 'fetch-failed']);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });
});

describe('fetch pipeline: access decision', () => {
  const otherTab = { id: 7, url: 'https://blog.example/post' };

  it('cross-origin and granted -> fetches', async () => {
    const deps = fetchDeps(ok(rssXml(1)), {
      getActiveTab: vi.fn().mockResolvedValue(otherTab),
      hasHostAccess: vi.fn().mockResolvedValue(true),
    });
    const { states } = await run(deps);
    await flush();
    expect(deps.hasHostAccess).toHaveBeenCalledWith('https://example.com');
    expect(deps.fetchFeed).toHaveBeenCalledTimes(1);
    expect(states.map((s) => s.kind)).toEqual(['loading', 'ready']);
  });

  it('cross-origin and not granted -> needs-permission, fetchFeed not called', async () => {
    const deps = fetchDeps(ok(rssXml(1)), {
      getActiveTab: vi.fn().mockResolvedValue(otherTab),
    });
    const { states } = await run(deps);
    await flush();
    expect(states).toEqual([
      { kind: 'loading', context: ctxA },
      { kind: 'needs-permission', context: ctxA, origin: 'https://example.com', denied: false },
    ]);
    expect(deps.fetchFeed).not.toHaveBeenCalled();
    expect(deps.requestHostAccess).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('a different port or scheme is a different origin', async () => {
    const deps = fetchDeps(ok(rssXml(1)), {
      getActiveTab: vi.fn().mockResolvedValue({ id: 7, url: 'http://example.com/post' }),
    });
    const { states } = await run(deps);
    await flush();
    expect(states[1]?.kind).toBe('needs-permission');
    expect(deps.fetchFeed).not.toHaveBeenCalled();
  });
});

describe('switching feeds and retrying', () => {
  const atomXml =
    '<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>B1</title><link href="https://example.com/b/1"/><updated>2024-02-01T00:00:00Z</updated></entry></feed>';

  function twoFeeds(fetchImpl: ReturnType<typeof vi.fn>): ControllerDeps {
    return makeDeps({
      detectFeeds: vi.fn().mockResolvedValue({ kind: 'ok', feeds: [rss, atom] }),
      fetchFeed: fetchImpl as unknown as ControllerDeps['fetchFeed'],
      hasHostAccess: vi.fn().mockResolvedValue(false),
      createParser: () => new DOMParser(),
    });
  }
  const ctxB = { feeds: [rss, atom], selected: atom };
  const ctxAB = { feeds: [rss, atom], selected: rss };

  it('onSelectFeed -> loading with the new selection, then fetches that feed', async () => {
    const fetchImpl = vi
      .fn()
      .mockImplementation(async (url: string) => ok(url === rss.url ? rssXml(1) : atomXml, url));
    const deps = twoFeeds(fetchImpl);
    const { states, actions } = await run(deps);
    await flush();
    actions.onSelectFeed(atom.url);
    await flush();
    expect(states.map((s) => s.kind)).toEqual(['loading', 'ready', 'loading', 'ready']);
    expect(states[2]).toEqual({ kind: 'loading', context: ctxB });
    const last = states[3];
    if (last?.kind !== 'ready') {
      throw new Error('not ready');
    }
    expect(last.context).toEqual(ctxB);
    expect(last.items.map((i: FeedItem) => i.title)).toEqual(['B1']);
    expect(fetchImpl.mock.calls.map((c) => c[0])).toEqual([rss.url, atom.url]);
  });

  it('onSelectFeed with an unknown url does nothing', async () => {
    const deps = twoFeeds(vi.fn().mockResolvedValue(ok(rssXml(1))));
    const { states, actions } = await run(deps);
    await flush();
    actions.onSelectFeed('https://evil.example/x.xml');
    await flush();
    expect(states.map((s) => s.kind)).toEqual(['loading', 'ready']);
  });

  it('slow A then switch to B: B wins even if A resolves later', async () => {
    const a = deferred<FetchFeedResult>();
    const b = deferred<FetchFeedResult>();
    const fetchImpl = vi
      .fn()
      .mockImplementation((url: string) => (url === rss.url ? a.promise : b.promise));
    const { states, actions } = await run(twoFeeds(fetchImpl));
    actions.onSelectFeed(atom.url);
    b.resolve(ok(atomXml, atom.url));
    await flush();
    a.resolve({ kind: 'timeout' });
    await flush();
    expect(states.map((s) => s.kind)).toEqual(['loading', 'loading', 'ready']);
    expect(states[2]).toMatchObject({ kind: 'ready', context: ctxB });
    expect(warn).not.toHaveBeenCalled();
  });

  it('A resolving first, then B: A is dropped only if stale; B shown', async () => {
    const a = deferred<FetchFeedResult>();
    const b = deferred<FetchFeedResult>();
    const fetchImpl = vi
      .fn()
      .mockImplementation((url: string) => (url === rss.url ? a.promise : b.promise));
    const { states, actions } = await run(twoFeeds(fetchImpl));
    actions.onSelectFeed(atom.url);
    a.resolve(ok(rssXml(3)));
    await flush();
    expect(states.map((s) => s.kind)).toEqual(['loading', 'loading']);
    b.resolve(ok(atomXml, atom.url));
    await flush();
    expect(states.map((s) => s.kind)).toEqual(['loading', 'loading', 'ready']);
    expect(states[2]).toMatchObject({ context: ctxB });
  });

  it('stale failure results do not warn or emit', async () => {
    const a = deferred<FetchFeedResult>();
    const b = deferred<FetchFeedResult>();
    const fetchImpl = vi
      .fn()
      .mockImplementation((url: string) => (url === rss.url ? a.promise : b.promise));
    const { states, actions } = await run(twoFeeds(fetchImpl));
    actions.onSelectFeed(atom.url);
    a.resolve({ kind: 'http-error', status: 500 });
    await flush();
    expect(states).toHaveLength(2);
    expect(warn).not.toHaveBeenCalled();
    b.resolve(ok(atomXml, atom.url));
    await flush();
  });

  it('onRetry after a failure -> loading, fetches again, shows the new result', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({ kind: 'timeout' })
      .mockResolvedValueOnce(ok(rssXml(2)));
    const deps = twoFeeds(fetchImpl);
    const { states, actions } = await run(deps);
    await flush();
    expect(states[1]).toMatchObject({ kind: 'fetch-failed', reason: 'timeout' });
    actions.onRetry();
    await flush();
    expect(states.map((s) => s.kind)).toEqual(['loading', 'fetch-failed', 'loading', 'ready']);
    expect(states[2]).toEqual({ kind: 'loading', context: ctxAB });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl).toHaveBeenLastCalledWith(rss.url);
  });

  it('onRetry during an in-flight fetch: the first result is ignored', async () => {
    const first = deferred<FetchFeedResult>();
    const second = deferred<FetchFeedResult>();
    const fetchImpl = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { states, actions } = await run(twoFeeds(fetchImpl));
    actions.onRetry();
    first.resolve(ok(rssXml(5)));
    await flush();
    expect(states.map((s) => s.kind)).toEqual(['loading', 'loading']);
    second.resolve(ok(rssXml(1)));
    await flush();
    expect(states.map((s) => s.kind)).toEqual(['loading', 'loading', 'ready']);
    if (states[2]?.kind !== 'ready') {
      throw new Error('not ready');
    }
    expect(states[2].items).toHaveLength(1);
  });

  it('onRetry with no context (early failure) restarts from startup', async () => {
    const getActiveTab = vi
      .fn()
      .mockRejectedValueOnce(new Error('first'))
      .mockResolvedValue({ id: 7, url: 'https://example.com/post' });
    const deps = fetchDeps(ok(rssXml(1)), { getActiveTab });
    const { states, actions } = await run(deps);
    expect(states).toEqual([{ kind: 'fetch-failed', context: null, reason: 'network' }]);
    actions.onRetry();
    await flush();
    expect(states.map((s) => s.kind)).toEqual(['fetch-failed', 'loading', 'loading', 'ready']);
    expect(states[1]).toEqual({ kind: 'loading', context: null });
    expect(getActiveTab).toHaveBeenCalledTimes(2);
    expect(deps.fetchFeed).toHaveBeenCalledTimes(1);
  });
});

describe('stale results after hasHostAccess', () => {
  const atomXml =
    '<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>B1</title><link href="https://example.com/b/1"/><updated>2024-02-01T00:00:00Z</updated></entry></feed>';
  const ctxB = { feeds: [rss, atom], selected: atom };

  function setup(
    tabUrl: string,
    access: Promise<boolean>,
    fetchA: FetchFeedResult,
    later: Promise<boolean> = Promise.resolve(true),
  ) {
    // hasHostAccess の 1 回目（フィード A）だけ遅らせ、以降は許可済みにする
    const hasHostAccess = vi.fn().mockReturnValueOnce(access).mockReturnValue(later);
    const fetchFeedMock = vi
      .fn()
      .mockImplementation(async (url: string) =>
        url === rss.url ? fetchA : ok(atomXml, atom.url),
      );
    const deps = makeDeps({
      getActiveTab: vi.fn().mockResolvedValue({ id: 7, url: tabUrl }),
      detectFeeds: vi.fn().mockResolvedValue({ kind: 'ok', feeds: [rss, atom] }),
      hasHostAccess,
      fetchFeed: fetchFeedMock as unknown as ControllerDeps['fetchFeed'],
      createParser: () => new DOMParser(),
    });
    return { deps, fetchFeedMock };
  }

  describe('cross-origin pre-fetch check', () => {
    it('A resolves false after switching to B: no stale needs-permission', async () => {
      const access = deferred<boolean>();
      const { deps } = setup('https://blog.example/post', access.promise, ok(rssXml(1)));
      const { states, actions } = await run(deps);
      actions.onSelectFeed(atom.url);
      await flush();
      access.resolve(false);
      await flush();
      expect(states.map((s) => s.kind)).toEqual(['loading', 'loading', 'ready']);
      expect(states[2]).toMatchObject({ kind: 'ready', context: ctxB });
      expect(warn).not.toHaveBeenCalled();
    });

    it('A resolves true after switching to B: A is not fetched', async () => {
      const access = deferred<boolean>();
      const { deps, fetchFeedMock } = setup(
        'https://blog.example/post',
        access.promise,
        ok(rssXml(1)),
      );
      const { states, actions } = await run(deps);
      actions.onSelectFeed(atom.url);
      await flush();
      access.resolve(true);
      await flush();
      expect(fetchFeedMock.mock.calls.map((c) => c[0])).toEqual([atom.url]);
      expect(states.map((s) => s.kind)).toEqual(['loading', 'loading', 'ready']);
      expect(warn).not.toHaveBeenCalled();
    });
  });

  describe('same-origin network -> permission check', () => {
    it.each([
      ['onSelectFeed', (a: PopupActions) => a.onSelectFeed(atom.url)],
      ['onRetry', (a: PopupActions) => a.onRetry()],
    ])('%s while A awaits hasHostAccess: stale false result is dropped', async (_n, act) => {
      const access = deferred<boolean>();
      const { deps } = setup(
        'https://example.com/post',
        access.promise,
        { kind: 'network' },
        new Promise(() => {}),
      );
      const { states, actions } = await run(deps);
      await flush();
      expect(deps.hasHostAccess).toHaveBeenCalledTimes(1);
      act(actions);
      await flush();
      const before = states.length;
      access.resolve(false);
      await flush();
      expect(states).toHaveLength(before);
      expect(states.map((s) => s.kind)).not.toContain('needs-permission');
      expect(states.map((s) => s.kind)).not.toContain('fetch-failed');
      expect(warn).not.toHaveBeenCalled();
    });
  });
});

// ---- 5.3: アクセス許可の要求と、開き直したときの再開 ----

describe('permission flow', () => {
  const blogTab = { id: 7, url: 'https://blog.example/post' };
  const origin = 'https://example.com';
  const atomXml =
    '<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>B1</title><link href="https://example.com/b/1"/><updated>2024-02-01T00:00:00Z</updated></entry></feed>';
  const ctxB = { feeds: [rss, atom], selected: atom };
  const ctxAB = { feeds: [rss, atom], selected: rss };
  const needsA = { kind: 'needs-permission', context: ctxAB, origin, denied: false };
  const deniedA = { ...needsA, denied: true };

  function permDeps(overrides: Partial<ControllerDeps> = {}): ControllerDeps {
    return makeDeps({
      getActiveTab: vi.fn().mockResolvedValue(blogTab),
      detectFeeds: vi.fn().mockResolvedValue({ kind: 'ok', feeds: [rss, atom] }),
      // 起動時は未許可、許可後の確認は許可済み
      hasHostAccess: vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true),
      fetchFeed: vi
        .fn()
        .mockImplementation(async (url: string) =>
          url === rss.url ? ok(rssXml(1)) : ok(atomXml, atom.url),
        ),
      createParser: () => new DOMParser(),
      ...overrides,
    });
  }

  async function atNeedsPermission(
    deps: ControllerDeps,
  ): Promise<{ states: PopupState[]; actions: PopupActions }> {
    const r = await run(deps);
    await flush();
    expect(r.states.at(-1)).toEqual(needsA);
    return r;
  }

  describe('the button handler', () => {
    it('calls requestHostAccess, then savePending, both synchronously (before any await)', async () => {
      const req = deferred<boolean>();
      const deps = permDeps({ requestHostAccess: vi.fn().mockReturnValue(req.promise) });
      const { actions } = await atNeedsPermission(deps);
      actions.onRequestPermission();
      // マイクロタスクを 1 つも進めていない時点
      expect(deps.requestHostAccess).toHaveBeenCalledTimes(1);
      expect(deps.requestHostAccess).toHaveBeenCalledWith(origin);
      expect(deps.savePending).toHaveBeenCalledTimes(1);
      expect(deps.savePending).toHaveBeenCalledWith(7, { feedUrl: rss.url, origin });
      const order = (m: unknown): number =>
        (m as { mock: { invocationCallOrder: number[] } }).mock.invocationCallOrder[0] ?? -1;
      expect(order(deps.requestHostAccess)).toBeLessThan(order(deps.savePending));
      req.resolve(false);
      await flush();
    });

    it('saves the feed that is currently selected (after switching)', async () => {
      const deps = permDeps({
        hasHostAccess: vi.fn().mockResolvedValue(false),
        requestHostAccess: vi.fn().mockReturnValue(new Promise(() => {})),
      });
      const { states, actions } = await run(deps);
      await flush();
      actions.onSelectFeed(atom.url);
      await flush();
      expect(states.at(-1)).toEqual({ ...needsA, context: ctxB });
      actions.onRequestPermission();
      expect(deps.savePending).toHaveBeenCalledWith(7, { feedUrl: atom.url, origin });
    });

    it('is ignored unless a needs-permission state is showing', async () => {
      const deps = permDeps({ hasHostAccess: vi.fn().mockResolvedValue(true) });
      const { states, actions } = await run(deps);
      actions.onRequestPermission(); // loading
      await flush();
      actions.onRequestPermission(); // ready
      await flush();
      expect(states.map((s) => s.kind)).toEqual(['loading', 'ready']);
      expect(deps.requestHostAccess).not.toHaveBeenCalled();
      expect(deps.savePending).not.toHaveBeenCalled();
    });

    it('a second click while the request is pending is ignored', async () => {
      const req = deferred<boolean>();
      const deps = permDeps({ requestHostAccess: vi.fn().mockReturnValue(req.promise) });
      const { actions } = await atNeedsPermission(deps);
      actions.onRequestPermission();
      actions.onRequestPermission();
      expect(deps.requestHostAccess).toHaveBeenCalledTimes(1);
      expect(deps.savePending).toHaveBeenCalledTimes(1);
      req.resolve(false);
      await flush();
    });
  });

  describe('granted', () => {
    it('fetches the selected feed, ends in ready, and clears pending for the tab', async () => {
      const deps = permDeps({ requestHostAccess: vi.fn().mockResolvedValue(true) });
      const { states, actions } = await atNeedsPermission(deps);
      actions.onRequestPermission();
      await flush();
      expect(states.map((s) => s.kind)).toEqual([
        'loading',
        'needs-permission',
        'loading',
        'ready',
      ]);
      expect(states[2]).toEqual({ kind: 'loading', context: ctxAB });
      expect(states[3]).toMatchObject({ kind: 'ready', context: ctxAB });
      expect(deps.fetchFeed).toHaveBeenCalledTimes(1);
      expect(deps.fetchFeed).toHaveBeenCalledWith(rss.url);
      expect(deps.clearPending).toHaveBeenCalledTimes(1);
      expect(deps.clearPending).toHaveBeenCalledWith(7);
      expect(deps.requestHostAccess).toHaveBeenCalledTimes(1);
      expect(warn).not.toHaveBeenCalled();
    });

    it('does not clear pending before the save has finished', async () => {
      const save = deferred<void>();
      const deps = permDeps({
        requestHostAccess: vi.fn().mockResolvedValue(true),
        savePending: vi.fn().mockReturnValue(save.promise),
      });
      const { actions } = await atNeedsPermission(deps);
      actions.onRequestPermission();
      await flush();
      expect(deps.clearPending).not.toHaveBeenCalled();
      save.resolve();
      await flush();
      expect(deps.clearPending).toHaveBeenCalledWith(7);
    });
  });

  describe('denied', () => {
    it('shows needs-permission with denied=true, clears pending, does not fetch', async () => {
      const deps = permDeps({ requestHostAccess: vi.fn().mockResolvedValue(false) });
      const { states, actions } = await atNeedsPermission(deps);
      actions.onRequestPermission();
      await flush();
      expect(states).toEqual([{ kind: 'loading', context: ctxAB }, needsA, deniedA]);
      expect(deps.clearPending).toHaveBeenCalledTimes(1);
      expect(deps.clearPending).toHaveBeenCalledWith(7);
      expect(deps.fetchFeed).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
    });

    it('the button works again after a denial (asks again, saves again)', async () => {
      const deps = permDeps({
        requestHostAccess: vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true),
      });
      const { states, actions } = await atNeedsPermission(deps);
      actions.onRequestPermission();
      await flush();
      actions.onRequestPermission();
      await flush();
      expect(deps.requestHostAccess).toHaveBeenCalledTimes(2);
      expect(deps.savePending).toHaveBeenCalledTimes(2);
      expect(states.map((s) => s.kind)).toEqual([
        'loading',
        'needs-permission',
        'needs-permission',
        'loading',
        'ready',
      ]);
    });

    it.each([
      ['rejects', () => vi.fn().mockRejectedValue(new Error('x'))],
      [
        'throws synchronously',
        () =>
          vi.fn().mockImplementation(() => {
            throw new Error('x');
          }),
      ],
    ])('requestHostAccess %s -> treated as denied, nothing unhandled', async (_n, make) => {
      const unhandled = vi.fn();
      process.on('unhandledRejection', unhandled);
      try {
        const deps = permDeps({ requestHostAccess: make() as ControllerDeps['requestHostAccess'] });
        const { states, actions } = await atNeedsPermission(deps);
        actions.onRequestPermission();
        await flush();
        expect(states.at(-1)).toEqual(deniedA);
        expect(deps.clearPending).toHaveBeenCalledWith(7);
        expect(unhandled).not.toHaveBeenCalled();
      } finally {
        process.off('unhandledRejection', unhandled);
      }
    });
  });

  describe('pending store failures never block the flow', () => {
    it.each([
      ['savePending rejects', { savePending: vi.fn().mockRejectedValue(new Error('s')) }],
      [
        'savePending throws',
        {
          savePending: vi.fn().mockImplementation(() => {
            throw new Error('s');
          }),
        },
      ],
      ['clearPending rejects', { clearPending: vi.fn().mockRejectedValue(new Error('c')) }],
    ])('%s -> still ready, one warning', async (_n, extra) => {
      const unhandled = vi.fn();
      process.on('unhandledRejection', unhandled);
      try {
        const deps = permDeps({
          requestHostAccess: vi.fn().mockResolvedValue(true),
          ...extra,
        } as Partial<ControllerDeps>);
        const { states, actions } = await atNeedsPermission(deps);
        actions.onRequestPermission();
        await flush();
        expect(states.at(-1)).toMatchObject({ kind: 'ready', context: ctxAB });
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith('feed-mode: unexpected error', {
          kind: 'unexpected',
          url: expect.any(String),
          error: expect.any(Error),
        });
        expect(unhandled).not.toHaveBeenCalled();
      } finally {
        process.off('unhandledRejection', unhandled);
      }
    });
  });

  describe('stale outcomes while the request is pending', () => {
    it.each([
      ['onSelectFeed', (a: PopupActions) => a.onSelectFeed(atom.url)],
      ['onRetry', (a: PopupActions) => a.onRetry()],
    ])('%s then the request resolves: its outcome is dropped', async (_n, act) => {
      for (const outcome of [true, false]) {
        warn.mockClear();
        const req = deferred<boolean>();
        const deps = permDeps({
          requestHostAccess: vi.fn().mockReturnValue(req.promise),
          // 許可済みの確認は常に true（切り替え先は取得できる）
          hasHostAccess: vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true),
        });
        const { states, actions } = await atNeedsPermission(deps);
        actions.onRequestPermission();
        act(actions);
        await flush();
        const before = states.length;
        const fetches = (deps.fetchFeed as ReturnType<typeof vi.fn>).mock.calls.length;
        req.resolve(outcome);
        await flush();
        expect(states).toHaveLength(before);
        expect((deps.fetchFeed as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(fetches);
        // 取得を始めたときに 1 回だけ削除している
        expect(deps.clearPending).toHaveBeenCalledTimes(1);
        expect(deps.clearPending).toHaveBeenCalledWith(7);
        expect(warn).not.toHaveBeenCalled();
      }
    });
  });

  describe('never asks except from the button', () => {
    it('startup, onSelectFeed and onRetry do not request, including after a denial and when pending is unmet', async () => {
      const deps = permDeps({
        hasHostAccess: vi.fn().mockResolvedValue(false),
        loadPending: vi.fn().mockResolvedValue({ feedUrl: atom.url, origin }),
      });
      const { states, actions } = await run(deps);
      await flush();
      expect(states.at(-1)).toEqual({ ...needsA, context: ctxB });
      actions.onSelectFeed(rss.url);
      await flush();
      actions.onRetry();
      await flush();
      actions.onSelectFeed(atom.url);
      await flush();
      expect(states.at(-1)?.kind).toBe('needs-permission');
      expect(deps.requestHostAccess).not.toHaveBeenCalled();
      expect(deps.savePending).not.toHaveBeenCalled();
    });

    it('a same-origin network failure without access also waits for the button', async () => {
      const deps = permDeps({
        getActiveTab: vi.fn().mockResolvedValue({ id: 7, url: 'https://example.com/post' }),
        fetchFeed: vi.fn().mockResolvedValue({ kind: 'network' }),
        hasHostAccess: vi.fn().mockResolvedValue(false),
        requestHostAccess: vi.fn().mockResolvedValue(true),
      });
      const { states, actions } = await run(deps);
      await flush();
      expect(states.at(-1)).toEqual(needsA);
      expect(deps.requestHostAccess).not.toHaveBeenCalled();
      actions.onRequestPermission();
      expect(deps.requestHostAccess).toHaveBeenCalledWith(origin);
      expect(deps.savePending).toHaveBeenCalledWith(7, { feedUrl: rss.url, origin });
      await flush();
    });
  });

  describe('resuming after the popup was reopened', () => {
    const pendingB: PendingRequest = { feedUrl: atom.url, origin };

    it('pending feed is selected, access granted -> fetches it directly, then clears pending', async () => {
      const deps = permDeps({
        loadPending: vi.fn().mockResolvedValue(pendingB),
        hasHostAccess: vi.fn().mockResolvedValue(true),
      });
      const { states } = await run(deps);
      await flush();
      expect(deps.loadPending).toHaveBeenCalledWith(7);
      expect(states.map((s) => s.kind)).toEqual(['loading', 'ready']);
      expect(states[0]).toEqual({ kind: 'loading', context: ctxB });
      expect(states[1]).toMatchObject({ kind: 'ready', context: ctxB });
      expect(deps.hasHostAccess).toHaveBeenCalledWith(origin);
      expect((deps.fetchFeed as ReturnType<typeof vi.fn>).mock.calls).toEqual([[atom.url]]);
      expect(deps.clearPending).toHaveBeenCalledTimes(1);
      expect(deps.clearPending).toHaveBeenCalledWith(7);
      expect(deps.requestHostAccess).not.toHaveBeenCalled();
      expect(deps.savePending).not.toHaveBeenCalled();
    });

    it('pending feed is selected, access not granted -> needs-permission (not denied), pending cleared', async () => {
      const deps = permDeps({
        loadPending: vi.fn().mockResolvedValue(pendingB),
        hasHostAccess: vi.fn().mockResolvedValue(false),
      });
      const { states } = await run(deps);
      await flush();
      expect(states).toEqual([
        { kind: 'loading', context: ctxB },
        { kind: 'needs-permission', context: ctxB, origin, denied: false },
      ]);
      expect(deps.fetchFeed).not.toHaveBeenCalled();
      expect(deps.clearPending).toHaveBeenCalledTimes(1);
      expect(deps.clearPending).toHaveBeenCalledWith(7);
      expect(deps.requestHostAccess).not.toHaveBeenCalled();
    });

    it('pending feed not among the detected feeds -> first feed, stale pending cleared', async () => {
      const deps = permDeps({
        loadPending: vi.fn().mockResolvedValue({ feedUrl: 'https://example.com/gone.xml', origin }),
        hasHostAccess: vi.fn().mockResolvedValue(true),
      });
      const { states } = await run(deps);
      await flush();
      expect(states[0]).toEqual({ kind: 'loading', context: ctxAB });
      expect(states[1]).toMatchObject({ kind: 'ready', context: ctxAB });
      expect((deps.fetchFeed as ReturnType<typeof vi.fn>).mock.calls).toEqual([[rss.url]]);
      expect(deps.clearPending).toHaveBeenCalledWith(7);
    });

    it('no pending -> first feed, clearPending is not called', async () => {
      const deps = permDeps({ hasHostAccess: vi.fn().mockResolvedValue(true) });
      const { states } = await run(deps);
      await flush();
      expect(deps.loadPending).toHaveBeenCalledWith(7);
      expect(states[0]).toEqual({ kind: 'loading', context: ctxAB });
      expect(deps.clearPending).not.toHaveBeenCalled();
    });

    it('same-origin pending feed: no host-access check, fetches directly', async () => {
      const deps = permDeps({
        getActiveTab: vi.fn().mockResolvedValue({ id: 7, url: 'https://example.com/post' }),
        loadPending: vi.fn().mockResolvedValue(pendingB),
        hasHostAccess: vi.fn().mockResolvedValue(false),
      });
      const { states } = await run(deps);
      await flush();
      expect(deps.hasHostAccess).not.toHaveBeenCalled();
      expect(states[1]).toMatchObject({ kind: 'ready', context: ctxB });
      expect(deps.clearPending).toHaveBeenCalledWith(7);
    });

    it.each([
      ['rejects', () => vi.fn().mockRejectedValue(new Error('l'))],
      [
        'throws synchronously',
        () =>
          vi.fn().mockImplementation(() => {
            throw new Error('l');
          }),
      ],
    ])('loadPending %s -> first feed, one warning, no pending to clear', async (_n, make) => {
      const deps = permDeps({
        loadPending: make() as ControllerDeps['loadPending'],
        hasHostAccess: vi.fn().mockResolvedValue(true),
      });
      const { states } = await run(deps);
      await flush();
      expect(states[0]).toEqual({ kind: 'loading', context: ctxAB });
      expect(states[1]?.kind).toBe('ready');
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith('feed-mode: unexpected error', {
        kind: 'unexpected',
        url: 'https://blog.example/post',
        error: expect.any(Error),
      });
      expect(deps.clearPending).not.toHaveBeenCalled();
    });

    it('a stale startup (restarted via retry) discards its late loadPending result', async () => {
      const late = deferred<PendingRequest | null>();
      const deps = permDeps({
        getActiveTab: vi.fn().mockRejectedValueOnce(new Error('first')).mockResolvedValue(blogTab),
        loadPending: vi.fn().mockReturnValueOnce(late.promise).mockResolvedValue(null),
        hasHostAccess: vi.fn().mockResolvedValue(true),
      });
      const { states, actions } = await run(deps);
      actions.onRetry(); // 2 回目の起動: loadPending が止まる
      await flush();
      actions.onRetry(); // 3 回目の起動
      await flush();
      const before = states.length;
      late.resolve(pendingB);
      await flush();
      expect(states).toHaveLength(before);
      expect(states.map((s) => s.kind)).toEqual([
        'fetch-failed',
        'loading',
        'loading',
        'loading',
        'ready',
      ]);
      expect(states.at(-1)).toMatchObject({ context: ctxAB });
      expect(deps.fetchFeed).toHaveBeenCalledTimes(1);
      expect(deps.clearPending).not.toHaveBeenCalled();
    });
  });
});

// ---- 1.2（feed-link-popup-load-more）: 続きの記事の表示とリセット ----

describe('show more', () => {
  type Ready = Extract<PopupState, { kind: 'ready' }>;

  function asReady(state: PopupState | undefined): Ready {
    if (state?.kind !== 'ready') {
      throw new Error(`not ready: ${String(state?.kind)}`);
    }
    return state;
  }

  const titles = (state: Ready): string[] => state.items.map((i: FeedItem) => i.title);
  const newest = (count: number, total = 25): string[] =>
    Array.from({ length: count }, (_v, i) => `T${String(total - i)}`);

  async function readyWith25(
    overrides: Partial<ControllerDeps> = {},
  ): Promise<{ deps: ControllerDeps; states: PopupState[]; actions: PopupActions }> {
    const deps = fetchDeps(ok(rssXml(25)), overrides);
    const { states, actions } = await run(deps);
    await flush();
    expect(asReady(states.at(-1)).items).toHaveLength(10);
    return { deps, states, actions };
  }

  it('25 items: 10 -> 20 (added 10) -> 25 (added 5), prefix unchanged, then nothing more', async () => {
    const { states, actions } = await readyWith25();
    const first = asReady(states.at(-1));

    actions.onShowMore();
    const second = asReady(states.at(-1));
    expect(states).toHaveLength(3);
    expect(titles(second)).toEqual(newest(20));
    expect(second.items.slice(0, 10)).toEqual(first.items);
    expect(second.total).toBe(25);
    expect(second.added).toBe(10);
    expect(second.context).toEqual(first.context);

    actions.onShowMore();
    const third = asReady(states.at(-1));
    expect(states).toHaveLength(4);
    expect(titles(third)).toEqual(newest(25));
    expect(third.items.slice(0, 20)).toEqual(second.items);
    expect(third.total).toBe(25);
    expect(third.added).toBe(5);
    expect(third.context).toEqual(first.context);

    actions.onShowMore();
    await flush();
    expect(states).toHaveLength(4);
  });

  it('emits synchronously, without fetching, saving, or calling any adapter', async () => {
    const { deps, states, actions } = await readyWith25();
    const calls = (Object.values(deps) as unknown[])
      .filter((f): f is ReturnType<typeof vi.fn> => vi.isMockFunction(f))
      .map((f) => f.mock.calls.length);

    actions.onShowMore();
    // await を挟まずに通知されている
    expect(states).toHaveLength(3);
    expect(asReady(states.at(-1)).items).toHaveLength(20);
    await flush();

    expect(deps.fetchFeed).toHaveBeenCalledTimes(1);
    expect(deps.savePending).not.toHaveBeenCalled();
    const after = (Object.values(deps) as unknown[])
      .filter((f): f is ReturnType<typeof vi.fn> => vi.isMockFunction(f))
      .map((f) => f.mock.calls.length);
    expect(after).toEqual(calls);
  });

  it('10 or fewer items: onShowMore emits nothing', async () => {
    const { states, actions } = await run(fetchDeps(ok(rssXml(10))));
    await flush();
    expect(states).toHaveLength(2);
    actions.onShowMore();
    expect(states).toHaveLength(2);
  });

  it('does nothing while loading', async () => {
    const d = deferred<FetchFeedResult>();
    const deps = fetchDeps(d.promise);
    const { states, actions } = await run(deps);
    expect(states.map((s) => s.kind)).toEqual(['loading']);
    actions.onShowMore();
    expect(states.map((s) => s.kind)).toEqual(['loading']);
    d.resolve(ok(rssXml(25)));
    await flush();
    const ready = asReady(states.at(-1));
    expect(ready.items).toHaveLength(10);
    expect(ready.added).toBe(0);
  });

  it('does nothing while showing fetch-failed (even after an earlier ready)', async () => {
    const fetchFeed = vi
      .fn()
      .mockResolvedValueOnce(ok(rssXml(25)))
      .mockResolvedValue({ kind: 'timeout' });
    const { states, actions } = await readyWith25({
      fetchFeed: fetchFeed as unknown as ControllerDeps['fetchFeed'],
    });
    actions.onRetry();
    await flush();
    expect(states.at(-1)?.kind).toBe('fetch-failed');
    const count = states.length;
    actions.onShowMore();
    expect(states).toHaveLength(count);
  });

  it('does nothing during the reloading started by retry', async () => {
    const d = deferred<FetchFeedResult>();
    const fetchFeed = vi
      .fn()
      .mockResolvedValueOnce(ok(rssXml(25)))
      .mockReturnValue(d.promise);
    const { states, actions } = await readyWith25({
      fetchFeed: fetchFeed as unknown as ControllerDeps['fetchFeed'],
    });
    actions.onRetry();
    expect(states.at(-1)?.kind).toBe('loading');
    const count = states.length;
    actions.onShowMore();
    expect(states).toHaveLength(count);
  });

  it('after growing to 20, selecting another feed starts that feed at 10, added 0', async () => {
    const fetchFeed = vi
      .fn()
      .mockImplementation(async (url: string) => ok(rssXml(url === rss.url ? 25 : 30), url));
    const { states, actions } = await readyWith25({
      detectFeeds: vi.fn().mockResolvedValue({ kind: 'ok', feeds: [rss, atom] }),
      fetchFeed: fetchFeed as unknown as ControllerDeps['fetchFeed'],
    });
    actions.onShowMore();
    expect(asReady(states.at(-1)).items).toHaveLength(20);

    actions.onSelectFeed(atom.url);
    await flush();
    const ready = asReady(states.at(-1));
    expect(ready.context.selected).toEqual(atom);
    expect(titles(ready)).toEqual(newest(10, 30));
    expect(ready.total).toBe(30);
    expect(ready.added).toBe(0);

    // 切り替え後の続きは、新しいフィードの 11 件目から
    actions.onShowMore();
    expect(titles(asReady(states.at(-1)))).toEqual(newest(20, 30));
  });

  it('after growing to 20, retry starts again at 10, added 0', async () => {
    const { states, actions } = await readyWith25();
    actions.onShowMore();
    expect(asReady(states.at(-1)).items).toHaveLength(20);

    actions.onRetry();
    await flush();
    expect(states.slice(-2).map((s) => s.kind)).toEqual(['loading', 'ready']);
    const ready = asReady(states.at(-1));
    expect(titles(ready)).toEqual(newest(10));
    expect(ready.total).toBe(25);
    expect(ready.added).toBe(0);
  });

  it('after growing to 20, a fetch resumed by granting access starts at 10, added 0', async () => {
    const { deps, states, actions } = await readyWith25({
      getActiveTab: vi.fn().mockResolvedValue({ id: 7, url: 'https://blog.example/post' }),
      // 起動時は許可済み、再試行時は未許可、許可後は許可済み
      hasHostAccess: vi
        .fn()
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false)
        .mockResolvedValue(true),
      requestHostAccess: vi.fn().mockResolvedValue(true),
    });
    actions.onShowMore();
    expect(asReady(states.at(-1)).items).toHaveLength(20);

    actions.onRetry();
    await flush();
    expect(states.at(-1)?.kind).toBe('needs-permission');
    const count = states.length;
    actions.onShowMore();
    expect(states).toHaveLength(count);

    actions.onRequestPermission();
    await flush();
    expect(deps.requestHostAccess).toHaveBeenCalledTimes(1);
    expect(states.slice(-2).map((s) => s.kind)).toEqual(['loading', 'ready']);
    const ready = asReady(states.at(-1));
    expect(titles(ready)).toEqual(newest(10));
    expect(ready.total).toBe(25);
    expect(ready.added).toBe(0);
  });

  it('reopening (a second startController with the same deps) starts at 10, added 0', async () => {
    const deps = fetchDeps(ok(rssXml(25)));
    const first = await run(deps);
    await flush();
    first.actions.onShowMore();
    expect(asReady(first.states.at(-1)).items).toHaveLength(20);

    const second = await run(deps);
    await flush();
    expect(second.states.map((s) => s.kind)).toEqual(['loading', 'ready']);
    const ready = asReady(second.states.at(-1));
    expect(titles(ready)).toEqual(newest(10));
    expect(ready.total).toBe(25);
    expect(ready.added).toBe(0);
  });
});
