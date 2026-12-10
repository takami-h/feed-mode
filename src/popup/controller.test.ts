import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeedLink } from '../feed/types';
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
    loadPending: vi.fn(),
    savePending: vi.fn(),
    clearPending: vi.fn(),
    fetchFeed: vi.fn(),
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
      expect(deps.fetchFeed).not.toHaveBeenCalled();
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
