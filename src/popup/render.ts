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
  showMore: 'もっと見る',
  itemsAdded: (added: number, shown: number, total: number): string =>
    `${String(added)} 件の記事を追加しました（${String(shown)} / ${String(total)} 件を表示中）`,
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

/** 描画の結果。status 領域の中身と、領域の外（後ろ）に置くノードに分ける */
interface Body {
  readonly status: HTMLElement[];
  readonly after: HTMLElement[];
  /** 描画の最後にフォーカスを移す要素（追加された最初の記事）。なければフォーカスを動かさない */
  readonly focus?: HTMLElement;
}

/** status 領域の中身。メッセージと、必要に応じてボタンやリンクを置く */
function statusContent(doc: Document, message: string, ...extras: HTMLElement[]): Body {
  const text = doc.createElement('p');
  text.textContent = message;
  return { status: [text, ...extras], after: [] };
}

/** root ごとに 1 つだけ持つ status 領域。ライブリージョンは DOM に残り続けないと読み上げられにくいため、使い回す */
const statusRegions = new WeakMap<HTMLElement, HTMLElement>();

function statusRegionOf(root: HTMLElement): HTMLElement {
  const cached = statusRegions.get(root);
  if (cached !== undefined) {
    return cached;
  }
  const region = root.ownerDocument.createElement('div');
  region.setAttribute('role', 'status');
  statusRegions.set(root, region);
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

/**
 * 追加された最初の記事のフォーカス先。リンクがあればリンク、なければ（防御）li 自体をフォーカスできるようにして返す
 */
function focusTargetOf(li: HTMLLIElement): HTMLElement {
  const link = li.querySelector('a');
  if (link !== null) {
    return link;
  }
  li.tabIndex = -1;
  return li;
}

/** 追加の読み上げ文。見た目には出さず、status 領域で読み上げさせる */
function announcement(doc: Document, added: number, shown: number, total: number): HTMLElement {
  const text = doc.createElement('p');
  text.className = 'visually-hidden';
  text.textContent = MESSAGES.itemsAdded(added, shown, total);
  return text;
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

function createBody(doc: Document, state: PopupState, actions: PopupActions): Body {
  const retry = (): HTMLButtonElement =>
    createButton(doc, MESSAGES.retry, () => {
      actions.onRetry();
    });
  switch (state.kind) {
    case 'loading': {
      // 値を持たない（不定の）progress。ライブリージョンの外に置き、読み上げさせない
      const progress = doc.createElement('progress');
      return { ...statusContent(doc, MESSAGES.loading), after: [progress] };
    }
    case 'unavailable':
      return statusContent(doc, MESSAGES.unavailable);
    case 'no-feeds':
      return statusContent(doc, MESSAGES.noFeeds);
    case 'empty':
      return statusContent(doc, MESSAGES.empty);
    case 'parse-failed':
      return statusContent(doc, MESSAGES.parseFailed);
    case 'fetch-failed': {
      const message =
        state.reason === 'timeout'
          ? MESSAGES.fetchFailedTimeout
          : state.reason === 'network'
            ? MESSAGES.fetchFailedNetwork
            : MESSAGES.fetchFailedHttp(state.status);
      return statusContent(doc, message, retry());
    }
    case 'redirect-blocked':
      return statusContent(
        doc,
        MESSAGES.redirectBlocked,
        createOpenLink(doc, state.context.selected.url, MESSAGES.redirectLink, actions),
      );
    case 'needs-permission': {
      const message = state.denied
        ? MESSAGES.permissionDenied(state.origin)
        : MESSAGES.permissionNeeded(state.origin);
      const button = createButton(doc, state.denied ? MESSAGES.allowAgain : MESSAGES.allow, () => {
        actions.onRequestPermission();
      });
      return statusContent(doc, message, button);
    }
    case 'ready': {
      const list = doc.createElement('ol');
      const lis = state.items.map((item) => createItem(doc, item, actions));
      list.append(...lis);
      // 追加があったときだけ、追加された最初の記事へフォーカスを移し、追加件数を読み上げる（件数の計算は controller が持つ）
      const firstAdded = state.added > 0 ? lis[state.items.length - state.added] : undefined;
      const status =
        firstAdded === undefined
          ? []
          : [announcement(doc, state.added, state.items.length, state.total)];
      const focus = firstAdded === undefined ? undefined : focusTargetOf(firstAdded);
      // 未表示の記事があるときだけ、一覧の後ろに「もっと見る」を置く（件数の計算は controller が持つ）
      if (state.items.length < state.total) {
        const more = createButton(doc, MESSAGES.showMore, () => {
          actions.onShowMore();
        });
        return { status, after: [list, more], focus };
      }
      return { status, after: [list], focus };
    }
  }
}

/**
 * PopupState を root の中に描画する。文字列はすべて textContent で設定する。
 * status 領域（role="status"）は root ごとに 1 つ作って使い回し、中身だけを入れ替える。
 * 並びは [フィード選択] → [status 領域] → [progress または記事一覧] → [もっと見る（未表示があるときだけ）]
 */
export function render(root: HTMLElement, state: PopupState, actions: PopupActions): void {
  const doc = root.ownerDocument;
  const region = statusRegionOf(root);
  const body = createBody(doc, state, actions);
  const context = contextOf(state);
  const selector = context === null ? null : createFeedSelector(doc, context, actions);

  // status 領域以外の前回の内容を取り除く（領域自体は外さない）
  for (const child of Array.from(root.childNodes)) {
    if (child !== region) {
      child.remove();
    }
  }
  // root が外部から空にされていた場合は、同じ領域を付け直す
  if (region.parentNode !== root) {
    root.append(region);
  }
  region.replaceChildren(...body.status);
  if (selector !== null) {
    region.before(selector);
  }
  region.after(...body.after);
  // ノードを付け終えてから移す（root が文書に付いていないとフォーカスできないため）
  body.focus?.focus();
}
