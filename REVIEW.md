# Review guide

コメントは日本語で書く。

## このリポジトリでの「失敗」

次のどれかに当たる変更は、重大な指摘として扱う。

- 拡張機能の権限が広がる：`public/manifest.json` の `permissions` / `host_permissions` の追加、`src/chrome/host-access.ts` で実行時に要求するオリジンの拡大
- 状態を残す：`chrome.storage.local` / `sync` や cookie への書き込み、バックグラウンドでの常駐や定期取得。product.md の「購読しない・データを残さない」に反する（`src/chrome/pending-store.ts` が許可要求中の状態を `chrome.storage.session` に置くのは意図どおり）
- 外部への通信が増える：`src/net/fetch-feed.ts` 以外からの fetch、フィード以外の URL への通信
- 承認済みの仕様と食い違う：`.kiro/specs/*/requirements.md` の受け入れ基準を満たさない、または `tasks.md` の範囲を超えた実装
- 合否の基準を緩める：`scripts/check.sh`、`.github/`、`.claude/`、`eslint.config.js`、`vitest.config.ts`、`tsconfig.json` の変更、テストの削除や `skip`

`.github/CODEOWNERS` に載っているパスの変更は、理由が PR に書かれているか必ず確かめる。

## 指摘の書き方

- 指摘には必ず根拠のファイルと行を付ける（例：`src/popup/render.ts:42`）。行を示せない指摘は書かない。
- どう壊れるかを、具体的な入力や状態で書く。

## 指摘しないもの

CI（`scripts/check.sh`）がすでに確かめているものは指摘しない：型エラー、ESLint、Prettier の書式、テストの成否、ビルドの成否。

## nit

好みや軽微な改善は、全体で 5 件までにする。
