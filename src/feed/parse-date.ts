const ZONE_OFFSETS: Readonly<Record<string, string>> = {
  JST: '+0900',
  KST: '+0900',
  CET: '+0100',
  CEST: '+0200',
  BST: '+0100',
  IST: '+0530',
  AEST: '+1000',
  AEDT: '+1100',
};

// A trailing, whitespace-separated alphabetic token (e.g. "JST").
const TRAILING_ZONE = /\s([A-Za-z]+)$/;

// ISO 8601 / RFC 3339 / W3CDTF shape: starts with a 4-digit year.
const ISO_SHAPE = /^\d{4}(?:-\d{2}){0,2}(?:$|T)/;

// English month name as a standalone word (RFC 822 / RFC 2822).
const MONTH_NAME = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i;

/**
 * V8's legacy Date.parse accepts junk such as "hello 12", "foo 2020" or
 * "Dec 10". Require either an ISO-like shape or an English month name plus at
 * least two numeric tokens (day and year), which every RFC 822 date has.
 */
function looksLikeDate(text: string): boolean {
  if (ISO_SHAPE.test(text)) return true;
  if (!MONTH_NAME.test(text)) return false;
  return (text.match(/\d+/g) ?? []).length >= 2;
}

function parseOrNull(text: string): Date | null {
  const time = Date.parse(text);
  return Number.isNaN(time) ? null : new Date(time);
}

/**
 * Parses an RSS / Atom / RSS 1.0 date string (RFC 822, RFC 3339, W3CDTF).
 * Returns null for empty or unparseable input; never an Invalid Date.
 *
 * Semantics inherited from Date.parse: date-only ISO strings ("2026-12-10")
 * are UTC midnight, while strings without any zone are local time.
 * Named zones V8 rejects (JST, CET, ...) are retried as numeric offsets.
 */
export function parseFeedDate(value: string | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  const text = value.trim();
  if (text === '' || !looksLikeDate(text)) return null;

  const direct = parseOrNull(text);
  if (direct !== null) return direct;

  const match = TRAILING_ZONE.exec(text);
  const zone = match?.[1];
  const offset = zone === undefined ? undefined : ZONE_OFFSETS[zone.toUpperCase()];
  if (match === null || offset === undefined) return null;
  return parseOrNull(`${text.slice(0, match.index)} ${offset}`);
}
