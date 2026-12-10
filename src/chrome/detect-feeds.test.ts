import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectFeeds } from './detect-feeds';
import { extractFeedLinks } from './extract-feed-links';

const executeScript = vi.fn();

beforeEach(() => {
  executeScript.mockReset();
  vi.stubGlobal('chrome', { scripting: { executeScript } });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const RSS = { url: 'https://example.com/a.xml', title: 'A', format: 'rss' };
const ATOM = { url: 'https://example.com/b.xml', title: null, format: 'atom' };

describe('detectFeeds: injection call', () => {
  it('injects extractFeedLinks into the given tab with exactly target and func', async () => {
    executeScript.mockResolvedValue([{ frameId: 0, result: [] }]);
    await detectFeeds(42);
    expect(executeScript).toHaveBeenCalledTimes(1);
    const options: unknown = executeScript.mock.calls[0]?.[0];
    expect(options).toEqual({ target: { tabId: 42 }, func: extractFeedLinks });
    expect(Object.keys(options as object).sort()).toEqual(['func', 'target']);
    expect((options as { func: unknown }).func).toBe(extractFeedLinks);
  });
});

describe('detectFeeds: ok results', () => {
  it('returns the feeds of the main frame result', async () => {
    executeScript.mockResolvedValue([{ frameId: 0, result: [RSS, ATOM] }]);
    expect(await detectFeeds(1)).toEqual({ kind: 'ok', feeds: [RSS, ATOM] });
  });

  it('returns ok with no feeds for an empty array (not unavailable)', async () => {
    executeScript.mockResolvedValue([{ frameId: 0, result: [] }]);
    expect(await detectFeeds(1)).toEqual({ kind: 'ok', feeds: [] });
  });

  it('uses only the first result when several frames answer', async () => {
    executeScript.mockResolvedValue([
      { frameId: 0, result: [RSS] },
      { frameId: 5, result: [ATOM] },
    ]);
    expect(await detectFeeds(1)).toEqual({ kind: 'ok', feeds: [RSS] });
  });

  it('drops malformed entries and keeps the valid ones in order', async () => {
    executeScript.mockResolvedValue([
      {
        frameId: 0,
        result: [
          null,
          'str',
          42,
          {},
          { url: 1, title: null, format: 'rss' },
          { url: 'https://example.com/x', title: 5, format: 'rss' },
          { url: 'https://example.com/x', title: null, format: 'json' },
          { url: 'javascript:alert(1)', title: null, format: 'rss' },
          { url: 'not a url', title: null, format: 'rss' },
          RSS,
          ATOM,
        ],
      },
    ]);
    expect(await detectFeeds(1)).toEqual({ kind: 'ok', feeds: [RSS, ATOM] });
  });

  it('strips unknown properties from entries', async () => {
    executeScript.mockResolvedValue([{ frameId: 0, result: [{ ...RSS, extra: 'x' }] }]);
    expect(await detectFeeds(1)).toEqual({ kind: 'ok', feeds: [RSS] });
  });
});

describe('detectFeeds: unavailable', () => {
  it('is unavailable when executeScript rejects (restricted page, no access)', async () => {
    executeScript.mockRejectedValue(new Error('Cannot access a chrome:// URL'));
    expect(await detectFeeds(1)).toEqual({ kind: 'unavailable' });
  });

  it('does not depend on the error message', async () => {
    executeScript.mockRejectedValue('something else entirely');
    expect(await detectFeeds(1)).toEqual({ kind: 'unavailable' });
  });

  it('is unavailable when executeScript throws synchronously', async () => {
    executeScript.mockImplementation(() => {
      throw new Error('boom');
    });
    expect(await detectFeeds(1)).toEqual({ kind: 'unavailable' });
  });

  it('is unavailable for an empty or missing results array', async () => {
    executeScript.mockResolvedValue([]);
    expect(await detectFeeds(1)).toEqual({ kind: 'unavailable' });
    executeScript.mockResolvedValue(undefined);
    expect(await detectFeeds(1)).toEqual({ kind: 'unavailable' });
    executeScript.mockResolvedValue(null);
    expect(await detectFeeds(1)).toEqual({ kind: 'unavailable' });
  });

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['a string', 'x'],
    ['an object', { 0: RSS }],
    ['a number', 1],
  ])('is unavailable when result is %s', async (_name, result) => {
    executeScript.mockResolvedValue([{ frameId: 0, result }]);
    expect(await detectFeeds(1)).toEqual({ kind: 'unavailable' });
  });

  it('is unavailable when the first entry has no result property', async () => {
    executeScript.mockResolvedValue([{ frameId: 0 }]);
    expect(await detectFeeds(1)).toEqual({ kind: 'unavailable' });
  });
});
