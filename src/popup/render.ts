import { formatDateTime } from '../feed/format-date';
import type { FeedItem, FeedLink } from '../feed/types';
import type { FeedContext, PopupActions, PopupState } from './controller';

/** 画面に表示する文言（日本語）。文言はここにまとめる */
export const MESSAGES = {
  feedSelectLabel: 'フィード',
  loading: '読み込み中…',
  unavailable: 'このページでは使用できません',
  noFeeds: 'このページにはフィードが見つかりません',
  empty: '記事がありません',
  parseFailed: 'フィードを読み込めませんでした',
  fetchFailedTimeout: 'フィードの取得に失敗しました（時間内に完了しませんでした）',
  fetchFailedNetwork: 'フィードの取得に失敗しました（ネットワークエラー）',
  fetchFailedHttp: (status: number | undefined): string =>
    status === undefined
      ? 'フィードの取得に失敗しました（サーバーのエラー応答）'
      : `フィードの取得に失敗しました（サーバーのエラー応答: ${String(status)}）`,
  redirectBlocked: 'フィードが別のサイトへ転送されたため、取得できませんでした',
  redirectLink: 'フィードの URL を新しいタブで開く',
  permissionNeeded: (origin: string): string => `${origin} へのアクセス許可が必要です`,
  permissionDenied: (origin: string): string =>
    `許可されなかったため、${origin} のフィードを表示できません`,
  allow: '許可',
  allowAgain: 'もう一度許可',
  retry: '再試行',
} as const;

const FEED_SELECT_ID = 'feed-select';

function isHttpUrl(value: string): boolean {
  try {
    const protocol = new URL(value).protocol;
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

function feedLabel(feed: FeedLink): string {
  return feed.title === null || feed.title === '' ? feed.url : feed.title;
}

function createButton(doc: Document, label: string, onClick: () => void): HTMLButtonElement {
  const button = doc.createElement('button');
  button.type = 'button';
  button.textContent = label;
  // リスナーから直接呼ぶ（許可ダイアログはユーザー操作の直後でないと出ないため、await などを挟まない）
  button.addEventListener('click', onClick);
  return button;
}

/**
 * 記事（またはフィード）の URL を開くリンクを作る。
 * http(s) 以外の URL はリンクにせず、テキストだけを返す（多層防御。javascript: などを href に入れない）
 */
function createOpenLink(
  doc: Document,
  url: string,
  text: string,
  actions: PopupActions,
): HTMLElement {
  if (!isHttpUrl(url)) {
    const span = doc.createElement('span');
    span.textContent = text;
    return span;
  }
  const link = doc.createElement('a');
  link.href = url;
  link.textContent = text;
  // 通常のクリック（Enter キーも click になる）。Cmd / Ctrl を押していれば背面で開く。Shift / Alt は通常と同じ
  link.addEventListener('click', (event) => {
    event.preventDefault();
    actions.onOpenItem(url, { background: event.metaKey || event.ctrlKey });
  });
  // 中クリックは click ではなく auxclick になる。右クリック（button 2）は何もせず、コンテキストメニューを残す
  link.addEventListener('auxclick', (event) => {
    if (event.button !== 1) {
      return;
    }
    event.preventDefault();
    actions.onOpenItem(url, { background: true });
  });
  return link;
}

function createFeedSelector(
  doc: Document,
  context: FeedContext,
  actions: PopupActions,
): HTMLElement | null {
  if (context.feeds.length < 2) {
    return null;
  }
  const wrapper = doc.createElement('div');
  const label = doc.createElement('label');
  label.htmlFor = FEED_SELECT_ID;
  label.textContent = MESSAGES.feedSelectLabel;
  const select = doc.createElement('select');
  select.id = FEED_SELECT_ID;
  for (const feed of context.feeds) {
    const option = doc.createElement('option');
    option.value = feed.url;
    option.textContent = feedLabel(feed);
    option.selected = feed.url === context.selected.url;
    select.append(option);
  }
  select.addEventListener('change', () => {
    actions.onSelectFeed(select.value);
  });
  wrapper.append(label, select);
  return wrapper;
}

/** 単一の status 領域。メッセージと、必要に応じてボタンやリンクを置く */
function createStatus(doc: Document, message: string, ...extras: HTMLElement[]): HTMLElement {
  const region = doc.createElement('div');
  region.setAttribute('role', 'status');
  const text = doc.createElement('p');
  text.textContent = message;
  region.append(text, ...extras);
  return region;
}

function createItem(doc: Document, item: FeedItem, actions: PopupActions): HTMLLIElement {
  const li = doc.createElement('li');
  li.append(createOpenLink(doc, item.url, item.title, actions));
  const formatted = item.date === null ? '' : formatDateTime(item.date);
  if (item.date !== null && formatted !== '') {
    const time = doc.createElement('time');
    time.dateTime = item.date.toISOString();
    time.textContent = formatted;
    li.append(' ', time);
  }
  return li;
}

function contextOf(state: PopupState): FeedContext | null {
  switch (state.kind) {
    case 'unavailable':
    case 'no-feeds':
      return null;
    default:
      return state.context;
  }
}

function createBody(doc: Document, state: PopupState, actions: PopupActions): HTMLElement[] {
  const retry = (): HTMLButtonElement =>
    createButton(doc, MESSAGES.retry, () => {
      actions.onRetry();
    });
  switch (state.kind) {
    case 'loading': {
      // 値を持たない（不定の）progress。ライブリージョンの外に置き、読み上げさせない
      const progress = doc.createElement('progress');
      return [createStatus(doc, MESSAGES.loading), progress];
    }
    case 'unavailable':
      return [createStatus(doc, MESSAGES.unavailable)];
    case 'no-feeds':
      return [createStatus(doc, MESSAGES.noFeeds)];
    case 'empty':
      return [createStatus(doc, MESSAGES.empty)];
    case 'parse-failed':
      return [createStatus(doc, MESSAGES.parseFailed)];
    case 'fetch-failed': {
      const message =
        state.reason === 'timeout'
          ? MESSAGES.fetchFailedTimeout
          : state.reason === 'network'
            ? MESSAGES.fetchFailedNetwork
            : MESSAGES.fetchFailedHttp(state.status);
      return [createStatus(doc, message, retry())];
    }
    case 'redirect-blocked':
      return [
        createStatus(
          doc,
          MESSAGES.redirectBlocked,
          createOpenLink(doc, state.context.selected.url, MESSAGES.redirectLink, actions),
        ),
      ];
    case 'needs-permission': {
      const message = state.denied
        ? MESSAGES.permissionDenied(state.origin)
        : MESSAGES.permissionNeeded(state.origin);
      const button = createButton(doc, state.denied ? MESSAGES.allowAgain : MESSAGES.allow, () => {
        actions.onRequestPermission();
      });
      return [createStatus(doc, message, button)];
    }
    case 'ready': {
      const list = doc.createElement('ol');
      for (const item of state.items) {
        list.append(createItem(doc, item, actions));
      }
      return [list];
    }
  }
}

/** PopupState を root の中に描画する。前回の内容はすべて置き換える。文字列はすべて textContent で設定する */
export function render(root: HTMLElement, state: PopupState, actions: PopupActions): void {
  const doc = root.ownerDocument;
  const children: HTMLElement[] = [];
  const context = contextOf(state);
  if (context !== null) {
    const selector = createFeedSelector(doc, context, actions);
    if (selector !== null) {
      children.push(selector);
    }
  }
  children.push(...createBody(doc, state, actions));
  root.replaceChildren(...children);
}
