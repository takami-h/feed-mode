# Implementation Plan

- [x] 1. 基盤: 開発環境と拡張機能の骨格
- [x] 1.1 型チェック、テスト、lint、フォーマットの開発環境を整え、共有の型を定義する
  - Node 24 LTS 以上を前提に、ビルド（watch ビルドを含む）、テスト、lint、型チェックの npm スクリプトを用意する
  - TypeScript は strict モードとし、typescript-eslint がサポートする最新のメジャーバージョンに固定する（7.x に未対応なら 1 つ前のメジャーにする）
  - テストは jsdom 環境で実行し、テストファイルは対象と同じ場所に置く。タイムゾーンをテスト全体で Asia/Tokyo に固定し、テストファイルがない状態でもテストが成功するようにする
  - lint で、HTML を文字列として DOM に書き込む API（innerHTML、outerHTML、insertAdjacentHTML、document.write）の使用をエラーにする。Prettier の設定も用意する
  - フィード宣言、正規化した記事、解析結果を表す共有の型を、設計どおりに定義する
  - 完了条件: テスト、lint、型チェックのスクリプトがすべて成功し、innerHTML を使った試験コードが lint エラーになり、テスト内でタイムゾーンが Asia/Tokyo になっている
  - _Requirements: 4.14_

- [x] 1.2 manifest と popup ページの骨組み、アイコンを用意し、Chrome に読み込めるようにする
  - 設計の Manifest Contract どおりに manifest を作る（activeTab、scripting、storage、optional_host_permissions、最小 Chrome バージョン 123、CSP。host_permissions と content_scripts は宣言しない）
  - popup ページに、color-scheme の meta、main 要素と見出し、描画先のルート要素、スタイルシートへの参照、モジュールとして読み込むエントリスクリプトへの参照を置く。スタイルシートとエントリスクリプトは、この時点では空でよい
  - 4 サイズのアイコンを用意し、ビルドの出力先にある popup ページのパスを manifest の default_popup と一致させる
  - 完了条件: ビルドが成功し、出力したディレクトリを Chrome にパッケージ化せずに読み込むと、エラーなく popup が開いて見出しが表示され、インストール時に全サイトへのアクセスの警告が出ない
  - _Requirements: 6.1, 6.2_

- [x] 2. 実機の Chrome で、設計の前提をスパイクで検証する
  - 1.2 の拡張機能に一時的な検証用のコードを足し、次の 3 点を確かめる
    - activeTab の権限だけで、popup からタブと同じオリジンのフィードを fetch できるか
    - 権限のあるオリジンへのリクエストを redirect: manual で送ったとき、別オリジンへのリダイレクトが opaqueredirect として返るか
    - 許可ダイアログで popup が閉じるか。閉じた場合でも、許可した結果が permissions.contains に反映されるか
  - 結果を research.md の該当する調査項目に追記し、検証用のコードは削除する
  - 完了条件: 3 点の結果が research.md に記録されている。想定と異なる点があれば、Controller と FetchFeed の設計を見直すまで 4.1 と 5 に進まない
  - _Requirements: 3.3, 3.5, 3.9, 3.13_

- [x] 3. フィードのドメインロジック（純粋関数）
- [x] 3.1 (P) フィードのバイト列を正しい文字コードで文字列にデコードする
  - 文字コードを BOM、Content-Type の charset、XML 宣言の encoding、UTF-8 の順に判定する
  - 未知の文字コード名の場合は UTF-8 でデコードし、結果の先頭の BOM と空白を除く
  - Shift_JIS と EUC-JP のフィクスチャを用意する
  - 完了条件: Shift_JIS と EUC-JP のフィクスチャが、charset 指定と XML 宣言のどちらの場合も文字化けせずにデコードされ、BOM の優先と未知の文字コード名のフォールバックのテストが通る
  - _Boundary: DecodeFeed_
  - _Requirements: 4.2_

- [x] 3.2 (P) フィードの日付文字列を日時に変換する
  - RFC 822、RFC 3339、W3CDTF の日付を解釈する
  - 標準の解釈で失敗した場合は、JST、KST、CET、CEST、BST、IST、AEST、AEDT を数値のオフセットに置き換えて再試行する
  - 解釈できない文字列と空文字は「日時なし」とする
  - 完了条件: +0900、GMT、JST、CET を含む各形式が正しい時刻になり、不正な文字列が日時なしになるテストが通る
  - _Boundary: ParseDate_
  - _Requirements: 4.6, 4.8_

- [x] 3.3 RSS 2.0、RSS 1.0、Atom の XML から、記事のタイトル、リンク、日付を取り出す
  - XML の解析エラー、またはルート要素が RSS / Atom でない場合を「解析失敗」とする
  - 形式ごとに記事の要素を取り出す（RSS 1.0 では記事が channel の兄弟であることに注意する）。名前空間付きの要素は名前空間を指定して取得する
  - 形式ごとにリンクの元になる値を選ぶ（Atom は rel が alternate か rel のない link、RSS 2.0 は link か、isPermaLink が false でない guid、RSS 1.0 は link か rdf:about）
  - 日付は Atom では updated、published の順、RSS 2.0 では pubDate、dc:date の順、RSS 1.0 では dc:date を使い、3.2 の変換を通す
  - 完了条件: 3 形式のフィクスチャから、記事ごとのタイトル、リンクの元になる値、日付が抽出され、Atom の updated の優先、Atom の alternate リンクの選択、不正な XML や RSS / Atom 以外の XML が解析失敗になるテストが通る
  - _Boundary: ParseFeed_
  - _Depends: 3.2_
  - _Requirements: 4.1, 4.6, 4.13_

- [x] 3.4 記事のリンクとタイトルを正規化し、不適切な記事を除外する
  - 相対リンクを xml:base（祖先をたどって解決）、なければフィードの URL を基準に解決する。http(s) 以外のリンクや解決できないリンクの記事は除外する
  - タイトルは空白を正規化し、空なら記事の URL を使う。Atom の html 型のタイトルは inert なドキュメントで解析してテキストだけを取り出し、xhtml 型は子要素のテキストを使う
  - 完了条件: xml:base による解決、javascript: リンクの除外、空タイトルの URL への置き換え、script タグを含む html 型タイトルがテキストだけになるテストが通り、すべての記事の URL が http(s) の絶対 URL になっている
  - _Boundary: ParseFeed_
  - _Depends: 3.3_
  - _Requirements: 4.9, 4.10, 4.11, 4.14_

- [x] 3.5 (P) 記事を日時の新しい順に並べ、上位の件数だけを取り出す
  - 日時のある記事を降順に並べ、その後ろに日時のない記事をフィード内の順序で並べる。同じ日時ならフィード内の順序を保つ
  - 既定の上限は 10 件とする
  - 完了条件: 並び順、日時なしの記事が末尾に来ること、10 件の上限、10 件未満なら全件を返すことのテストが通る
  - _Boundary: SelectLatest_
  - _Requirements: 4.3, 4.4, 4.8_

- [x] 3.6 (P) 日時を「YYYY-MM-DD HH:mm」形式のローカル日時に書式化する
  - 完了条件: 1.1 で固定した Asia/Tokyo のタイムゾーンで、UTC の日時が日本時間の「YYYY-MM-DD HH:mm」になるテストが通る
  - _Boundary: FormatDate_
  - _Requirements: 4.7_

- [x] 4. ブラウザ API と通信のアダプタ
- [x] 4.1 (P) フィードを取得し、失敗を種類ごとに分類する
  - 1 回の取得ごとに 10 秒のタイムアウトを 1 つ作り、本文の読み込みとリダイレクトの判別のための再リクエストにも同じタイムアウトを使う。Cookie は送らず、キャッシュも使わない
  - 成功時は 3.1 でデコードした本文と、レスポンスの最終的な URL を返す。4xx / 5xx は HTTP エラー、タイムアウトはタイムアウトとして返す
  - ネットワークエラーのときは redirect: manual で 1 回だけ再リクエストし、リダイレクトなら「転送による失敗」、そうでなければ「ネットワークエラー」として返す。例外は投げない
  - 完了条件: fetch をモックしたテストで、成功（最終 URL がレスポンスの URL と一致する）、HTTP エラー、タイムアウト、転送による失敗、ネットワークエラーの 5 通りの結果が返り、再リクエストが最初のリクエストと同じ中断シグナルを使い、Cookie とキャッシュを使わない指定になっている
  - _Boundary: FetchFeed_
  - _Depends: 2, 3.1_
  - _Requirements: 3.1, 3.10, 3.11, 3.13, 6.4_

- [x] 4.2 (P) アクティブタブのページからフィードの宣言を検出する
  - タブに注入する関数は外部を参照しない自己完結の関数とし、rel が alternate で type が RSS / Atom の link 要素を文書順に集める
  - href をページの基準 URL で絶対 URL に解決し、http(s) 以外と解決できないものを除き、同じ URL を 1 つにまとめる
  - 注入に失敗した場合や結果が不正な場合は、「このページでは使用できない」という結果を返す
  - 完了条件: jsdom の文書に対して、type による絞り込み、base 要素を考慮した解決、重複の除去、title の取り出しのテストが通り、注入の失敗が「使用できない」結果になるテストが通る
  - _Boundary: ExtractFeedLinks, DetectFeeds_
  - _Requirements: 1.1, 1.2, 1.3, 1.5, 6.2_

- [x] 4.3 (P) サイトへのアクセス権の確認と要求、および許可要求中の状態の保存を行う
  - オリジンを権限のパターンに変換し、許可済みかの確認と、許可の要求を行う。要求が失敗した場合は「許可されなかった」とする
  - 許可要求中の状態（フィードの URL とオリジン）を、セッション限りのストレージにタブ単位で保存、読み出し、削除する。読み出した値の形が不正なら「なし」とする
  - 完了条件: Chrome API をモックしたテストで、オリジンのパターン化、確認と要求の結果、保存した状態の読み出しと削除、不正な値の扱いが確認でき、セッション以外のストレージを使っていない
  - _Boundary: HostAccess, PendingStore_
  - _Requirements: 3.3, 3.6, 3.9, 6.5, 6.6_

- [x] 4.4 (P) アクティブタブを取得し、記事を新しいタブで開く
  - アクティブタブの ID と URL を取得する
  - 記事を新しいタブで開く。前面に開くか背面に開くかを指定でき、http(s) 以外の URL は開かない
  - 完了条件: Chrome API をモックしたテストで、前面と背面の指定がタブ作成の active に反映され、javascript: などの URL ではタブが作成されない
  - _Boundary: Tabs_
  - _Requirements: 5.1, 5.3, 5.4_

- [x] 5. popup の状態管理と描画
- [x] 5.1 popup の起動、フィードの検出、最初のフィードの選択を実装する
  - popup の状態の型と、ユーザー操作のコールバックの型を設計どおりに定義する
  - 起動時にアクティブタブを取得し、フィードを検出する。タブや URL がない場合と検出できない場合は「使用できない」、フィードがなければ「フィードなし」とする
  - フィードがあれば最初のフィードを選び、取得を始める時点で、選択中のフィードを含む「読み込み中」を通知する
  - 記事を開く操作は、前面か背面かの指定とともにタブのアダプタに渡す
  - 想定外の例外は取得失敗として表示し、失敗の分類と URL をコンソールに警告として出す
  - 完了条件: 依存をすべてモックした統合テストで、使用不可、フィードなし、最初のフィードを選んで読み込み中になること、記事を開く操作がタブのアダプタに渡ること、想定外の例外が取得失敗になることが確認できる
  - _Depends: 2, 4.2, 4.4_
  - _Requirements: 1.4, 1.5, 2.1, 3.1_

- [x] 5.2 取得結果に応じた状態の決定と、フィードの切り替え、再試行を実装する
  - タブと同一オリジン、または許可済みなら取得し、解析と抽出を行って、一覧、記事なし、解析失敗のいずれかにする
  - 取得の失敗を、タイムアウト、ネットワーク、HTTP エラー、転送による失敗の状態に変換する。同一オリジンでネットワークエラーかつ未許可なら許可待ちにする
  - フィードの切り替えと再試行では取得し直し、古い取得の結果は世代番号で判定して無視する
  - 取得や解析に失敗したときは、失敗の分類とフィードの URL をコンソールに警告として出す
  - 完了条件: 統合テストで、同一オリジンでの 10 件の一覧表示、記事なし、解析失敗、タイムアウト、HTTP エラー、転送による失敗、同一オリジンの権限不足、切り替え中の古い結果の破棄、再試行の各シナリオが期待する状態になる
  - _Depends: 3.4, 3.5, 4.1, 4.3_
  - _Requirements: 2.4, 3.3, 3.5, 3.10, 3.11, 3.12, 3.13, 4.12, 4.13_

- [x] 5.3 アクセス許可の要求と、popup を開き直したときの再開を実装する
  - 別オリジンで未許可なら、対象のオリジンを示した許可待ちの状態にする
  - 許可ボタンの操作では、ほかの非同期処理より前に許可の要求を同期的に呼び、同じ処理の中で許可要求中の状態を保存する。許可されたら取得し、拒否されたら拒否済みの許可待ちにする
  - 起動時に許可要求中の状態があり、そのフィードが検出結果に含まれていればそれを選び、なければ最初のフィードを選ぶ。許可済みならそのまま取得し、未許可なら許可待ちにする
  - 許可要求中の状態は、取得を開始した時点と、拒否されたときに削除する
  - 完了条件: 統合テストで、許可の要求が最初の await より前に呼ばれること、許可と拒否、開き直したときの再開（許可済みと未許可）、検出結果にないフィードの扱い、状態の削除、ボタン操作以外では許可を要求しないことが確認できる
  - _Requirements: 3.4, 3.6, 3.7, 3.8, 3.9, 6.3_

- [x] 5.4 popup の状態を画面に描画する
  - 表示する文言を日本語の定数にまとめる
  - フィードが 2 つ以上のときだけフィードの選択肢を表示し、ラベルはタイトル、なければ URL にする
  - 状態メッセージは 1 つの status 領域に表示し、許可、もう一度許可、再試行のボタンや、転送時のフィード URL のリンクを置く。読み込み中は値のない progress 要素で示す
  - 記事一覧は番号付きリストにし、タイトルのリンクと日時を表示する（日時がない記事には日時を出さない）。すべての文字列はテキストとして描画する
  - リンクのクリックでは既定の動作を止めて、前面のタブで開く。Cmd/Ctrl キーを押しながらのクリックと中クリックでは背面のタブで開く
  - 完了条件: jsdom のテストで、各状態の描画、選択肢の有無とラベル、img onerror を含むタイトルが要素にならないこと、クリック、修飾キー付きのクリック、中クリックで正しい開き方が指定されることが確認できる
  - _Depends: 3.6, 5.1_
  - _Requirements: 2.2, 2.3, 3.2, 3.4, 3.8, 3.11, 3.13, 4.5, 4.8, 4.14, 5.1, 5.2, 5.3, 5.4_

- [x] 5.5 popup のスタイルを整える
  - light-dark() で、ライトとダークの両方の配色を定義する。フォーカスの表示は消さない
  - 幅を 360〜400px にし、長いタイトルは切り捨てずに折り返す
  - 完了条件: ビルドした拡張機能の popup を、OS のライトモードとダークモードのそれぞれで開くと文字が読みやすく表示され、Tab キーでの移動時にフォーカスの位置が見える
  - _Requirements: 4.5_

- [x] 6. 結合と最終確認
- [x] 6.1 実際のブラウザ API を popup の起動処理に結線する
  - エントリスクリプトで、実際のアダプタと解析器を状態管理に渡し、状態が変わるたびに描画する
  - 完了条件: ビルドした拡張機能を Chrome に読み込み、フィードを宣言している実在のサイトでアイコンをクリックすると、最新の記事が最大 10 件表示される
  - _Requirements: 1.1, 3.1, 4.3_

- [x] 6.2 実機の Chrome で、主要なシナリオを通して確認する
  - 日本語のサイト（UTF-8 と Shift_JIS のフィード）で一覧が文字化けせずに表示され、記事が前面のタブで開き、元のタブはそのまま残る
  - Cmd/Ctrl キーを押しながらのクリックと中クリックで、記事が背面のタブに開き、popup が開いたままになる
  - 別のサブドメインにフィードがあるサイトで、許可ダイアログを経て一覧が表示され、popup が閉じた場合は開き直すと再開する
  - chrome://extensions と Chrome ウェブストアで「使用できない」と表示され、Tab と Enter キーだけでフィードの切り替えと記事を開く操作ができる
  - 完了条件: 上記のシナリオがすべて期待どおりに動作し、すべてのテスト、lint、型チェック、ビルドが成功する
  - _Requirements: 1.1, 1.5, 3.7, 3.9, 4.2, 5.1, 5.2, 5.3, 5.4, 6.1_

## Implementation Notes
- TypeScript は `~6.0.3` に固定している。typescript-eslint 8.75.0 の peer 範囲が `<6.1.0` で、7.x は未対応のため。typescript-eslint が 7.x に対応したら見直す
- 相対 import は拡張子なし（structure.md の規約）で書く。tsconfig の `allowImportingTsExtensions` は拡張子付きを「許可」するだけで、強制ではない
- テストのタイムゾーンは vitest.config.ts で Asia/Tokyo に固定済み（`TZ=UTC` で実行しても通ることを確認済み）。日時を扱うテストはこれを前提にしてよい
- `npm run build` と `npm run dev` は 1.2 で vite.config.ts と popup ページができるまで成功しない
- **1.2 は実機確認待ち（チェックは未）**: コード、レビュー、静的検証（build、テスト、lint、型チェック、dist の参照パス）は完了。完了条件の「Chrome にパッケージ化せずに dist を読み込むと、エラーなく popup が開いて見出しが表示され、インストール時に全サイトへのアクセスの警告が出ない」は、エージェントが実行できない。タスク 2 のスパイクで dist を Chrome に読み込むときに、あわせて確認してからチェックを付ける
- （6.1 で解消済み。`main.ts` と `popup.css` は本実装に置き換わり、ビルド後の popup.html に `<script>` と `<link>` が残ることも確認済み）`src/popup/main.ts` と `src/popup/popup.css` は 1.2 のプレースホルダー。Vite が空のエントリ JS / CSS をビルド後の HTML から削除するため、`main.ts` は `dataset.popupReady` を設定する 1 行、`popup.css` は `color-scheme` の 1 行にしてある。5.x で実装に置き換える（置き換えたあとも、ビルド後の HTML に `<script>` と `<link>` が残ることを確認する）
- Vite 8 の設定: `build.rolldownOptions.input = { 'popup/popup': 'popup/popup.html' }`、`base: './'`（ないと HTML が絶対パス `/assets/...` を参照して拡張機能で読み込めない）、`modulePreload.polyfill: false`。popup ページは `dist/popup/popup.html` に出力され、manifest の `default_popup` と一致している
- **3.1 の仕様上の判断**: Content-Type の charset が未知のラベルのときは、XML 宣言を見ずに UTF-8 にフォールバックする（設計の記述どおり）。宣言を見る方がよいとわかったら、`decode-feed.ts` の判定の連鎖を 1 か所変えるだけで済む
- テストからフィクスチャを読むときは、`import.meta.url` が jsdom 環境では `file:` URL にならないため、`process.cwd()` 起点（リポジトリのルートで実行する前提）のパスを使う
- **3.2 の既知の制限（要件 4.8 の範囲内で「日時なし」になる）**: V8 の `Date.parse` は `hello 12` のような文字列まで日付として通すため、`parseFeedDate` は `looksLikeDate` というガードで弾いている。その副作用で、標準外の `YYYY-MM-DD HH:mm:ss`、`YYYY-MM-DD HH:mm:ss +0900`、`YYYY/MM/DD` は日時なしになる（素の V8 は読める）。日本のサイトで実際に使われていて困る場合は、`ISO_SHAPE` を `/^\d{4}(?:[-/]\d{1,2}){0,2}(?:$|[T\s])/` に広げ、テストを足す。ほかに、`MONTH_NAME` が月名で始まる任意の単語（`Marathon`）に反応する、存在しない日付（`30 Feb`）は V8 が繰り上げる、という既知の癖がある
- 日付に時刻帯がない文字列はローカル時刻、日付だけの ISO は UTC の 0 時として解釈する（テストの時刻帯は Asia/Tokyo に固定）
- **3.3 → 3.4 の引き継ぎ**: `src/feed/parse-feed.ts` は、中間の `extractRawFeedItems(xml, parser)` だけを公開している（公開の `parseFeed` は 3.4 で追加する）。戻り値は `{ kind: 'ok', format: 'rss2' | 'rss1' | 'atom', items: RawFeedItem[] } | { kind: 'invalid' }`。`RawFeedItem` は `{ order, title（生の textContent）, titleType（Atom の type 属性: 'text' | 'html' | 'xhtml' | null）, link（形式ごとに選んだ生の値 | null）, date（Date | null）, baseChain（xml:base の生の値。ルートから順で、選ばれた Atom の link 自身の xml:base が最後）}` で、DOM ノードは含まない
- 3.4 がやること: `baseChain` の各値は**トリムされていない**ので 3.4 でトリムする。`link` が null の記事や http(s) 以外の記事は 3.4 で除外する（3.3 では残してある）。Atom の xhtml 型のタイトルは、`title` に子要素のテキストが入っている
- 3.3 の判断: Atom の `updated` が存在しても解釈できない場合は `published` にフォールバックする（要件 4.6）。RSS 2.0 の `channel` や `item` が名前空間付きの場合は、`invalid` ではなく記事ゼロ件の `ok` になる（ごくまれなので許容）
- テスト設計の教訓: 「直下の子要素だけを見る」ルールは、入れ子の要素を本物より**前**に置いたテストでないと、子孫検索への退行を検出できない（1 回目のレビューで指摘された）。同じ種類のルールのテストでは、入れ子の要素を前に置く
- **3.4 の結果と後続への注意**: 公開の `parseFeed(xml, feedUrl, parser)` が完成した。`feedUrl` は取得後のレスポンスの最終 URL（`FetchFeedResult.finalUrl`）を渡す。返る記事の `url` は `URL.href` の形（ホストは小文字、ホストだけなら末尾に `/`、日本語ドメインは punycode）で、必ず http(s) の絶対 URL
- `FeedItem.order` は、除外した記事の分だけ**欠番がある**（元のフィード内の出現順を保っている）。3.5 や 5.x は、`order` が連続していることや、配列の添字と等しいことを前提にしない（相対的な順序にだけ使う）
- Atom の html 型のタイトルは、`script` と `style` を取り除いてからテキストを取り出す（設計の `body.textContent` を、承認のうえで改良した）。RSS、`text` 型、`xhtml` 型、型なしのタイトルは、マークアップを文字列のまま扱う（要件 4.14）
- 既知の許容事項: `http://user:pass@host/` のような資格情報付きの URL は除外しない（http(s) として有効で、要件にも禁止がない）。ゼロ幅文字（U+200B）だけのタイトルは空とは見なされず、そのまま表示される（まれなので許容）
- **3.5 の結果**: `selectLatest(items, max = MAX_ITEMS)` は新しい配列を返し、入力と各記事は変更しない。`max` は小数なら切り捨て、負数と NaN は 0（空配列）、Infinity は全件。日時が同じで `order` も同じ記事は、安定ソートにより入力順を保つ。Invalid Date は日時なしとして扱う
- **3.6 の結果**: ファイル名は設計書どおり `src/feed/format-date.ts`（エクスポートは `formatDateTime(date: Date): string`）。Invalid Date は空文字列を返す。日時のない記事（null）の扱いは 5.4 の UI 側で行い、この関数には null を渡さない。年は 4 桁に 0 埋めし、負の年は想定外（表示が崩れるが実用上は到達しない）
- **4.2 の結果と注意**: `detectFeeds(tabId)` は `{ kind: 'ok', feeds } | { kind: 'unavailable' }` を返す（フィードなしは `ok` で `feeds: []`。制限ページや注入の失敗は `unavailable`）。注入する `extractFeedLinks` は自己完結が必須で、本番のビルド（Vite 8 の既定の minify と target）でも自己完結が保たれることをレビューで確認済み。ただし `build.target` を下げる、`keepNames` を有効にするなどの設定変更で壊れうる。vite.config.ts を変えるときは、ビルド後の関数を `toString()` から再構築して動くかを確認する。結果の不正な要素は、全体を不可にせず捨てる。大量の link への上限は設けていない（設計に記載なし）
- **4.3 の結果と設計との差分**: `originPattern` は設計の `string` ではなく `string | null` を返す（http(s) 以外や不正な入力は null。`hasHostAccess` と `requestHostAccess` は null のとき chrome を呼ばず false）。ポート番号はパターンから落とす（Chrome の仕様では、ポートなしのパターンは全ポートに一致するので、非標準ポートのフィードでも取得できる。付与範囲はそのホストの全ポートに広がる）。`requestHostAccess` は `chrome.permissions.request` を同期的に呼ぶので、5.3 は、クリックのハンドラ内で、await を挟まずに呼ぶこと。`PendingRequest` は `{ feedUrl, origin }` で、どちらも http(s) の URL でなければ読み出しは null。IPv6 ホストのパターンは実機で未確認（Task 2 の実機確認のついでに試す）。design.md の HostAccess のシグネチャは、`string | null` に直しておくとよい
- **4.4 の結果**: `getActiveTab(): Promise<{ id, url: string | null } | null>`（`query({ active: true, currentWindow: true })`。失敗や id なしは null）と、`openInNewTab(url, { background }): Promise<void>`（設計どおり戻り値なし。開けなかった場合も呼び出し側には分からない）。URL は `new URL` で検証し、http(s) の `href` だけを `tabs.create({ url, active: !background })` に渡す（前後の空白や大文字小文字は正規化して開く）。前面で開くと popup が閉じ、背面なら開いたままになる挙動はブラウザ側の動作で、単体テストの対象外（実機確認で見る）
- **1.2 の実機確認（完了）**: ユーザーが dist/ を実機の Chrome に読み込み、アイコンが出て、popup が開いて見出し「最近の記事」が表示されることを確認した（2026-12-10）。現時点では幅の指定がないため、見出しが縦に折り返されて見えるが、5.5 のスタイルで解消する想定の挙動。全サイトへのアクセスの警告は、manifest に host_permissions を宣言していないこと（`src/manifest.test.ts` が検証）で出ない設計
- **タスク 2（スパイク）の結果（2026-12-10）**: 3 点とも設計の想定どおりで、Controller と FetchFeed の設計変更は不要。詳細は research.md の「実機スパイクの結果」。4.1 と 5.x に進める。注意点: `permissions.contains` は activeTab の一時権限を反映しない（同一オリジンの判定に使わない）。許可ダイアログで popup は閉じ、`request` の完了通知は受け取れない（開き直したときの再開は PendingStore と `contains` で行う）
- **4.1 の結果**: `fetchFeed(url, deps?)`（`src/net/fetch-feed.ts`）は `{ kind: 'ok', text, finalUrl } | { kind: 'timeout' } | { kind: 'http-error', status } | { kind: 'redirect-blocked' } | { kind: 'network' }` を返し、例外は投げない（失敗の種類名は設計どおり `network`）。タイムアウトの `AbortSignal.timeout(10_000)` は、取得、本文の読み込み、転送の探査の 3 か所で同じものを使う。非 2xx（3xx や status 0 を含む）は `http-error`。探査は、`TypeError` のあとに 1 回だけ。探査の途中でタイムアウトしたら `timeout`。探査のリクエストにも `cache: 'no-store'` を付けている（設計書は付けていないので、設計書の側を直す）。10 秒のタイムアウトは spy でだけ検証していて、本物のタイマーでの確認は 6.2 の実機確認に任せる。本文のサイズ上限は設計どおり設けない。`referrerPolicy` は未指定（拡張機能のページなので影響は小さい）。`src/net/` は structure.md にまだ載っていないので、実装後の `/kiro-steering` で追記する
- **5.1 の結果と、5.2 / 5.3 / 5.4 への引き継ぎ**: `src/popup/controller.ts` に、状態の型（`PopupState` の全バリアント、`FeedContext`）、`PopupActions`、`ControllerDeps`（10 個の依存。型は実アダプタの `typeof` なのでずれない）、`startController(deps, onState): Promise<void>` がある。`parseFeed`、`selectLatest`、`formatDateTime` は設計どおり deps ではなく直接 import する。起動は、タブ取得 → 検出 → 最初のフィードを選んで `loading` を通知 → 非公開の `beginFetch()`（今は世代番号を進めるだけ。5.2 が中身を入れる。`context` を引数に戻す必要がある）。`onSelectFeed`、`onRequestPermission`、`onRetry` は 5.2 / 5.3 が実装する空のプレースホルダー
- 設計との差分: `fetch-failed.context` を `FeedContext | null` にした（フィードを選ぶ前の想定外の例外のため）。5.4 の描画は null の context（フィード選択と再試行の対象がない）を扱うこと。5.2 は、context が null のときの `onRetry`（起動からやり直す）を決めること。design.md の該当箇所を直しておく。タブの URL が http(s) 以外のときは、検出の前に `unavailable` にする（設計より厳しい）。`console.warn` の形は `('feed-mode: unexpected error', { kind: 'unexpected', url, error })`。5.2 が `beginFetch` を埋めるとき、`startController` は起動の完了で解決させ、取得までは待たない（取得は未 await）。5.1 のテストは `fetchFeed` のモックが必要になる
- **5.2 の結果と 5.3 / 5.4 への引き継ぎ**: `beginFetch(context)` に取得のパイプラインが入った。同一オリジン（`URL.origin` が、タブと、フィードで一致）は `hasHostAccess` を呼ばずに取得し、別オリジンは `hasHostAccess(オリジン)` が false なら、取得せずに `needs-permission { context, origin, denied: false }` を出す。同一オリジンで `network` 失敗、かつ未許可なら、警告なしで `needs-permission` にする。結果の対応: `ok` は `parseFeed(text, finalUrl, deps.createParser())`、`invalid` は `parse-failed`、0 件は `empty`、それ以外は `ready`（`selectLatest` で最大 10 件）。`timeout` は `fetch-failed`（reason `timeout`）、`http-error` は `fetch-failed`（reason `http` と status）、`redirect-blocked` は context 付きの `redirect-blocked`（5.4 はこの context のフィード URL でリンクを出す）。警告は `('feed-mode: fetch failed', { kind, url[, status] })`、`('feed-mode: parse failed', { kind: 'parse-failed', url })`、想定外は `('feed-mode: unexpected error', { kind: 'unexpected', url, error })`
- 5.2 の補足: 古い結果の破棄は、`beginFetch` ごとの世代番号と、各 await の後ろの `isStale()` で行う（`hasHostAccess` の後ろ 2 か所は、再レビューでテストを追加済み。catch 内の `isStale()` のテストはない）。`onSelectFeed(url)` は `context.feeds` から探し、未知の URL と context が null のときは無視する。`onRetry` は、context があれば `loading` → 再取得、null なら `{ loading, context: null }` を出して起動からやり直す。`onRequestPermission` はまだ空（5.3）。5.3 では、`needs-permission` から別のフィードを選んだときの扱いは `onSelectFeed` の既存の動作（loading → 許可の再確認）のまま。`onState` と `console.warn` が catch の中で例外を投げた場合は保護していない（描画コールバックは信頼するコードとして扱う）。5.1 のテストは、既定の `fetchFeed` モックを「解決しない Promise」に、記事を開くテストは「`fetchFeed` の呼び出しが起動時の 1 回だけ」に変えている
- **5.3 の結果と 5.4 / 6.x への引き継ぎ**: `actions.onRequestPermission()` が、`awaiting`（いま許可待ちの状態が表示されているとき）だけ動く（2 回目のクリックは無視）。`requestHostAccess(origin)` を最初に、続けて `savePending(tabId, { feedUrl, origin })` を、どちらも await なしで同期的に呼ぶ。許可されたら `loading` → 取得、拒否や例外なら pending を消して `needs-permission { denied: true }`。pending は、取得を開始した時点と拒否のときに消す（保存の途中の書き込みを追い越さないよう、削除は保存の後ろに連ねる）。起動時は、検出の後で `loadPending(tab.id)` し、pending のフィードが検出結果にあればそれを選び、なければ最初のフィードを選ぶ。許可済みなら取得、未許可なら `needs-permission { denied: false }`（開き直したあとは、拒否と、ダイアログを閉じただけを区別できないため）
- **5.4 への注意（重要）**: 許可ボタンのクリックのリスナーから `actions.onRequestPermission()` を**直接**呼ぶこと。await や setTimeout、Promise の `then` を前に挟むと、ユーザー操作の扱いが失われて許可ダイアログが出ない。**6.2（実機確認）への注意**: 許可された直後に、別オリジンのフィードでは `hasHostAccess` を再確認してから取得する（`contains` が許可の直後に true を返すかは、実機で確認する。false が返るなら、許可後は再確認を省いて直接取得する変更が必要）
- **5.4 の結果と 6.1 / 5.5 への引き継ぎ**: `render(root, state, actions)`（`src/popup/render.ts`）は DOM API と textContent だけで描画し、`root.replaceChildren` で置き換える（要素は `root.ownerDocument` から作る）。文言は `MESSAGES` にまとめてある。フィードの選択肢は 2 件以上のときだけ（`<label for>` と `<select id="feed-select">`）。メッセージ状態では `role="status"` の領域が 1 つ（`ready` では出さない）。読み込み中の値のない `<progress>` は、設計どおり status 領域の外に置く。再試行ボタンは `fetch-failed` のみ。http(s) 以外の URL はリンクにせず `<span>` にする。クリックは、通常・Shift・Alt が前面、Cmd/Ctrl と中クリック（`auxclick` の button 1）が背面。Enter キーはネイティブの click で前面、Ctrl+Enter は背面。許可ボタンは、クリックのリスナーから `actions.onRequestPermission()` を直接呼ぶ。フォーカスの復元はしない
- **確認事項（強い提案、レビューで未解決）: ライブリージョンの持続性**: `render` は毎回 `replaceChildren` するため、`role="status"` の要素が毎回新しく作られる。多くのスクリーンリーダーは、すでに文字が入った状態で新しく挿入されたライブリージョンを読み上げない。設計は「status 領域は 1 つ」としか書いておらず、永続を要求していないので 5.4 では通したが、6.1 でエントリスクリプトを結線するときか、`/kiro-validate-impl` のときに、永続する空の status コンテナ（popup.html か最初に 1 回作る）を用意して、中身だけを入れ替える形にするのが望ましい（テストでは、2 回の描画で同じノードであることを確かめる）。5.5 のスタイルは、`select`、`ol`、`button` に使える。`<select>` の id は固定の `feed-select`（1 つの文書に 2 つ描画しない前提）
- **5.5 は実機確認待ち（チェックは未）**: `src/popup/popup.css` は完成し、ビルド、禁止パターン（`outline: none`、`!important`、`nowrap`、`ellipsis`、`url(`、`@import` がない）、コントラスト（本文 15.8 / 14.0、日時 6.39 / 6.79、リンク 7.59 / 7.98、フォーカスリング 5.19 / 7.98 など、すべて AA 以上）、ヘッドレス Chrome での表示（ライトとダークの両方で読める、長いタイトルが折り返される）を確認した。完了条件の「実機の Chrome で、OS のライトモードとダークモードのそれぞれで読みやすく、Tab キーでフォーカスの位置が見える」は、popup が実際に描画される 6.1 の後に、6.2 の実機確認とあわせて確認してからチェックを付ける
- 5.5 の補足: Vite の lightningcss が `light-dark()` を `--lightningcss-light` / `--lightningcss-dark` の変数に書き換える（動作は同じ。ダークは `prefers-color-scheme` で切り替わる）。設計の最小 Chrome バージョンは 123 なので、`vite.config.ts` に `build.cssTarget: 'chrome123'` を足せばネイティブの `light-dark()` のまま出力される（試験済み。6.1 で `vite.config.ts` を触るときに検討する。変えたら、4.2 の注入関数が自己完結のままかも確認する）。`<select>` の行は `#app > div:not([role='status'])` で指定していて、`render.ts` が `#app` の直下に別の `div` を足すと巻き込まれる
- **6.1 は実機確認待ち（チェックは未）**: `src/popup/main.ts` が、実際のアダプタと `new DOMParser()` を `startController` に渡し、状態が変わるたびに `render` で `#app` に描画する（`#app` がなければ何もしない。`startController` の拒否は `console.warn`）。スモークテストで、12 件のフィードから最新 10 件の一覧、クリック（前面）と Ctrl+クリック（背面）、使用不可の表示、許可ボタンのクリックの中で `permissions.request` が同期的に呼ばれること（取り違えと非同期化の変異で失敗する）を確認済み。ビルド後の bundle に `innerHTML`、`eval(`、`new Function` がなく、`extractFeedLinks` が自己完結のままであることも確認済み（`URL.canParse` を使うため Chrome 120 以上が必要。最小バージョンは 123 なので問題ない）。完了条件の「実機でフィードのあるサイトのアイコンをクリックすると最新の記事が最大 10 件表示される」は、6.2 の実機確認とあわせて確認してからチェックを付ける。確認では、ライブリージョンの持続性（5.4 の確認事項）と、`build.cssTarget: 'chrome123'`（5.5 の補足）も検討する
- **実機確認の完了（2026-12-10）**: ユーザーが、ビルドした dist/ を実機の Chrome に読み込み、次をすべて確認した。(1) 実在のサイトでアイコンを押すと最新の記事が最大 10 件表示される (2) 通常のクリックは前面のタブ、Cmd/Ctrl クリックと中クリックは背面のタブで開き、popup は開いたまま (3) chrome://extensions と Chrome ウェブストアで「使用できない」 (4) Tab と Enter だけでフィードの切り替えと記事を開く操作ができ、フォーカスの位置が見える (5) ライトとダークの両方で読みやすい (6) 別オリジンのフィードで許可ダイアログを経て一覧が出て、popup が閉じても開き直すと再開する (7) 日本語のサイトで文字化けしない。これで 5.5、6.1、6.2 を完了にした。残る作業: 全体の検証（`/kiro-validate-impl`）、ライブリージョンの持続性（5.4 の確認事項）、`build.cssTarget`（5.5 の補足）、steering の `src/net/` の追記
- **ライブリージョンの永続化（`/kiro-validate-impl` 後の改善。要件の変更ではない）**: 5.4 の確認事項に対応した。`render` は root ごとに `role="status"` の要素を 1 つだけ作り（`WeakMap` で保持）、以後の描画では同じノードを外さず、中身だけを入れ替える。ready など文言のない状態では空のまま残す（読み上げ先を先に DOM に置くため）。DOM の順序は、フィード選択 → status → progress または記事リスト。空の領域は `popup.css` の `[role='status']:empty { padding: 0; border: 0 }` で枠を消す（`display: none` にするとアクセシビリティツリーから外れて意味がなくなるため使わない）。テストは、同じノードであること、`MutationObserver`（`takeRecords()` を同期で使う）で一度も外されないこと、DOM の順序、古い内容が残らないこと、root が外から空にされても同じノードを付け直すことを確認し、7 通りの変異で失敗することを確認済み。注意: 同じ文言が続けて入る場合（同じエラーの再試行など）は、一部のスクリーンリーダーで再読み上げされない可能性がある。許容する

