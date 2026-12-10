export interface PendingRequest {
  readonly feedUrl: string;
  readonly origin: string;
}

function keyFor(tabId: number): string | null {
  return Number.isInteger(tabId) ? `pending:${String(tabId)}` : null;
}

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false;
  }
  try {
    const { protocol } = new URL(value);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

function toPendingRequest(value: unknown): PendingRequest | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const { feedUrl, origin } = value as Record<string, unknown>;
  if (!isHttpUrl(feedUrl) || !isHttpUrl(origin)) {
    return null;
  }
  return { feedUrl, origin };
}

/**
 * 許可要求中の状態をタブ単位で chrome.storage.session に保存する（キーは `pending:<tabId>`）。
 * local / sync は使わない。tabId が整数でない場合と、ストレージの失敗は何もせず握りつぶす。
 */
export async function savePending(tabId: number, value: PendingRequest): Promise<void> {
  const key = keyFor(tabId);
  if (key === null) {
    return;
  }
  try {
    await chrome.storage.session.set({ [key]: { feedUrl: value.feedUrl, origin: value.origin } });
  } catch {
    // 保存できなくても、許可要求自体は続けられる
  }
}

/** 保存された状態を返す。なし、形が不正、ストレージの失敗はいずれも null。 */
export async function loadPending(tabId: number): Promise<PendingRequest | null> {
  const key = keyFor(tabId);
  if (key === null) {
    return null;
  }
  try {
    const stored: Record<string, unknown> = await chrome.storage.session.get(key);
    return toPendingRequest(stored[key]);
  } catch {
    return null;
  }
}

/** 保存された状態を削除する。tabId が整数でない場合と、ストレージの失敗は何もせず握りつぶす。 */
export async function clearPending(tabId: number): Promise<void> {
  const key = keyFor(tabId);
  if (key === null) {
    return;
  }
  try {
    await chrome.storage.session.remove(key);
  } catch {
    // 消せなくても、セッション終了で破棄される
  }
}
