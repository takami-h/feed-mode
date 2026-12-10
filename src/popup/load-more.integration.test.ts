import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeedLink } from '../feed/types';
import type { FetchFeedResult } from '../net/fetch-feed';
import { startController, type ControllerDeps } from './controller';
import { MESSAGES, render } from './render';

// controller の状態通知を main.ts と同じように render へつなぎ、
// 「もっと見る」のクリックから描画し直し・フォーカス・読み上げ文までを通しで確かめる

const feedA: FeedLink = { url: 'https://example.com/a.xml', title: 'A', format: 'rss' };
const feedB: FeedLink = { url: 'https://example.com/b.atom', title: 'B', format: 'atom' };

// 25 件、日付はすべて異なる。新しい順に並べると A25, A24, ... A1 になる
function rssXml(count: number): string {
  const items = Array.from({ length: count }, (_v, i) => {
    const n = i + 1;
    const day = String(n).padStart(2, '0');
    return (
      `<item><title>A${String(n)}</title><link>https://example.com/a/${String(n)}</link>` +
      `<pubDate>2024-01-${day}T00:00:00Z</pubDate></item>`
    );
  }).join('');
  return `<?xml version="1.0"?><rss version="2.0"><channel><title>A</title>${items}</channel></rss>`;
}

function atomXml(count: number): string {
  const entries = Array.from({ length: count }, (_v, i) => {
    const n = i + 1;
    const day = String(n).padStart(2, '0');
    return (
      `<entry><title>B${String(n)}</title><link href="https://example.com/b/${String(n)}"/>` +
      `<updated>2024-02-${day}T00:00:00Z</updated></entry>`
    );
  }).join('');
  return `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>B</title>${entries}</feed>`;
}

function makeDeps(): ControllerDeps {
  const fetchFeed = vi.fn((url: string): Promise<FetchFeedResult> =>
    Promise.resolve({
      kind: 'ok',
      text: url === feedA.url ? rssXml(25) : atomXml(25),
      finalUrl: url,
    }),
  );
  return {
    getActiveTab: vi.fn().mockResolvedValue({ id: 7, url: 'https://example.com/post' }),
    detectFeeds: vi.fn().mockResolvedValue({ kind: 'ok', feeds: [feedA, feedB] }),
    hasHostAccess: vi.fn().mockResolvedValue(true),
    requestHostAccess: vi.fn(),
    loadPending: vi.fn().mockResolvedValue(null),
    savePending: vi.fn().mockResolvedValue(undefined),
    clearPending: vi.fn().mockResolvedValue(undefined),
    fetchFeed,
    openInNewTab: vi.fn().mockResolvedValue(undefined),
    createParser: () => new DOMParser(),
  };
}

function mountRoot(): HTMLElement {
  document.body.replaceChildren();
  const root = document.createElement('div');
  root.id = 'app';
  // jsdom でフォーカスを検査するため、root を document に接続しておく
  document.body.append(root);
  return root;
}

function itemLinks(root: HTMLElement): HTMLAnchorElement[] {
  return Array.from(root.querySelectorAll<HTMLAnchorElement>('ol > li a'));
}

function showMoreButton(root: HTMLElement): HTMLButtonElement | null {
  return (
    Array.from(root.querySelectorAll('button')).find((b) => b.textContent === MESSAGES.showMore) ??
    null
  );
}

function statusRegion(root: HTMLElement): Element | null {
  return root.querySelector('[role="status"]');
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('「もっと見る」の結合（controller → render）', () => {
  it('10 件 → 20 件（11 件目にフォーカスと読み上げ）→ 25 件でボタンが消え、別フィードで 10 件に戻る', async () => {
    const root = mountRoot();
    const deps = makeDeps();
    await startController(deps, (state, actions) => {
      render(root, state, actions);
    });

    // 最初は新しい順に 10 件と「もっと見る」ボタン
    await vi.waitFor(() => {
      expect(itemLinks(root)).toHaveLength(10);
    });
    expect(itemLinks(root).map((a) => a.textContent)).toEqual(
      Array.from({ length: 10 }, (_v, i) => `A${String(25 - i)}`),
    );
    const list = root.querySelector('ol');
    const firstButton = showMoreButton(root);
    expect(firstButton).not.toBeNull();
    // ボタンは一覧の直後
    expect(list?.nextElementSibling).toBe(firstButton);
    const region = statusRegion(root);
    expect(region?.textContent).toBe('');
    expect(deps.fetchFeed).toHaveBeenCalledTimes(1);

    // 1 回目のクリック: 20 件、11 件目のリンクにフォーカス、status 領域に読み上げ文
    firstButton?.click();
    const after20 = itemLinks(root);
    expect(after20).toHaveLength(20);
    expect(after20.map((a) => a.textContent)).toEqual(
      Array.from({ length: 20 }, (_v, i) => `A${String(25 - i)}`),
    );
    expect(document.activeElement).toBe(after20[10]);
    expect(after20[10]?.getAttribute('href')).toBe('https://example.com/a/15');
    // status 領域は同じ要素のまま再利用され、画面には出さない文だけが入る
    expect(statusRegion(root)).toBe(region);
    expect(region?.textContent).toBe('10 件の記事を追加しました（20 / 25 件を表示中）');
    expect(region?.querySelector('p.visually-hidden')?.textContent).toBe(
      MESSAGES.itemsAdded(10, 20, 25),
    );
    expect(showMoreButton(root)).not.toBeNull();

    // 2 回目のクリック: 25 件、ボタンが消える
    showMoreButton(root)?.click();
    const after25 = itemLinks(root);
    expect(after25).toHaveLength(25);
    expect(document.activeElement).toBe(after25[20]);
    expect(region?.textContent).toBe('5 件の記事を追加しました（25 / 25 件を表示中）');
    expect(showMoreButton(root)).toBeNull();

    // 「もっと見る」ではフィードを取得し直さず、pending も保存しない
    expect(deps.fetchFeed).toHaveBeenCalledTimes(1);
    expect(deps.savePending).not.toHaveBeenCalled();

    // 別のフィードを選ぶと 10 件に戻り、ボタンが再び出て、読み上げ文は消える
    const select = root.querySelector('select');
    expect(select).not.toBeNull();
    if (select === null) {
      return;
    }
    select.value = feedB.url;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => {
      expect(itemLinks(root)[0]?.textContent).toBe('B25');
    });
    expect(itemLinks(root)).toHaveLength(10);
    expect(showMoreButton(root)).not.toBeNull();
    expect(statusRegion(root)?.textContent).toBe('');
    expect(deps.fetchFeed).toHaveBeenCalledTimes(2);
    expect(deps.fetchFeed).toHaveBeenLastCalledWith(feedB.url);
  });
});
