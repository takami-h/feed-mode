# Brief: feed-link-popup

## Problem
Web ページを閲覧中に「このサイトの最近の記事をざっと見たい」と思っても、フィードリーダーに subscribe するのは大げさで、サイト内のアーカイブやトップページを探して回るのも手間がかかる。フィード URL はページに宣言されているのに、それを一時的に使って記事一覧を見る手軽な手段がない。

## Current State
- greenfield プロジェクト（ソースコード・既存 spec・steering なし）
- ブラウザ標準ではフィードの検出・プレビュー機能はなく、フィードリーダーへの subscribe が前提になっている

## Desired Outcome
- ツールバーの拡張アイコンをクリックすると、popup に現在ページのフィードの記事リンクが更新日時の降順で最大 10 件表示される
- 記事リンクをクリックすると新しいタブで記事ページが開く
- subscribe・永続的な購読管理は一切行わない（一時的な閲覧用途）

## Approach
**Chrome Extension (Manifest V3) + Popup + TypeScript + Vite（素の multi-entry ビルド）**

- **フィード検出**: `activeTab` + `scripting` 権限で、アイコンクリック時に `chrome.scripting.executeScript` を使い、アクティブタブの DOM から `<link rel="alternate" type="application/rss+xml|application/atom+xml">` の href を取得する
- **フィード取得**: popup から `fetch()` する
  - フィードがタブと同一オリジンの場合: activeTab の一時ホスト権限を使う
  - 別オリジンの場合（サブドメイン、http/https の違い、FeedBurner などへのリダイレクト）: `optional_host_permissions`（`https://*/*`, `http://*/*`）を宣言しておき、実行時に `chrome.permissions.request` でそのオリジンだけ許可を求める
  - activeTab で fetch できることは Chrome の実装依存（ドキュメントに明記なし）なので、同一オリジンで取得に失敗したときも `permissions.request` にフォールバックする
- **解析**: popup 内で `DOMParser`（`application/xml`）を使う自前の小さなパーサで RSS 2.0 / RSS 1.0 (RDF) / Atom を解析する。外部のフィード解析ライブラリは使わない
- **表示**: 更新日時の降順で上位 10 件を表示し、リンクは `chrome.tabs.create` で新しいタブに開く

選定理由:
- インストール時の権限警告が最小で、一時利用のツールとして導入のハードルが低い
- `<all_urls>` を宣言する案よりもストア審査の負担が軽い
- content script から fetch する案ではページの CORS 制約で別オリジンのフィードを取得できない
- 構成が popup 1 画面と注入関数 1 つだけなので、@crxjs や WXT などのフレームワークは不要と判断した

## Scope
- **In**:
  - Manifest V3 の拡張機能の骨格（manifest、popup、Vite ビルド）
  - `<link rel=alternate>`（RSS / Atom）によるフィード検出
  - 複数フィードが見つかった場合: 最初のフィードを表示し、ドロップダウンで切り替えられる
  - フィードの取得（同一オリジンは activeTab、別オリジンは optional host permission を実行時に要求）
  - RSS 2.0 / RSS 1.0 / Atom の解析
  - 日付の正規化と、更新日時の降順で上位 10 件を抽出
  - popup での一覧表示（タイトル・日時）と、新しいタブで記事を開く動作
  - 状態表示: フィードなし、このページでは使えない、取得失敗、解析失敗、権限の許可待ち
- **Out**:
  - フィードの subscribe、購読の管理、既読管理、通知
  - `<link rel=alternate>` 以外の方法でのフィード検出（`/feed` などの URL 推測）
  - 開いているページがフィード XML そのものである場合への対応（将来の拡張候補）
  - 複数フィードのマージ表示
  - Side Panel での表示
  - 記事本文のプレビュー表示
  - Chrome 以外のブラウザ（Firefox など）への対応
  - Chrome ウェブストアへの公開作業

## Boundary Candidates
- **フィード検出**: アクティブタブへのスクリプト注入、`<link rel=alternate>` の抽出、相対 URL の解決
- **フィード取得と権限**: オリジンの比較、`permissions.contains` / `permissions.request`、文字コードを考慮した取得
- **フィード解析**: XML を正規化された記事モデル（title、url、date）に変換する純粋関数。単体テストしやすい境界
- **並べ替えと抽出**: 日付の降順で上位 10 件、日付のない記事は末尾に置く（純粋関数）
- **Popup UI**: 状態の遷移、フィード切り替え、一覧の描画、リンクを開く動作

## Out of Boundary
- 永続的なストレージ（`chrome.storage.session` に権限要求中の一時状態を置く程度は可）
- バックグラウンドでの定期取得・キャッシュ
- 記事本文の HTML 描画

## Upstream / Downstream
- **Upstream**: Chrome Extensions API（`action`、`scripting`、`activeTab`、`permissions`、`tabs`）、Vite、TypeScript
- **Downstream**: 将来の拡張候補として、フィード XML ページ自体への対応、URL 推測による検出、Side Panel 版、Firefox 対応

## Existing Spec Touchpoints
- **Extends**: なし（最初の spec）
- **Adjacent**: なし

## Constraints
- **Manifest V3**: popup の CSP は `script-src 'self'`。インラインスクリプトや eval を使うライブラリは避ける
- **パースは popup で行う**: service worker では DOMParser が使えないため
- **文字コード**: 日本語サイトで多い Shift_JIS / EUC-JP のフィードに対応する。`Response.text()` は使わず、`arrayBuffer()` を Content-Type の charset または XML 宣言の encoding に従って `TextDecoder` でデコードする
- **パース失敗の検出**: DOMParser は例外を投げず `<parsererror>` を返すので、それを検出する。パース前に BOM と先頭の空白を除去する
- **名前空間**: `dc:date` などは `getElementsByTagNameNS` か `localName` で扱う。RSS 1.0 の `<item>` は `<channel>` の子ではなく兄弟要素
- **日付**: Atom は updated、published の順に使う。RSS は pubDate を使い、なければ dc:date を使う。RFC 822 の JST などのタイムゾーン略称を補正し、解析できない日付は末尾に回す
- **セキュリティ**:
  - タイトルは `textContent` で描画し、innerHTML は使わない
  - 開く URL は http(s) に限定する（`javascript:` などを防ぐ）
  - 相対 URL は `xml:base` かフィード URL を基準に解決する
  - Atom のリンクは `rel="alternate"`（または rel 指定なし）のものを使う
- **permissions.request の呼び方**: ユーザーのクリックの直後に同期的に呼ぶ（それより前に await を挟まない）。ダイアログで popup が閉じることがあるので、要求中の状態を `chrome.storage.session` に保存し、次に popup を開いたときに再開する
- **注入できないページ**: `chrome://`、Chrome ウェブストア、file://（未許可の場合）、PDF ビューアでは「このページでは使用できません」または「フィードなし」と表示する
