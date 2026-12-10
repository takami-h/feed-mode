# Design Document: feed-link-popup

## Overview
**Purpose**: 閲覧中のページで宣言されている RSS / Atom フィードを、購読せずにその場で取得し、最近の記事リンクを最大 10 件ポップアップに表示する。（拡張: 「もっと見る」で続きを 10 件ずつ表示する。詳細は `.kiro/specs/feed-link-popup-load-more/`）
**Users**: 「このサイトの最近の記事をざっと見たい」閲覧者が、ツールバーのアイコンをクリックして使う。
**Impact**: greenfield。Chrome 拡張機能（Manifest V3）を新しく作る。

### Goals
- アイコンのクリックから記事一覧の表示までを、popup 1 画面で完結させる
- インストール時の権限警告を最小限（`activeTab`、`scripting`、`storage` のみ）に抑え、別オリジンへのアクセスはユーザー操作をきっかけに実行時に得る
- Shift_JIS / EUC-JP を含む実在の RSS 2.0 / RSS 1.0 / Atom フィードを、文字化けや XSS なしに表示する

### Non-Goals
- 購読、既読管理、通知、バックグラウンドでの定期取得、キャッシュ
- `<link rel="alternate">` 以外の方法でのフィード検出、フィード XML のページそのものへの対応
- 複数フィードのマージ、記事本文のプレビュー、Side Panel、Chrome 以外のブラウザ、i18n

## Boundary Commitments

### This Spec Owns
- 拡張機能の骨格（manifest、popup、ビルド、lint、テストの設定）
- アクティブタブからのフィード宣言の抽出（絶対 URL への解決、重複の除去）
- フィードの取得（同一オリジンの判定、ホスト権限の確認と要求、10 秒のタイムアウト、リダイレクトによる失敗の判別、文字コードのデコード）
- RSS 2.0 / RSS 1.0 / Atom を、正規化した `FeedItem` に変換する処理（日付の補正、リンクの解決と検証、タイトルの補完）
- 記事の並べ替えと上位 10 件の抽出（拡張 `feed-link-popup-load-more` で、全件を並べ替えて先頭から 10 件ずつ表示する形に変わった）
- popup の状態遷移と描画、記事を新しいタブで開く処理
- 許可要求中の一時状態（`chrome.storage.session` の `pending:<tabId>`）

### Out of Boundary
- 永続ストレージ（`chrome.storage.local` / `sync`）、service worker、content script の常駐
- `webRequest` などの追加権限によるリダイレクト先の特定
- 記事本文の HTML の描画、HTML のサニタイズ（マークアップはすべてテキストとして扱う）
- 不正な XML の修復（未定義エンティティの補完など）

### Allowed Dependencies
- Chrome Extensions API: `action`、`scripting`、`tabs`（`create` と `query` のみ）、`permissions`、`storage.session`
- Web 標準: `fetch`、`AbortSignal.timeout`、`TextDecoder`、`DOMParser`、`URL`
- 実行時の外部ライブラリはなし。開発時の依存は Vite、TypeScript、Vitest、jsdom、@types/chrome、ESLint、Prettier のみ
- 依存の向き（後述）に違反する import は禁止する

### Revalidation Triggers
- `FeedItem` / `FeedLink` / `PopupState` の形を変えるとき
- manifest の `permissions` / `optional_host_permissions` / CSP を変えるとき（インストール時の警告と要件 6.1 に影響する）
- popup 以外のコンテキスト（service worker、content script）を追加するとき
- `pending:<tabId>` の保存形式を変えるとき

## Architecture

### Architecture Pattern & Boundary Map

```mermaid
graph TB
    subgraph Popup
        Main[main] --> Controller[controller]
        Controller --> Render[render]
        Render --> FormatDate[format date]
    end
    subgraph ChromeAdapters
        DetectFeeds[detect feeds]
        ExtractLinks[extract feed links]
        HostAccess[host access]
        PendingStore[pending store]
        Tabs[tabs]
    end
    subgraph Net
        FetchFeed[fetch feed]
    end
    subgraph FeedCore
        Decode[decode feed]
        Parse[parse feed]
        ParseDate[parse date]
        Select[select latest]
        Types[types]
    end
    Controller --> DetectFeeds
    Controller --> HostAccess
    Controller --> PendingStore
    Controller --> Tabs
    Controller --> FetchFeed
    Controller --> Parse
    Controller --> Select
    DetectFeeds --> ExtractLinks
    FetchFeed --> Decode
    Parse --> ParseDate
    ActiveTab[active tab page] -.-> ExtractLinks
    FeedServer[feed server] -.-> FetchFeed
```

**Architecture Integration**:
- **採用パターン**: 純粋なコアと薄いアダプタ。`src/feed/` はブラウザの拡張 API も通信も使わない純粋関数とし、副作用は `src/chrome/` と `src/net/` に閉じ込める。popup の controller がこれらを組み合わせる
- **依存の向き**: `feed/types` → `feed/*` → `net/*`、`chrome/*` → `popup/controller` → `popup/render` → `popup/main`。左から右への import だけを許可する
  - `src/feed/` は `chrome`、`fetch`、`window`、`document` を参照しない。`DOMParser` は引数で受け取る
  - `src/net/` と `src/chrome/` は互いに import しない
  - `src/popup/render.ts` は `chrome.*` を呼ばない。操作はコールバックで controller に返す
- **steering への準拠**: structure.md の「純粋なロジックと Chrome / DOM 依存の分離」と、tech.md の「popup が中心で常駐処理を持たない」に従う。`src/net/` の追加は research.md の決定事項（あとで steering に追記する）

### Technology Stack

| Layer | Choice / Version | Role in Feature | Notes |
|-------|------------------|-----------------|-------|
| Runtime | Chrome（Manifest V3）、`minimum_chrome_version: "123"` | 拡張機能の実行環境 | `light-dark()`（Chrome 123 以降）に合わせた。`storage.session` と `AbortSignal.timeout` もこの範囲で使える |
| Language | TypeScript（strict） | すべてのソース | typescript-eslint がサポートする最新メジャー。7.x に未対応なら 1 つ前のメジャーに固定する |
| Build | Vite 8.x（Rolldown） | popup.html のビルド、`public/` のコピー | プラグインは使わない。開発中は `vite build --watch` |
| Test | Vitest 5.x + jsdom 31.x | 単体テストと統合テスト | happy-dom は名前空間の不具合があるため使わない |
| Lint / Format | ESLint 10.x（typescript-eslint）、Prettier 3.x | 静的解析 | `innerHTML` などの HTML sink を禁止する |
| Dev runtime | Node.js 24 LTS 以上 | ビルドとテスト | vitest と jsdom の要件 |

## File Structure Plan

### Directory Structure
```
feed-mode/
├── package.json                  # scripts: dev（build --watch）、build、test、lint、typecheck
├── tsconfig.json                 # strict、lib: ES2023 と DOM、types: chrome と vitest/globals
├── vite.config.ts                # root: src、publicDir: ../public、outDir: ../dist、入力は popup/popup.html
├── vitest.config.ts              # environment: jsdom
├── eslint.config.js              # typescript-eslint。innerHTML / outerHTML / insertAdjacentHTML / document.write を禁止
├── .prettierrc.json
├── public/
│   ├── manifest.json             # MV3 の manifest（後述の Manifest Contract）
│   └── icons/                    # 16、32、48、128 px のアイコン
└── src/
    ├── feed/                     # 純粋なドメインロジック（Chrome API と通信を使わない）
    │   ├── types.ts              # FeedLink、FeedItem、ParseFeedResult などの型
    │   ├── decode-feed.ts        # バイト列 + Content-Type → 文字列（文字コードの判定とデコード）
    │   ├── parse-date.ts         # RFC 822 / RFC 3339 / W3CDTF の日付 → Date | null
    │   ├── parse-feed.ts         # XML 文字列 → FeedItem[]（RSS 2.0 / RSS 1.0 / Atom）
    │   ├── select-latest.ts      # 日付の降順で上位 N 件（日付なしは末尾）
    │   ├── format-date.ts        # Date → "YYYY-MM-DD HH:mm"（ローカルタイムゾーン）。DOM と chrome に依存しない純粋関数なので feed に置く
    │   └── __fixtures__/         # テスト用のフィード XML（rss2、rss1、atom、sjis と eucjp の宣言あり・なし）。不正な XML はテスト内に直接書く
    ├── net/
    │   └── fetch-feed.ts         # fetch、タイムアウト、HTTP エラー、リダイレクトの判別、デコード
    ├── chrome/                   # Chrome API の薄いアダプタ
    │   ├── extract-feed-links.ts # タブに注入する自己完結関数（DOM からフィード宣言を抽出）
    │   ├── detect-feeds.ts       # executeScript で extract-feed-links を実行する
    │   ├── host-access.ts        # オリジンのパターン化、permissions.contains / request
    │   ├── pending-store.ts      # storage.session に許可要求中の状態を保存、読み出し、削除する
    │   └── tabs.ts               # アクティブタブの取得、新しいタブで開く
    └── popup/
        ├── popup.html            # color-scheme の meta、構造だけを持つ HTML
        ├── popup.css             # light-dark() による配色、フォーカス表示
        ├── main.ts               # エントリポイント。依存を組み立てて controller を起動する
        ├── controller.ts         # 状態遷移（PopupState）と各処理の組み立て
        └── render.ts             # PopupState → DOM（textContent のみ）。表示文言の定数 MESSAGES（日本語）もここに置く
```

テストは対象と同じディレクトリに `*.test.ts` として置く（例: `src/feed/parse-feed.test.ts`）。上の図にはないテストとして、`src/manifest.test.ts`（manifest の契約）、`src/popup/main.test.ts`（実アダプタの結線の煙テスト）、`src/feed/timezone.test.ts`（TZ 固定の確認）、`src/feed/types.test.ts`、`vitest.setup.ts` がある。

### Modified Files
- なし（greenfield）

## System Flows

### popup を開いてから一覧を表示するまで

```mermaid
sequenceDiagram
    participant U as User
    participant C as controller
    participant T as tabs
    participant P as pending store
    participant D as detect feeds
    participant H as host access
    participant F as fetch feed
    U->>C: アイコンをクリック
    C->>T: getActiveTab
    C->>P: load pending for tabId
    C->>D: detectFeeds tabId
    alt 注入に失敗
        C-->>U: unavailable
    else フィードなし
        C-->>U: no-feeds
    else フィードあり
        C->>C: 選択するフィードを決める
        C->>H: canAccess feed origin
        alt アクセスできない
            C-->>U: needs-permission
        else アクセスできる
            C->>F: fetchFeed url
            F-->>C: FetchFeedResult
            C->>C: parse と select latest
            C-->>U: ready など
        end
    end
```

- **選択するフィード**: `pending` があり、その `feedUrl` が検出結果に含まれていればそれを選ぶ（要件 3.9）。なければ最初のフィードを選ぶ（要件 2.1）
- **アクセスできるかの判定**: フィードのオリジンがタブのオリジンと一致する（activeTab の権限）、または `permissions.contains` が true なら「アクセスできる」とする
- `pending` は、取得を開始した時点で削除する

### 許可要求

```mermaid
stateDiagram-v2
    [*] --> NeedsPermission
    NeedsPermission --> Requesting: 許可ボタンを押す
    Requesting --> Loading: 許可された
    Requesting --> Denied: 拒否された
    Requesting --> Closed: popup が閉じた
    Closed --> Loading: 再度開いて contains が true
    Closed --> NeedsPermission: 再度開いて contains が false
    Denied --> Requesting: 許可ボタンを押す
    Loading --> [*]
```

- 許可ボタンのクリックハンドラは、`await` より前に `requestHostAccess(origin)` を同期的に呼び、同じ同期処理の中で `savePending` も開始する。どちらも呼び出してから結果を待つ

### 取得の失敗を判別する

```mermaid
graph TB
    Start[fetch follow] --> Ok{成功}
    Ok -->|status 2xx| Decode[decode と parse]
    Ok -->|status 4xx 5xx| Http[fetch-failed http]
    Ok -->|TimeoutError| Timeout[fetch-failed timeout]
    Ok -->|TypeError| Probe[fetch manual]
    Probe -->|opaqueredirect| Redirect[redirect-blocked]
    Probe -->|TypeError| SameOrigin{同一オリジンで contains が false}
    SameOrigin -->|yes| Perm[needs-permission]
    SameOrigin -->|no| Net[fetch-failed network]
```

- 最初の fetch と再リクエスト（probe）は、同じ `AbortSignal.timeout(10000)` を共有する（要件 3.10）
- 「同一オリジンで contains が false」は、activeTab での取得に失敗したことを意味する。そのため許可要求に切り替える（要件 3.5）

## Requirements Traceability

| Requirement | Summary | Components | Interfaces | Flows |
|-------------|---------|------------|------------|-------|
| 1.1 | アイコンのクリックでフィードを検出 | DetectFeeds、ExtractFeedLinks、Controller | `detectFeeds` | popup を開く |
| 1.2 | 相対 URL の解決 | ExtractFeedLinks | `extractFeedLinks` | — |
| 1.3 | 重複の除去 | ExtractFeedLinks | `extractFeedLinks` | — |
| 1.4 | フィードなしの表示 | Controller、Render | `PopupState.no-feeds` | popup を開く |
| 1.5 | 使用できないページの表示 | DetectFeeds、Controller、Render | `DetectFeedsResult.unavailable` | popup を開く |
| 2.1 | 最初のフィードを表示 | Controller | 起動処理での初期選択（`startController`） | popup を開く |
| 2.2 | 選択肢とラベル | Render | `FeedLink.title`、`feedLabel`（Render 内） | — |
| 2.3 | フィードが 1 つなら選択肢を出さない | Render | `FeedContext.feeds.length` | — |
| 2.4 | フィードの切り替え | Controller、Render | `onSelectFeed` | — |
| 3.1 | 取得の開始 | Controller、FetchFeed | `fetchFeed` | popup を開く |
| 3.2 | 読み込み中の表示 | Render | `PopupState.loading` | — |
| 3.3 | 許可済みなら許可を求めずに取得 | HostAccess、Controller | `hasHostAccess` | popup を開く |
| 3.4 | 別オリジンの許可要求の表示 | Controller、Render | `PopupState.needs-permission` | 許可要求 |
| 3.5 | 同一オリジンで権限不足のときの許可要求 | Controller | 取得の失敗の分類（`runFetch` 内） | 取得の失敗を判別 |
| 3.6 | ボタンを押したときだけダイアログを出す | HostAccess、Controller | `requestHostAccess` | 許可要求 |
| 3.7 | 許可されたら再開 | Controller | `onRequestPermission` | 許可要求 |
| 3.8 | 拒否されたときの表示 | Controller、Render | `needs-permission.denied` | 許可要求 |
| 3.9 | popup を開き直したときの再開 | PendingStore、Controller | `loadPending`、`hasHostAccess` | 許可要求 |
| 3.10 | 10 秒のタイムアウト | FetchFeed | `FETCH_TIMEOUT_MS`、`fetch-failed.timeout` | 取得の失敗を判別 |
| 3.11 | ネットワークまたは HTTP のエラー | FetchFeed、Render | `fetch-failed.network` / `http` | 取得の失敗を判別 |
| 3.12 | 再試行 | Controller | `onRetry` | — |
| 3.13 | 別のサイトへの転送による失敗 | FetchFeed、Render | `redirect-blocked` | 取得の失敗を判別 |
| 4.1 | RSS 2.0 / RSS 1.0 / Atom | ParseFeed | `parseFeed` | — |
| 4.2 | 文字コード | DecodeFeed | `decodeFeed` | — |
| 4.3 | 降順で上位 10 件 | SelectLatest | `selectLatest` | — |
| 4.4 | 10 件未満ならすべて表示 | SelectLatest | `selectLatest` | — |
| 4.5 | タイトルと日時を表示 | Render | `render`（記事一覧） | — |
| 4.6 | 更新日時を優先し、なければ公開日時 | ParseFeed | 日付要素の優先順位 | — |
| 4.7 | 「YYYY-MM-DD HH:mm」形式のローカル日時 | FormatDate | `formatDateTime` | — |
| 4.8 | 日時なしは末尾に置き、日時を表示しない | ParseDate、SelectLatest、Render | `FeedItem.date: Date \| null` | — |
| 4.9 | タイトルが空なら URL を表示 | ParseFeed | `FeedItem.title` | — |
| 4.10 | 相対リンクの解決 | ParseFeed | `xml:base`、フィード URL | — |
| 4.11 | http(s) 以外のリンクは除外 | ParseFeed | リンク解決後の http(s) の判定（`resolveItemUrl`） | — |
| 4.12 | 記事なしの表示 | Controller、Render | `PopupState.empty` | — |
| 4.13 | 解析失敗の表示 | ParseFeed、Controller、Render | `ParseFeedResult.invalid` | — |
| 4.14 | マークアップを実行しない | ParseFeed、Render、eslint 設定 | `textContent` のみで描画 | — |
| 5.1 | クリックで新しいタブ | Render、Tabs | `openInNewTab` | — |
| 5.2 | Enter キーで新しいタブ | Render | ネイティブの `<a>` の click | — |
| 5.3 | 元のタブを移動させない | Render、Tabs | `preventDefault` と `tabs.create` | — |
| 5.4 | 修飾キーまたは中クリックで背面のタブに開き、popup を残す | Render、Tabs | `onOpenItem(url, { background: true })`、`tabs.create({ active: false })` | — |
| 6.1 | インストール時に全サイトの許可を求めない | manifest | Manifest Contract | — |
| 6.2 | クリックしたときだけページを読む | DetectFeeds、manifest | activeTab、content_scripts なし | — |
| 6.3 | ボタン以外で許可ダイアログを出さない | Controller | `onRequestPermission` からのみ呼ぶ | 許可要求 |
| 6.4 | 通信先の限定 | FetchFeed、Controller | fetch の宛先は選択中の `FeedLink.url` のみ（リダイレクト先を含む） | — |
| 6.5 | 購読・保存・履歴を持たない | PendingStore | session のみ、local / sync は使わない | — |
| 6.6 | 一時状態はセッション終了時に破棄 | PendingStore | `chrome.storage.session` | — |

## Components and Interfaces

| Component | Domain/Layer | Intent | Req Coverage | Key Dependencies | Contracts |
|-----------|--------------|--------|--------------|------------------|-----------|
| Types | feed | 共有する型 | 全般 | — | State |
| DecodeFeed | feed | バイト列を文字列にデコード | 4.2 | TextDecoder（P0） | Service |
| ParseDate | feed | 日付文字列を Date に変換 | 4.6、4.8 | — | Service |
| ParseFeed | feed | XML を FeedItem[] に変換 | 4.1、4.6、4.9–4.11、4.13、4.14 | DOMParser（P0）、ParseDate（P0） | Service |
| SelectLatest | feed | 並べ替えと上位 N 件の抽出 | 4.3、4.4、4.8 | — | Service |
| FetchFeed | net | 取得と失敗の分類 | 3.1、3.5、3.10、3.11、3.13、6.4 | fetch（P0）、DecodeFeed（P0） | Service |
| ExtractFeedLinks | chrome（注入） | DOM からフィード宣言を抽出 | 1.1–1.3 | — | Service |
| DetectFeeds | chrome | 注入を実行する | 1.1、1.5、6.2 | chrome.scripting（P0） | Service |
| HostAccess | chrome | 権限の確認と要求 | 3.3、3.6 | chrome.permissions（P0） | Service |
| PendingStore | chrome | 許可要求中の状態の保存 | 3.9、6.5、6.6 | chrome.storage.session（P1） | Service、State |
| Tabs | chrome | アクティブタブの取得、新しいタブ | 5.1、5.3、5.4 | chrome.tabs（P0） | Service |
| Controller | popup | 状態遷移と処理の組み立て | 1.4、1.5、2.1、2.4、3.x、4.12、4.13、6.3 | 上記すべて | State |
| Render | popup | 状態を DOM に描画する | 2.2、2.3、3.2、3.4、3.8、3.11、3.13、4.5、4.8、4.14、5.1–5.4 | FormatDate | — |
| FormatDate | popup | 日時の書式化 | 4.7 | — | Service |
| Manifest | 設定 | 権限と CSP | 6.1、6.2、6.4 | — | — |

### feed（純粋なドメインロジック）

#### Types

```typescript
/** ページで宣言されたフィード（抽出後、絶対 URL に解決して重複を除いたもの） */
export interface FeedLink {
  readonly url: string;          // 絶対 URL
  readonly title: string | null; // link 要素の title 属性。空文字は null
  readonly format: 'rss' | 'atom';
}

/** 正規化した記事 */
export interface FeedItem {
  readonly title: string;        // 空のときは url（4.9）
  readonly url: string;          // http: または https: の絶対 URL（4.11）
  readonly date: Date | null;    // updated → published の順に取得。解釈できなければ null（4.6、4.8）
  readonly order: number;        // フィード内の出現順（0 から）。日付なしの記事の並びを安定させるために使う
}

export type ParseFeedResult =
  | { readonly kind: 'ok'; readonly items: readonly FeedItem[] }
  | { readonly kind: 'invalid' }; // XML が不正、または RSS / Atom ではない（4.13）
```

#### DecodeFeed

| Field | Detail |
|-------|--------|
| Intent | レスポンスのバイト列を、正しい文字コードで文字列にデコードする |
| Requirements | 4.2 |

**Responsibilities & Constraints**
- 文字コードは BOM、Content-Type の `charset`、XML 宣言の `encoding`（先頭 1024 バイトを ASCII として読む）、UTF-8 の順に判定する
- ラベルが未知で `TextDecoder` が `RangeError` を投げた場合は、UTF-8 でデコードする
- 戻り値からは BOM と先頭の空白を除く

```typescript
export function decodeFeed(bytes: ArrayBuffer, contentType: string | null): string;
```
- Preconditions: なし（空のバイト列なら空文字を返す）
- Postconditions: 戻り値の先頭は BOM でも空白でもない

#### ParseDate

| Field | Detail |
|-------|--------|
| Intent | フィードの日付文字列を `Date` に変換する。解釈できなければ `null` を返す |
| Requirements | 4.6、4.8 |

**Responsibilities & Constraints**
- まず `Date.parse` で解釈する。NaN なら、末尾のタイムゾーン略称を数値オフセットに置き換えて再試行する。対応する略称は `JST`（+0900）、`KST`（+0900）、`CET`（+0100）、`CEST`（+0200）、`BST`（+0100）、`IST`（+0530）、`AEST`（+1000）、`AEDT`（+1100）
- それでも NaN なら `null` を返す。空文字と空白だけの文字列も `null`

```typescript
export function parseFeedDate(value: string | null | undefined): Date | null;
```

#### ParseFeed

| Field | Detail |
|-------|--------|
| Intent | フィードの XML を、正規化した `FeedItem[]` に変換する |
| Requirements | 4.1、4.6、4.9、4.10、4.11、4.13、4.14 |

**Responsibilities & Constraints**
- `parser.parseFromString(xml, 'application/xml')` で解析する。`getElementsByTagName('parsererror').length > 0` なら `invalid` を返す
- 形式はルート要素で判定する
  - `rss`: RSS 2.0。`channel > item`
  - `rdf:RDF`: RSS 1.0。`item` はルート直下（`channel` と兄弟）
  - Atom の名前空間を持つ `feed`: Atom。`entry`
  - それ以外は `invalid`
- 名前空間の付いた要素は `getElementsByTagNameNS` または `localName` で取得する。`querySelector('dc:date')` は使わない
- 日付の優先順位（4.6）
  - Atom: `updated`、`published` の順
  - RSS 2.0: `pubDate`、`dc:date` の順。RSS 2.0 には更新日時の要素がないので公開日時を使う
  - RSS 1.0: `dc:date`
- リンク
  - Atom: `rel="alternate"` の `link`、なければ `rel` のない `link` の `href`
  - RSS 2.0: `link` 要素の値。なければ `isPermaLink` が false でない `guid` の値
  - RSS 1.0: `link` 要素の値、なければ `rdf:about`
- 相対リンクは、その要素から祖先へたどった `xml:base` を順に解決した基準 URL で解決する。`xml:base` がなければフィードの URL を基準にする（4.10）
- `http:` / `https:` 以外、または解決できないリンクの記事は除外する（4.11）
- タイトル
  - Atom で `type="html"` の場合: 値を `parser.parseFromString(v, 'text/html')` で解析し、`script` と `style` の要素を取り除いてから `body.textContent` を使う（inert なドキュメントなので、スクリプトもリソースも実行・読み込みされない。取り除くのは、`textContent` にスクリプトの本文が混ざらないようにするため）
  - Atom で `type="xhtml"` の場合: 子要素の `textContent` を使う
  - それ以外: 要素の `textContent` を使う
  - いずれも空白を正規化（連続する空白を 1 つにまとめ、前後を除く）し、空なら URL を使う（4.9、4.14）
- 戻り値は文字列とプリミティブだけで構成し、DOM ノードを含めない

```typescript
export function parseFeed(xml: string, feedUrl: string, parser: DOMParser): ParseFeedResult;
```
- Postconditions: `ok.items` のすべての `url` は http(s) の絶対 URL で、`title` は空でない

#### SelectLatest

```typescript
export const MAX_ITEMS = 10;
export function selectLatest(items: readonly FeedItem[], max?: number): FeedItem[];
```
- 日付のある記事を日付の降順に並べ、同じ日付なら `order` の昇順にする。その後ろに、日付のない記事を `order` の昇順で並べる。先頭から `max`（既定は `MAX_ITEMS`）件を返す（4.3、4.4、4.8）
- 拡張（`.kiro/specs/feed-link-popup-load-more/`）: Controller は `selectLatest(items, Infinity)` で全件を並べ替えて保持し、先頭の `MAX_ITEMS` 件から表示する

### net

#### FetchFeed

| Field | Detail |
|-------|--------|
| Intent | フィードを取得してデコードする。失敗は判別可能な結果として返す |
| Requirements | 3.1、3.5、3.10、3.11、3.13、6.4 |

**Responsibilities & Constraints**
- 呼び出し 1 回ごとに `AbortSignal.timeout(FETCH_TIMEOUT_MS)` を 1 つ作る。本文の読み込みと probe のリクエストも同じ signal で中断する
- `fetch(url, { signal, credentials: 'omit', cache: 'no-store' })`（Cookie は送らない。サイトのセッションに依存しない一時的な閲覧のため）
- 失敗の分類は「取得の失敗を判別する」フローに従う。`TypeError` の場合は `fetch(url, { redirect: 'manual', signal, credentials: 'omit', cache: 'no-store' })` を 1 回だけ行い、`type === 'opaqueredirect'` なら `redirect-blocked` とする
- 「同一オリジンで contains が false」の判定は FetchFeed では行わない。`network` として返し、Controller が判定する（chrome 層への依存を避けるため）
- 例外は投げず、すべて `FetchFeedResult` として返す

```typescript
export const FETCH_TIMEOUT_MS = 10_000;

export type FetchFeedResult =
  | { readonly kind: 'ok'; readonly text: string; readonly finalUrl: string }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'http-error'; readonly status: number }
  | { readonly kind: 'redirect-blocked' }
  | { readonly kind: 'network' };

export function fetchFeed(url: string, deps?: { fetch: typeof fetch }): Promise<FetchFeedResult>;
```
- `finalUrl` は `response.url`。ParseFeed で相対 URL を解決する基準にする

### chrome（アダプタ）

#### ExtractFeedLinks（注入関数）

| Field | Detail |
|-------|--------|
| Intent | アクティブタブの DOM から、フィードの宣言を抽出する |
| Requirements | 1.1、1.2、1.3 |

**Responsibilities & Constraints**
- `executeScript` の `func` として渡すため、import も外側の変数も参照しない。テスト用に named export する
- 対象は `link[rel~="alternate" i]` のうち、`type` が `application/rss+xml` または `application/atom+xml`（大文字小文字は区別しない）のもの。`head` と `body` の両方を対象にする
- `href` は `new URL(href, document.baseURI)` で解決する。解決できないもの、および `http:` / `https:` 以外のスキームのものは除外する（1.2）
- URL が同じものは、最初に出現したものだけを残す（1.3）
- 戻り値はシリアライズ可能なプレーンなオブジェクト `{ url, title, format }[]` で、文書順に並ぶ

```typescript
export function extractFeedLinks(): FeedLink[];
```

#### DetectFeeds

```typescript
export type DetectFeedsResult =
  | { readonly kind: 'ok'; readonly feeds: readonly FeedLink[] }
  | { readonly kind: 'unavailable' };

export function detectFeeds(tabId: number): Promise<DetectFeedsResult>;
```
- `chrome.scripting.executeScript({ target: { tabId }, func: extractFeedLinks })` を実行し、メインフレームの結果（`results[0].result`）を使う
- reject された場合、または結果が配列でない場合は `unavailable` を返す（1.5）。エラーメッセージの文字列では判定しない

#### HostAccess

```typescript
export function originPattern(origin: string): string | null; // "https://example.com" → "https://example.com/*"。http(s) 以外や不正な URL は null
export function hasHostAccess(origin: string): Promise<boolean>;   // permissions.contains
export function requestHostAccess(origin: string): Promise<boolean>; // permissions.request。ユーザー操作の中で同期的に呼ぶ
```
- `originPattern` はポートを捨てる（ポートなしのパターンは全ポートに一致する）。そのため、許可の範囲は「その scheme と host の全ポート」になり、フィードのオリジンより少し広い。確実に有効なパターンになることを優先した
- `originPattern` が `null` の場合、`hasHostAccess` と `requestHostAccess` は Chrome の API を呼ばずに `false` を返す
- `requestHostAccess` が reject された場合（宣言していないオリジンなど）は `false` として扱う
- 対象は `http:` / `https:` のオリジンだけ（ExtractFeedLinks が http(s) 以外のフィードを除外済み）

#### PendingStore

**Contracts**: Service [x] / State [x]

```typescript
export interface PendingRequest {
  readonly feedUrl: string;
  readonly origin: string;
}
export function savePending(tabId: number, value: PendingRequest): Promise<void>;
export function loadPending(tabId: number): Promise<PendingRequest | null>;
export function clearPending(tabId: number): Promise<void>;
```
- **State model**: `chrome.storage.session` のキー `pending:<tabId>`。読み出した値は形を検証し、不正なら `null` を返す
- **永続化**: session のみ。ブラウザを再起動すると消える（6.6）。`local` / `sync` は使わない（6.5）

#### Tabs

```typescript
export interface ActiveTab { readonly id: number; readonly url: string | null }
export function getActiveTab(): Promise<ActiveTab | null>;
export interface OpenTabOptions { readonly background: boolean }
export function openInNewTab(url: string, options: OpenTabOptions): Promise<void>; // chrome.tabs.create({ url, active: !options.background })
```
- `openInNewTab` は、呼び出しの直前にもう一度 http(s) かを確認する（多層防御）
- `background: false` の場合、新しいタブにフォーカスが移るため popup は閉じる（5.1）。`background: true` の場合はフォーカスが移らないので popup は開いたまま（5.4）

### popup

#### Controller

| Field | Detail |
|-------|--------|
| Intent | popup の状態遷移を管理し、各アダプタとドメインロジックを組み合わせる |
| Requirements | 1.4、1.5、2.1、2.4、3.1、3.3–3.9、3.12、4.12、4.13、6.3 |

**Contracts**: State [x]

```typescript
type FeedContext = { readonly feeds: readonly FeedLink[]; readonly selected: FeedLink };

export type PopupState =
  | { readonly kind: 'loading'; readonly context: FeedContext | null }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'no-feeds' }
  | { readonly kind: 'needs-permission'; readonly context: FeedContext; readonly origin: string; readonly denied: boolean }
  | { readonly kind: 'fetch-failed'; readonly context: FeedContext | null; readonly reason: 'timeout' | 'network' | 'http'; readonly status?: number }
  | { readonly kind: 'redirect-blocked'; readonly context: FeedContext }
  | { readonly kind: 'parse-failed'; readonly context: FeedContext }
  | { readonly kind: 'empty'; readonly context: FeedContext }
  | {
      readonly kind: 'ready';
      readonly context: FeedContext;
      readonly items: readonly FeedItem[]; // 表示する記事（並べ替え済みの全件の先頭から）。1 件以上
      readonly total: number;              // 有効な記事の全件数。items.length <= total
      readonly added: number;              // 直前の onShowMore で末尾に追加した件数。取得直後の表示では 0
    };

export interface PopupActions {
  onSelectFeed(url: string): void;
  onRequestPermission(): void;  // 同期関数。最初に requestHostAccess を呼ぶ
  onRetry(): void;
  onOpenItem(url: string, options: OpenTabOptions): void;
  onShowMore(): void;  // 同期関数。取得し直さずに、続きの記事を最大 MAX_ITEMS 件追加して通知する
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

export function startController(deps: ControllerDeps, onState: (state: PopupState, actions: PopupActions) => void): Promise<void>;
```

**Implementation Notes**
- **起動**: `getActiveTab` が null、またはタブの URL がない、あるいは http(s) でない場合は `unavailable` にする（検出に進まない）
- **想定外の例外**: 起動中など、`context` がまだないときの想定外の例外は、`fetch-failed`（`reason: 'network'`、`context: null`）にする。`context` が `null` のときの再試行は、起動処理からやり直す
- **取得**: アクセスできる場合（タブと同一オリジン、または `hasHostAccess` が true）は `fetchFeed` を呼ぶ。`ok` なら `parseFeed(text, finalUrl, parser)` と `selectLatest` を行い、`ready`、`empty`、`parse-failed` のいずれかにする
  - 拡張（`.kiro/specs/feed-link-popup-load-more/`）: `selectLatest(items, Infinity)` で並べ替えた全件を保持し、先頭の `MAX_ITEMS` 件を `ready`（`total` は全件数、`added: 0`）として通知する。保持した一覧は取得のたびに作り直すため、フィードの切り替えや再試行で表示は 10 件に戻る
  - 拡張: `onShowMore` は取得し直さずに表示件数を最大 `MAX_ITEMS` 件増やし、増えた件数を `added` にして `ready` を通知する。一覧がない、または未表示の記事がないときは何もしない
  - `network` が返り、フィードがタブと同一オリジンで `hasHostAccess` が false の場合は、`needs-permission` にする（3.5）
- **フィードの切り替えと再試行**: 古いリクエストの結果を捨てるため、取得のたびに世代番号を増やす。結果を受け取ったとき、世代番号が最新でなければ無視する
- **許可要求**: `onRequestPermission` は、`requestHostAccess(origin)` を呼んだのと同じ同期処理の中で `savePending(tabId, {feedUrl, origin})` を呼ぶ。その後で両方の Promise を待つ。結果が true なら `clearPending` して取得する。false なら `denied: true` にして `clearPending` する
- **再開**: 起動時に `pending` があれば、検出したフィードのうち `pending.feedUrl` と一致するものを選択して、通常の取得の流れに進む（3.9）。アクセス権の確認は、選択したフィードのオリジンに対する `hasHostAccess` で行う。許可済みならそのまま取得し、未許可なら `needs-permission`（`denied: false`）になる

#### Render

| Field | Detail |
|-------|--------|
| Intent | `PopupState` を DOM に描画する。描画はすべて `textContent` と DOM API で行う |
| Requirements | 2.2、2.3、3.2、3.4、3.8、3.11、3.13、4.5、4.8、4.14、5.1、5.2、5.3、5.4 |

```typescript
export function render(root: HTMLElement, state: PopupState, actions: PopupActions): void;
```

**UI の構造**（popup.html）
- `<main>`。見出し `<h1>` はページのタイトル（例: 「最近の記事」）
- フィードの選択: `<label for>` + ネイティブの `<select>`。フィードが 2 つ以上のときだけ表示する（2.3）。選択肢のラベルは `title ?? url`（2.2）
- 状態メッセージ: `role="status"` の領域を、root ごとに 1 つだけ作って残す（同じノードを外さず、描画のたびに中身だけを入れ替える。スクリーンリーダーは、すでに DOM にあるライブリージョンの変化を読み上げるため）。メッセージと、必要に応じてボタン（許可する、もう一度許可する、再試行）やリンクを、その中に置く（3.4、3.8、3.11、3.13）
  - メッセージのない状態（記事一覧の表示中）では、領域を空のまま残す。空の領域は CSS の `:empty` で枠を消す（`display: none` にするとアクセシビリティツリーから外れるので使わない）
  - DOM の順序は、フィードの選択 → 状態メッセージの領域 → `<progress>` または記事一覧（拡張: 記事一覧の後ろに「もっと見る」ボタン）
  - 拡張（`.kiro/specs/feed-link-popup-load-more/`）: `ready` で `added > 0` のときは、領域に追加件数を知らせる visually-hidden のメッセージを置く
  - 読み込み中は、領域に「読み込み中…」のメッセージを置き、`<progress>`（値なし）は領域の外に置く。進捗の表示は読み上げさせない（3.2）
  - 表示文言は、`render.ts` が公開する定数 `MESSAGES` にまとめる
- 記事一覧: `<ol>` の各項目に `<a href={url}>{title}</a>` と `<time datetime={ISO}>{YYYY-MM-DD HH:mm}</time>` を置く（4.5）。日時がない記事には `<time>` を出さない（4.8）
- リンクの `click` と、中クリックの `auxclick`（`button === 1`）を処理する。`preventDefault()` してから `actions.onOpenItem(url, { background })` を呼ぶ（5.1、5.3）
  - `background` は、`auxclick` の場合、または `click` で `metaKey` か `ctrlKey` が押されている場合に true（5.4）
  - Enter キーではネイティブの `<a>` が click を発火するので、追加の処理は不要（5.2）
- 転送による失敗（3.13）のリンクも、同じハンドラでフィードの URL を開く
- 拡張（`.kiro/specs/feed-link-popup-load-more/`）: `ready` で `items.length < total` のときだけ、記事一覧の後ろに「もっと見る」ボタンを置き、押すと `actions.onShowMore()` を呼ぶ。`added > 0` のときは、追加した記事の先頭へフォーカスを移す

**Implementation Notes**
- 配色は `:root { color-scheme: light dark }` と `light-dark()` のトークンで定義し、`<meta name="color-scheme" content="light dark">` も指定する。`:focus-visible` のアウトラインは消さない
- 幅は 360〜400px に固定し、長いタイトルは折り返す（切り捨てない）

#### FormatDate

```typescript
export function formatDateTime(date: Date): string; // ローカルタイムゾーンの "YYYY-MM-DD HH:mm"（4.7）
```

#### Manifest Contract（`public/manifest.json`）

```json
{
  "manifest_version": 3,
  "name": "feed-mode",
  "version": "0.1.0",
  "minimum_chrome_version": "123",
  "action": { "default_popup": "popup/popup.html", "default_title": "feed-mode", "default_icon": { "16": "icons/16.png", "32": "icons/32.png" } },
  "icons": { "48": "icons/48.png", "128": "icons/128.png" },
  "permissions": ["activeTab", "scripting", "storage"],
  "optional_host_permissions": ["https://*/*", "http://*/*"],
  "content_security_policy": { "extension_pages": "script-src 'self'; object-src 'self'" }
}
```
- `host_permissions` と `content_scripts` は宣言しない（6.1、6.2）。`storage` 権限はインストール時の警告を出さない
- `default_popup` は、Vite の出力先（`dist/popup/popup.html`）と一致させる

## Implementation Order & Validation Hooks

実機の Chrome でしか確かめられない前提があるため、Controller を実装する前にスパイクで検証する。

1. **骨格**: package.json、tsconfig、Vite、Vitest、ESLint、manifest、空の popup。`npm run build` で生成した `dist/` を Chrome に読み込める
2. **スパイク（実機での検証）**: 使い捨ての検証用ページを `dist/` に置き、次の3点を確かめて、結果を research.md に記録する
   - activeTab の権限で、popup からタブと同じオリジンへ `fetch` できるか（3.3）
   - 権限のあるオリジンへの `redirect: 'manual'` が `opaqueredirect` を返すか（3.13）
   - `permissions.request` のダイアログで popup が閉じるか。閉じた場合、許可した結果が `permissions.contains` に反映されるか（3.9）
   - いずれかが想定と異なる場合は、Controller と FetchFeed の設計を見直してから先に進む（Revalidation Trigger）
3. **純粋なロジック**（`src/feed/`）: スパイクとは独立しているので、並行して進めてよい
4. **アダプタ**（`src/net/`、`src/chrome/`）→ **Controller** → **Render** → 実機での E2E 確認

## Data Models

### Domain Model
- 値オブジェクトは `FeedLink` と `FeedItem`（いずれも不変）。集約や永続的なエンティティはない
- **不変条件**:
  - `FeedItem.url` は http(s) の絶対 URL
  - `FeedItem.title` は空でない
  - `FeedLink.url` は絶対 URL で、検出結果の中で一意
- 永続化するデータは `PendingRequest` だけで、`chrome.storage.session` に保存する（キーは `pending:<tabId>`）

## Error Handling

### Error Strategy
- 例外は境界で捕まえ、判別可能な union（`DetectFeedsResult`、`FetchFeedResult`、`ParseFeedResult`）に変換する。Controller はそれを `PopupState` に写像する
- 想定外の例外は Controller の最上位で捕まえ、`fetch-failed.network` として表示する（popup が空白のまま固まらないようにする）

### Error Categories and Responses

| 状況 | PopupState | 表示とユーザーの操作 | 要件 |
|------|-----------|---------------------|------|
| 注入できない、タブがない | `unavailable` | 「このページでは使用できません」 | 1.5 |
| フィードの宣言がない | `no-feeds` | 「このページにはフィードが見つかりません」 | 1.4 |
| 別オリジンで許可がない、または同一オリジンで権限不足 | `needs-permission` | 「<origin> へのアクセス許可が必要です」と許可ボタン | 3.4、3.5 |
| 許可を拒否された | `needs-permission`（`denied: true`） | 「許可されなかったため表示できません」ともう一度許可するボタン | 3.8 |
| タイムアウト / ネットワーク / HTTP エラー | `fetch-failed` | 「フィードの取得に失敗しました」と再試行ボタン | 3.10、3.11 |
| 別のサイトへの転送 | `redirect-blocked` | 「フィードが別のサイトへ転送されたため取得できませんでした」とフィード URL を開くリンク | 3.13 |
| XML が不正、または RSS / Atom ではない | `parse-failed` | 「フィードを読み込めませんでした」 | 4.13 |
| 有効な記事が 0 件 | `empty` | 「記事がありません」 | 4.12 |

### Monitoring
- 拡張機能のため、外部への送信は行わない。開発中に原因を調べられるよう、失敗時は `console.warn` に分類と URL を出す（本番ビルドでも残す。ユーザーの環境の外には出ない）

## Testing Strategy

### Unit Tests（Vitest + jsdom）
- **decodeFeed**: Shift_JIS と EUC-JP のフィクスチャを、Content-Type の charset と XML 宣言のそれぞれで正しくデコードする。BOM が charset より優先される。未知のラベルは UTF-8 にフォールバックする。先頭の BOM と空白が除去される（4.2）
- **parseFeedDate**: `+0900`、`GMT`、`JST`、`CET` を含む RFC 822 形式、RFC 3339、W3CDTF を解釈する。不正な文字列と空文字は `null` になる（4.6、4.8）
- **parseFeed**:
  - RSS 2.0、RSS 1.0（item が channel の兄弟）、Atom の各フィクスチャから、タイトル、URL、日付を抽出する（4.1）
  - Atom で updated が published より優先される（4.6）
  - `xml:base` とフィード URL を基準に相対リンクを解決する（4.10）
  - `javascript:` やリンクのない記事を除外する（4.11）
  - 空のタイトルは URL になる（4.9）
  - Atom の `type="html"` のタイトルから `<script>` 付きの文字列を解析したとき、タグが除かれたテキストになる（4.14）
  - `parsererror` を検出し、ルート要素が RSS / Atom でない場合も `invalid` を返す（4.13）
- **selectLatest**: 日付の降順に並び、日付なしの記事はフィード内の順序のまま末尾に置かれる。最大 10 件で、10 件未満ならすべて返す（4.3、4.4、4.8）。`max` に `Infinity` を渡すと全件を返す（拡張 `feed-link-popup-load-more` が使う）
- **extractFeedLinks**: jsdom の document に対して、type による絞り込み、`<base>` を考慮した相対 URL の解決、重複の除去、title の取り出しを検証する（1.1–1.3）
- **formatDateTime**: タイムゾーンを固定した環境（`TZ=Asia/Tokyo`）で `YYYY-MM-DD HH:mm` 形式になる（4.7）

### Integration Tests（Controller。依存はすべてモック）
- 同一オリジンのフィード: 許可を求めずに `ready` になり、10 件が表示される（3.1、3.3、4.3）。「もっと見る」の流れのテストは `.kiro/specs/feed-link-popup-load-more/` を参照
- 別オリジンで未許可: `needs-permission` になる。許可ボタンを押すと、`requestHostAccess` が `await` より前に同期的に呼ばれ、許可されれば `ready`、拒否されれば `denied: true` になる（3.4、3.6–3.8、6.3）
- `pending` があり許可済みの状態で起動すると、許可を求めずにそのフィードを取得する（3.9）
- 同一オリジンで `network` が返り、`hasHostAccess` が false なら `needs-permission`、true なら `fetch-failed` になる（3.5、3.11）
- `timeout`、`http-error`、`redirect-blocked` がそれぞれ正しい状態になり、再試行で再び取得する（3.10–3.13）
- フィードの切り替え中に古いリクエストの結果が届いても、無視される（2.4）
- `detectFeeds` が `unavailable` または空の配列を返すと、それぞれ `unavailable`、`no-feeds` になる（1.4、1.5）

### fetchFeed（fetch をモック）
- 2xx → `ok`（`finalUrl` は `response.url`）。4xx / 5xx → `http-error`。`TimeoutError` → `timeout`
- `TypeError` のあと probe が `opaqueredirect` → `redirect-blocked`、probe も `TypeError` → `network`（3.10、3.11、3.13）

### Render（jsdom）
- 一覧が `textContent` で描画され、`<img onerror>` などを含むタイトルが要素として生成されない（4.14）
- フィードが 1 つなら `<select>` が描画されず、2 つ以上なら title または URL のラベルで描画される（2.2、2.3）
- リンクのクリックで `preventDefault` され、`onOpenItem(url, { background: false })` が呼ばれる。Cmd/Ctrl を押しながらのクリックと中クリックでは `background: true` になる（5.1、5.3、5.4）

### Manual E2E（`dist/` を Chrome に読み込んで確認する）
- 日本語のブログ（UTF-8 と Shift_JIS のフィード）で一覧が表示され、記事が新しいタブで開き、元のタブはそのまま残る
- Cmd/Ctrl を押しながらのクリックと中クリックで、記事が背面のタブに開き、popup が開いたままになる。そのまま続けて別の記事も開ける
- フィードが別のサブドメインにあるサイトで、許可ダイアログが表示され、許可すると一覧が表示される。ダイアログで popup が閉じた場合は、開き直すと再開する
- `chrome://extensions` と Chrome ウェブストアで「このページでは使用できません」と表示される
- Tab と Enter キーだけで、フィードの切り替えと記事を開く操作ができる。ダークモードで表示が崩れない
- 拡張機能のインストール時に、全サイトへのアクセスの警告が表示されない（6.1）

## Security Considerations
- **XSS**: フィード由来の文字列は `textContent` と属性の設定（`href`、`datetime`）だけで描画する。ESLint で HTML sink を禁止する。`href` に入れる URL は ParseFeed と `openInNewTab` の 2 か所で http(s) かを確認する
- **権限**: インストール時の権限は `activeTab`、`scripting`、`storage` だけ。ホスト権限はユーザーがボタンを押したときに、そのオリジンに限って求める
- **通信**: fetch の送信先はフィードの URL（とそのリダイレクト先）だけ。`credentials: 'omit'` で Cookie を送らない
- **注入**: 注入関数は DOM の読み取りだけを行い、ページの DOM を変更しない

## Performance & Scalability
- popup を開いてから一覧が表示されるまでの時間は、フィードの取得時間に依存する（上限は 10 秒のタイムアウト）。解析と並べ替えは、数百件のフィードでも 50ms 以内を目安とする
- 大きなフィードによるメモリの増加は popup を閉じれば解放される。サイズの上限は設けない
