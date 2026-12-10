# feed-mode

閲覧中のページで宣言されているフィード（RSS / Atom）から、**購読せずに一時的に**最近の記事リンクを一覧表示する Chrome 拡張機能です。

フィードリーダーに登録するほどではないが、そのサイトの最近の記事をざっと見たい、というときに使います。

## 機能

- ページの `<link rel="alternate">` から RSS 2.0 / RSS 1.0 / Atom のフィードを見つけます
- ツールバーのアイコンを押すと、更新日時の新しい順に最大 10 件の記事を、タイトルと日時つきで表示します
- 記事は新しいタブで開きます。元のページはそのまま残ります
  - Cmd / Ctrl を押しながらクリック、または中クリックで、背面のタブに開きます（popup は開いたままです）
- ページに複数のフィードがあるときは、popup の中で切り替えられます
- Shift_JIS や EUC-JP などの日本語フィードにも対応します
- ライトモードとダークモードに対応し、キーボードだけでも操作できます

## インストール

まだ Chrome ウェブストアには公開していません。ソースからビルドして読み込みます。

必要なもの: Node.js 24 以上、npm、Chrome 123 以上

```bash
npm install
npm run build
```

1. Chrome で `chrome://extensions` を開き、右上の「デベロッパー モード」を有効にします
2. 「パッケージ化されていない拡張機能を読み込む」で、`dist/` ディレクトリを選びます

## 使い方

フィードを宣言しているページで、ツールバーの feed-mode のアイコンを押します。

フィードがページと別のオリジン（別のサブドメインなど）にある場合は、そのオリジンへのアクセス許可が必要です。popup に「許可」ボタンが出るので、押すと Chrome の許可ダイアログが表示されます。ダイアログが出たあとで popup が閉じることがありますが、開き直すと続きから表示します。

`chrome://` のページや Chrome ウェブストアなど、拡張機能が読み取れないページでは「このページでは使用できません」と表示します。

## 権限とプライバシー

- インストール時に求める権限は `activeTab`、`scripting`、`storage` だけです。全サイトへのアクセスは、インストール時には求めません
- ページを読むのは、アイコンを押したときだけです。常駐するスクリプトはありません
- 別オリジンのフィードを取得するときだけ、そのサイトに限って、ボタンを押したときに許可を求めます
- 購読、閲覧履歴、設定などは保存しません。`storage` 権限は、許可ダイアログの待機中の状態を一時的に（ブラウザのセッションの間だけ）覚えるために使います
- 通信先は、表示するフィードの URL だけです。Cookie は送りません。外部のサーバーへ情報を送ることはありません
- フィードの内容は、HTML として解釈せず、テキストとして表示します

## 開発

```bash
npm run dev           # watch ビルド（dist/ を更新）
npm run build         # dist/ にビルド
npm test              # テスト（Vitest + jsdom）
npm run lint          # ESLint
npm run typecheck     # tsc --noEmit
npm run format:check  # Prettier
```

構成:

- `src/feed/`: フィードの解析、日付、並べ替えなどの純粋なロジック
- `src/net/`: フィードの取得（タイムアウト、HTTP エラー、リダイレクトの判別）
- `src/chrome/`: Chrome API の薄いアダプタ
- `src/popup/`: popup の状態遷移（`controller.ts`）、描画（`render.ts`）、起動（`main.ts`）

このプロジェクトは、Kiro 形式の仕様駆動開発（cc-sdd）で作っています。要件、設計、タスクは `.kiro/specs/feed-link-popup/` にあります。

## ライセンス

[MIT](./LICENSE)

`.claude/skills/`、`.kiro/settings/`、`CLAUDE.md` は、[cc-sdd](https://github.com/gotalab/cc-sdd)（MIT）に由来します。著作権表示とライセンス文は [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) にあります。
