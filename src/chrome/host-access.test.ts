import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasHostAccess, originPattern, requestHostAccess } from './host-access';

const contains = vi.fn();
const request = vi.fn();

beforeEach(() => {
  contains.mockReset();
  request.mockReset();
  vi.stubGlobal('chrome', { permissions: { contains, request } });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('originPattern', () => {
  it.each([
    ['https://example.com', 'https://example.com/*'],
    ['https://example.com/blog/x?y=1#z', 'https://example.com/*'],
    ['http://example.com/', 'http://example.com/*'],
    ['http://example.com:8080/p', 'http://example.com/*'],
    ['https://example.com:443/p', 'https://example.com/*'],
    ['https://blog.sub.example.com/a', 'https://blog.sub.example.com/*'],
    ['HTTPS://Example.COM/A', 'https://example.com/*'],
    ['https://日本語.jp/feed', 'https://xn--wgv71a119e.jp/*'],
    ['http://192.168.0.1:3000/x', 'http://192.168.0.1/*'],
    ['http://[::1]/', 'http://[::1]/*'],
    ['http://[::1]:8080/a', 'http://[::1]/*'],
    ['http://localhost:5173/', 'http://localhost/*'],
  ])('converts %s to %s', (input, expected) => {
    expect(originPattern(input)).toBe(expected);
  });

  it.each([
    'ftp://example.com/',
    'file:///etc/passwd',
    'chrome://extensions',
    'javascript:alert(1)',
    'data:text/plain,hi',
    'about:blank',
    'chrome-extension://abc/popup.html',
    'ws://example.com/',
    '',
    'example.com',
    '//example.com',
    'not a url',
    'https://',
  ])('returns null for %j without throwing', (input) => {
    expect(() => originPattern(input)).not.toThrow();
    expect(originPattern(input)).toBeNull();
  });
});

describe('hasHostAccess', () => {
  it('calls permissions.contains with exactly the origin pattern and returns true', async () => {
    contains.mockResolvedValue(true);
    expect(await hasHostAccess('https://example.com')).toBe(true);
    expect(contains).toHaveBeenCalledTimes(1);
    expect(contains).toHaveBeenCalledWith({ origins: ['https://example.com/*'] });
    expect(request).not.toHaveBeenCalled();
  });

  it('returns false when not granted', async () => {
    contains.mockResolvedValue(false);
    expect(await hasHostAccess('https://example.com/a/b')).toBe(false);
    expect(contains).toHaveBeenCalledWith({ origins: ['https://example.com/*'] });
  });

  it('returns false when contains rejects', async () => {
    contains.mockRejectedValue(new Error('boom'));
    expect(await hasHostAccess('https://example.com')).toBe(false);
  });

  it('returns false when contains throws synchronously', async () => {
    contains.mockImplementation(() => {
      throw new Error('boom');
    });
    expect(await hasHostAccess('https://example.com')).toBe(false);
  });

  it('returns false when contains resolves a non-boolean-true value', async () => {
    contains.mockResolvedValue('yes');
    expect(await hasHostAccess('https://example.com')).toBe(false);
  });

  it('returns false without calling chrome for a non-http(s) origin', async () => {
    expect(await hasHostAccess('ftp://example.com')).toBe(false);
    expect(await hasHostAccess('garbage')).toBe(false);
    expect(contains).not.toHaveBeenCalled();
  });
});

describe('requestHostAccess', () => {
  it('calls permissions.request synchronously, before any microtask runs', async () => {
    request.mockResolvedValue(true);
    const promise = requestHostAccess('https://example.com/blog');
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith({ origins: ['https://example.com/*'] });
    expect(await promise).toBe(true);
  });

  it('returns false when the user denies', async () => {
    request.mockResolvedValue(false);
    expect(await requestHostAccess('https://example.com')).toBe(false);
  });

  it('returns false (does not throw) when request rejects', async () => {
    request.mockRejectedValue(new Error('This function must be called during a user gesture'));
    await expect(requestHostAccess('https://example.com')).resolves.toBe(false);
  });

  it('returns false (does not throw) when request throws synchronously', async () => {
    request.mockImplementation(() => {
      throw new Error('boom');
    });
    let promise: Promise<boolean> | undefined;
    expect(() => {
      promise = requestHostAccess('https://example.com');
    }).not.toThrow();
    expect(await promise).toBe(false);
  });

  it('returns false when request resolves a non-true value', async () => {
    request.mockResolvedValue(undefined);
    expect(await requestHostAccess('https://example.com')).toBe(false);
  });

  it('returns false without calling chrome for a non-http(s) origin', async () => {
    expect(await requestHostAccess('chrome://extensions')).toBe(false);
    expect(await requestHostAccess('not a url')).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });
});
