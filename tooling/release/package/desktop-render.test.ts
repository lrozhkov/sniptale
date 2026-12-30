import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { desktopPackage, desktopNotices, publishDesktopPackage } from './desktop-render.mjs';

it('refuses missing or changed Desktop license files before publishing', async () => {
  const input = ['node_modules/example/library.js'];
  await expect(desktopNotices(input, [])).rejects.toThrow('Missing Desktop dependency');
  await expect(
    desktopNotices(input, [
      {
        packagePath: 'node_modules/example',
        archivePath: 'LICENSE',
        sha256: '0'.repeat(64),
      },
    ])
  ).rejects.toThrow('digest mismatch');
});

it('packages a self-contained render module with notices, patch files and exact resource digests', async () => {
  const { metadata, files } = await desktopPackage();
  expect(metadata.allowlist).toEqual(['index.html', 'engine.js']);
  expect(metadata.packages.map((dep: { packageName: string }) => dep.packageName)).toEqual([
    '@noble/hashes',
    'mediabunny',
    'zod',
  ]);
  expect(metadata.revision).toMatch(/^[a-f0-9]{40}$/u);
  const paths = metadata.sources.map(({ path }: { path: string }) => path);
  const artwork = 'apps/extension/src/features/browser-frame/appearance.ts';
  expect(paths).toContain('apps/extension/src/workflows/video-review/window-header.ts');
  expect(metadata.disabled).toContain(artwork);
  expect(paths).not.toContain(artwork);
  expect(metadata.sources).toContainEqual(
    expect.objectContaining({ path: 'apps/extension/src/workflows/video-review/render-export.ts' })
  );
  expect(
    metadata.sources.some(({ path }: { path: string }) =>
      /apple-shapes|generated\.(json|js)$/u.test(path)
    )
  ).toBe(false);
  for (const entry of metadata.packages) {
    expect(files.has(entry.archivePath)).toBe(true);
    for (const patch of entry.modifiedSource?.files ?? [])
      expect(files.has(patch.archivePath)).toBe(true);
  }
  expect(files.size).toBe(metadata.resources.length + 1);
  const parent = await mkdtemp(join(tmpdir(), 'sniptale-render-'));
  const base = join(parent, 'engine');
  try {
    await publishDesktopPackage(base, new Map([['obsolete.txt', 'prior']]));
    await publishDesktopPackage(base, files);
    const contents = await readdir(base, { recursive: true, withFileTypes: true });
    expect(contents.filter((file) => file.isFile())).toHaveLength(files.size);
    expect(JSON.parse(await readFile(join(base, 'manifest.json'), 'utf8'))).toEqual(metadata);
    for (const item of metadata.resources) {
      const bytes = await readFile(join(base, item.file));
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(item.sha256);
    }
    const original = join(base, 'index.html');
    await writeFile(original, 'original');
    await expect(publishDesktopPackage(base, new Map([['../outside', 'x']]))).rejects.toThrow(
      'Invalid Desktop package path'
    );
    expect(await readFile(original, 'utf8')).toBe('original');
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
}, 15000);
