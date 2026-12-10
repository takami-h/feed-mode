import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FETCH_TIMEOUT_MS, fetchFeed } from './fetch-feed';

const URL_IN = 'https://example.com/feed.xml';

type FetchMock = ReturnType<typeof vi.fn<typeof fetch>>;

function sjisFixture(): ArrayBuffer {
  const buf = readFileSync(join(process.cwd(), 'src/feed/__fixtures__/sjis-decl.xml'));
  const copy = new Uint8Array(buf.byteLength);
  copy.set(buf);
  return copy.buffer;
}

function utf8Buffer(text: string): ArrayBuffer {
  const bytes = new TextEncoder().encode(text);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

interface FakeResponseInit {
  status?: number;
  url?: string;
  type?: ResponseType;
  contentType?: string | null;
  body?: ArrayBuffer;
  arrayBuffer?: () => Promise<ArrayBuffer>;
}

function fakeResponse(init: FakeResponseInit = {}): Response {
  const status = init.status ?? 200;
  const contentType = init.contentType === undefined ? 'application/xml' : init.contentType;
  const response = {
    status,
    ok: status >= 200 && status < 300,
    url: init.url ?? URL_IN,
    type: init.type ?? 'basic',
    headers: new Headers(contentType === null ? {} : { 'content-type': contentType }),
    arrayBuffer: init.arrayBuffer ?? (() => Promise.resolve(init.body ?? utf8Buffer('<rss/>'))),
  };
  return response as unknown as Response;
}

function timeoutError(): DOMException {
  return new DOMException('The operation timed out.', 'TimeoutError');
}

describe('fetchFeed', () => {
  let fetchMock: FetchMock;
  let signal: AbortSignal;
  let controller: AbortController;
  let timeoutSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);
    controller = new AbortController();
    signal = controller.signal;
    timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(signal);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('exports a 10 second timeout', () => {
    expect(FETCH_TIMEOUT_MS).toBe(10_000);
  });

  describe('success', () => {
    it('returns decoded text and the response url', async () => {
      fetchMock.mockResolvedValue(
        fakeResponse({ url: 'https://example.com/final.xml', body: utf8Buffer('<rss>hi</rss>') }),
      );
      const result = await fetchFeed(URL_IN);
      expect(result).toEqual({
        kind: 'ok',
        text: '<rss>hi</rss>',
        finalUrl: 'https://example.com/final.xml',
      });
    });

    it('uses the request url as finalUrl when response.url is empty', async () => {
      fetchMock.mockResolvedValue(fakeResponse({ url: '' }));
      const result = await fetchFeed(URL_IN);
      expect(result).toMatchObject({ kind: 'ok', finalUrl: URL_IN });
    });

    it('decodes with the XML declaration charset (Shift_JIS)', async () => {
      fetchMock.mockResolvedValue(fakeResponse({ body: sjisFixture(), contentType: null }));
      const result = await fetchFeed(URL_IN);
      const expected = new TextDecoder('shift_jis').decode(sjisFixture());
      expect(result).toEqual({ kind: 'ok', text: expected, finalUrl: URL_IN });
      expect(expected).toMatch(/[぀-ヿ一-鿿]/);
    });

    it('decodes with the Content-Type charset', async () => {
      const sjis = new Uint8Array([0x93, 0xfa, 0x96, 0x7b]); // 日本
      const copy = new Uint8Array(sjis);
      fetchMock.mockResolvedValue(
        fakeResponse({ body: copy.buffer, contentType: 'application/xml; charset=Shift_JIS' }),
      );
      const result = await fetchFeed(URL_IN);
      expect(result).toMatchObject({ kind: 'ok', text: '日本' });
    });

    it('accepts any 2xx status', async () => {
      fetchMock.mockResolvedValue(fakeResponse({ status: 203 }));
      expect(await fetchFeed(URL_IN)).toMatchObject({ kind: 'ok' });
    });
  });

  describe('request shape', () => {
    it('calls fetch once with url, shared signal, omit credentials and no-store cache', async () => {
      fetchMock.mockResolvedValue(fakeResponse());
      await fetchFeed(URL_IN);
      expect(timeoutSpy).toHaveBeenCalledTimes(1);
      expect(timeoutSpy).toHaveBeenCalledWith(10_000);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [calledUrl, options] = fetchMock.mock.calls[0] ?? [];
      expect(calledUrl).toBe(URL_IN);
      expect(options).toEqual({
        signal,
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'follow',
      });
      expect(options?.signal).toBe(signal);
    });

    it('uses the injected fetch when deps are given', async () => {
      const injected = vi.fn<typeof fetch>().mockResolvedValue(fakeResponse());
      const result = await fetchFeed(URL_IN, { fetch: injected });
      expect(result.kind).toBe('ok');
      expect(injected).toHaveBeenCalledTimes(1);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('creates a new timeout signal for every call', async () => {
      fetchMock.mockResolvedValue(fakeResponse());
      await fetchFeed(URL_IN);
      await fetchFeed(URL_IN);
      expect(timeoutSpy).toHaveBeenCalledTimes(2);
    });
  });

  describe('http-error', () => {
    it.each([404, 500, 503])('returns http-error for %i', async (status) => {
      fetchMock.mockResolvedValue(fakeResponse({ status }));
      const result = await fetchFeed(URL_IN);
      expect(result).toEqual({ kind: 'http-error', status });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('returns http-error for a non-2xx status that is not an error class (304, 0)', async () => {
      fetchMock.mockResolvedValue(fakeResponse({ status: 304 }));
      expect(await fetchFeed(URL_IN)).toEqual({ kind: 'http-error', status: 304 });
      fetchMock.mockResolvedValue(fakeResponse({ status: 0, type: 'opaqueredirect' }));
      expect(await fetchFeed(URL_IN)).toEqual({ kind: 'http-error', status: 0 });
    });
  });

  describe('timeout', () => {
    it('returns timeout when fetch rejects with TimeoutError, without probing', async () => {
      fetchMock.mockRejectedValue(timeoutError());
      expect(await fetchFeed(URL_IN)).toEqual({ kind: 'timeout' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('returns timeout when fetch rejects with AbortError', async () => {
      fetchMock.mockRejectedValue(new DOMException('aborted', 'AbortError'));
      expect(await fetchFeed(URL_IN)).toEqual({ kind: 'timeout' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('returns timeout when the body read is aborted', async () => {
      fetchMock.mockResolvedValue(
        fakeResponse({ arrayBuffer: () => Promise.reject(timeoutError()) }),
      );
      expect(await fetchFeed(URL_IN)).toEqual({ kind: 'timeout' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('returns timeout when the body read fails after the signal has aborted', async () => {
      fetchMock.mockResolvedValue(
        fakeResponse({
          arrayBuffer: () => {
            controller.abort();
            return Promise.reject(new TypeError('terminated'));
          },
        }),
      );
      expect(await fetchFeed(URL_IN)).toEqual({ kind: 'timeout' });
    });
  });

  describe('network error and redirect probe', () => {
    it('probes once with redirect manual and the same signal, and reports redirect-blocked', async () => {
      fetchMock
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce(fakeResponse({ status: 0, type: 'opaqueredirect', url: '' }));
      expect(await fetchFeed(URL_IN)).toEqual({ kind: 'redirect-blocked' });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(timeoutSpy).toHaveBeenCalledTimes(1);
      const [probeUrl, probeOptions] = fetchMock.mock.calls[1] ?? [];
      expect(probeUrl).toBe(URL_IN);
      expect(probeOptions).toEqual({
        signal,
        redirect: 'manual',
        credentials: 'omit',
        cache: 'no-store',
      });
      expect(probeOptions?.signal).toBe(signal);
      expect(probeOptions?.signal).toBe(fetchMock.mock.calls[0]?.[1]?.signal);
    });

    it('reports network when the probe throws TypeError too', async () => {
      fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
      expect(await fetchFeed(URL_IN)).toEqual({ kind: 'network' });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('reports network when the probe resolves with a non-redirect response', async () => {
      fetchMock
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce(fakeResponse({ status: 200, type: 'cors' }));
      expect(await fetchFeed(URL_IN)).toEqual({ kind: 'network' });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('reports timeout when the probe is aborted by the shared timeout', async () => {
      fetchMock
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockRejectedValueOnce(timeoutError());
      expect(await fetchFeed(URL_IN)).toEqual({ kind: 'timeout' });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('never probes more than once', async () => {
      fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
      await fetchFeed(URL_IN);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('does not probe after an HTTP error', async () => {
      fetchMock.mockResolvedValue(fakeResponse({ status: 500 }));
      await fetchFeed(URL_IN);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('never throws', () => {
    it('returns network for a non-TypeError exception without probing', async () => {
      fetchMock.mockRejectedValue(new Error('boom'));
      await expect(fetchFeed(URL_IN)).resolves.toEqual({ kind: 'network' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('returns network when fetch throws synchronously with a non-Error value', async () => {
      fetchMock.mockImplementation(() => {
        throw 'weird';
      });
      await expect(fetchFeed(URL_IN)).resolves.toEqual({ kind: 'network' });
    });

    it('returns network when the body cannot be read', async () => {
      fetchMock.mockResolvedValue(
        fakeResponse({ arrayBuffer: () => Promise.reject(new Error('read failed')) }),
      );
      await expect(fetchFeed(URL_IN)).resolves.toEqual({ kind: 'network' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('returns network for an invalid URL string (fetch rejects with TypeError)', async () => {
      fetchMock.mockRejectedValue(new TypeError('Invalid URL'));
      await expect(fetchFeed('not a url')).resolves.toEqual({ kind: 'network' });
    });
  });
});
