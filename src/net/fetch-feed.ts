import { decodeFeed } from '../feed/decode-feed';

export const FETCH_TIMEOUT_MS = 10_000;

export type FetchFeedResult =
  | { readonly kind: 'ok'; readonly text: string; readonly finalUrl: string }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'http-error'; readonly status: number }
  | { readonly kind: 'redirect-blocked' }
  | { readonly kind: 'network' };

function isTimeoutError(error: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) return true;
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error.name === 'TimeoutError' || error.name === 'AbortError')
  );
}

/**
 * 通信エラーのあと、redirect: manual で 1 回だけ再リクエストして転送による失敗かを判別する。
 * 権限のないオリジンへ転送されると、follow の fetch は TypeError になる（実機で確認済み）。
 */
async function probeRedirect(
  url: string,
  signal: AbortSignal,
  fetchImpl: typeof fetch,
): Promise<FetchFeedResult> {
  try {
    const response = await fetchImpl(url, {
      signal,
      redirect: 'manual',
      credentials: 'omit',
      cache: 'no-store',
    });
    return response.type === 'opaqueredirect' ? { kind: 'redirect-blocked' } : { kind: 'network' };
  } catch (error) {
    return isTimeoutError(error, signal) ? { kind: 'timeout' } : { kind: 'network' };
  }
}

/**
 * フィードを取得してデコードする。例外は投げず、失敗は FetchFeedResult として返す。
 * 取得（本文の読み込みを含む）と転送の判別は、呼び出しごとに 1 つ作る 10 秒のタイムアウトを共有する。
 */
export async function fetchFeed(
  url: string,
  deps?: { fetch: typeof fetch },
): Promise<FetchFeedResult> {
  const fetchImpl = deps?.fetch ?? globalThis.fetch;
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      signal,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'follow',
    });
    if (response.status < 200 || response.status >= 300) {
      return { kind: 'http-error', status: response.status };
    }
    const bytes = await response.arrayBuffer();
    const text = decodeFeed(bytes, response.headers.get('content-type'));
    // response.url が空のとき（モックなど）は、リクエストの URL を基準にする
    return { kind: 'ok', text, finalUrl: response.url === '' ? url : response.url };
  } catch (error) {
    if (isTimeoutError(error, signal)) return { kind: 'timeout' };
    if (error instanceof TypeError) return probeRedirect(url, signal, fetchImpl);
    return { kind: 'network' };
  }
}
