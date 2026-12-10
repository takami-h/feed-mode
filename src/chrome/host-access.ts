/**
 * http(s) の URL またはオリジンを、permissions API のパターン（`https://example.com/*`）に変換する。
 * パスと query と fragment は捨てる。ポートも捨てる（ポートなしのパターンは全ポートに一致するため、
 * 許可の範囲は指定より広くなるが、確実に有効なパターンになる）。
 * http(s) 以外、または URL として不正な場合は null。例外は投げない。
 */
export function originPattern(origin: string): string | null {
  try {
    const { protocol, hostname } = new URL(origin);
    if ((protocol !== 'http:' && protocol !== 'https:') || hostname === '') {
      return null;
    }
    return `${protocol}//${hostname}/*`;
  } catch {
    return null;
  }
}

/**
 * オリジンへのアクセス権が許可済みかを返す。変換できないオリジン、API の失敗は false。
 */
export async function hasHostAccess(origin: string): Promise<boolean> {
  const pattern = originPattern(origin);
  if (pattern === null) {
    return false;
  }
  try {
    return (await chrome.permissions.contains({ origins: [pattern] })) === true;
  } catch {
    return false;
  }
}

/**
 * オリジンへのアクセス権を要求する。ユーザー操作の中で同期的に呼ぶこと:
 * この関数は await の前に chrome.permissions.request を呼ぶ。
 * 拒否、reject、例外、変換できないオリジンはいずれも false（許可されなかった）。
 */
export function requestHostAccess(origin: string): Promise<boolean> {
  const pattern = originPattern(origin);
  if (pattern === null) {
    return Promise.resolve(false);
  }
  try {
    return Promise.resolve(chrome.permissions.request({ origins: [pattern] })).then(
      (granted) => granted === true,
      () => false,
    );
  } catch {
    return Promise.resolve(false);
  }
}
