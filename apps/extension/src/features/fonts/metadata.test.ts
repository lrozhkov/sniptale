import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { inspectFont } from './metadata';
import { FONT_EXPANDED_LIMIT, FONT_FILE_LIMIT } from './types';

beforeEach(() => {
  vi.stubGlobal(
    'FontFace',
    class {
      async load() {
        return this;
      }
    }
  );
});
afterEach(() => vi.unstubAllGlobals());

it.each([
  ['packages/ui/src/styles/golos-text/golos-text-vf.woff2', 'Golos Text VF', 400, 900],
  ['apps/extension/public/gallery-fonts/literata-cyrillic-wght-normal.woff2', 'Literata', 200, 900],
  [
    'node_modules/@fontsource/marck-script/files/marck-script-cyrillic-400-normal.woff',
    'Marck Script',
    400,
    400,
  ],
] as const)('reads names and real weights from %s', async (path, family, minWeight, maxWeight) => {
  const bytes = new Uint8Array(await readFile(path));
  expect(await inspectFont(bytes.buffer)).toMatchObject({
    family,
    minWeight,
    maxWeight,
    embedding: true,
  });
});

it('rejects unsafe containers before native decoding', async () => {
  const native = vi.fn();
  vi.stubGlobal('FontFace', native);
  const bytes = new Uint8Array(
    await readFile('packages/ui/src/styles/golos-text/golos-text-vf.woff2')
  );
  const truncated = bytes.slice(0, 60);
  const forged = new DataView(bytes.buffer);
  forged.setUint32(16, FONT_EXPANDED_LIMIT + 1);
  for (const data of [
    bytes.buffer,
    truncated.buffer,
    new ArrayBuffer(FONT_FILE_LIMIT + 1),
    new TextEncoder().encode('<script>window.alert()</script>').buffer,
  ]) {
    await expect(inspectFont(data)).rejects.toThrow();
  }
  expect(native).not.toHaveBeenCalled();
});

function rawFile(signature: number, flags: number) {
  const bytes = new ArrayBuffer(178);
  const data = new DataView(bytes);
  data.setUint32(0, signature);
  data.setUint16(4, 3);
  for (const [index, tag, offset, length] of [
    [0, 0x6e616d65, 60, 30],
    [1, 0x4f532f32, 90, 80],
    [2, 0x636d6170, 170, 8],
  ] as const) {
    data.setUint32(12 + index * 16, tag);
    data.setUint32(20 + index * 16, offset);
    data.setUint32(24 + index * 16, length);
  }
  data.setUint16(62, 1);
  data.setUint16(64, 18);
  data.setUint16(66, 3);
  data.setUint16(72, 1);
  data.setUint16(74, 12);
  for (const [index, ch] of Array.from('<Test>').entries())
    data.setUint16(78 + index * 2, ch.charCodeAt(0));
  data.setUint16(94, 500);
  data.setUint16(98, flags);
  data.setUint16(152, 1);
  return bytes;
}

it.each([0x00010000, 0x4f54544f])(
  'separates names from identity and declines restricted embedding (%i)',
  async (signature) => {
    for (const flags of [2, 4, 0x200, 0x1000]) {
      expect(await inspectFont(rawFile(signature, flags))).toMatchObject({
        family: '<Test>',
        embedding: false,
        minWeight: 500,
        maxWeight: 500,
        italic: true,
      });
    }
    expect((await inspectFont(rawFile(signature, 8))).embedding).toBe(true);
  }
);

it('honors native font rejection before a file can be saved', async () => {
  vi.stubGlobal(
    'FontFace',
    class {
      async load() {
        throw new Error('Rejected');
      }
    }
  );
  await expect(inspectFont(rawFile(0x00010000, 0))).rejects.toThrow('Rejected');
});
