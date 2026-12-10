# Design Document

## Overview
**Purpose**: 既存の Feed Link Popup の記事一覧に「もっと見る」ボタンを加え、フィードに含まれる 11 件目以降の記事を、ユーザーの操作に応じて 10 件ずつ表示できるようにする。

**Users**: 最近の記事をざっと見たあと、もう少し古い記事まで遡りたい閲覧中のユーザー。キーボードやスクリーンリーダーの利用者も同じ操作で使える。

**Impact**: `PopupState` の `ready` 状態に「全件数」と「直前に追加した件数」を加え、`PopupActions` に `onShowMore` を加える。controller は並べ替え済みの全件を保持し、render はボタン、フォーカス移動、読み上げを担う。フィードの取得、解析、並べ替えの規則、記事の開き方は変えない。

### Goals
- 最初は上位 10 件を表示し、「もっと見る」を押すたびに次の最大 10 件を末尾に追加する（1.1〜1.8）
- 新しい取得結果は常に 10 件から始め、表示件数を保存しない（2.1〜2.4）
- 追加した記事へフォーカスを移し、追加件数を読み上げる（3.1〜3.3）

### Non-Goals
- フィードの次ページの取得、無限スクロール、表示件数の設定画面と保存
- 並び順、日時の表示、記事の除外ルール、記事の開き方の変更（既存の feed-link-popup の Requirement 4、5 のまま）
- 差分描画や view transition による追加のアニメーション

## Boundary Commitments

### This Spec Owns
- 表示件数の状態（初期値 10、増分 10、取得ごとのリセット）と、その状態遷移 `onShowMore`
- `ready` 状態の契約の拡張（`total`、`added` の追加）
- 「もっと見る」ボタンの表示条件と描画、追加後のフォーカス移動、追加件数の読み上げ文言
- 上記に必要な CSS（ボタンの配置、visually hidden ユーティリティ、読み上げ専用時の status 領域の枠の非表示）

### Out of Boundary
- フィードの取得、文字コード、解析、記事の有効・無効の判定（`src/net/`、`src/feed/`）。`selectLatest` の並べ替え規則も変更しない
- アクセス許可、pending の保存、フィードの検出（`src/chrome/`）
- `ready` 以外の状態の表示と文言
- popup の開き直しをまたぐ状態の保持（そもそも持たない）

### Allowed Dependencies
- `src/popup/controller.ts` は既存どおり `src/feed/select-latest.ts`（`selectLatest`、`MAX_ITEMS`）と `src/feed/types.ts` を使う。新たに `chrome` やストレージを参照しない
- `src/popup/render.ts` は controller の型（`PopupState`、`PopupActions`）だけに依存する。render は件数の計算をせず、状態の値をそのまま描画する
- 実行時の依存ライブラリは追加しない

### Revalidation Triggers
- `PopupState` の `ready` の形、または `PopupActions` の形の変更（render、main、各テストに影響する）
- `MAX_ITEMS` の値の変更（初期件数と増分の両方が変わる）
- status 領域の使い方の変更（ライブリージョンを 1 つにする方針）
- 既存の `.kiro/specs/feed-link-popup/design.md` に記載された `PopupState` / `PopupActions` の契約は、本拡張に合わせて更新が必要

## Architecture

### Existing Architecture Analysis
- 依存の向きは `popup/main` → `popup/render` → `popup/controller` → アダプタ / `net` / `feed`。controller は状態を `onState` で通知し、render は状態から DOM を作り直す
- 取得のたびに `beginFetch` が世代番号を進め、古い結果を捨てる。フィードの切り替え、再試行、許可後の再開はすべて `refetch` → `beginFetch` を通る
- `render` は status 領域（`role="status"`）を root ごとに 1 つ使い回し、それ以外を毎回作り直す

### Architecture Pattern & Boundary Map

```mermaid
graph TB
    User --> ShowMoreButton
    ShowMoreButton --> Actions
    Actions --> Controller
    Controller --> Listing
    Controller --> SelectLatest
    Controller --> OnState
    OnState --> Render
    Render --> ItemList
    Render --> ShowMoreButton
    Render --> StatusRegion
```

**Architecture Integration**:
- Selected pattern: 既存の「controller が状態を持ち、render が状態を描画する」一方向の流れに、表示件数の状態を足す
- Domain/feature boundaries: 件数の計算とリセットは controller、ボタン・フォーカス・読み上げは render。両者の契約は `ready` 状態と `onShowMore` だけ
- Existing patterns preserved: 依存の注入、世代番号による古い結果の破棄、status 領域の使い回し、`textContent` による描画
- New components rationale: 新しいファイルは作らない。既存の controller と render の責務の範囲に収まる
- Steering compliance: 描画は状態を受け取る関数のまま。状態を保存しない（product.md「購読しない」）

### Technology Stack

| Layer | Choice / Version | Role in Feature | Notes |
|-------|------------------|-----------------|-------|
| Frontend | TypeScript（strict）、素の DOM API | 状態遷移と描画 | 既存どおり。新しい依存なし |
| Styling | 素の CSS（`:has()`、`clip-path`） | ボタン配置と visually hidden | Chrome 105 以降で `:has()` が使える。対象は Chrome のみ |

## File Structure Plan

### Modified Files
- `src/popup/controller.ts` — `ready` 状態に `total`、`added` を追加。`PopupActions` に `onShowMore` を追加。並べ替え済みの全件と表示件数の保持、`onShowMore` の状態遷移、取得開始時の破棄
- `src/popup/render.ts` — `MESSAGES` に `showMore` と `itemsAdded` を追加。`ready` の描画にボタン、追加後のフォーカス移動、status 領域への読み上げ文を追加
- `src/popup/popup.css` — 「もっと見る」ボタンの配置、`.visually-hidden` ユーティリティ、読み上げ専用の文だけを持つ status 領域の枠を消す規則
- `src/popup/controller.test.ts` — `onShowMore` と件数のリセットのテストを追加。既存の `ready` の検査を新しい形に合わせる
- `src/popup/render.test.ts` — ボタン、フォーカス、読み上げのテストを追加。既存の `ready` の組み立てに `total`、`added` を追加
- `.kiro/specs/feed-link-popup/design.md` — `PopupState` と `PopupActions` の契約を本拡張に合わせて更新（ドキュメントのみ）

`src/popup/main.ts` は `render` に `actions` をそのまま渡しているため変更しない。`src/feed/` 以下も変更しない。

## System Flows

```mermaid
stateDiagram-v2
    [*] --> Loading
    Loading --> ReadyFirst: 取得と解析に成功
    ReadyFirst --> ReadyMore: onShowMore かつ 未表示あり
    ReadyMore --> ReadyMore: onShowMore かつ 未表示あり
    ReadyFirst --> Loading: 切り替え 再試行
    ReadyMore --> Loading: 切り替え 再試行
```

- `ReadyFirst` は `added = 0`、表示 `min(10, total)` 件。`ReadyMore` は `added > 0`
- 未表示がないときの `onShowMore`、`ready` 以外の状態での `onShowMore` は何もしない（状態を通知しない）
- `Loading` に戻ると保持していた全件は破棄され、次の `ready` は再び 10 件から始まる（2.1、2.2）。popup の開き直しでは controller が新しく作られる（2.3）

## Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 1.1 | 最初は上位 10 件 | Controller | `ready.items` | Loading → ReadyFirst |
| 1.2 | 未表示があればボタンを表示 | Render | `ready.total`、`ready.items` | — |
| 1.3 | 押すと次の最大 10 件を末尾に追加 | Controller、Render | `onShowMore` | ReadyFirst → ReadyMore |
| 1.4 | 表示済みの順序と内容を変えない | Controller | `ready.items`（先頭は前回と同じ） | — |
| 1.5 | 未表示がなければボタンなし | Render | `ready.total`、`ready.items` | — |
| 1.6 | 10 件以下ならすべて表示しボタンなし | Controller、Render | `ready` | — |
| 1.7 | 再取得せずすぐ表示 | Controller | `onShowMore`（同期で通知） | — |
| 1.8 | 追加分も同じ形式・同じ開き方 | Render | `createItem`、`onOpenItem` | — |
| 2.1 | フィード切り替えで 10 件から | Controller | `onSelectFeed` → `beginFetch` | ReadyMore → Loading |
| 2.2 | 再試行・許可後の再開で 10 件から | Controller | `onRetry`、`onRequestPermission` → `beginFetch` | ReadyMore → Loading |
| 2.3 | 開き直しで 10 件から | Controller | `startController`（新規の状態） | [*] → Loading |
| 2.4 | 表示件数を保存しない | Controller | クロージャ内の変数のみ | — |
| 3.1 | キーボードで押せるボタン | Render | ネイティブの `<button type="button">` | — |
| 3.2 | 追加された最初の記事にフォーカス | Render | `ready.added` | — |
| 3.3 | 追加と件数を読み上げ | Render、CSS | `MESSAGES.itemsAdded`、status 領域 | — |

## Components and Interfaces

| Component | Domain/Layer | Intent | Req Coverage | Key Dependencies | Contracts |
|-----------|--------------|--------|--------------|------------------|-----------|
| Controller（`controller.ts`） | popup / 状態遷移 | 表示件数を持ち、`onShowMore` で次の `ready` を通知する | 1.1, 1.3, 1.4, 1.6, 1.7, 2.1–2.4 | `selectLatest`、`MAX_ITEMS`（P0） | Service, State |
| Render（`render.ts`） | popup / 描画 | ボタン、フォーカス移動、読み上げを描画する | 1.2, 1.3, 1.5, 1.6, 1.8, 3.1–3.3 | Controller の型（P0） | State（入力のみ） |
| Popup CSS（`popup.css`） | popup / 表示 | ボタンの配置と visually hidden | 3.3 | — | — |

### popup / 状態遷移

#### Controller

| Field | Detail |
|-------|--------|
| Intent | 並べ替え済みの全件と表示件数を保持し、`ready` 状態として通知する |
| Requirements | 1.1, 1.3, 1.4, 1.6, 1.7, 2.1, 2.2, 2.3, 2.4 |

**Responsibilities & Constraints**
- 解析に成功したら `selectLatest(parsed.items, Infinity)` で全件を並べ替え、0 件なら既存どおり `empty`、1 件以上なら先頭 `min(MAX_ITEMS, total)` 件を `added: 0` の `ready` として通知する
- 保持する一覧（`listing`）は `beginFetch` の開始時に `null` に戻す。これで切り替え、再試行、許可後の再開のすべてで 10 件から始まる
- 表示件数は controller のクロージャ内の変数だけに持ち、`chrome.storage` などに保存しない
- `onShowMore` は同期的に次の `ready` を通知する。ネットワークにはアクセスしない

**Dependencies**
- Inbound: Render — ボタンの押下で `onShowMore` を呼ぶ（P0）
- Outbound: `selectLatest`、`MAX_ITEMS`（`src/feed/select-latest.ts`）— 並べ替えと件数の単位（P0）

**Contracts**: Service [x] / State [x]

##### Service Interface
```typescript
export type PopupState =
  // …既存の状態は変更なし…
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
  onRequestPermission(): void;
  onRetry(): void;
  onOpenItem(url: string, options: OpenTabOptions): void;
  /** 次の最大 MAX_ITEMS 件を表示する。ready 表示中で未表示があるときだけ働く */
  onShowMore(): void;
}
```
- Preconditions: `onShowMore` は、最後に通知した状態が `ready` で、`items.length < total` のときだけ状態を変える。それ以外は何もしない
- Postconditions: `onShowMore` が働いたとき、新しい `ready` の `items` は前回の `items` を先頭にそのまま含み、`items.length = min(前回 + MAX_ITEMS, total)`、`added = items.length - 前回の items.length`、`context` と `total` は前回と同じ
- Invariants: `ready` では `1 <= items.length <= total`、`0 <= added <= MAX_ITEMS`、`added > 0` なら `added < items.length`（追加の前に少なくとも 10 件を表示している）

##### State Management
- State model: クロージャ内の `listing: { context: FeedContext; all: readonly FeedItem[]; shown: number } | null`
- Persistence & consistency: 保存しない。`beginFetch` で `null` に戻し、`ok` で解析に成功して 1 件以上あるときだけ設定する
- Concurrency strategy: 既存の世代番号で古い取得結果は捨てられるため、`listing` が古いフィードのものになることはない。取得中（`listing === null`）の `onShowMore` は無視する

**Implementation Notes**
- Integration: `onShowMore` は `actions` オブジェクトに追加する。`main.ts` は変更不要
- Validation: 25 件のフィードで `ready`（10）→ `onShowMore`（20、added 10）→ `onShowMore`（25、added 5）→ `onShowMore`（通知なし）。切り替え・再試行後は 10 件、added 0
- Risks: `ready` の形の変更で既存テストがコンパイルエラーになる。同じタスクで修正する

### popup / 描画

#### Render（summary）

| Field | Detail |
|-------|--------|
| Intent | `ready` の描画にボタン、追加後のフォーカス移動、追加の読み上げを加える |
| Requirements | 1.2, 1.3, 1.5, 1.6, 1.8, 3.1, 3.2, 3.3 |

**Implementation Notes**
- 文言: `MESSAGES.showMore = 'もっと見る'`、`MESSAGES.itemsAdded(added, shown, total)` = `「{added} 件の記事を追加しました（{shown} / {total} 件を表示中）」`。表示中の件数を含めるので、追加のたびに文言が変わる
- 並び: 既存の `[フィード選択] → [status 領域] → [記事一覧]` の後ろに、`items.length < total` のときだけ「もっと見る」ボタン（`type="button"`、既存の `createButton`）を置く。独自のキーボードハンドラは付けない（3.1）
- 追加の記事は既存の `createItem` で描画する（1.8）
- フォーカス（3.2）: `added > 0` のとき、描画の最後に `items.length - added` 番目の `<li>` のリンクへ `focus()` する。`FeedItem.url` は http(s) であることが保証されている（既存の 4.11）のでリンクは必ずある。防御として、リンクがなければ `<li>` に `tabindex="-1"` を付けてフォーカスする
- 読み上げ（3.3）: `added > 0` のとき、status 領域の中身を `class="visually-hidden"` の `<p>`（`itemsAdded` の文）にする。`added = 0` の `ready` では、既存どおり status 領域を空にする
- render は件数を計算しない。ボタンの有無は `items.length < total`、フォーカスと読み上げは `added` だけで決める

#### Popup CSS（summary）
- `.visually-hidden`（`position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap;`）を追加する。`display: none` は使わない
- `[role='status']:has(> .visually-hidden:only-child)` は枠と余白を消す（既存の `:empty` と同じ見た目）
- 一覧の後ろのボタンに上の余白を付ける（例: `ol + button { margin-top: 8px; }`）

## Error Handling
- 本拡張で新しい失敗経路は生まれない（ネットワークにも保存にもアクセスしない）
- 想定外の呼び出し（`ready` 以外での `onShowMore`、未表示がないときの `onShowMore`、二重押し）は、何もしないことで安全に扱う。既存の状態は変わらない

## Testing Strategy

### Unit Tests（`controller.test.ts`）
- 25 件の有効な記事: 最初の `ready` は 10 件・`total 25`・`added 0`（1.1）。`onShowMore` で 20 件・`added 10`、さらに 25 件・`added 5`。先頭は前回と同じ記事が同じ順（1.3、1.4）。それ以上の `onShowMore` は状態を通知しない（1.5）
- 10 件ちょうど、9 件: `items.length === total`、`added 0`（1.6）
- `onShowMore` は `fetchFeed` を呼ばず、同期的に通知する（1.7）
- 20 件に増やしたあと、別フィードの選択、再試行、許可後の再開で、次の `ready` は 10 件・`added 0`（2.1、2.2）
- 取得中（`loading`）や `fetch-failed` 中の `onShowMore` は何もしない
- 2.3: 同じ依存で `startController` を 2 回呼ぶと、2 回目の最初の `ready` は 10 件・`added 0`（前回の表示件数を引き継がない）
- 2.4: `onShowMore` の前後で `savePending` が呼ばれないこと（controller が持つ保存の手段は pending だけで、表示件数は保存しない）

### Unit Tests（`render.test.ts`）
- `items.length < total` でボタン「もっと見る」が一覧の後ろに出る。`items.length === total` では出ない（1.2、1.5、1.6）
- ボタンの click で `onShowMore` が呼ばれる。ボタンは `<button type="button">`（3.1）
- `added > 0` で、`items.length - added` 番目の記事のリンクが `document.activeElement` になる（3.2）。`added 0` ではフォーカスを動かさない
- `added > 0` で status 領域に `itemsAdded` の文が `.visually-hidden` の `<p>` で入り、領域の要素自体は使い回される（3.3）。続く `added 0` の描画で空に戻る
- 追加された記事も既存と同じ構造（リンク、`<time>`）で、クリックで `onOpenItem` が呼ばれる（1.8）

### Manual Check（Chrome、`dist/` を読み込み）
- 20 件以上の記事を含むフィードを持つサイトで、10 → 20 → … と増え、最後にボタンが消えること
- キーボードだけで「もっと見る」を押し、追加された最初の記事にフォーカスが移ること。VoiceOver で追加の文が読み上げられること
- フィードを切り替えると 10 件に戻ること
