# Project Structure

## Organization Philosophy

**純粋なロジックと Chrome や DOM に依存する部分を分ける。**

フィードの解析、日付の正規化、並べ替えなどは Chrome API に依存しない純粋なモジュールにして、単体テストできるようにする。Chrome API（`scripting`、`permissions`、`tabs`、`storage`）の呼び出しは薄いアダプタに閉じ込め、UI とロジックからはそのアダプタだけを使う。ネットワークの取得も同様に、1 つのモジュールに閉じ込める。

依存の向き: `popup/main（組み立て）` → `popup/render（DOM）` → `popup/controller（状態遷移）` → `アダプタ（chrome）` / `通信（net）` / `ドメインロジック（feed）`。ドメインロジックは何にも依存せず、`net` は `feed` のデコード関数だけを使う。`popup/controller` は `chrome` を直接参照せず、アダプタを引数（依存の注入）で受け取る。

## Directory Patterns

### ドメインロジック
**Location**: `src/feed/`
**Purpose**: フィードの解析（XML から記事モデルへの変換）、文字コードのデコード、日付の解釈と整形、並べ替えと抽出。Chrome API を import しない
**Example**: `parse-feed.ts`、`parse-date.ts`、`select-latest.ts`、`format-date.ts`

### 通信
**Location**: `src/net/`
**Purpose**: `fetch` を使ったフィードの取得。タイムアウト、HTTP エラー、リダイレクトの判別を、例外ではなく判別可能な結果として返す。`chrome` を参照しない
**Example**: `fetch-feed.ts`

### Chrome API アダプタ
**Location**: `src/chrome/`
**Purpose**: `chrome.*` API の呼び出しを関数単位で包む。テストではこの層をモックする
**Example**: `detect-feeds.ts`（executeScript でフィード URL を取り出す）、`host-access.ts`、`pending-store.ts`

### Popup
**Location**: `src/popup/`
**Purpose**: popup の HTML と CSS、エントリポイント（実際のアダプタを組み立てる唯一の場所）、状態の遷移（`controller.ts`）、描画（`render.ts`。表示文言もここにまとめる）
**Example**: `popup.html`、`main.ts`、`controller.ts`、`render.ts`

### 静的ファイル
**Location**: `public/`
**Purpose**: `manifest.json` やアイコンなど、ビルド時にそのまま `dist/` へコピーするもの

### テスト
**Location**: テスト対象と同じ場所に `*.test.ts` を置く。フィクスチャ XML は `src/feed/__fixtures__/` に置く

## Naming Conventions

- **Files**: kebab-case（`parse-feed.ts`）
- **Types / Interfaces**: PascalCase（`FeedItem`、`FeedLink`）
- **Functions / Variables**: camelCase で、動詞から始める（`parseFeed`、`selectLatest`）
- **定数**: UPPER_SNAKE_CASE（`MAX_ITEMS = 10`）

## Import Organization

```typescript
import { parseFeed } from '../feed/parse-feed'   // 相対 import
import type { FeedItem } from '../feed/types'     // 型だけの import には import type を使う
```

- パスエイリアスは使わない（規模が小さく、相対 import で十分なため）
- default export は使わず、named export に統一する

## Code Organization Principles

- `src/feed/` と `src/net/` は `chrome` や `window` を参照しない（`DOMParser` や `fetch` は引数で受け取るか、テストの DOM 環境で用意する）
- 描画は、状態を受け取って DOM を作る関数にする。状態の変化を読み上げられるよう、`role="status"` の領域は 1 つを残して、中身だけを入れ替える
- エラーは例外ではなく、判別可能な Result 型や状態で表す。UI で「フィードなし」「このページでは使用できません」「取得失敗」「解析失敗」「許可待ち」を区別して表示するため
- 注入関数は自己完結させる。`executeScript` の `func` はシリアライズして渡されるため、外側のスコープを参照できない

---
_Document patterns, not file trees. New files following patterns shouldn't require updates_
