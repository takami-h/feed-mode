# Research & Design Decisions

---
**Purpose**: feed-link-popup の設計判断の根拠となる調査結果と、選択肢の比較を記録する。
---

## Summary
- **Feature**: `feed-link-popup`
- **Discovery Scope**: New Feature（greenfield、Chrome 拡張 MV3）
- **Key Findings**:
  - activeTab の一時ホスト権限で、popup からタブと同じオリジンへ fetch できる。ただしこれは Chrome の実装に依存した動作で、公式ドキュメントには明記されていない。別オリジンへのアクセスは `optional_host_permissions` と `permissions.request` で実行時に得る。リダイレクト先のオリジンに権限がない場合は `TypeError` で失敗し、リダイレクト先の URL を知る手段がない（要件 3.13 として仕様化した）
  - `Response.text()` は UTF-8 固定でデコードするため、Shift_JIS / EUC-JP のフィードは文字化けする。バイト列を取得し、BOM、Content-Type の charset、XML 宣言の順に文字コードを判定して `TextDecoder` でデコードする必要がある
  - V8 の `Date.parse` は RFC 822 形式の数値オフセットと北米のタイムゾーン略称は解釈できるが、`JST`、`CET`、`BST` などは NaN になる。日付の補正処理が必要
  - テスト用の DOM 環境は jsdom を使う。happy-dom は接頭辞付きの名前空間（`dc:date`）と CDATA の `textContent` の扱いに不具合がある

## Research Log

### activeTab と popup からの fetch
- **Context**: 同一オリジンのフィードを、追加の許可なしに取得できるかを確認する
- **Sources Consulted**:
  - https://developer.chrome.com/docs/extensions/develop/concepts/activeTab
  - https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/activeTab_permission
  - https://bugs.webkit.org/show_bug.cgi?id=290764
- **Findings**:
  - Chrome では、activeTab がタブの URL のオリジンに一時ホスト権限を与え、popup からの cross-origin fetch も許可される（MDN と WebKit のバグ報告に記載がある。Chrome のドキュメントには明記されていない）
  - 権限の対象はスキームとホストが一致するオリジンだけで、サブドメインや http/https の違いは別オリジンとして扱われる。タブが別のページへ移動すると権限は失われる
- **Implications**: 同一オリジンのフィードでも取得に失敗した場合は、許可要求に切り替える（要件 3.5）。オリジンは `URL.origin` で厳密に比較する

### chrome.scripting.executeScript
- **Sources Consulted**: https://developer.chrome.com/docs/extensions/reference/api/scripting
- **Findings**:
  - 戻り値は `InjectionResult[]`（`{frameId, documentId, result}`）。`result` はシリアライズ可能な値に限られる
  - `func` はシリアライズして渡されるため、外側のスコープを参照できない。`scripting` と `activeTab` の組み合わせで実行でき、`host_permissions` は不要
  - `chrome://`、Chrome ウェブストア、ファイルアクセスが許可されていない `file://` では reject される。エラーメッセージの文言はドキュメントにない
- **Implications**: 注入関数は単独で完結させ、プレーンなオブジェクトの配列を返す。エラーメッセージの文字列で場合分けせず、reject されたらすべて「このページでは使用できません」とする（要件 1.5）

### chrome.permissions を popup から使う
- **Sources Consulted**:
  - https://developer.chrome.com/docs/extensions/reference/api/permissions
  - https://issues.chromium.org/issues/40721470（41452827 の重複）
- **Findings**:
  - `request()` はユーザー操作の中で呼ぶ必要がある。クリックハンドラの中で、`await` より前に同期的に呼ぶ
  - 許可ダイアログによって popup が閉じるという報告がある。現在の Chrome で直っているかは未確認
  - 実行時に許可を求める MV3 の方法として、`optional_host_permissions: ["https://*/*", "http://*/*"]` が公式に記載されている
- **Implications**: 許可を求める前に、どのフィードの許可を求めているかを `chrome.storage.session` に保存する。次に popup を開いたとき、`permissions.contains` で許可されているかを確認して取得を再開する（要件 3.9）

### fetch のリダイレクトとエラーの判別
- **Sources Consulted**:
  - https://developer.chrome.com/docs/extensions/develop/concepts/network-requests
  - MDN の RequestInit と Response.type
- **Findings**:
  - fetch はデフォルトでリダイレクトに従う。リダイレクト先に権限がなく CORS ヘッダーもない場合は `TypeError` で失敗し、リダイレクト先の情報は得られない
  - `redirect: 'manual'` を指定すると、リダイレクト応答が `type: 'opaqueredirect'` で返る。この場合も Location ヘッダーは読めない
  - `AbortSignal.timeout(ms)` でタイムアウトすると、`TimeoutError` という名前の DOMException で reject される
- **Implications**:
  - fetch が `TypeError` で失敗した場合は、`redirect: 'manual'` でもう一度リクエストし、リダイレクトかどうかを判別する（要件 3.13）
  - リダイレクト先のサイト名は表示できないので、要件を「転送されたことを表示し、フィードの URL を開くリンクを出す」に修正した（ユーザーが承認済み）

### 文字コード
- **Sources Consulted**: https://developer.mozilla.org/en-US/docs/Web/API/Encoding_API/Encodings
- **Findings**:
  - `TextDecoder` は WHATWG Encoding Standard のラベル（`shift_jis`、`euc-jp`、`iso-2022-jp`、`windows-1252` とその別名）をすべてサポートする
  - 未知のラベルを渡すと `RangeError` を投げる
  - DOMParser は文字列を受け取るので、XML 宣言の encoding を見ない
- **Implications**: 文字コードは BOM、Content-Type の charset、XML 宣言の encoding、UTF-8 の順に判定する。ラベルが未知なら UTF-8 にフォールバックする（要件 4.2）

### 日付の解析（V8）
- **Findings**: Node 24 の V8 で実際に解析して確認した
  - 解釈できる: `+0900` などの数値オフセット、`GMT`、`UT`、`UTC`、`Z`、`EST`、`EDT`、`CST`、`CDT`、`MST`、`MDT`、`PST`、`PDT`、2 桁の年、ISO 8601
  - NaN になる: `JST`、`CET`、`BST`、軍用の 1 文字タイムゾーン
  - タイムゾーンの指定がない文字列はローカル時刻として解釈される
- **Implications**: `Date.parse` が NaN を返した場合は、よく使われるタイムゾーン略称を数値オフセットに置き換えて再試行する。それでも解釈できなければ `null` とし、日時なしとして扱う（要件 4.8）

### ビルドとテストのツール
- **Sources Consulted**: npm レジストリ、https://vite.dev/guide/migration 、https://vite.dev/config/build-options
- **Findings**:
  - バージョン: vite 8.4.2、vitest 5.1.2、jsdom 31.0.1、typescript 7.0.2、@types/chrome 0.3.10、eslint 10.16.0、prettier 3.10.2。Node は vitest と jsdom の要件から 24 LTS 以上が必要
  - Vite 8 は Rolldown ベースで、`build.rollupOptions` は `build.rolldownOptions` に改名された。`public/` のファイルはそのまま `outDir` にコピーされる。`modulePreload` のポリフィルは不要なので無効にする
  - TypeScript 7 と typescript-eslint の互換性は確認できなかった
  - happy-dom は接頭辞付きの名前空間を `getElementsByTagNameNS` で取得できず、CDATA の `textContent` も空になる（issue #2153）。jsdom は正しく動作する
- **Implications**:
  - Vitest の環境には jsdom を使う
  - TypeScript は、typescript-eslint がサポートする最新のメジャーバージョンに固定する（初期セットアップのタスクで確認する）

### UI のベストプラクティス（Modern Web Guidance）
- **Consulted guides**: `dark-mode`、`trusted-types`、`accessibility`
- **Guidance used**:
  - `<meta name="color-scheme" content="light dark">` と `:root { color-scheme: light dark }` を指定し、色は `light-dark()` で定義する
  - 読み込み中の表示はライブリージョンにせず、`<progress>` で示す。エラーなどの状態メッセージは 1 つの `role="status"` 領域で読み上げる
  - 標準の HTML 要素（`<select>`、`<a>`、`<button>`）を使い、キーボード操作はブラウザ標準の動作に任せる
  - プレーンテキストは `textContent` で描画する（`textContent` は Trusted Types の対象外）

## Architecture Pattern Evaluation

| Option | Description | Strengths | Risks / Limitations | Notes |
|--------|-------------|-----------|---------------------|-------|
| 純粋なコアと薄いアダプタ（採用） | `src/feed/` を純粋関数、`src/chrome/` と `src/net/` をブラウザ API のアダプタにし、popup の controller が組み合わせる | 単体テストしやすい。steering の structure.md と一致する | アダプタの数が少し増える | 規模に見合った最小の分割 |
| popup 1 ファイル | すべてを `main.ts` に書く | 最小のファイル数 | テストできない。文字コードや日付の処理が UI と混ざる | 却下 |
| service worker を中心にする | 取得と解析を service worker で行う | popup を閉じても処理が続く | service worker では DOMParser が使えない。常駐しない方針に反する | 却下 |

## Design Decisions

### Decision: フィードの取得を `src/net/` に分ける
- **Context**: fetch は Chrome API ではないが副作用があるので、純粋な `src/feed/` には置けない
- **Alternatives Considered**:
  1. `src/chrome/` に置く。ただし Chrome API ではないので名前と合わない
  2. controller に直接書く。ただしタイムアウトやリダイレクト判別の単体テストが難しくなる
- **Selected Approach**: `src/net/fetch-feed.ts` を追加する。fetch、タイムアウト、リダイレクトの判別、文字コードのデコード呼び出しを担当する
- **Rationale**: 副作用のある処理を 1 か所にまとめ、`fetch` をモックしてテストできる
- **Trade-offs**: steering の structure.md に記載のないディレクトリが 1 つ増える
- **Follow-up**: 実装後に `/kiro-steering` を実行し、structure.md に `src/net/` の方針を追記する

### Decision: Trusted Types を強制しない
- **Context**: XSS の多層防御として、CSP の `require-trusted-types-for 'script'` を検討した
- **Alternatives Considered**:
  1. Trusted Types を強制する。ただし `DOMParser.parseFromString` も対象になるため、XML を解析するには素通しのポリシーが必要になり、防御の効果が薄れる
  2. 強制せず、ESLint で `innerHTML`、`outerHTML`、`insertAdjacentHTML`、`document.write` の使用を禁止する
- **Selected Approach**: 2 を採用する。描画はすべて `textContent` と DOM API で行う
- **Rationale**: 要件 4.14 は「マークアップを実行しない」ことで満たせる。素通しのポリシーを作るより、そもそも sink を使わないほうが単純で強い
- **Trade-offs**: 実行時の強制がない。lint とレビューで担保する

### Decision: リダイレクトの判別は `redirect: 'manual'` での再リクエストで行う
- **Context**: リダイレクト先に権限がなくて失敗した場合と、ネットワークエラーを区別する必要がある（要件 3.11、3.13）
- **Alternatives Considered**:
  1. `webRequest` 権限を使ってリダイレクト先を取得する。権限が増え、popup から使えるかも未検証
  2. `TypeError` で失敗したときだけ、`redirect: 'manual'` で 1 回だけ再リクエストする
- **Selected Approach**: 2 を採用する。`opaqueredirect` が返ればリダイレクトによる失敗、再リクエストも `TypeError` ならネットワークエラーとする
- **Trade-offs**: 失敗したときに 1 回余分にリクエストする。再リクエストも同じ 10 秒のタイムアウトの中で行う
- **Follow-up**: 権限のあるオリジンからの `redirect: 'manual'` が `opaqueredirect` を返すことを、実機で確認する

### Decision: 許可要求中の状態はタブ単位で `chrome.storage.session` に保存する
- **Context**: 許可ダイアログで popup が閉じた場合でも、取得を再開できるようにする（要件 3.9、6.6）
- **Selected Approach**: キーを `pending:<tabId>`、値を `{ feedUrl, origin }` とする。`permissions.request()` を呼んだのと同じ同期処理の中で保存を開始する。popup を開いたときに読み出し、使い終わったら削除する
- **Rationale**: session storage はブラウザを再起動すると消えるため、要件 6.6 を満たせる。タブ単位にすることで、ほかのタブで popup を開いたときに誤って再開しない

### Synthesis
- **Generalization**: 「状態メッセージ（＋任意のボタンやリンク）」を、すべての状態に共通する 1 つの描画の形にまとめる。フィードなし、使用不可、取得失敗、解析失敗、記事なし、許可待ち、転送による失敗の 7 状態を同じ部品で描画する
- **Build vs Adopt**:
  - フィードの解析は自前で作る。rss-parser は Node 向けで、fast-xml-parser はバンドルが大きい。DOMParser で十分に対応できる
  - 日付は `Date.parse` を使い、補正だけを自前で書く
  - UI フレームワークは使わない
- **Simplification**:
  - service worker は作らない（`permissions.onAdded` の監視は不要。popup を開いたときに `contains` で確認すれば足りる）
  - 文字列の翻訳やメッセージの抽象化は行わない。表示文言は日本語の定数にまとめるだけにする（i18n は範囲外）

## Risks & Mitigations
- **activeTab での fetch が将来の Chrome で動かなくなる** — 取得に失敗したら許可要求に切り替える（要件 3.5）。結果として、同一オリジンのフィードでも許可が必要になるだけで、機能は失われない
- **http のフィード URL が https へリダイレクトされる（またはその逆）** — 別オリジンへのリダイレクトとして「転送されたため取得できない」と表示される。古いサイトでは頻繁に起きる可能性がある。実機確認で多いようなら、後続の spec で「同じホストの https に自動で切り替える」ことを検討する
- **許可ダイアログで popup が閉じる** — session storage に保存した状態から再開する
- **フィードの XML が不正（`&nbsp;` などの未定義エンティティ）** — `parsererror` を検出して「読み込めなかった」と表示する（要件 4.13）。不正な XML の修復はしない
- **TypeScript 7 と lint ツールの互換性** — 初期セットアップで確認し、互換性がなければ 1 つ前のメジャーバージョンに固定する

## 実機スパイクの結果（タスク 2、2026-12-10）
実機の Chrome 上で、検証用の一時コードを使って確認した（対象: `https://pc.watch.impress.co.jp/` とそのフィード。検証用コードは削除済み）。

| 検証 | 結果 | 設計への影響 |
|---|---|---|
| activeTab の権限だけで、popup からタブと同じオリジンのフィードを fetch できるか | できた（`type=basic`、`status=200`、17,175 バイト。`permissions.contains` は https=false のまま） | 設計どおり。同一オリジンは追加の許可なしで取得できる |
| `redirect: 'manual'` が別オリジンへのリダイレクトを `opaqueredirect` で返すか | 権限のあるオリジン（許可後の http）では `opaqueredirect`（`status=0`）。権限がないオリジンでは `TypeError: Failed to fetch` | 設計どおり。権限があるときの `TypeError` のあとの manual による探査が、redirect-blocked の判定に使える |
| 許可ダイアログで popup が閉じるか。閉じた場合、許可は `permissions.contains` に反映されるか | popup は閉じた。開き直すと `contains` は http=true を返した。`request` の完了通知は popup が閉じるため受け取れない | 設計どおり。許可要求中の状態を session storage に保存して、開き直したときに再開する構成（PendingStore）が必須 |

補足:
- activeTab による一時的な許可は `permissions.contains` に反映されない（https=false のまま取得できた）。同一オリジンの判定に `contains` を使ってはならない。
- 許可後の `redirect: 'follow'` は成功した（`redirected=true`）。ただし転送先の https オリジンは activeTab の対象だったため、「転送先に権限がない場合の失敗」そのものは、この検証では観測していない。分類の根拠は、権限のないオリジンが `TypeError` になる観測と、`opaqueredirect` の観測の組み合わせ。
- http のフィード URL が https へ 301 で転送されることは、実サイト（PC Watch）で確認した。「同じホストの https に自動で切り替える」案（リスク欄）は、需要があれば後続の spec で検討する。
- IPv6 ホストの権限パターンは、この検証では未確認。

## References
- [chrome.scripting](https://developer.chrome.com/docs/extensions/reference/api/scripting) — 注入の戻り値と制約
- [chrome.permissions](https://developer.chrome.com/docs/extensions/reference/api/permissions) — request と contains、optional_host_permissions
- [activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab) — 一時ホスト権限
- [chrome.storage](https://developer.chrome.com/docs/extensions/reference/api/storage) — session storage（10 MB、ブラウザの再起動で消去）
- [Encoding API encodings](https://developer.mozilla.org/en-US/docs/Web/API/Encoding_API/Encodings) — TextDecoder のラベル
- [AbortSignal.timeout](https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal/timeout_static) — TimeoutError
- [Vite migration guide](https://vite.dev/guide/migration) — rolldownOptions への改名
- [happy-dom #2153](https://github.com/capricorn86/happy-dom/issues/2153) — 名前空間の不具合
