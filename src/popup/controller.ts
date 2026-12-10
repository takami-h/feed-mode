import type { detectFeeds } from '../chrome/detect-feeds';
import type { hasHostAccess, requestHostAccess } from '../chrome/host-access';
import type { clearPending, loadPending, savePending } from '../chrome/pending-store';
import type { getActiveTab, openInNewTab, OpenTabOptions } from '../chrome/tabs';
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
  // 取得のたびに増やす世代番号。古い結果の破棄（5.2）に使う
  let generation = 0;
  let failureUrl: string | null = null;

  const actions: PopupActions = {
    onSelectFeed() {},
    onRequestPermission() {},
    onRetry() {},
    onOpenItem(url, options) {
      void deps.openInNewTab(url, options);
    },
  };

  // 取得の入口。選択中のフィードの取得は 5.2 がここに実装する
  const beginFetch = (): number => {
    generation += 1;
    return generation;
  };

  try {
    const tab = await deps.getActiveTab();
    if (tab === null || tab.url === null || !isHttpUrl(tab.url)) {
      onState({ kind: 'unavailable' }, actions);
      return;
    }
    failureUrl = tab.url;
    const detected = await deps.detectFeeds(tab.id);
    if (detected.kind === 'unavailable') {
      onState({ kind: 'unavailable' }, actions);
      return;
    }
    const [selected] = detected.feeds;
    if (selected === undefined) {
      onState({ kind: 'no-feeds' }, actions);
      return;
    }
    failureUrl = selected.url;
    const context: FeedContext = { feeds: detected.feeds, selected };
    onState({ kind: 'loading', context }, actions);
    beginFetch();
  } catch (error) {
    console.warn('feed-mode: unexpected error', { kind: 'unexpected', url: failureUrl, error });
    onState({ kind: 'fetch-failed', context: null, reason: 'network' }, actions);
  }
}
