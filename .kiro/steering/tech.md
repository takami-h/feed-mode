# Technology Stack

## Architecture

Chrome 拡張機能（Manifest V3）。**popup が中心**で、処理はユーザーがアイコンをクリックしたときにだけ動く。

- **popup**: UI、フィードの取得、解析、並べ替えをすべて popup のコンテキストで行う。`DOMParser` は service worker では使えないため、解析は popup で行う
- **注入関数**: `chrome.scripting.executeScript` でアクティブタブに 1 回だけ注入し、DOM からフィード URL を取り出して返す。常駐する content script は持たない
- **service worker**: 原則として持たない。権限付与の検知などで必要になった場合だけ、小さく追加する

## Core Technologies

- **Language**: TypeScript（strict）
- **Build**: Vite（素の multi-entry ビルド。拡張機能向けのビルドプラグインやフレームワークは使わない）
- **Runtime**: Chrome（Manifest V3）。Chrome 以外のブラウザは対象外
- **UI**: フレームワークを使わない素の DOM API

## Key Libraries

- 実行時に使う依存ライブラリは原則として入れない。フィードの解析は `DOMParser` を使った自前の小さなパーサで行う
- 理由: バンドルサイズ、MV3 の CSP（eval を使えない）、ストア審査の負担を小さく保つため

## Development Standards

### Type Safety
- `strict: true`。`any` は使わず、外部入力（DOM や XML）は `unknown` か明示的な型に絞り込んでから使う
- Chrome API の型には `@types/chrome` を使う

### Security
- フィード由来の文字列は必ず `textContent` で描画する。`innerHTML` は使わない（拡張ページは特権コンテキストなので、XSS の影響が大きい）
- 開く URL は `http:` / `https:` に限定する
- 権限は最小にする: `activeTab`、`scripting`、`storage`（許可要求中の状態を `storage.session` に置くためだけ）、および実行時に要求する `optional_host_permissions` だけを使う。`<all_urls>` を `host_permissions` に宣言しない
- 取得は Cookie を送らず（`credentials: 'omit'`）、キャッシュも使わない（`cache: 'no-store'`）

### Code Quality
- ESLint + Prettier。`innerHTML`、`outerHTML`、`insertAdjacentHTML`、`document.write` は ESLint で禁止している（テストも対象）
- `npm run test`、`lint`、`typecheck`、`format:check` がすべて通ること

### Testing
- Vitest を使う（Vite と設定を共有できるため）
- フィード解析、日付の正規化、並べ替えは純粋関数にし、RSS 2.0 / RSS 1.0 / Atom のフィクスチャ XML で単体テストする
- DOM が必要なテストは jsdom や happy-dom などの DOM 環境で実行する。Chrome API はモックする

## Development Environment

### Required Tools
- Node.js（LTS）、npm
- Chrome（「パッケージ化されていない拡張機能を読み込む」で `dist/` を読み込んで動作確認する）

### Common Commands
```bash
# Dev:   npm run dev     （watch ビルド）
# Build: npm run build   （dist/ に拡張機能を出力）
# Test:  npm test
```

## Key Technical Decisions

- **activeTab + optional host permissions**: インストール時の警告を最小にするため。同一オリジンのフィードは activeTab の一時ホスト権限で取得し、別オリジンのフィードは `chrome.permissions.request` で実行時に許可を求める。activeTab で fetch できることは Chrome の実装依存なので、取得に失敗したときも許可要求にフォールバックする
- **permissions.request はクリックハンドラの先頭で同期的に呼ぶ**: ユーザー操作の扱いを失わないため。許可ダイアログで popup が閉じることがあるので、要求中の状態を `chrome.storage.session` に保存し、次に popup を開いたときに再開する
- **許可の状態は `permissions.contains` だけで判断しない**: `contains` は activeTab の一時的な権限を反映しない（実機で確認済み）。同一オリジンは判定せずに取得を試み、失敗したときだけ `contains` で許可要求に切り替える
- **リダイレクトの判別**: 許可のないオリジンへの転送は `TypeError` になり、ネットワークエラーと区別できない。`TypeError` のあとに `redirect: 'manual'` で 1 回だけ確かめ、`opaqueredirect` なら「別のサイトへの転送」として扱う
- **許可の範囲**: 権限のパターンはポートを含めない（`https://host/*`）。許可は、その scheme と host の全ポートに及ぶ
- **文字コードの自前処理**: `Response.text()` は常に UTF-8 でデコードするため使わない。`arrayBuffer()` を取得し、Content-Type の charset または XML 宣言の encoding に従って `TextDecoder` でデコードする（Shift_JIS や EUC-JP の日本語フィードに対応するため）
- **ビルドプラグインを使わない**: 構成が popup と注入関数だけで、content script のホットリロードも不要なので、素の Vite で十分。特定のプラグインへの依存も避けられる

---
_Document standards and patterns, not every dependency_
