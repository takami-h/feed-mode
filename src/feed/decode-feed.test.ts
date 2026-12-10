import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeFeed } from './decode-feed';

function fixture(name: string): ArrayBuffer {
  const buf = readFileSync(join(process.cwd(), 'src/feed/__fixtures__', name));
  return toArrayBuffer(buf);
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function ascii(text: string): number[] {
  return Array.from(text, (c) => c.charCodeAt(0));
}

function utf8(text: string, prefix: number[] = []): ArrayBuffer {
  return toArrayBuffer(new Uint8Array([...prefix, ...new TextEncoder().encode(text)]));
}

function utf16(text: string, littleEndian: boolean, withBom: boolean): ArrayBuffer {
  const units = Array.from({ length: text.length }, (_, i) => text.charCodeAt(i));
  const bytes: number[] = [];
  if (withBom) bytes.push(...(littleEndian ? [0xff, 0xfe] : [0xfe, 0xff]));
  for (const u of units) {
    const hi = u >> 8;
    const lo = u & 0xff;
    bytes.push(...(littleEndian ? [lo, hi] : [hi, lo]));
  }
  return toArrayBuffer(new Uint8Array(bytes));
}

const TITLE = '日本語のタイトル：記事その一';

describe('decodeFeed', () => {
  describe('Shift_JIS', () => {
    it('Content-Type の charset で文字化けせずにデコードする', () => {
      const text = decodeFeed(fixture('sjis-nodecl.xml'), 'application/rss+xml; charset=Shift_JIS');
      expect(text).toContain(TITLE);
      expect(text).toContain('テスト用の記事一覧');
      expect(text).not.toContain('�');
    });

    it('charset がなくても XML 宣言の encoding でデコードする', () => {
      for (const contentType of [null, 'application/rss+xml', 'text/xml; boundary=x']) {
        const text = decodeFeed(fixture('sjis-decl.xml'), contentType);
        expect(text).toContain(TITLE);
        expect(text).not.toContain('�');
      }
    });
  });

  describe('EUC-JP', () => {
    it('Content-Type の charset で文字化けせずにデコードする', () => {
      const text = decodeFeed(fixture('eucjp-nodecl.xml'), 'application/atom+xml; charset=EUC-JP');
      expect(text).toContain(TITLE);
      expect(text).toContain('日本語のフィード');
      expect(text).not.toContain('�');
    });

    it('charset がなくても XML 宣言の encoding でデコードする', () => {
      for (const contentType of [null, 'application/atom+xml']) {
        const text = decodeFeed(fixture('eucjp-decl.xml'), contentType);
        expect(text).toContain(TITLE);
        expect(text).not.toContain('�');
      }
    });
  });

  describe('文字コード判定の優先順位', () => {
    it('UTF-8 の BOM は Content-Type の charset と XML 宣言に優先する', () => {
      const xml = `<?xml version="1.0" encoding="Shift_JIS"?><rss>${TITLE}</rss>`;
      const text = decodeFeed(utf8(xml, [0xef, 0xbb, 0xbf]), 'application/xml; charset=shift_jis');
      expect(text).toContain(TITLE);
      expect(text.startsWith('<?xml')).toBe(true);
    });

    it('UTF-16LE の BOM を判定する', () => {
      const text = decodeFeed(utf16(`<rss>${TITLE}</rss>`, true, true), 'text/xml; charset=utf-8');
      expect(text).toBe(`<rss>${TITLE}</rss>`);
    });

    it('UTF-16BE の BOM を判定する', () => {
      const text = decodeFeed(
        utf16(`<rss>${TITLE}</rss>`, false, true),
        'text/xml; charset=shift_jis',
      );
      expect(text).toBe(`<rss>${TITLE}</rss>`);
    });

    it('Content-Type の charset は XML 宣言に優先する', () => {
      const xml = `<?xml version="1.0" encoding="Shift_JIS"?><rss>${TITLE}</rss>`;
      const text = decodeFeed(utf8(xml), 'application/xml; charset=utf-8');
      expect(text).toContain(TITLE);
    });

    it('どれも指定がなければ UTF-8 とみなす', () => {
      const text = decodeFeed(utf8(`<rss>${TITLE}</rss>`), null);
      expect(text).toBe(`<rss>${TITLE}</rss>`);
    });
  });

  describe('charset の書式', () => {
    const body = utf8(`<rss>${TITLE}</rss>`);

    it('引用符、大文字小文字、パラメータの順序の違いを扱う', () => {
      for (const contentType of [
        'text/xml; charset="utf-8"',
        "text/xml; charset='utf-8'",
        'text/xml; CHARSET=UTF-8',
        'text/xml; boundary=x; charset=utf-8; foo=bar',
        'text/xml;charset = utf-8 ',
      ]) {
        expect(decodeFeed(body, contentType)).toBe(`<rss>${TITLE}</rss>`);
      }
    });

    it('引用符つきの charset で Shift_JIS をデコードする', () => {
      const text = decodeFeed(fixture('sjis-nodecl.xml'), 'text/xml; charset="SHIFT_JIS"');
      expect(text).toContain(TITLE);
    });

    it('別名のラベルを扱う', () => {
      const text = decodeFeed(fixture('sjis-nodecl.xml'), 'text/xml; charset=x-sjis');
      expect(text).toContain(TITLE);
    });

    it('XML 宣言の単一引用符と属性の順序を扱う', () => {
      const xml = `<?xml version='1.0' standalone='yes' encoding='EUC-JP' ?>\n`;
      const rest = new Uint8Array(fixture('eucjp-nodecl.xml'));
      const bytes = toArrayBuffer(new Uint8Array([...ascii(xml), ...rest]));
      const text = decodeFeed(bytes, null);
      expect(text).toContain(TITLE);
    });

    it('XML 宣言が先頭 1024 バイトより後ろにある場合は読まない', () => {
      const padding = ' '.repeat(1100);
      const xml = `<!--${padding}--><?xml version="1.0" encoding="Shift_JIS"?><rss>${TITLE}</rss>`;
      expect(decodeFeed(utf8(xml), null)).toContain(TITLE);
    });
  });

  describe('未知の文字コード名', () => {
    it('Content-Type の未知の charset は UTF-8 にフォールバックする', () => {
      const body = utf8(`<rss>${TITLE}</rss>`);
      expect(() => decodeFeed(body, 'text/xml; charset=no-such-charset')).not.toThrow();
      expect(decodeFeed(body, 'text/xml; charset=no-such-charset')).toBe(`<rss>${TITLE}</rss>`);
    });

    it('XML 宣言の未知の encoding は UTF-8 にフォールバックする', () => {
      const xml = `<?xml version="1.0" encoding="no-such-charset"?><rss>${TITLE}</rss>`;
      expect(decodeFeed(utf8(xml), null)).toBe(xml);
    });

    it('フォールバック後も先頭の BOM と空白を除く', () => {
      const xml = `\n  <rss>${TITLE}</rss>`;
      const text = decodeFeed(utf8(xml), 'text/xml; charset=bogus');
      expect(text).toBe(`<rss>${TITLE}</rss>`);
    });
  });

  describe('戻り値の正規化', () => {
    it('先頭の空白を除く', () => {
      const text = decodeFeed(utf8('\n \t\r\n  <?xml version="1.0"?><rss/>'), null);
      expect(text.startsWith('<?xml')).toBe(true);
    });

    it('BOM の後ろの空白も除く', () => {
      const text = decodeFeed(utf8('\n<rss/>', [0xef, 0xbb, 0xbf]), null);
      expect(text).toBe('<rss/>');
    });

    it('デコード後の U+FEFF を除く', () => {
      const text = decodeFeed(utf8('﻿<rss/>'), 'text/xml; charset=utf-8');
      expect(text).toBe('<rss/>');
    });

    it('末尾の空白は変更しない', () => {
      expect(decodeFeed(utf8('<rss/>\n'), null)).toBe('<rss/>\n');
    });

    it('空のバイト列は空文字を返す', () => {
      expect(decodeFeed(new ArrayBuffer(0), null)).toBe('');
      expect(decodeFeed(new ArrayBuffer(0), 'text/xml; charset=shift_jis')).toBe('');
    });
  });
});
