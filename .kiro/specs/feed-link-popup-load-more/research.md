# Research & Design Decisions

## Summary
- **Feature**: `feed-link-popup-load-more`
- **Discovery Scope**: Extension（既存の Feed Link Popup の記事一覧の拡張。軽量ディスカバリ）
- **Key Findings**:
  - 上位 10 件への絞り込みは `controller.ts` の `selectLatest(parsed.items)`（既定の `MAX_ITEMS = 10`）の 1 か所だけで行われている。`selectLatest` は `max = Infinity` で全件を並べ替えて返せるため、ドメインロジックの変更は不要
  - 描画は「状態を受け取って DOM を作り直す」純粋な関数（`render`）で、状態の遷移は `controller.ts` が持つ。表示件数も状態として controller が持てば、既存の依存の向き（main → render → controller）を崩さずに済む
  - 既存の `role="status"` 領域は root ごとに 1 つを使い回す設計になっており、「追加した」旨の読み上げにそのまま使える。ライブリージョンを新たに増やす必要はない

## Research Log

### 既存の記事一覧の流れ
- **Context**: 11 件目以降をどこで捨てているか、どこに拡張点があるかを確認する
- **Sources Consulted**: `src/popup/controller.ts`、`src/popup/render.ts`、`src/feed/select-latest.ts`、`src/popup/popup.css`、各 `*.test.ts`
- **Findings**:
  - `runFetch` の `ok` 分岐で `selectLatest(parsed.items)` を呼び、結果を `{ kind: 'ready', context, items }` として通知する。全件は保持していない
  - `selectLatest` は `max` に `Infinity` を渡すと全件を返す（既存のテストで仕様化済み）
  - フィードの切り替え（`onSelectFeed`）、再試行（`onRetry`）、許可後の再開（`onRequestPermission` → `refetch`）は、すべて `refetch` → `beginFetch` を通り、新しい取得結果で `ready` を通知する。popup を開き直すと controller ごと作り直される
  - `render` は毎回 root の中身（status 領域以外）を作り直す。フォーカスは作り直しで失われる
  - `ready` 状態を直接組み立てているテストは `render.test.ts` に約 15 か所、`controller.test.ts` は `kind` と `items` を検査している
- **Implications**:
  - 全件の並べ替え済みリストと表示件数を controller が持ち、`ready` に「表示する記事」「全件数」「直前に追加した件数」を載せる
  - 表示件数のリセット（Requirement 2）は、`ready` を新しい取得結果から作るたびに 10 件で始めるだけで満たせる。保存の仕組みは不要
  - `render` は追加後に、追加された最初の記事へフォーカスを移す必要がある（作り直しでフォーカスが消えるため）

### アクセシビリティの作法（Modern Web Guidance）
- **Context**: 「もっと見る」ボタン、追加後のフォーカス移動、件数の読み上げの作法を確認する
- **Sources Consulted**: Modern Web Guidance の `accessibility`、`dynamic-sort`
- **Findings**:
  - ネイティブの `<button>` を使えば Enter / Space の処理は不要。独自のキーボードハンドラは付けない
  - ライブリージョンはページに 1 つにまとめ、DOM に置いたまま中身だけを変える。「読み込み中」のような途中経過には使わない
  - 画面には出さず読み上げだけしたいテキストには、`clip-path: inset(50%)` を使う visually hidden ユーティリティを使う。`display: none` は使わない
  - 結果を一度だけ、結果として読み上げる（例: 「価格の安い順、24 件」）。フォーカス移動と読み上げが重なる場合がある
- **Implications**:
  - 既存の status 領域に、visually hidden の 1 文を入れて読み上げる。文言は追加件数に加えて「何件中何件を表示中か」を含め、2 回目以降の追加でも文言が変わるようにする（同じ文言の置き換えは読み上げられないことがあるため）
  - status 領域は中身があると枠付きで表示されるため、visually hidden の文だけを持つときは枠を出さない CSS を追加する

## Architecture Pattern Evaluation

| Option | Description | Strengths | Risks / Limitations | Notes |
|--------|-------------|-----------|---------------------|-------|
| A. controller が表示件数を持つ | `ready` に表示する記事・全件数・追加件数を載せ、`onShowMore` で次の `ready` を通知する | 既存の「状態 → 描画」の一方向の流れのまま。リセットが自然に満たせる。状態遷移を単体テストできる | `ready` の形が変わり、既存テストの修正が必要 | 採用 |
| B. render が表示件数を持つ | `ready` は全件を持ち、render 内の変数やDOM で件数を管理する | controller の変更が小さい | render が状態を持つことになり、steering の「描画は状態を受け取って DOM を作る関数」に反する。フィード切り替え時のリセット判定を render がする必要がある | 不採用 |
| C. 全件を描画して CSS で隠す | 11 件目以降を `hidden` にし、ボタンで外す | 実装が小さい | 隠れた記事の数だけ DOM が増える。状態が DOM に埋まり、テストしにくい | 不採用 |

## Design Decisions

### Decision: 表示件数は controller の状態として持つ
- **Context**: Requirement 1（10 件ずつ追加）と Requirement 2（切り替え・再取得・開き直しで 10 件に戻す、保存しない）
- **Alternatives Considered**:
  1. controller が持つ（Option A）
  2. render が持つ（Option B）
- **Selected Approach**: controller が並べ替え済みの全件と表示件数をクロージャ内に保持する。`PopupActions.onShowMore()` で表示件数を最大 10 件増やし、新しい `ready` を通知する。新しい取得が始まると保持していた一覧は破棄する
- **Rationale**: 既存の依存の向きと「描画は状態を受け取る関数」の方針を守れる。取得のたびに 10 件から始めるのでリセット条件を個別に書かずに済む
- **Trade-offs**: `ready` 状態に項目が増え、既存の `render.test.ts` と `controller.test.ts` の該当箇所を直す必要がある
- **Follow-up**: 取得中や別状態のときに `onShowMore` が呼ばれても無視されることをテストする

### Decision: `ready` の `items` は「表示する記事」のまま残す
- **Context**: `ready` の形を変えるときの既存コードへの影響を小さくしたい
- **Alternatives Considered**:
  1. `items` を全件にして `visibleCount` を足す
  2. `items` を表示する記事のままにし、`total` と `added` を足す
- **Selected Approach**: 2。`render` は `items` をそのまま一覧にし、`total > items.length` のときだけボタンを出す
- **Rationale**: render の既存の描画ロジックとテストの意味が変わらない。render は件数を計算しない
- **Trade-offs**: 全件は controller の内部にだけ残る（render から見えない）。これは意図どおり

### Decision: 追加は一覧の作り直しで描画し、フォーカスを明示的に移す
- **Context**: Requirement 3.2（追加された最初の記事にフォーカス）
- **Alternatives Considered**:
  1. 既存どおり一覧を作り直し、描画後に対象のリンクへ `focus()` する
  2. 既存の `<li>` を残し、差分だけ追加する
- **Selected Approach**: 1
- **Rationale**: 既存の render は毎回作り直す設計で、件数も多くて数百件程度。差分描画は render に前回の DOM との対応を持たせることになり、複雑さに見合わない。`focus()` は対象を表示範囲にスクロールさせるため、スクロール位置の問題も起きない
- **Trade-offs**: 追加のたびに一覧のノードを作り直す。記事数がフィード 1 回分に限られるので問題にならない

### Decision: 追加の読み上げは既存の status 領域に visually hidden の文で入れる
- **Context**: Requirement 3.3
- **Selected Approach**: `added > 0` の `ready` では、status 領域に「{added} 件の記事を追加しました（{shown} / {total} 件を表示中）」を visually hidden で入れる。それ以外の `ready` では status 領域を空にする（既存どおり）
- **Rationale**: ライブリージョンを 1 つにまとめる作法に合い、追加の文言は表示件数を含むので毎回変わる
- **Trade-offs**: フォーカス移動による読み上げ（記事名）と追加の読み上げが続けて読まれる。polite なので、フォーカスの読み上げを遮らない

## Synthesis Outcomes
- **Generalization**: 「最初の 10 件」と「次の 10 件」は、同じ「並べ替え済みの全件の先頭 N 件を表示する」操作の N 違い。controller は N を状態として持ち、初期値と増分を同じ定数（`MAX_ITEMS`）で表す
- **Build vs. Adopt**: 新しいライブラリは使わない。ネイティブの `<button>`、既存のライブリージョン、visually hidden の CSS ユーティリティで足りる
- **Simplification**: 表示件数の保存、ページングの抽象化、差分描画、無限スクロールは入れない。`selectLatest` には手を入れない

## Risks & Mitigations
- `ready` の形の変更で既存テストが壊れる — 型エラーとして検出されるので、同じタスクの中で既存テストを直す
- 同じ文言の置き換えが読み上げられない — 文言に表示中の件数を含め、追加のたびに変わるようにする
- 取得中に古い `onShowMore` が届く — 新しい取得の開始時に保持していた一覧を破棄し、`ready` 表示中以外の `onShowMore` は無視する

## References
- Modern Web Guidance: `accessibility`（ライブリージョン、visually hidden、ネイティブのボタン）、`dynamic-sort`（結果を一度だけ読み上げる）
- 既存の仕様: `.kiro/specs/feed-link-popup/requirements.md`（Requirement 4、5）、`design.md`
