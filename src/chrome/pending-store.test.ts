import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearPending, loadPending, savePending } from './pending-store';

const get = vi.fn();
const set = vi.fn();
const remove = vi.fn();

function forbidden(name: string): object {
  return new Proxy(
    {},
    {
      get() {
        throw new Error(`chrome.storage.${name} must not be used`);
      },
    },
  );
}

beforeEach(() => {
  get.mockReset();
  set.mockReset();
  remove.mockReset();
  set.mockResolvedValue(undefined);
  remove.mockResolvedValue(undefined);
  vi.stubGlobal('chrome', {
    storage: {
      session: { get, set, remove },
      local: forbidden('local'),
      sync: forbidden('sync'),
      managed: forbidden('managed'),
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const VALUE = { feedUrl: 'https://example.com/feed.xml', origin: 'https://example.com' };

describe('savePending', () => {
  it('stores exactly the value under pending:<tabId> in session storage', async () => {
    await savePending(7, VALUE);
    expect(set).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith({ 'pending:7': VALUE });
    expect(remove).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  });

  it('stores only feedUrl and origin even if the object has extra fields', async () => {
    await savePending(7, { ...VALUE, extra: 'x' } as typeof VALUE);
    expect(set).toHaveBeenCalledWith({ 'pending:7': VALUE });
  });

  it('keeps tab 1 and tab 10 on different keys', async () => {
    await savePending(1, VALUE);
    await savePending(10, VALUE);
    const keys = set.mock.calls.map((c) => Object.keys(c[0] as object)[0]);
    expect(keys).toEqual(['pending:1', 'pending:10']);
  });

  it('does not throw when storage rejects', async () => {
    set.mockRejectedValue(new Error('quota'));
    await expect(savePending(1, VALUE)).resolves.toBeUndefined();
  });

  it('does not throw when storage throws synchronously', async () => {
    set.mockImplementation(() => {
      throw new Error('boom');
    });
    await expect(savePending(1, VALUE)).resolves.toBeUndefined();
  });

  it.each([1.5, Number.NaN, Number.POSITIVE_INFINITY, -0.5])(
    'does not touch storage for a non-integer tabId %s',
    async (tabId) => {
      await savePending(tabId, VALUE);
      expect(set).not.toHaveBeenCalled();
    },
  );
});

describe('loadPending', () => {
  it('reads the key pending:<tabId> from session storage and returns the value', async () => {
    get.mockResolvedValue({ 'pending:7': VALUE });
    expect(await loadPending(7)).toEqual(VALUE);
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith('pending:7');
  });

  it('does not return other tabs entries', async () => {
    get.mockResolvedValue({ 'pending:70': VALUE });
    expect(await loadPending(7)).toBeNull();
  });

  it('returns null when nothing is stored', async () => {
    get.mockResolvedValue({});
    expect(await loadPending(7)).toBeNull();
  });

  it('strips extra fields', async () => {
    get.mockResolvedValue({ 'pending:7': { ...VALUE, extra: 1 } });
    const loaded = await loadPending(7);
    expect(loaded).toEqual(VALUE);
    expect(Object.keys(loaded ?? {}).sort()).toEqual(['feedUrl', 'origin']);
  });

  it.each([
    ['number', 5],
    ['string', 'x'],
    ['array', [VALUE]],
    ['null', null],
    ['undefined', undefined],
    ['boolean', true],
    ['missing origin', { feedUrl: VALUE.feedUrl }],
    ['missing feedUrl', { origin: VALUE.origin }],
    ['numeric feedUrl', { feedUrl: 1, origin: VALUE.origin }],
    ['numeric origin', { feedUrl: VALUE.feedUrl, origin: 1 }],
    ['null origin', { feedUrl: VALUE.feedUrl, origin: null }],
    ['empty strings', { feedUrl: '', origin: '' }],
    ['non-http feedUrl', { feedUrl: 'javascript:alert(1)', origin: VALUE.origin }],
    ['non-http origin', { feedUrl: VALUE.feedUrl, origin: 'chrome://extensions' }],
    ['unparsable feedUrl', { feedUrl: 'nope', origin: VALUE.origin }],
    ['unparsable origin', { feedUrl: VALUE.feedUrl, origin: 'nope' }],
  ])('returns null for a malformed value: %s', async (_name, stored) => {
    get.mockResolvedValue({ 'pending:7': stored });
    expect(await loadPending(7)).toBeNull();
  });

  it('returns null when storage rejects', async () => {
    get.mockRejectedValue(new Error('boom'));
    expect(await loadPending(7)).toBeNull();
  });

  it('returns null when storage throws synchronously', async () => {
    get.mockImplementation(() => {
      throw new Error('boom');
    });
    expect(await loadPending(7)).toBeNull();
  });

  it('returns null without touching storage for a non-integer tabId', async () => {
    expect(await loadPending(1.5)).toBeNull();
    expect(await loadPending(Number.NaN)).toBeNull();
    expect(get).not.toHaveBeenCalled();
  });
});

describe('clearPending', () => {
  it('removes exactly the key pending:<tabId> from session storage', async () => {
    await clearPending(7);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith('pending:7');
    expect(set).not.toHaveBeenCalled();
  });

  it('does not throw when storage rejects', async () => {
    remove.mockRejectedValue(new Error('boom'));
    await expect(clearPending(7)).resolves.toBeUndefined();
  });

  it('does not throw when storage throws synchronously', async () => {
    remove.mockImplementation(() => {
      throw new Error('boom');
    });
    await expect(clearPending(7)).resolves.toBeUndefined();
  });

  it('does not touch storage for a non-integer tabId', async () => {
    await clearPending(Number.NaN);
    expect(remove).not.toHaveBeenCalled();
  });
});

describe('session-only storage (6.5, 6.6)', () => {
  it('uses only chrome.storage.session across save, load and clear', async () => {
    get.mockResolvedValue({ 'pending:3': VALUE });
    await savePending(3, VALUE);
    await loadPending(3);
    await clearPending(3);
    expect(set).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);
    // local / sync / managed are Proxies that throw on any access; reaching here proves they were not touched.
  });
});
