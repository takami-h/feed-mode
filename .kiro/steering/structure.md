# Project Structure

## Organization Philosophy

**純粋なロジックと Chrome や DOM に依存する部分を分ける。**

フィードの解析、日付の正規化、並べ替えなどは Chrome API に依存しない純粋なモジュールにして、単体テストできるようにする。Chrome API（`scripting`、`permissions`、`tabs`、`storage`）の呼び出しは薄いアダプタに閉じ込め、UI とロジックからはそのアダプタだけを使う。

依存の向き: `popup（UI）` → `アダプタ（chrome）` / `ドメインロジック（feed）`。ドメインロジックは何にも依存しない。

## Directory Patterns

### ドメインロジック
**Location**: `src/feed/`
**Purpose**: フィードの解析（XML から記事モデルへの変換）、日付の正規化、並べ替えと抽出。Chrome API を import しない
**Example**: `parse-feed.ts`、`normalize-date.ts`、`select-latest.ts`

### Chrome API アダプタ
**Location**: `src/chrome/`
**Purpose**: `chrome.*` API の呼び出しを関数単位で包む。テストではこの層をモックする
**Example**: `detect-feeds.ts`（executeScript でフィード URL を取り出す）、`host-permission.ts`

### Popup
**Location**: `src/popup/`
**Purpose**: popup の HTML、エントリポイント、状態の遷移、描画
**Example**: `popup.html`、`main.ts`、`render.ts`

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

- `src/feed/` は `chrome` や `window` を参照しない（`DOMParser` は引数で受け取るか、テストの DOM 環境で用意する）
- エラーは例外ではなく、判別可能な Result 型や状態で表す。UI で「フィードなし」「このページでは使用できません」「取得失敗」「解析失敗」「許可待ち」を区別して表示するため
- 注入関数は自己完結させる。`executeScript` の `func` はシリアライズして渡されるため、外側のスコープを参照できない

---
_Document patterns, not file trees. New files following patterns shouldn't require updates_
