const XML_DECLARATION_SCAN_BYTES = 1024;
const CHARSET_PATTERN = /charset\s*=\s*(?:"([^"]*)"|'([^']*)'|([^;\s"']+))/i;
const XML_ENCODING_PATTERN = /^\s*<\?xml\s[^>]*?\bencoding\s*=\s*(?:"([^"]*)"|'([^']*)')/i;

function detectBomEncoding(view: Uint8Array): string | null {
  if (view[0] === 0xef && view[1] === 0xbb && view[2] === 0xbf) return 'utf-8';
  if (view[0] === 0xff && view[1] === 0xfe) return 'utf-16le';
  if (view[0] === 0xfe && view[1] === 0xff) return 'utf-16be';
  return null;
}

function charsetFromContentType(contentType: string | null): string | null {
  if (contentType === null) return null;
  const match = CHARSET_PATTERN.exec(contentType);
  const label = (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim();
  return label === '' ? null : label;
}

function encodingFromXmlDeclaration(view: Uint8Array): string | null {
  let head = '';
  for (const byte of view.subarray(0, XML_DECLARATION_SCAN_BYTES)) {
    head += String.fromCharCode(byte);
  }
  const match = XML_ENCODING_PATTERN.exec(head);
  const label = (match?.[1] ?? match?.[2] ?? '').trim();
  return label === '' ? null : label;
}

function decodeWith(label: string, view: Uint8Array): string {
  try {
    return new TextDecoder(label).decode(view);
  } catch (error) {
    if (error instanceof RangeError) return new TextDecoder('utf-8').decode(view);
    throw error;
  }
}

/**
 * フィードのバイト列を文字列にデコードする。
 * 文字コードは BOM、Content-Type の charset、XML 宣言の encoding、UTF-8 の順に判定する。
 */
export function decodeFeed(bytes: ArrayBuffer, contentType: string | null): string {
  const view = new Uint8Array(bytes);
  const label =
    detectBomEncoding(view) ??
    charsetFromContentType(contentType) ??
    encodingFromXmlDeclaration(view) ??
    'utf-8';
  // JavaScript の \s は U+FEFF（BOM）も含む
  return decodeWith(label, view).replace(/^\s+/, '');
}
