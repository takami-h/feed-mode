# Requirements Document

## Project Description (Input)
**誰が困っているか**: Web ページを閲覧中に「このサイトの最近の記事をざっと見たい」と思った人。フィードリーダーに subscribe するのは大げさだと感じている。

**現状**: ページの `<link rel="alternate">` でフィード URL が宣言されていても、ブラウザにはそれを一時的に使って記事一覧を見る手段がない。記事を見るには、フィードリーダーに subscribe するか、サイト内のアーカイブやトップページを探して回る必要がある。

**何を変えるか**: Chrome 拡張機能（Manifest V3）の popup を作る。ツールバーのアイコンをクリックすると、現在ページの `<link rel="alternate">`（RSS / Atom）からフィードを検出して取得し、記事リンクを更新日時の降順で最大 10 件表示する。リンクをクリックすると記事が新しいタブで開く。ページに複数のフィードがあれば、ドロップダウンで切り替えられる。subscribe や永続的な状態は持たない。

**主な制約**（詳細は `brief.md` を参照）:
- 権限は `activeTab` + `scripting` が基本。別オリジンのフィードは `optional_host_permissions` を実行時に要求する
- TypeScript + 素の Vite でビルドする。RSS 2.0 / RSS 1.0 / Atom は DOMParser を使った自前のパーサで解析する
- Shift_JIS / EUC-JP など UTF-8 以外の文字コードのフィードに対応する
- `innerHTML` は使わない。開く URL は http(s) に限定する
- 注入できないページ（`chrome://`、Chrome ウェブストアなど）では状態を表示して終わる

## Introduction
Feed Link Popup は、ユーザーが閲覧中のページで宣言されている RSS / Atom フィードを使い、そのサイトの最近の記事リンクを最大 10 件、ポップアップに一時的に表示する機能である。ユーザーはフィードを購読しないまま、新しい記事を見つけて新しいタブで開ける。ポップアップを閉じると、表示した内容は何も残らない。

## Boundary Context
- **In scope**:
  - ページに宣言されたフィードの検出、ポップアップでの記事一覧の表示、記事を新しいタブで開くこと
  - 複数のフィードの切り替え
  - フィードのサイトへのアクセス許可を求めること
  - 状態の表示（読み込み中、フィードなし、このページでは使用不可、取得失敗、解析失敗、許可待ち）
- **Out of scope**:
  - フィードの購読、既読管理、通知、バックグラウンドでの定期取得
  - ページに宣言されていないフィードの推測による検出（`/feed` などを試すこと）
  - 開いているページがフィード XML そのものである場合への対応
  - 複数のフィードの記事をマージして表示すること
  - 記事本文のプレビュー表示
  - Chrome 以外のブラウザへの対応
- **Adjacent expectations**:
  - 閲覧中のサイトが、ページ内で正しくフィードを宣言していることを前提とする
  - フィードの内容（記事の有無、日時の正確さ）はフィードの提供元に依存する。本機能はそれを補正・補完しない

## Requirements

### Requirement 1: フィードの検出
**Objective:** As a 閲覧中のユーザー, I want 拡張機能のアイコンをクリックするだけで現在のページのフィードを見つけてほしい, so that フィード URL を自分で探さずに済む

#### Acceptance Criteria
1. When ユーザーが拡張機能のアイコンをクリックする, the Feed Link Popup shall 現在のタブのページで宣言されているフィード（rel が alternate で、type が RSS または Atom の link 要素）を検出する
2. When 宣言されたフィードの URL が相対 URL である, the Feed Link Popup shall ページの URL を基準に絶対 URL に解決する
3. When 同じ URL のフィードが複数回宣言されている, the Feed Link Popup shall それらを 1 つのフィードとして扱う
4. If 現在のページにフィードの宣言がない, then the Feed Link Popup shall 「このページにはフィードが見つかりません」という旨を表示する
5. If 現在のページの内容を読み取れない（ブラウザの内部ページ、拡張機能ストア、ファイルへのアクセスが許可されていないローカルファイルなど）, then the Feed Link Popup shall 「このページでは使用できません」という旨を表示する

### Requirement 2: フィードの選択と切り替え
**Objective:** As a 閲覧中のユーザー, I want ページに複数のフィードがあるときに見たいフィードを選びたい, so that カテゴリ別や形式別のフィードを見比べられる

#### Acceptance Criteria
1. When 1 つ以上のフィードが検出される, the Feed Link Popup shall ページ内で最初に宣言されたフィードの記事一覧を表示する
2. When 2 つ以上のフィードが検出される, the Feed Link Popup shall フィードの選択肢を表示する。各選択肢のラベルには宣言されたタイトルを使い、タイトルがなければフィードの URL を使う
3. While 検出されたフィードが 1 つだけである, the Feed Link Popup shall フィードの選択肢を表示しない
4. When ユーザーが別のフィードを選択する, the Feed Link Popup shall 選択されたフィードの記事一覧に表示を切り替える

### Requirement 3: フィードの取得とアクセス許可
**Objective:** As a 閲覧中のユーザー, I want フィードが別のサイトにあっても、必要な許可を自分で判断して与えたうえで一覧を見たい, so that 拡張機能に必要以上の権限を与えずに済む

#### Acceptance Criteria
1. When 表示するフィードが決まる, the Feed Link Popup shall そのフィードを取得する
2. While フィードの取得中である, the Feed Link Popup shall 読み込み中であることを表示する
3. While フィードのサイトへのアクセスがすでに許可されている, the Feed Link Popup shall 許可を求めずにフィードを取得する
4. If フィードのサイトが現在のページのサイトと異なり、そのサイトへのアクセスがまだ許可されていない, then the Feed Link Popup shall アクセス許可が必要であることを対象のサイト名とともに表示し、許可を求めるボタンを表示する
5. If フィードが現在のページと同じサイトにあるにもかかわらず、そのサイトへのアクセス権がないことが原因でフィードの取得に失敗する, then the Feed Link Popup shall 4 と同じ方法で、そのサイトへのアクセス許可が必要であることを表示する
6. When ユーザーが許可を求めるボタンを押す, the Feed Link Popup shall そのフィードのサイトだけを対象に、ブラウザのアクセス許可ダイアログを表示する
7. When ユーザーがアクセスを許可する, the Feed Link Popup shall フィードの取得を再開し、記事一覧を表示する
8. If ユーザーがアクセスを拒否する, then the Feed Link Popup shall 許可されなかったため一覧を表示できないことを表示し、もう一度許可を求めるボタンを表示する
9. When 許可を求めている間にポップアップが閉じ、その後ユーザーが同じタブでポップアップを開き直し、そのサイトへのアクセスが許可されている, the Feed Link Popup shall 中断していたフィードの記事一覧を表示する
10. If フィードの取得が開始から 10 秒以内に完了しない, then the Feed Link Popup shall 取得を中止し、取得に失敗したことと再試行ボタンを表示する
11. If ネットワークエラーまたはサーバーのエラー応答によってフィードの取得に失敗する, then the Feed Link Popup shall 取得に失敗したことと再試行ボタンを表示する
12. When ユーザーが再試行ボタンを押す, the Feed Link Popup shall 同じフィードの取得をやり直す
13. If フィードの URL が、アクセスが許可されていない別のサイトへリダイレクトされて取得に失敗する, then the Feed Link Popup shall フィードが別のサイトへ転送されたため取得できなかったことを表示し、フィードの URL を新しいタブで開くリンクを表示する。このとき、アクセス許可は求めない

### Requirement 4: フィードの解析と記事一覧の表示
**Objective:** As a 閲覧中のユーザー, I want そのサイトの新しい記事を新しい順に少数だけ見たい, so that 最近の記事をすばやく把握できる

#### Acceptance Criteria
1. The Feed Link Popup shall RSS 2.0、RSS 1.0、Atom 形式のフィードを解釈する
2. The Feed Link Popup shall フィードが宣言する文字コード（UTF-8、Shift_JIS、EUC-JP など）に従って、記事のタイトルを文字化けせずに表示する
3. When フィードの解析に成功する, the Feed Link Popup shall 有効な記事を日時の新しい順に並べ、上位 10 件を表示する
4. If 有効な記事が 10 件未満である, then the Feed Link Popup shall 有効な記事をすべて表示する
5. The Feed Link Popup shall 各記事について、タイトルと日時を表示する
6. The Feed Link Popup shall 記事の日時として更新日時を優先し、更新日時がなければ公開日時を使う
7. The Feed Link Popup shall 日時をブラウザのローカルタイムゾーンで「YYYY-MM-DD HH:mm」形式の絶対日時として表示する
8. If 記事に日時がないか、日時を解釈できない, then the Feed Link Popup shall その記事を日時のある記事よりも後ろに、フィード内の順序のまま並べ、日時を表示しない
9. If 記事のタイトルが空である, then the Feed Link Popup shall 記事の URL をタイトルの代わりに表示する
10. When 記事のリンクが相対 URL である, the Feed Link Popup shall フィードが指定する基準 URL を使って絶対 URL に解決する。基準 URL が指定されていなければフィードの URL を使う
11. If 記事に http または https のリンクがない, then the Feed Link Popup shall その記事を一覧から除外し、表示件数にも数えない
12. If フィードに有効な記事が 1 件もない, then the Feed Link Popup shall 「記事がありません」という旨を表示する
13. If フィードの内容を RSS または Atom として解析できない, then the Feed Link Popup shall フィードを読み込めなかったことを表示する
14. The Feed Link Popup shall 記事のタイトルに含まれるマークアップをテキストとして扱い、スクリプトやリンクとして動作させない

### Requirement 5: 記事を開く
**Objective:** As a 閲覧中のユーザー, I want 一覧の記事を元のページを残したまま開きたい, so that ほかの記事も続けて選べる

#### Acceptance Criteria
1. When ユーザーが一覧の記事をクリックする, the Feed Link Popup shall その記事の URL を新しいタブで開く
2. When ユーザーがキーボードで一覧の記事にフォーカスし Enter キーを押す, the Feed Link Popup shall その記事の URL を新しいタブで開く
3. When 記事を新しいタブで開く, the Feed Link Popup shall 元のタブのページを移動させない
4. When ユーザーが Cmd キーまたは Ctrl キーを押しながら一覧の記事をクリックするか、記事を中クリックする, the Feed Link Popup shall その記事の URL を背面の新しいタブで開き、ポップアップを開いたままにする

### Requirement 6: プライバシーと権限の最小化
**Objective:** As a 拡張機能をインストールするユーザー, I want 拡張機能が必要最小限のアクセスしかせず、閲覧の記録を残さないでほしい, so that 安心して導入できる

#### Acceptance Criteria
1. The Feed Link Popup shall インストール時に、すべてのサイトへのアクセス許可を要求しない
2. The Feed Link Popup shall ユーザーが拡張機能のアイコンをクリックしたときにだけ、現在のページの内容を読み取る
3. The Feed Link Popup shall ユーザーがボタンを押していないときに、サイトへのアクセス許可ダイアログを表示しない
4. The Feed Link Popup shall 記事一覧を表示するために、現在のタブのページとフィードの URL（リダイレクト先を含む）以外へ通信しない
5. The Feed Link Popup shall フィードの購読、記事一覧の保存、閲覧履歴の記録を行わない
6. The Feed Link Popup shall 許可を待っている間の一時的な状態を、ブラウザのセッションが終わったときに破棄する
