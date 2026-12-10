import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from './render';

const FEED_URL = 'https://example.com/feed.xml';

function buildRss(count: number): string {
  const items: string[] = [];
  for (let i = 1; i <= count; i += 1) {
    const day = String(i).padStart(2, '0');
    items.push(
      `<item><title>記事${String(i)}</title><link>https://example.com/p/${String(i)}</link>` +
        `<pubDate>2025-01-${day}T00:00:00Z</pubDate></item>`,
    );
  }
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Example</title>${items.join('')}</channel></rss>`;
}

interface ChromeStubOptions {
  readonly unavailable?: boolean;
  readonly feedUrl?: string;
  readonly hasAccess?: boolean;
}

function stubChrome(options: ChromeStubOptions = {}) {
  const create = vi.fn(() => Promise.resolve({}));
  const executeScript =
    options.unavailable === true
      ? vi.fn(() => Promise.reject(new Error('Cannot access')))
      : vi.fn(() =>
          Promise.resolve([
            { result: [{ url: options.feedUrl ?? FEED_URL, title: 'Example', format: 'rss' }] },
          ]),
        );
  const request = vi.fn(() => Promise.resolve(options.hasAccess ?? true));
  vi.stubGlobal('chrome', {
    tabs: {
      query: vi.fn(() => Promise.resolve([{ id: 7, url: 'https://example.com/blog/' }])),
      create,
    },
    scripting: { executeScript },
    storage: {
      session: {
        get: vi.fn(() => Promise.resolve({})),
        set: vi.fn(() => Promise.resolve()),
        remove: vi.fn(() => Promise.resolve()),
      },
    },
    permissions: {
      contains: vi.fn(() => Promise.resolve(options.hasAccess ?? true)),
      request,
    },
  });
  return { create, request };
}

function stubFetch(): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve(
        new Response(buildRss(12), { headers: { 'content-type': 'application/xml' } }),
      ),
    ),
  );
}

function mountApp(): HTMLElement {
  document.body.replaceChildren();
  const app = document.createElement('div');
  app.id = 'app';
  document.body.append(app);
  return app;
}

async function loadMain(): Promise<void> {
  vi.resetModules();
  await import('./main');
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('popup main（実際のアダプタを controller に配線する）', () => {
  it('フィードを持つページで、新しい順に最大 10 件の記事を表示する', async () => {
    stubChrome();
    stubFetch();
    const app = mountApp();
    await loadMain();

    await vi.waitFor(() => {
      expect(app.querySelectorAll('ol > li')).toHaveLength(10);
    });
    const hrefs = Array.from(app.querySelectorAll<HTMLAnchorElement>('ol > li a')).map((a) =>
      a.getAttribute('href'),
    );
    const expected = Array.from(
      { length: 10 },
      (_, i) => `https://example.com/p/${String(12 - i)}`,
    );
    expect(hrefs).toEqual(expected);
  });

  it('記事のクリックは前面、Ctrl + クリックは背面のタブで開く', async () => {
    const { create } = stubChrome();
    stubFetch();
    const app = mountApp();
    await loadMain();
    await vi.waitFor(() => {
      expect(app.querySelectorAll('ol > li')).toHaveLength(10);
    });

    const link = app.querySelector<HTMLAnchorElement>('ol > li a');
    expect(link).not.toBeNull();
    link?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(create).toHaveBeenCalledWith({ url: 'https://example.com/p/12', active: true });
    });
    link?.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }),
    );
    await vi.waitFor(() => {
      expect(create).toHaveBeenCalledWith({ url: 'https://example.com/p/12', active: false });
    });
  });

  it('スクリプトを注入できないページでは「使用できません」を表示する', async () => {
    stubChrome({ unavailable: true });
    stubFetch();
    const app = mountApp();
    await loadMain();

    await vi.waitFor(() => {
      expect(app.querySelector('[role="status"]')?.textContent).toContain(MESSAGES.unavailable);
    });
  });

  it('許可ボタンのクリックの中で、同期的に permissions.request を呼ぶ', async () => {
    const { request } = stubChrome({ feedUrl: 'https://feeds.other.net/f.xml', hasAccess: false });
    stubFetch();
    const app = mountApp();
    await loadMain();

    await vi.waitFor(() => {
      expect(app.querySelector('button')).not.toBeNull();
    });
    expect(request).not.toHaveBeenCalled();

    app.querySelector('button')?.click();
    // await を挟まずに確認する。ユーザー操作の外で呼ぶと、実機ではダイアログが出ない
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith({ origins: ['https://feeds.other.net/*'] });
  });

  it('#app がなくても例外を投げない', async () => {
    stubChrome();
    stubFetch();
    document.body.replaceChildren();
    await expect(loadMain()).resolves.toBeUndefined();
  });
});
