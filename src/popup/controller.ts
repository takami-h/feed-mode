import type { detectFeeds } from '../chrome/detect-feeds';
import type { hasHostAccess, requestHostAccess } from '../chrome/host-access';
import type {
  clearPending,
  loadPending,
  PendingRequest,
  savePending,
} from '../chrome/pending-store';
import type { getActiveTab, openInNewTab, OpenTabOptions } from '../chrome/tabs';
import { parseFeed } from '../feed/parse-feed';
import { MAX_ITEMS, selectLatest } from '../feed/select-latest';
import type { FeedItem, FeedLink } from '../feed/types';
import type { fetchFeed } from '../net/fetch-feed';

export type FeedContext = { readonly feeds: readonly FeedLink[]; readonly selected: FeedLink };

export type PopupState =
  | { readonly kind: 'loading'; readonly context: FeedContext | null }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'no-feeds' }
  | {
      readonly kind: 'needs-permission';
      readonly context: FeedContext;
      readonly origin: string;
      readonly denied: boolean;
    }
  | {
      readonly kind: 'fetch-failed';
      // 想定外の例外が、フィードを選ぶ前（タブの取得や検出）で起きたときは null
      readonly context: FeedContext | null;
      readonly reason: 'timeout' | 'network' | 'http';
      readonly status?: number;
    }
  | { readonly kind: 'redirect-blocked'; readonly context: FeedContext }
  | { readonly kind: 'parse-failed'; readonly context: FeedContext }
  | { readonly kind: 'empty'; readonly context: FeedContext }
  | {
      readonly kind: 'ready';
      readonly context: FeedContext;
      /** 表示する記事（並べ替え済みの全件の先頭から）。1 件以上 */
      readonly items: readonly FeedItem[];
      /** 有効な記事の全件数。items.length <= total */
      readonly total: number;
      /** 直前の onShowMore で末尾に追加した件数。取得直後の表示では 0 */
      readonly added: number;
    };

export interface PopupActions {
  onSelectFeed(url: string): void;
  onRequestPermission(): void; // 同期関数。最初に requestHostAccess を呼ぶ
  onRetry(): void;
  onOpenItem(url: string, options: OpenTabOptions): void;
  onShowMore(): void; // 同期関数。取得し直さずに、続きの記事を最大 MAX_ITEMS 件追加して通知する
}

export interface ControllerDeps {
  getActiveTab: typeof getActiveTab;
  detectFeeds: typeof detectFeeds;
  hasHostAccess: typeof hasHostAccess;
  requestHostAccess: typeof requestHostAccess;
  loadPending: typeof loadPending;
  savePending: typeof savePending;
  clearPending: typeof clearPending;
  fetchFeed: typeof fetchFeed;
  openInNewTab: typeof openInNewTab;
  createParser: () => DOMParser;
}

export type OnState = (state: PopupState, actions: PopupActions) => void;

function isHttpUrl(value: string): boolean {
  try {
    const protocol = new URL(value).protocol;
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

export async function startController(deps: ControllerDeps, onState: OnState): Promise<void> {
  // 取得（と起動）のたびに増やす世代番号。古い結果は、番号が最新でなければ無視する
  let generation = 0;
  let failureUrl: string | null = null;
  let tabOrigin: string | null = null;
  // 選択中のフィードの文脈。フィードを選ぶ前（null）は、再試行で起動からやり直す
  let current: FeedContext | null = null;
  let tabId: number | null = null;
  // 許可待ちを表示中の文脈。許可ボタンはこれがあるときだけ働く（押した時点で null にして二重押しを無視する）
  let awaiting: { readonly context: FeedContext; readonly origin: string } | null = null;
  // 許可要求中の状態を保存した（または読み出した）かどうか。取得の開始時に削除する
  let hasPending = false;
  // pending への操作は、この順序でつなぐ（保存の完了前に削除が追い越さないように）
  let pendingOps: Promise<void> = Promise.resolve();
  // 表示中の記事一覧（並べ替え済みの全件と表示件数）。取得の開始時に破棄する。保存はしない
  let listing: {
    readonly context: FeedContext;
    readonly all: readonly FeedItem[];
    readonly shown: number;
  } | null = null;

  const emit = (state: PopupState): void => {
    onState(state, actions);
  };

  // 保持している一覧の先頭 shown 件を ready として通知する。added は直前に末尾へ追加した件数
  const emitListing = (added: number): void => {
    if (listing === null) {
      return;
    }
    emit({
      kind: 'ready',
      context: listing.context,
      items: listing.all.slice(0, listing.shown),
      total: listing.all.length,
      added,
    });
  };

  const failed = (
    context: FeedContext,
    reason: 'timeout' | 'network' | 'http',
    status?: number,
  ): PopupState =>
    status === undefined
      ? { kind: 'fetch-failed', context, reason }
      : { kind: 'fetch-failed', context, reason, status };

  // 例外は握りつぶして警告にする。許可の流れそのものは止めない
  const guarded = (url: string | null, op: () => Promise<void>): Promise<void> => {
    const onError = (error: unknown): void => {
      console.warn('feed-mode: unexpected error', { kind: 'unexpected', url, error });
    };
    try {
      return Promise.resolve(op()).catch(onError);
    } catch (error) {
      onError(error);
      return Promise.resolve();
    }
  };

  const clearPendingState = (): void => {
    if (!hasPending || tabId === null) {
      return;
    }
    hasPending = false;
    const id = tabId;
    pendingOps = pendingOps.then(() =>
      guarded(current?.selected.url ?? failureUrl, () => deps.clearPending(id)),
    );
  };

  // 古い結果なら、状態の通知も警告も出さずに捨てる
  const runFetch = async (context: FeedContext, gen: number): Promise<void> => {
    const feedUrl = context.selected.url;
    const isStale = (): boolean => gen !== generation;
    try {
      const feedOrigin = new URL(feedUrl).origin;
      const sameOrigin = tabOrigin === feedOrigin;
      const needsPermission: PopupState = {
        kind: 'needs-permission',
        context,
        origin: feedOrigin,
        denied: false,
      };

      // 同一オリジンは activeTab で取得できる。contains は activeTab の一時権限を反映しないので先に聞かない
      if (!sameOrigin) {
        const granted = await deps.hasHostAccess(feedOrigin);
        if (isStale()) {
          return;
        }
        if (!granted) {
          awaiting = { context, origin: feedOrigin };
          emit(needsPermission);
          return;
        }
      }

      const result = await deps.fetchFeed(feedUrl);
      if (isStale()) {
        return;
      }
      switch (result.kind) {
        case 'ok': {
          const parsed = parseFeed(result.text, result.finalUrl, deps.createParser());
          if (parsed.kind === 'invalid') {
            console.warn('feed-mode: parse failed', { kind: 'parse-failed', url: feedUrl });
            emit({ kind: 'parse-failed', context });
            return;
          }
          const all = selectLatest(parsed.items, Infinity);
          if (all.length === 0) {
            emit({ kind: 'empty', context });
            return;
          }
          listing = { context, all, shown: Math.min(MAX_ITEMS, all.length) };
          emitListing(0);
          return;
        }
        case 'timeout':
          console.warn('feed-mode: fetch failed', { kind: 'timeout', url: feedUrl });
          emit(failed(context, 'timeout'));
          return;
        case 'http-error':
          console.warn('feed-mode: fetch failed', {
            kind: 'http-error',
            url: feedUrl,
            status: result.status,
          });
          emit(failed(context, 'http', result.status));
          return;
        case 'redirect-blocked':
          console.warn('feed-mode: fetch failed', { kind: 'redirect-blocked', url: feedUrl });
          emit({ kind: 'redirect-blocked', context });
          return;
        case 'network': {
          // 同一オリジンで失敗し、許可もないなら、activeTab が切れた可能性がある。許可待ちにする
          if (sameOrigin) {
            const granted = await deps.hasHostAccess(feedOrigin);
            if (isStale()) {
              return;
            }
            if (!granted) {
              awaiting = { context, origin: feedOrigin };
              emit(needsPermission);
              return;
            }
          }
          console.warn('feed-mode: fetch failed', { kind: 'network', url: feedUrl });
          emit(failed(context, 'network'));
          return;
        }
      }
    } catch (error) {
      if (isStale()) {
        return;
      }
      console.warn('feed-mode: unexpected error', { kind: 'unexpected', url: feedUrl, error });
      emit(failed(context, 'network'));
    }
  };

  // 取得の入口。結果は待たない（runFetch はすべての経路で例外を捕まえる）
  const beginFetch = (context: FeedContext): void => {
    generation += 1;
    awaiting = null;
    listing = null;
    // 取得を始めた時点で、許可要求中の状態は役目を終える（未許可で許可待ちに戻る場合も同じ）
    clearPendingState();
    void runFetch(context, generation);
  };

  const startup = async (): Promise<void> => {
    generation += 1;
    const startGen = generation;
    try {
      const tab = await deps.getActiveTab();
      if (tab === null || tab.url === null || !isHttpUrl(tab.url)) {
        emit({ kind: 'unavailable' });
        return;
      }
      failureUrl = tab.url;
      tabOrigin = new URL(tab.url).origin;
      tabId = tab.id;
      const detected = await deps.detectFeeds(tab.id);
      if (detected.kind === 'unavailable') {
        emit({ kind: 'unavailable' });
        return;
      }
      const [selected] = detected.feeds;
      if (selected === undefined) {
        emit({ kind: 'no-feeds' });
        return;
      }
      // 許可ダイアログで popup が閉じた後の再開。検出結果にあるフィードだけを選ぶ
      let pending: PendingRequest | null = null;
      const id = tab.id;
      await guarded(failureUrl, async () => {
        pending = await deps.loadPending(id);
      });
      if (startGen !== generation) {
        return;
      }
      let chosen: FeedLink = selected;
      if (pending !== null) {
        hasPending = true;
        const pendingFeedUrl = (pending as PendingRequest).feedUrl;
        chosen = detected.feeds.find((f) => f.url === pendingFeedUrl) ?? selected;
      }
      failureUrl = chosen.url;
      const context: FeedContext = { feeds: detected.feeds, selected: chosen };
      current = context;
      emit({ kind: 'loading', context });
      beginFetch(context);
    } catch (error) {
      console.warn('feed-mode: unexpected error', { kind: 'unexpected', url: failureUrl, error });
      emit({ kind: 'fetch-failed', context: null, reason: 'network' });
    }
  };

  const needsPermissionOf = (target: {
    readonly context: FeedContext;
    readonly origin: string;
  }): Extract<PopupState, { kind: 'needs-permission' }> => ({
    kind: 'needs-permission',
    context: target.context,
    origin: target.origin,
    denied: false,
  });

  const refetch = (context: FeedContext): void => {
    current = context;
    emit({ kind: 'loading', context });
    beginFetch(context);
  };

  const actions: PopupActions = {
    onSelectFeed(url) {
      const feed = current?.feeds.find((f) => f.url === url);
      if (current === null || feed === undefined) {
        return;
      }
      refetch({ feeds: current.feeds, selected: feed });
    },
    onRequestPermission() {
      const target = awaiting;
      const id = tabId;
      if (target === null || id === null) {
        return;
      }
      awaiting = null;
      generation += 1;
      const gen = generation;
      const feedUrl = target.context.selected.url;
      // ユーザー操作の中で、最初に同期的に呼ぶ（await を挟まない）。ダイアログで popup が閉じることがあるので、
      // 保存も同じ同期処理の中で始める。保存の完了は待たない
      let request: Promise<boolean>;
      try {
        request = Promise.resolve(deps.requestHostAccess(target.origin));
      } catch {
        request = Promise.resolve(false);
      }
      hasPending = true;
      pendingOps = guarded(feedUrl, () => deps.savePending(id, { feedUrl, origin: target.origin }));
      void request
        .catch(() => false)
        .then((granted) => {
          if (gen !== generation) {
            return;
          }
          if (granted === true) {
            refetch(target.context);
            return;
          }
          clearPendingState();
          awaiting = target;
          emit({ ...needsPermissionOf(target), denied: true });
        });
    },
    onRetry() {
      if (current === null) {
        // フィードを選ぶ前に失敗した場合は、起動からやり直す
        emit({ kind: 'loading', context: null });
        void startup();
        return;
      }
      refetch(current);
    },
    onOpenItem(url, options) {
      void deps.openInNewTab(url, options);
    },
    onShowMore() {
      // 取得中や失敗の表示中（listing が null）、または続きがないときは何もしない
      if (listing === null || listing.shown >= listing.all.length) {
        return;
      }
      const shown = Math.min(listing.shown + MAX_ITEMS, listing.all.length);
      const added = shown - listing.shown;
      listing = { ...listing, shown };
      emitListing(added);
    },
  };

  await startup();
}
