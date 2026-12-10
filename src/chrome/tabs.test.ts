import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getActiveTab, openInNewTab } from './tabs';

const query = vi.fn();
const create = vi.fn();
const update = vi.fn();

function forbidden(name: string): object {
  return new Proxy(
    {},
    {
      get() {
        throw new Error(`chrome.${name} must not be used`);
      },
    },
  );
}

beforeEach(() => {
  query.mockReset();
  create.mockReset();
  update.mockReset();
  create.mockResolvedValue({ id: 99 });
  vi.stubGlobal('chrome', {
    tabs: { query, create, update },
    scripting: forbidden('scripting'),
    storage: forbidden('storage'),
    permissions: forbidden('permissions'),
    windows: forbidden('windows'),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('getActiveTab', () => {
  it('queries the active tab of the current window and returns its id and url', async () => {
    query.mockResolvedValue([{ id: 5, url: 'https://example.com/page', title: 'secret' }]);
    const result = await getActiveTab();
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith({ active: true, currentWindow: true });
    expect(result).toStrictEqual({ id: 5, url: 'https://example.com/page' });
  });

  it('returns url null when the tab has no url', async () => {
    query.mockResolvedValue([{ id: 5 }]);
    expect(await getActiveTab()).toStrictEqual({ id: 5, url: null });
  });

  it('returns url null when url is not a string', async () => {
    query.mockResolvedValue([{ id: 5, url: 42 }]);
    expect(await getActiveTab()).toStrictEqual({ id: 5, url: null });
  });

  it('accepts tab id 0', async () => {
    query.mockResolvedValue([{ id: 0, url: 'https://example.com/' }]);
    expect(await getActiveTab()).toStrictEqual({ id: 0, url: 'https://example.com/' });
  });

  it('returns null for an empty result', async () => {
    query.mockResolvedValue([]);
    expect(await getActiveTab()).toBeNull();
  });

  it('returns null when the tab has no numeric id', async () => {
    query.mockResolvedValue([{ url: 'https://example.com/' }]);
    expect(await getActiveTab()).toBeNull();
    query.mockResolvedValue([{ id: '5', url: 'https://example.com/' }]);
    expect(await getActiveTab()).toBeNull();
  });

  it('returns null when the query rejects', async () => {
    query.mockRejectedValue(new Error('boom'));
    expect(await getActiveTab()).toBeNull();
  });

  it('returns null when the query throws synchronously', async () => {
    query.mockImplementation(() => {
      throw new Error('boom');
    });
    expect(await getActiveTab()).toBeNull();
  });
});

describe('openInNewTab', () => {
  it('opens in the foreground by default mapping (background: false -> active: true)', async () => {
    await openInNewTab('https://example.com/a', { background: false });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({ url: 'https://example.com/a', active: true });
  });

  it('opens in the background (background: true -> active: false)', async () => {
    await openInNewTab('https://example.com/a', { background: true });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({ url: 'https://example.com/a', active: false });
  });

  it('passes only url and active to chrome.tabs.create', async () => {
    await openInNewTab('https://example.com/a', { background: false });
    const arg = create.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(Object.keys(arg).sort()).toStrictEqual(['active', 'url']);
  });

  it('never navigates the current tab', async () => {
    await openInNewTab('https://example.com/a', { background: false });
    expect(update).not.toHaveBeenCalled();
  });

  it('accepts http URLs', async () => {
    await openInNewTab('http://example.com/a?x=1#y', { background: false });
    expect(create).toHaveBeenCalledWith({ url: 'http://example.com/a?x=1#y', active: true });
  });

  it('passes the verified normalized href, not the raw input', async () => {
    await openInNewTab('  HTTPS://Example.COM  ', { background: false });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({ url: 'https://example.com/', active: true });
  });

  it('strips embedded tabs and newlines through the normalized href', async () => {
    await openInNewTab('https://exa\tmple.com/a\nb', { background: true });
    expect(create).toHaveBeenCalledWith({ url: 'https://example.com/ab', active: false });
  });

  it.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    '  javascript:alert(1)',
    '\tjavascript:alert(1)',
    'java\nscript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'chrome://extensions',
    'chrome-extension://abc/page.html',
    'about:blank',
    'mailto:a@example.com',
    'ftp://example.com/file',
    'blob:https://example.com/uuid',
    'view-source:https://example.com/',
    '//example.com/a',
    '/relative/path',
    'example.com/a',
    'https://',
    'http://[',
    '',
    '   ',
  ])('does not create a tab for %j', async (input) => {
    await openInNewTab(input, { background: false });
    await openInNewTab(input, { background: true });
    expect(create).not.toHaveBeenCalled();
  });

  it('does not create a tab for non-string input', async () => {
    await openInNewTab(undefined as unknown as string, { background: false });
    await openInNewTab(null as unknown as string, { background: false });
    expect(create).not.toHaveBeenCalled();
  });

  it('resolves without throwing when chrome.tabs.create rejects', async () => {
    create.mockRejectedValue(new Error('boom'));
    await expect(
      openInNewTab('https://example.com/a', { background: false }),
    ).resolves.toBeUndefined();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('resolves without throwing when chrome.tabs.create throws synchronously', async () => {
    create.mockImplementation(() => {
      throw new Error('boom');
    });
    await expect(
      openInNewTab('https://example.com/a', { background: true }),
    ).resolves.toBeUndefined();
  });
});
