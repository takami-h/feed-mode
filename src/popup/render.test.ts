import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeedItem, FeedLink } from '../feed/types';
import type { FeedContext, PopupActions, PopupState } from './controller';
import { MESSAGES, render } from './render';

const feedA: FeedLink = { url: 'https://example.com/a.xml', title: 'フィードA', format: 'rss' };
const feedB: FeedLink = { url: 'https://example.com/b.atom', title: null, format: 'atom' };
const feedC: FeedLink = { url: 'https://example.com/c.xml', title: '', format: 'rss' };
const single: FeedContext = { feeds: [feedA], selected: feedA };
const multi: FeedContext = { feeds: [feedA, feedB, feedC], selected: feedB };

function makeActions(): PopupActions {
  return {
    onSelectFeed: vi.fn(),
    onRequestPermission: vi.fn(),
    onRetry: vi.fn(),
    onOpenItem: vi.fn(),
    onShowMore: vi.fn(),
  };
}

function item(title: string, url: string, date: Date | null, order = 0): FeedItem {
  return { title, url, date, order };
}

// 既定は取得直後の ready（全件を表示中、追加なし）。total / added は必要に応じて上書きする
function readyState(
  context: FeedContext,
  items: readonly FeedItem[],
  overrides: { readonly total?: number; readonly added?: number } = {},
): PopupState {
  return {
    kind: 'ready',
    context,
    items,
    total: overrides.total ?? items.length,
    added: overrides.added ?? 0,
  };
}

let root: HTMLElement;
let actions: PopupActions;

beforeEach(() => {
  document.body.replaceChildren();
  root = document.createElement('div');
  root.id = 'app';
  document.body.append(root);
  actions = makeActions();
});

function statuses(): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('[role="status"]'));
}
function status(): HTMLElement {
  const all = statuses();
  expect(all).toHaveLength(1);
  return all[0] as HTMLElement;
}
function buttons(): HTMLButtonElement[] {
  return Array.from(root.querySelectorAll('button'));
}
function mustQuery<T extends Element>(selector: string): T {
  const found = root.querySelector<T>(selector);
  if (found === null) {
    throw new Error(`not found: ${selector}`);
  }
  return found;
}

describe('文言の定数', () => {
  it('日本語の文言が期待どおりである（定数の取り違えを検出する）', () => {
    expect(MESSAGES.unavailable).toBe('このページでは使用できません');
    expect(MESSAGES.noFeeds).toBe('このページにはフィードが見つかりません');
    expect(MESSAGES.empty).toBe('記事がありません');
    expect(MESSAGES.parseFailed).toBe('フィードを読み込めませんでした');
    expect(MESSAGES.allow).toBe('許可');
    expect(MESSAGES.allowAgain).toBe('もう一度許可');
    expect(MESSAGES.retry).toBe('再試行');
    expect(MESSAGES.showMore).toBe('もっと見る');
    expect(MESSAGES.itemsAdded(10, 20, 25)).toBe('10 件の記事を追加しました（20 / 25 件を表示中）');
  });
});

describe('状態ごとの描画', () => {
  it('loading: 値のない progress と、1 つの status 領域（progress は領域の外）', () => {
    render(root, { kind: 'loading', context: null }, actions);
    expect(status().textContent).toBe('読み込み中…');
    const progress = mustQuery<HTMLProgressElement>('progress');
    expect(progress.hasAttribute('value')).toBe(false);
    expect(progress.closest('[role="status"]')).toBeNull();
    expect(root.querySelectorAll('progress')).toHaveLength(1);
    expect(buttons()).toHaveLength(0);
    expect(root.querySelector('select')).toBeNull();
  });

  it('unavailable: メッセージのみ、選択肢なし', () => {
    render(root, { kind: 'unavailable' }, actions);
    expect(status().textContent).toBe('このページでは使用できません');
    expect(buttons()).toHaveLength(0);
    expect(root.querySelector('select')).toBeNull();
    expect(root.querySelector('progress')).toBeNull();
  });

  it('no-feeds: メッセージのみ', () => {
    render(root, { kind: 'no-feeds' }, actions);
    expect(status().textContent).toBe('このページにはフィードが見つかりません');
    expect(buttons()).toHaveLength(0);
    expect(root.querySelector('select')).toBeNull();
  });

  it('empty: 記事がありません', () => {
    render(root, { kind: 'empty', context: single }, actions);
    expect(status().textContent).toBe('記事がありません');
    expect(root.querySelector('ol')).toBeNull();
  });

  it('parse-failed: フィードを読み込めませんでした', () => {
    render(root, { kind: 'parse-failed', context: single }, actions);
    expect(status().textContent).toBe('フィードを読み込めませんでした');
  });

  it('fetch-failed: 理由ごとに異なるメッセージと再試行ボタン', () => {
    const texts = new Set<string>();
    const cases: PopupState[] = [
      { kind: 'fetch-failed', context: single, reason: 'timeout' },
      { kind: 'fetch-failed', context: single, reason: 'network' },
      { kind: 'fetch-failed', context: single, reason: 'http', status: 503 },
    ];
    for (const state of cases) {
      render(root, state, actions);
      const region = status();
      texts.add(region.querySelector('p')?.textContent ?? '');
      expect(buttons()).toHaveLength(1);
      expect(buttons()[0]?.textContent).toBe('再試行');
      expect(buttons()[0]?.type).toBe('button');
      expect(region.contains(buttons()[0] as HTMLButtonElement)).toBe(true);
    }
    expect(texts.size).toBe(3);
    expect(Array.from(texts)[0]).toContain('時間内に完了しませんでした');
    expect(Array.from(texts)[1]).toContain('ネットワークエラー');
    expect(Array.from(texts)[2]).toContain('503');
  });

  it('fetch-failed の http で status がなくても描画できる', () => {
    render(root, { kind: 'fetch-failed', context: single, reason: 'http' }, actions);
    expect(status().textContent).toContain('サーバーのエラー応答');
  });

  it('fetch-failed: 再試行ボタンで onRetry が 1 回呼ばれる', () => {
    render(root, { kind: 'fetch-failed', context: single, reason: 'network' }, actions);
    buttons()[0]?.click();
    expect(actions.onRetry).toHaveBeenCalledTimes(1);
    expect(actions.onRequestPermission).not.toHaveBeenCalled();
  });

  it('fetch-failed（context が null）: 選択肢なしで再試行できる', () => {
    render(root, { kind: 'fetch-failed', context: null, reason: 'network' }, actions);
    expect(root.querySelector('select')).toBeNull();
    expect(root.querySelector('label')).toBeNull();
    buttons()[0]?.click();
    expect(actions.onRetry).toHaveBeenCalledTimes(1);
  });

  it('redirect-blocked: メッセージとフィード URL のリンク（開くのは onOpenItem）', () => {
    render(root, { kind: 'redirect-blocked', context: multi }, actions);
    expect(status().textContent).toContain('別のサイトへ転送された');
    const link = status().querySelector('a');
    expect(link?.getAttribute('href')).toBe(feedB.url);
    expect(link?.textContent).toBe('フィードの URL を新しいタブで開く');
    expect(buttons()).toHaveLength(0);
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    link?.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(actions.onOpenItem).toHaveBeenCalledWith(feedB.url, { background: false });
  });

  it('needs-permission（denied: false）: オリジン名と「許可」ボタン', () => {
    render(
      root,
      {
        kind: 'needs-permission',
        context: single,
        origin: 'https://feeds.example.org',
        denied: false,
      },
      actions,
    );
    expect(status().textContent).toContain('https://feeds.example.org');
    expect(status().textContent).toContain('アクセス許可が必要です');
    expect(buttons()).toHaveLength(1);
    expect(buttons()[0]?.textContent).toBe('許可');
    expect(status().contains(buttons()[0] as HTMLButtonElement)).toBe(true);
  });

  it('needs-permission（denied: true）: 拒否のメッセージと「もう一度許可」ボタン', () => {
    render(
      root,
      {
        kind: 'needs-permission',
        context: single,
        origin: 'https://feeds.example.org',
        denied: true,
      },
      actions,
    );
    expect(status().textContent).toContain('許可されなかったため');
    expect(status().textContent).toContain('https://feeds.example.org');
    expect(buttons()).toHaveLength(1);
    expect(buttons()[0]?.textContent).toBe('もう一度許可');
  });

  it('needs-permission: クリックで onRequestPermission が同期的に（await なしで）呼ばれる', () => {
    render(
      root,
      {
        kind: 'needs-permission',
        context: single,
        origin: 'https://feeds.example.org',
        denied: false,
      },
      actions,
    );
    buttons()[0]?.click();
    // マイクロタスクを待たずに、すぐ呼ばれていること（ユーザー操作の扱いを失わない）
    expect(actions.onRequestPermission).toHaveBeenCalledTimes(1);
    expect(actions.onRetry).not.toHaveBeenCalled();
  });

  it('どの状態でも status 領域は 1 つだけ。ready では空のまま残す', () => {
    const states: PopupState[] = [
      { kind: 'loading', context: multi },
      { kind: 'unavailable' },
      { kind: 'no-feeds' },
      { kind: 'empty', context: multi },
      { kind: 'parse-failed', context: multi },
      { kind: 'fetch-failed', context: multi, reason: 'timeout' },
      { kind: 'redirect-blocked', context: multi },
      { kind: 'needs-permission', context: multi, origin: 'https://x.example', denied: false },
    ];
    for (const state of states) {
      render(root, state, actions);
      expect(statuses()).toHaveLength(1);
    }
    render(root, readyState(multi, []), actions);
    expect(statuses()).toHaveLength(1);
    expect(status().childNodes).toHaveLength(0);
  });
});

describe('フィードの選択肢', () => {
  it('1 つのときは select も label も出さない', () => {
    render(root, { kind: 'loading', context: single }, actions);
    expect(root.querySelector('select')).toBeNull();
    expect(root.querySelector('label')).toBeNull();
  });

  it('2 つ以上のときは label 付きの select。ラベルはタイトル、なければ URL（空文字も URL）', () => {
    render(root, readyState(multi, []), actions);
    const select = mustQuery<HTMLSelectElement>('select');
    const label = mustQuery<HTMLLabelElement>('label');
    expect(label.htmlFor).toBe(select.id);
    expect(label.textContent).toBe('フィード');
    expect(select.labels?.[0]).toBe(label);
    const options = Array.from(select.options);
    expect(options.map((o) => o.textContent)).toEqual(['フィードA', feedB.url, feedC.url]);
    expect(options.map((o) => o.value)).toEqual([feedA.url, feedB.url, feedC.url]);
  });

  it('選択中のフィードが選ばれている', () => {
    render(root, readyState(multi, []), actions);
    expect(mustQuery<HTMLSelectElement>('select').value).toBe(feedB.url);
    render(root, readyState({ feeds: multi.feeds, selected: feedA }, []), actions);
    expect(mustQuery<HTMLSelectElement>('select').value).toBe(feedA.url);
  });

  it('change でフィードの URL とともに onSelectFeed が呼ばれる', () => {
    render(root, { kind: 'loading', context: multi }, actions);
    const select = mustQuery<HTMLSelectElement>('select');
    select.value = feedC.url;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(actions.onSelectFeed).toHaveBeenCalledTimes(1);
    expect(actions.onSelectFeed).toHaveBeenCalledWith(feedC.url);
  });

  it('context のあるメッセージ状態でも選択肢を出す', () => {
    render(root, { kind: 'fetch-failed', context: multi, reason: 'network' }, actions);
    expect(root.querySelectorAll('select')).toHaveLength(1);
    render(
      root,
      { kind: 'needs-permission', context: multi, origin: 'https://x.example', denied: false },
      actions,
    );
    expect(root.querySelectorAll('select')).toHaveLength(1);
  });
});

describe('記事一覧', () => {
  const dated = item('記事1', 'https://example.com/1', new Date('2024-03-05T14:07:00Z'), 0);
  const undated = item('記事2', 'https://example.com/2', null, 1);

  it('番号付きリストに、リンクと日時を描画する', () => {
    render(root, readyState(single, [dated, undated]), actions);
    const list = mustQuery<HTMLOListElement>('ol');
    const lis = Array.from(list.querySelectorAll('li'));
    expect(lis).toHaveLength(2);
    const link0 = lis[0]?.querySelector('a');
    expect(link0?.textContent).toBe('記事1');
    expect(link0?.getAttribute('href')).toBe('https://example.com/1');
    const time = lis[0]?.querySelector('time');
    expect(time?.textContent).toBe('2024-03-05 23:07');
    expect(time?.getAttribute('datetime')).toBe('2024-03-05T14:07:00.000Z');
    expect(root.querySelector('select')).toBeNull();
  });

  it('日時のない記事には time 要素を出さない', () => {
    render(root, readyState(single, [undated]), actions);
    const li = mustQuery<HTMLLIElement>('li');
    expect(li.querySelector('time')).toBeNull();
    expect(li.textContent).toBe('記事2');
  });

  it('Invalid Date の記事にも time 要素を出さない', () => {
    render(root, readyState(single, [item('X', 'https://example.com/x', new Date(NaN))]), actions);
    expect(root.querySelector('time')).toBeNull();
    expect(mustQuery('li').textContent).toBe('X');
  });

  it('マークアップを含むタイトルは要素にならず、文字どおり表示される', () => {
    const titles = [
      '<img src=x onerror=alert(1)>',
      '<script>alert(1)</script>',
      '"quoted" \'single\' &amp; <b>bold</b>',
    ];
    const items = titles.map((t, i) =>
      item(t, `https://example.com/${String(i)}?a=1&b="2"`, null, i),
    );
    render(root, readyState(single, items), actions);
    expect(root.querySelector('img, script, b')).toBeNull();
    const links = Array.from(root.querySelectorAll('a'));
    expect(links.map((a) => a.textContent)).toEqual(titles);
    expect(links[0]?.children).toHaveLength(0);
    expect(links[2]?.getAttribute('href')).toBe('https://example.com/2?a=1&b="2"');
  });

  it('マークアップを含むフィードのタイトルと URL（選択肢、オリジン）も要素にならない', () => {
    const evil: FeedLink = {
      url: 'https://e.example/<img src=x onerror=alert(1)>',
      title: '<script>x</script>',
      format: 'rss',
    };
    const context: FeedContext = { feeds: [evil, feedA], selected: evil };
    render(
      root,
      { kind: 'needs-permission', context, origin: '<img src=x onerror=alert(1)>', denied: false },
      actions,
    );
    expect(root.querySelector('img, script')).toBeNull();
    expect(Array.from(mustQuery<HTMLSelectElement>('select').options)[0]?.textContent).toBe(
      '<script>x</script>',
    );
    expect(status().textContent).toContain('<img src=x onerror=alert(1)>');
  });

  it('http(s) 以外の URL はリンクにせず、タイトルを文字として表示する（多層防御）', () => {
    const items = [
      item('js', 'javascript:alert(1)', null, 0),
      item('data', 'data:text/html,<b>x</b>', null, 1),
      item('bad', 'not a url', null, 2),
      item('ok', 'http://example.com/ok', null, 3),
    ];
    render(root, readyState(single, items), actions);
    const lis = Array.from(root.querySelectorAll('li'));
    expect(lis.map((li) => li.textContent)).toEqual(['js', 'data', 'bad', 'ok']);
    expect(Array.from(root.querySelectorAll('a')).map((a) => a.getAttribute('href'))).toEqual([
      'http://example.com/ok',
    ]);
    expect(root.querySelector('[href^="javascript"]')).toBeNull();
  });

  it('redirect-blocked でフィードの URL が http(s) 以外ならリンクにしない', () => {
    const bad: FeedLink = { url: 'javascript:alert(1)', title: null, format: 'rss' };
    render(root, { kind: 'redirect-blocked', context: { feeds: [bad], selected: bad } }, actions);
    expect(root.querySelector('a')).toBeNull();
  });
});

describe('もっと見る', () => {
  // 日時付きの記事を n 件作る（order は 0 始まり）
  function manyItems(n: number): FeedItem[] {
    return Array.from({ length: n }, (_, i) =>
      item(
        `記事${String(i + 1)}`,
        `https://example.com/${String(i + 1)}`,
        new Date(Date.UTC(2024, 2, 5, 14, 7 - i)),
        i,
      ),
    );
  }

  it('未表示の記事があるときは、一覧の直後に「もっと見る」ボタンを置く', () => {
    render(root, readyState(single, manyItems(10), { total: 25 }), actions);
    expect(buttons()).toHaveLength(1);
    const button = buttons()[0] as HTMLButtonElement;
    expect(button.textContent).toBe('もっと見る');
    expect(button.type).toBe('button');
    expect(button.getAttribute('type')).toBe('button');
    expect(button.previousElementSibling).toBe(mustQuery('ol'));
    expect(root.lastElementChild).toBe(button);
    expect(Array.from(root.children).map((el) => el.tagName)).toEqual(['DIV', 'OL', 'BUTTON']);
    // status 領域の中には置かない
    expect(status().contains(button)).toBe(false);
  });

  it('フィード選択があるときも、並びは セレクタ → status → ol → ボタン', () => {
    render(root, readyState(multi, manyItems(10), { total: 11 }), actions);
    expect(Array.from(root.children).map((el) => el.tagName)).toEqual([
      'DIV',
      'DIV',
      'OL',
      'BUTTON',
    ]);
    expect(root.children[1]).toBe(status());
  });

  it('ボタンの click で onShowMore が 1 回呼ばれ、ほかのアクションは呼ばれない', () => {
    render(root, readyState(single, manyItems(10), { total: 25 }), actions);
    buttons()[0]?.click();
    expect(actions.onShowMore).toHaveBeenCalledTimes(1);
    expect(actions.onRetry).not.toHaveBeenCalled();
    expect(actions.onRequestPermission).not.toHaveBeenCalled();
    expect(actions.onOpenItem).not.toHaveBeenCalled();
  });

  it('すべて表示しているとき（items.length === total）はボタンを出さない', () => {
    render(root, readyState(single, manyItems(10)), actions);
    expect(buttons()).toHaveLength(0);
    render(root, readyState(single, manyItems(25), { added: 5 }), actions);
    expect(buttons()).toHaveLength(0);
    expect(root.querySelectorAll('li')).toHaveLength(25);
  });

  it('記事が 10 件以下のフィード（items.length === total）ではボタンを出さない', () => {
    render(root, readyState(single, manyItems(3)), actions);
    expect(buttons()).toHaveLength(0);
  });

  it('再描画してもボタンは重複せず、クリックも 1 回だけ働く', () => {
    const state = readyState(single, manyItems(10), { total: 25 });
    render(root, state, actions);
    render(root, state, actions);
    expect(buttons()).toHaveLength(1);
    buttons()[0]?.click();
    expect(actions.onShowMore).toHaveBeenCalledTimes(1);
  });

  it('すべて表示した状態へ再描画すると、ボタンが消える', () => {
    render(root, readyState(single, manyItems(20), { total: 25, added: 10 }), actions);
    expect(buttons()).toHaveLength(1);
    render(root, readyState(single, manyItems(25), { total: 25, added: 5 }), actions);
    expect(buttons()).toHaveLength(0);
  });

  it('追加された記事（11 件目以降）も同じ形式（リンクと日時）で描画され、クリックで onOpenItem が呼ばれる', () => {
    render(root, readyState(single, manyItems(20), { total: 25, added: 10 }), actions);
    const lis = Array.from(root.querySelectorAll('li'));
    expect(lis).toHaveLength(20);
    const eleventh = lis[10] as HTMLLIElement;
    const link = eleventh.querySelector('a');
    expect(link?.textContent).toBe('記事11');
    expect(link?.getAttribute('href')).toBe('https://example.com/11');
    const time = eleventh.querySelector('time');
    expect(time?.getAttribute('datetime')).toBe('2024-03-05T13:57:00.000Z');
    expect(time?.textContent).toBe('2024-03-05 22:57');
    // 先頭の記事と同じ構造
    expect(Array.from(eleventh.children).map((el) => el.tagName)).toEqual(
      Array.from((lis[0] as HTMLLIElement).children).map((el) => el.tagName),
    );
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    link?.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(actions.onOpenItem).toHaveBeenCalledWith('https://example.com/11', {
      background: false,
    });
    const last = lis[19]?.querySelector('a');
    last?.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true }),
    );
    expect(actions.onOpenItem).toHaveBeenLastCalledWith('https://example.com/20', {
      background: true,
    });
    expect(actions.onShowMore).not.toHaveBeenCalled();
  });
});

describe('追加後のフォーカスと読み上げ', () => {
  function manyItems(n: number): FeedItem[] {
    return Array.from({ length: n }, (_, i) =>
      item(`記事${String(i + 1)}`, `https://example.com/${String(i + 1)}`, null, i),
    );
  }
  function outsideButton(): HTMLButtonElement {
    const outside = document.createElement('button');
    outside.type = 'button';
    document.body.append(outside);
    outside.focus();
    expect(document.activeElement).toBe(outside);
    return outside;
  }

  it('added > 0 のとき、追加された最初の記事（11 件目）のリンクにフォーカスを移す', () => {
    render(root, readyState(single, manyItems(10), { total: 25 }), actions);
    render(root, readyState(single, manyItems(20), { total: 25, added: 10 }), actions);
    const eleventh = root.querySelectorAll('li')[10]?.querySelector('a');
    expect(eleventh?.textContent).toBe('記事11');
    expect(document.activeElement).toBe(eleventh);
  });

  it('最後の追加（5 件）でも、追加された最初の記事（21 件目）にフォーカスを移す', () => {
    render(root, readyState(single, manyItems(25), { total: 25, added: 5 }), actions);
    const first = root.querySelectorAll('li')[20]?.querySelector('a');
    expect(first?.textContent).toBe('記事21');
    expect(document.activeElement).toBe(first);
  });

  it('added > 0 のとき、同じ status 領域に visually-hidden の p 1 つで追加件数を入れる', () => {
    render(root, readyState(single, manyItems(10), { total: 25 }), actions);
    const before = status();
    expect(before.childNodes).toHaveLength(0);
    render(root, readyState(single, manyItems(20), { total: 25, added: 10 }), actions);
    const region = status();
    expect(region).toBe(before);
    expect(region.children).toHaveLength(1);
    expect(region.childNodes).toHaveLength(1);
    const p = region.firstElementChild;
    expect(p?.tagName).toBe('P');
    expect(p?.classList.contains('visually-hidden')).toBe(true);
    expect(p?.textContent).toBe('10 件の記事を追加しました（20 / 25 件を表示中）');
  });

  it('続く added 0 の描画では status 領域が空に戻り、フォーカスは動かさない', () => {
    render(root, readyState(single, manyItems(20), { total: 25, added: 10 }), actions);
    const region = status();
    const outside = outsideButton();
    render(root, readyState(single, manyItems(10), { total: 25 }), actions);
    expect(status()).toBe(region);
    expect(region.childNodes).toHaveLength(0);
    expect(document.activeElement).toBe(outside);
  });

  it('added 0 の最初の描画ではフォーカスを動かさない', () => {
    const outside = outsideButton();
    render(root, readyState(single, manyItems(10), { total: 25 }), actions);
    expect(document.activeElement).toBe(outside);
    expect(status().childNodes).toHaveLength(0);
  });

  it('追加された最初の記事にリンクがない（http(s) 以外）ときは、li に tabindex="-1" を付けてフォーカスする', () => {
    const items = [
      ...manyItems(10),
      item('危険', 'javascript:alert(1)', null, 10),
      ...manyItems(15).slice(11),
    ];
    render(root, readyState(single, items, { total: 25, added: 5 }), actions);
    const li = root.querySelectorAll('li')[10] as HTMLLIElement;
    expect(li.querySelector('a')).toBeNull();
    expect(li.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(li);
  });

  it('リンクのある記事の li には tabindex を付けない', () => {
    render(root, readyState(single, manyItems(20), { total: 25, added: 10 }), actions);
    expect(root.querySelectorAll('li[tabindex]')).toHaveLength(0);
  });
});

describe('リンクのクリック', () => {
  const url = 'https://example.com/1';
  function setup(): HTMLAnchorElement {
    render(root, readyState(single, [item('記事', url, null)]), actions);
    return mustQuery<HTMLAnchorElement>('a');
  }
  function fire(link: Element, type: string, init: MouseEventInit): MouseEvent {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
    link.dispatchEvent(event);
    return event;
  }

  it('通常のクリックは既定の動作を止めて前面で開く', () => {
    const link = setup();
    const event = fire(link, 'click', { button: 0 });
    expect(event.defaultPrevented).toBe(true);
    expect(actions.onOpenItem).toHaveBeenCalledTimes(1);
    expect(actions.onOpenItem).toHaveBeenCalledWith(url, { background: false });
  });

  it('Enter キー相当（修飾キーなしの click）は前面で開く', () => {
    const link = setup();
    link.click();
    expect(actions.onOpenItem).toHaveBeenCalledWith(url, { background: false });
  });

  it('Cmd + クリックは背面で開く', () => {
    const event = fire(setup(), 'click', { metaKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(actions.onOpenItem).toHaveBeenCalledWith(url, { background: true });
  });

  it('Ctrl + クリック（Ctrl + Enter も同じ click）は背面で開く', () => {
    const event = fire(setup(), 'click', { ctrlKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(actions.onOpenItem).toHaveBeenCalledWith(url, { background: true });
  });

  it('Shift / Alt + クリックは通常のクリックと同じ（既定を止めて前面で開く）', () => {
    const link = setup();
    expect(fire(link, 'click', { shiftKey: true }).defaultPrevented).toBe(true);
    expect(fire(link, 'click', { altKey: true }).defaultPrevented).toBe(true);
    expect(actions.onOpenItem).toHaveBeenNthCalledWith(1, url, { background: false });
    expect(actions.onOpenItem).toHaveBeenNthCalledWith(2, url, { background: false });
  });

  it('中クリック（auxclick の button 1）は既定を止めて背面で開く', () => {
    const event = fire(setup(), 'auxclick', { button: 1 });
    expect(event.defaultPrevented).toBe(true);
    expect(actions.onOpenItem).toHaveBeenCalledTimes(1);
    expect(actions.onOpenItem).toHaveBeenCalledWith(url, { background: true });
  });

  it('右クリック（auxclick の button 2 と contextmenu）は何もしない', () => {
    const link = setup();
    expect(fire(link, 'auxclick', { button: 2 }).defaultPrevented).toBe(false);
    expect(fire(link, 'contextmenu', { button: 2 }).defaultPrevented).toBe(false);
    expect(actions.onOpenItem).not.toHaveBeenCalled();
  });
});

describe('再描画', () => {
  it('前の内容を置き換え、古いノードを残さない', () => {
    render(root, readyState(multi, [item('A', 'https://example.com/a', null)]), actions);
    render(root, { kind: 'no-feeds' }, actions);
    expect(root.querySelector('ol')).toBeNull();
    expect(root.querySelector('select')).toBeNull();
    expect(root.children).toHaveLength(1);
    expect(status().textContent).toBe('このページにはフィードが見つかりません');
  });

  it('同じ状態を 2 回描画しても要素は重複せず、クリックでリスナーも 1 回だけ働く', () => {
    const state: PopupState = { kind: 'fetch-failed', context: multi, reason: 'timeout' };
    render(root, state, actions);
    const first = root.textContent;
    render(root, state, actions);
    expect(root.querySelectorAll('button')).toHaveLength(1);
    expect(root.querySelectorAll('select')).toHaveLength(1);
    expect(statuses()).toHaveLength(1);
    expect(root.textContent).toBe(first);
    buttons()[0]?.click();
    expect(actions.onRetry).toHaveBeenCalledTimes(1);
  });

  it('記事一覧を 2 回描画しても li は重複しない', () => {
    const state: PopupState = readyState(single, [
      item('A', 'https://example.com/a', null),
      item('B', 'https://example.com/b', null),
    ]);
    render(root, state, actions);
    render(root, state, actions);
    expect(root.querySelectorAll('li')).toHaveLength(2);
    mustQuery('a').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(actions.onOpenItem).toHaveBeenCalledTimes(1);
  });

  it('root 以外の要素（兄弟）には触れない', () => {
    const sibling = document.createElement('h1');
    sibling.textContent = '最近の記事';
    document.body.prepend(sibling);
    render(root, { kind: 'unavailable' }, actions);
    expect(document.body.firstElementChild).toBe(sibling);
    expect(sibling.textContent).toBe('最近の記事');
  });

  it('root の ownerDocument で要素を作る（別の document でも動く）', () => {
    const other = document.implementation.createHTMLDocument('x');
    const otherRoot = other.createElement('div');
    other.body.append(otherRoot);
    render(otherRoot, { kind: 'unavailable' }, actions);
    expect(otherRoot.querySelector('[role="status"]')?.ownerDocument).toBe(other);
    expect(otherRoot.textContent).toBe('このページでは使用できません');
  });
});

describe('永続的な status 領域', () => {
  const sequence: PopupState[] = [
    { kind: 'loading', context: multi },
    { kind: 'fetch-failed', context: multi, reason: 'timeout' },
    { kind: 'loading', context: multi },
    readyState(multi, [item('A', 'https://example.com/a', null)]),
    { kind: 'no-feeds' },
  ];

  it('何度描画しても同じノードが 1 つだけ存在する', () => {
    render(root, sequence[0] as PopupState, actions);
    const first = status();
    for (const state of sequence) {
      render(root, state, actions);
      expect(statuses()).toHaveLength(1);
      expect(status()).toBe(first);
      expect(first.parentNode).toBe(root);
    }
  });

  it('status ノードは root から外されも再挿入もされない', () => {
    render(root, sequence[0] as PopupState, actions);
    const node = status();
    const observer = new MutationObserver(() => undefined);
    observer.observe(root, { childList: true });
    for (const state of sequence) {
      render(root, state, actions);
      const records = observer.takeRecords();
      for (const record of records) {
        expect(Array.from(record.removedNodes)).not.toContain(node);
        expect(Array.from(record.addedNodes)).not.toContain(node);
      }
    }
    observer.disconnect();
  });

  it('ready: 空の status の後ろに ol が続く', () => {
    render(root, readyState(single, [item('A', 'https://example.com/a', null)]), actions);
    expect(status().childNodes).toHaveLength(0);
    expect(Array.from(root.children).map((el) => el.tagName)).toEqual(['DIV', 'OL']);
    expect(root.children[0]).toBe(status());
  });

  it('DOM の順序: セレクタ → status → progress / ol', () => {
    render(root, { kind: 'loading', context: multi }, actions);
    expect(Array.from(root.children).map((el) => el.tagName)).toEqual(['DIV', 'DIV', 'PROGRESS']);
    expect(root.children[1]).toBe(status());
    expect(root.children[0]?.querySelector('select')).not.toBeNull();
    render(root, readyState(multi, []), actions);
    expect(Array.from(root.children).map((el) => el.tagName)).toEqual(['DIV', 'DIV', 'OL']);
    expect(root.children[1]).toBe(status());
    render(root, { kind: 'loading', context: single }, actions);
    expect(Array.from(root.children).map((el) => el.tagName)).toEqual(['DIV', 'PROGRESS']);
    expect(root.children[0]).toBe(status());
  });

  it('message 状態から ready へ変えると、古い文言やボタンが残らない', () => {
    render(root, { kind: 'fetch-failed', context: single, reason: 'timeout' }, actions);
    expect(buttons()).toHaveLength(1);
    render(root, readyState(single, []), actions);
    expect(status().childNodes).toHaveLength(0);
    expect(status().textContent).toBe('');
    expect(buttons()).toHaveLength(0);
  });

  it('needs-permission から fetch-failed へ変えると、許可ボタンが消え再試行が働く', () => {
    render(
      root,
      { kind: 'needs-permission', context: single, origin: 'https://x.example', denied: false },
      actions,
    );
    render(root, { kind: 'fetch-failed', context: single, reason: 'network' }, actions);
    expect(buttons()).toHaveLength(1);
    expect(buttons()[0]?.textContent).toBe(MESSAGES.retry);
    expect(status().textContent).not.toContain('アクセス許可');
    buttons()[0]?.click();
    expect(actions.onRetry).toHaveBeenCalledTimes(1);
    expect(actions.onRequestPermission).not.toHaveBeenCalled();
  });

  it('root が外部から空にされても、次の描画で同じ status ノードを再接続する', () => {
    render(root, { kind: 'loading', context: single }, actions);
    const node = status();
    root.replaceChildren();
    render(root, { kind: 'no-feeds' }, actions);
    expect(statuses()).toHaveLength(1);
    expect(status()).toBe(node);
    expect(node.textContent).toBe(MESSAGES.noFeeds);
    expect(root.children).toHaveLength(1);
  });

  it('別の root には別の status 領域ができる', () => {
    render(root, { kind: 'unavailable' }, actions);
    const otherRoot = document.createElement('div');
    document.body.append(otherRoot);
    render(otherRoot, { kind: 'unavailable' }, actions);
    expect(otherRoot.querySelector('[role="status"]')).not.toBe(status());
    expect(otherRoot.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(statuses()).toHaveLength(1);
  });
});
