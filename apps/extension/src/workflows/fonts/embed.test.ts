import { readFile } from 'node:fs/promises';
import { afterEach, expect, it, vi } from 'vitest';
import {
  assertPortableText,
  embedLibraryFonts,
  rasterLibraryFontCss,
  verifyFontApprovals,
  FontBudgetExceeded,
} from './embed';
import { type LibraryFont } from '@sniptale/runtime-contracts/validation/text';

const { asset, local } = vi.hoisted(() => ({ asset: vi.fn(), local: vi.fn() }));
vi.mock('../../composition/persistence/font-library/store', () => ({ readFontAsset: asset }));
vi.mock('../../features/fonts/system', () => ({
  readSystemFont: local,
  systemFontName: () => 'Test',
}));
const id: LibraryFont = `face-file-${'a'.repeat(64)}`;
const metadata = {
  minWeight: 400,
  maxWeight: 400,
  italic: true,
  embedding: true,
  family: '</style><script>',
};
const bytes = new Uint8Array([10, 11, 12]).buffer;

afterEach(() => vi.unstubAllGlobals());

it('embeds just the selected bytes and keeps hostile metadata outside CSS', async () => {
  asset.mockResolvedValue({ row: { metadata, license: '<script>License</script>' }, bytes });
  const { css, licenses } = await embedLibraryFonts([id, id, 'quick', 'https://test.invalid']);
  expect(css.match(/@font-face/gu)).toHaveLength(1);
  expect(css).toContain('base64,CgsM');
  expect(css).not.toContain('<');
  expect(css).not.toContain('https');
  expect(licenses).toEqual('<script>License</script>');
});

it('requires both file permission and a local license even for a valid identifier', async () => {
  asset.mockResolvedValueOnce({ row: { metadata, license: '' }, bytes });
  await expect(embedLibraryFonts([id])).rejects.toThrow();
  asset.mockResolvedValueOnce({
    row: { metadata: { ...metadata, embedding: false }, license: 'Notice' },
    bytes,
  });
  await expect(embedLibraryFonts([id])).rejects.toThrow();
  const system = 'face-system-41-' + 'b'.repeat(64);
  await expect(embedLibraryFonts([system])).rejects.toThrow();
  expect(local).not.toHaveBeenCalled();
  local.mockResolvedValue({ id: system, metadata, bytes });
  await expect(rasterLibraryFontCss([system])).resolves.toContain('base64,CgsM');
});

it('exports both script subsets with the original license and rejects unsupported characters', async () => {
  vi.stubGlobal(
    'FontFace',
    class {
      async load() {
        return this;
      }
    }
  );
  vi.stubGlobal(
    'fetch',
    async (path: string) =>
      new Response(new Uint8Array(await readFile('apps/extension/public' + path)))
  );
  const { css, licenses } = await embedLibraryFonts(['face-literata']);
  expect(css.match(/@font-face/gu)).toHaveLength(2);
  expect(licenses).toMatch(/open font license/iu);
  await expect(
    assertPortableText(new Map([['face-literata', 'Тест Latin']]))
  ).resolves.toBeUndefined();
  await expect(assertPortableText(new Map([['face-literata', '漢']]))).rejects.toMatchObject({
    character: '漢',
  });
  await expect(assertPortableText(new Map([['face-golos', 'Hello 漢']]))).rejects.toMatchObject({
    character: '漢',
  });
  await expect(assertPortableText(new Map([['face-literata', '  ']]))).resolves.toBeUndefined();
});

it('binds a prepared export to the approved notices and counts the entire encoded font set', async () => {
  const source = (license: string) => ({ row: { metadata, license }, bytes });
  asset.mockResolvedValue(source('Notice'));
  const first = await embedLibraryFonts([id]);
  const budget = new TextEncoder().encode(first.css + first.licenses).length;
  expect((await embedLibraryFonts([id, id], budget)).css).toBe(first.css);
  await expect(embedLibraryFonts([id, 'face-file-' + 'b'.repeat(64)], budget)).rejects.toThrow(
    FontBudgetExceeded
  );
  await expect(verifyFontApprovals(first.approvals)).resolves.toBeUndefined();
  asset.mockResolvedValueOnce(source('Revised'));
  await expect(verifyFontApprovals(first.approvals)).rejects.toThrow();
  asset.mockResolvedValueOnce(source(''));
  await expect(verifyFontApprovals(first.approvals)).rejects.toThrow();
});
