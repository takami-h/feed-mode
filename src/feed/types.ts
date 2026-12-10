/** ページで宣言されたフィード（抽出後、絶対 URL に解決して重複を除いたもの） */
export interface FeedLink {
  readonly url: string; // 絶対 URL
  readonly title: string | null; // link 要素の title 属性。空文字は null
  readonly format: 'rss' | 'atom';
}

/** 正規化した記事 */
export interface FeedItem {
  readonly title: string; // 空のときは url（4.9）
  readonly url: string; // http: または https: の絶対 URL（4.11）
  readonly date: Date | null; // updated → published の順に取得。解釈できなければ null（4.6、4.8）
  readonly order: number; // フィード内の出現順（0 から）。日付なしの記事の並びを安定させるために使う
}

export type ParseFeedResult =
  { readonly kind: 'ok'; readonly items: readonly FeedItem[] } | { readonly kind: 'invalid' }; // XML が不正、または RSS / Atom ではない（4.13）
