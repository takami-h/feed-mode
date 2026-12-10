import type { detectFeeds } from '../chrome/detect-feeds';
import type { hasHostAccess, requestHostAccess } from '../chrome/host-access';
import type { clearPending, loadPending, savePending } from '../chrome/pending-store';
import type { getActiveTab, openInNewTab, OpenTabOptions } from '../chrome/tabs';
import { parseFeed } from '../feed/parse-feed';
import { selectLatest } from '../feed/select-latest';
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
  | { readonly kind: 'ready'; readonly context: FeedContext; readonly items: readonly FeedItem[] };

export interface PopupActions {
  onSelectFeed(url: string): void;
  onRequestPermission(): void; // 同期関数。最初に requestHostAccess を呼ぶ
  onRetry(): void;
  onOpenItem(url: string, options: OpenTabOptions): void;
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

  const emit = (state: PopupState): void => {
    onState(state, actions);
  };

  const failed = (
    context: FeedContext,
    reason: 'timeout' | 'network' | 'http',
    status?: number,
  ): PopupState =>
    status === undefined
      ? { kind: 'fetch-failed', context, reason }
      : { kind: 'fetch-failed', context, reason, status };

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
          const items = selectLatest(parsed.items);
          emit(items.length === 0 ? { kind: 'empty', context } : { kind: 'ready', context, items });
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
    void runFetch(context, generation);
  };

  const startup = async (): Promise<void> => {
    generation += 1;
    try {
      const tab = await deps.getActiveTab();
      if (tab === null || tab.url === null || !isHttpUrl(tab.url)) {
        emit({ kind: 'unavailable' });
        return;
      }
      failureUrl = tab.url;
      tabOrigin = new URL(tab.url).origin;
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
      failureUrl = selected.url;
      const context: FeedContext = { feeds: detected.feeds, selected };
      current = context;
      emit({ kind: 'loading', context });
      beginFetch(context);
    } catch (error) {
      console.warn('feed-mode: unexpected error', { kind: 'unexpected', url: failureUrl, error });
      emit({ kind: 'fetch-failed', context: null, reason: 'network' });
    }
  };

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
    onRequestPermission() {},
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
  };

  await startup();
}
