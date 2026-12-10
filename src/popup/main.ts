import { detectFeeds } from '../chrome/detect-feeds';
import { hasHostAccess, requestHostAccess } from '../chrome/host-access';
import { clearPending, loadPending, savePending } from '../chrome/pending-store';
import { getActiveTab, openInNewTab } from '../chrome/tabs';
import { fetchFeed } from '../net/fetch-feed';
import { startController, type ControllerDeps } from './controller';
import { render } from './render';

// popup のエントリ。実際のアダプタを controller に渡し、状態が変わるたびに #app へ描画する
const root = document.getElementById('app');

if (root !== null) {
  const deps: ControllerDeps = {
    getActiveTab,
    detectFeeds,
    hasHostAccess,
    requestHostAccess,
    loadPending,
    savePending,
    clearPending,
    fetchFeed,
    openInNewTab,
    createParser: () => new DOMParser(),
  };
  startController(deps, (state, actions) => {
    render(root, state, actions);
  }).catch((error: unknown) => {
    console.warn('feed-mode: unexpected error', error);
  });
}
