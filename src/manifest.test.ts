import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const publicDir = resolve(import.meta.dirname, '../public');
const srcDir = resolve(import.meta.dirname);

interface Manifest {
  manifest_version: number;
  minimum_chrome_version: string;
  action: { default_popup: string; default_icon: Record<string, string> };
  icons: Record<string, string>;
  permissions: string[];
  optional_host_permissions: string[];
  content_security_policy: { extension_pages: string };
  [key: string]: unknown;
}

const manifest = JSON.parse(readFileSync(resolve(publicDir, 'manifest.json'), 'utf-8')) as Manifest;

describe('manifest contract (6.1, 6.2)', () => {
  it('is Manifest V3 with minimum Chrome 123', () => {
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.minimum_chrome_version).toBe('123');
  });

  it('declares exactly activeTab, scripting, storage as permissions', () => {
    expect([...manifest.permissions].sort()).toEqual(['activeTab', 'scripting', 'storage']);
  });

  it('requests host access only as optional_host_permissions', () => {
    expect([...manifest.optional_host_permissions].sort()).toEqual(['http://*/*', 'https://*/*']);
  });

  it('does not declare host_permissions, content_scripts or background', () => {
    expect(manifest).not.toHaveProperty('host_permissions');
    expect(manifest).not.toHaveProperty('content_scripts');
    expect(manifest).not.toHaveProperty('background');
  });

  it('uses the strict extension_pages CSP', () => {
    expect(manifest.content_security_policy.extension_pages).toBe(
      "script-src 'self'; object-src 'self'",
    );
  });

  it('maps default_popup to the source popup page emitted at the same path', () => {
    // Vite root は src なので src/popup/popup.html は dist/popup/popup.html に出力される
    expect(manifest.action.default_popup).toBe('popup/popup.html');
    expect(existsSync(resolve(srcDir, manifest.action.default_popup))).toBe(true);
  });

  it('references icon files for 16, 32, 48 and 128 that exist in public/', () => {
    const all = { ...manifest.action.default_icon, ...manifest.icons };
    expect(Object.keys(all).sort()).toEqual(['128', '16', '32', '48']);
    for (const path of Object.values(all)) {
      expect(existsSync(resolve(publicDir, path)), path).toBe(true);
    }
  });
});
