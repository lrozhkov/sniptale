import { readFile } from 'node:fs/promises';
import { expect, it, vi } from 'vitest';
import { characterCoverage, unicodeRangeContains } from './coverage';
import { readFontTables } from './tables';

it('checks glyph coverage independently from browser font fallback', async () => {
  vi.stubGlobal(
    'FontFace',
    class {
      async load() {
        return this;
      }
    }
  );
  try {
    const bytes = new Uint8Array(
      await readFile('packages/ui/src/styles/golos-text/golos-text-vf.woff2')
    );
    const { tables } = await readFontTables(bytes.buffer);
    const has = characterCoverage(tables.get('cmap')!);
    expect(['А', 'я', 'f', '2', '漢'].map((ch) => has(ch.codePointAt(0)!))).toEqual([
      true,
      true,
      true,
      true,
      false,
    ]);
    const cyrillic = unicodeRangeContains('U+0301,U+0400-045F');
    expect([0x301, 0x400, 0x420, 0x45f, 0x460, 0x41].map(cyrillic)).toEqual([
      true,
      true,
      true,
      true,
      false,
      false,
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('recognizes supplementary code points and excludes glyph zero', () => {
  const data = new DataView(new ArrayBuffer(40));
  data.setUint16(2, 1);
  data.setUint32(8, 12);
  data.setUint16(12, 12);
  data.setUint32(16, 28);
  data.setUint32(24, 1);
  data.setUint32(28, 0x10000);
  data.setUint32(32, 0x10002);
  const has = characterCoverage(data);
  expect([0xffff, 0x10000, 0x10001, 0x10002, 0x10003].map(has)).toEqual([
    false,
    false,
    true,
    true,
    false,
  ]);
  data.setUint32(24, 0xffffffff);
  expect(() => characterCoverage(data)).toThrow();
});
