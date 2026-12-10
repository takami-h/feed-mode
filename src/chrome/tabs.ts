export interface ActiveTab {
  readonly id: number;
  readonly url: string | null;
}

export interface OpenTabOptions {
  readonly background: boolean;
}

/**
 * ポップアップのウィンドウのアクティブタブの id と url を返す。
 * 取得できない場合（タブなし、id なし、API の失敗）は null。url は権限がなければ null。
 */
export async function getActiveTab(): Promise<ActiveTab | null> {
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    if (tab === undefined || typeof tab.id !== 'number') {
      return null;
    }
    return { id: tab.id, url: typeof tab.url === 'string' ? tab.url : null };
  } catch {
    return null;
  }
}

function toHttpHref(value: string): string | null {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null;
  } catch {
    return null;
  }
}

/**
 * 記事を新しいタブで開く。http(s) 以外と解釈できない URL は開かない。
 * 空白や大文字の混在は URL パーサが正規化するため、検証済みの `URL.href` を渡す（入力文字列は渡さない）。
 * background が true なら背面で開く。タブの作成に失敗しても例外は投げない。
 */
export async function openInNewTab(url: string, options: OpenTabOptions): Promise<void> {
  const href = typeof url === 'string' ? toHttpHref(url) : null;
  if (href === null) {
    return;
  }
  try {
    await chrome.tabs.create({ url: href, active: !options.background });
  } catch {
    // タブを開けなくても popup は壊さない
  }
}
