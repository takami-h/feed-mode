import { parseFeedDate } from './parse-date';
import type { FeedItem, ParseFeedResult } from './types';

const ATOM_NS = 'http://www.w3.org/2005/Atom';
const RSS1_NS = 'http://purl.org/rss/1.0/';
const RDF_NS = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
const DC_NS = 'http://purl.org/dc/elements/1.1/';
const XML_NS = 'http://www.w3.org/XML/1998/namespace';
// RSS 2.0 elements live in no namespace.
const NO_NS = '';

export type RawFeedFormat = 'rss2' | 'rss1' | 'atom';

/**
 * One feed entry as found in the XML, before URL resolution and normalization.
 *
 * Handoff to ParseFeed (task 3.4): `link` is the raw, unresolved, unfiltered
 * value chosen by the per-format rules; `title` is the un-normalized
 * textContent of the direct `title` child; `titleType` is the Atom `type`
 * attribute (null for other formats or when absent); `baseChain` holds the raw
 * `xml:base` values from the root element down to the item element, followed by
 * the Atom `<link>`'s own `xml:base` when that link was chosen (root-first,
 * ancestors without the attribute are skipped). Contains no DOM nodes.
 */
export interface RawFeedItem {
  readonly order: number; // 0-based document order among extracted items
  readonly title: string; // '' when there is no title element
  readonly titleType: 'text' | 'html' | 'xhtml' | null;
  readonly link: string | null;
  readonly date: Date | null;
  readonly baseChain: readonly string[];
}

export type RawFeedItemsResult =
  | { readonly kind: 'ok'; readonly format: RawFeedFormat; readonly items: readonly RawFeedItem[] }
  | { readonly kind: 'invalid' }; // malformed XML, or the root is not RSS / Atom (4.13)

function nsOf(element: Element): string {
  return element.namespaceURI ?? NO_NS;
}

/** Direct children only: descendants such as `source/title` must not leak in. */
function childrenOf(parent: Element, ns: string, localName: string): Element[] {
  return Array.from(parent.children).filter(
    (child) => child.localName === localName && nsOf(child) === ns,
  );
}

function firstChild(parent: Element, ns: string, localName: string): Element | null {
  return childrenOf(parent, ns, localName)[0] ?? null;
}

function trimmedText(element: Element | null): string {
  return element?.textContent?.trim() ?? '';
}

function baseOf(element: Element): string | null {
  return element.getAttributeNS(XML_NS, 'base');
}

function baseChainOf(item: Element): string[] {
  const chain: string[] = [];
  for (let node: Element | null = item; node !== null; node = node.parentElement) {
    const base = baseOf(node);
    if (base !== null) chain.unshift(base);
  }
  return chain;
}

/**
 * Returns the first parseable date among the candidate elements, in priority
 * order. A candidate that exists but cannot be parsed falls through to the next
 * one, so an unusable `updated` still lets `published` supply a date (4.6).
 */
function firstDate(
  candidates: readonly (Element | null)[],
  parse: (v: string) => Date | null,
): Date | null {
  for (const candidate of candidates) {
    if (candidate === null) continue;
    const date = parse(candidate.textContent ?? '');
    if (date !== null) return date;
  }
  return null;
}

function parseTitleType(value: string | null): RawFeedItem['titleType'] {
  return value === 'text' || value === 'html' || value === 'xhtml' ? value : null;
}

interface FormatSpec {
  readonly format: RawFeedFormat;
  readonly items: (root: Element) => Element[];
  readonly itemNs: string;
  readonly link: (item: Element) => { value: string | null; base: string | null };
  readonly dates: (item: Element) => (Element | null)[];
}

function plainLink(
  item: Element,
  ns: string,
): { value: string | null; base: string | null } | null {
  const text = trimmedText(firstChild(item, ns, 'link'));
  return text === '' ? null : { value: text, base: null };
}

const RSS2_SPEC: FormatSpec = {
  format: 'rss2',
  itemNs: NO_NS,
  items: (root) =>
    childrenOf(root, NO_NS, 'channel').flatMap((channel) => childrenOf(channel, NO_NS, 'item')),
  link: (item) => {
    const fromLink = plainLink(item, NO_NS);
    if (fromLink !== null) return fromLink;
    const guid = firstChild(item, NO_NS, 'guid');
    const permaLink = guid?.getAttribute('isPermaLink')?.trim().toLowerCase() !== 'false';
    const text = trimmedText(guid);
    return { value: guid !== null && permaLink && text !== '' ? text : null, base: null };
  },
  dates: (item) => [firstChild(item, NO_NS, 'pubDate'), firstChild(item, DC_NS, 'date')],
};

const RSS1_SPEC: FormatSpec = {
  format: 'rss1',
  itemNs: RSS1_NS,
  // In RSS 1.0 the items are siblings of channel, i.e. children of rdf:RDF.
  items: (root) => childrenOf(root, RSS1_NS, 'item'),
  link: (item) => {
    const fromLink = plainLink(item, RSS1_NS);
    if (fromLink !== null) return fromLink;
    const about = item.getAttributeNS(RDF_NS, 'about')?.trim() ?? '';
    return { value: about === '' ? null : about, base: null };
  },
  dates: (item) => [firstChild(item, DC_NS, 'date')],
};

const ATOM_SPEC: FormatSpec = {
  format: 'atom',
  itemNs: ATOM_NS,
  items: (root) => childrenOf(root, ATOM_NS, 'entry'),
  link: (item) => {
    const links = childrenOf(item, ATOM_NS, 'link');
    const chosen =
      links.find((link) => link.getAttribute('rel')?.trim().toLowerCase() === 'alternate') ??
      links.find((link) => !link.hasAttribute('rel'));
    const href = chosen?.getAttribute('href')?.trim() ?? '';
    if (chosen === undefined || href === '') return { value: null, base: null };
    return { value: href, base: baseOf(chosen) };
  },
  dates: (item) => [firstChild(item, ATOM_NS, 'updated'), firstChild(item, ATOM_NS, 'published')],
};

function specFor(root: Element): FormatSpec | null {
  const ns = nsOf(root);
  if (root.localName === 'rss' && ns === NO_NS) return RSS2_SPEC;
  if (root.localName === 'RDF' && ns === RDF_NS) return RSS1_SPEC;
  if (root.localName === 'feed' && ns === ATOM_NS) return ATOM_SPEC;
  return null;
}

/**
 * Parses XML and extracts the raw per-item values for RSS 2.0, RSS 1.0 and
 * Atom. See {@link RawFeedItem} for what is handed to the next step.
 */
export function extractRawFeedItems(xml: string, parser: DOMParser): RawFeedItemsResult {
  const doc = parser.parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) return { kind: 'invalid' };
  const root: Element | null = doc.documentElement;
  if (root === null) return { kind: 'invalid' };
  const spec = specFor(root);
  if (spec === null) return { kind: 'invalid' };

  const items = spec.items(root).map((item, order): RawFeedItem => {
    const titleElement = firstChild(item, spec.itemNs, 'title');
    const link = spec.link(item);
    const baseChain = baseChainOf(item);
    if (link.base !== null) baseChain.push(link.base);
    return {
      order,
      title: titleElement?.textContent ?? '',
      titleType:
        spec.format === 'atom' ? parseTitleType(titleElement?.getAttribute('type') ?? null) : null,
      link: link.value,
      date: firstDate(spec.dates(item), parseFeedDate),
      baseChain,
    };
  });
  return { kind: 'ok', format: spec.format, items };
}

function resolveItemUrl(raw: RawFeedItem, feedUrl: string): URL | null {
  if (raw.link === null || raw.link === '') return null;
  let base: URL | null = URL.canParse(feedUrl) ? new URL(feedUrl) : null;
  for (const value of raw.baseChain) {
    const trimmed = value.trim();
    if (trimmed === '') continue;
    // A value that cannot be resolved is ignored and the previous base is kept.
    if (URL.canParse(trimmed, base?.href)) base = new URL(trimmed, base?.href);
  }
  if (!URL.canParse(raw.link, base?.href)) return null;
  const url = new URL(raw.link, base?.href);
  return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
}

/** Runs of Unicode whitespace (`\s`, which includes NBSP U+00A0) become one space. */
function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Text of an HTML fragment. `DOMParser` documents are inert (no script runs and
 * no resource loads); script/style contents are dropped so code is not shown as
 * a title.
 */
function htmlToText(html: string, parser: DOMParser): string {
  const body = parser.parseFromString(html, 'text/html').body;
  for (const element of Array.from(body.querySelectorAll('script, style'))) element.remove();
  return body.textContent ?? '';
}

/**
 * Parses a feed into normalized items: relative links are resolved (xml:base
 * chain, else the feed URL), items whose URL is not an absolute http(s) URL are
 * dropped, and titles are whitespace-normalized (empty -> the URL).
 *
 * Items keep document order, and each keeps its original `order` from the raw
 * extraction, so excluded items leave gaps; only the relative order matters.
 * Sorting and limiting are left to the caller.
 */
export function parseFeed(xml: string, feedUrl: string, parser: DOMParser): ParseFeedResult {
  const raw = extractRawFeedItems(xml, parser);
  if (raw.kind === 'invalid') return { kind: 'invalid' };
  const items: FeedItem[] = [];
  for (const item of raw.items) {
    const url = resolveItemUrl(item, feedUrl);
    if (url === null) continue;
    const text = item.titleType === 'html' ? htmlToText(item.title, parser) : item.title;
    items.push({
      title: normalizeWhitespace(text) || url.href,
      url: url.href,
      date: item.date,
      order: item.order,
    });
  }
  return { kind: 'ok', items };
}
