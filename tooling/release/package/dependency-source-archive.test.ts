import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { afterEach, expect, it } from 'vitest';
import {
  createDependencySourceArchive,
  verifyDependencySourceArchive,
} from './dependency-source-archive.mjs';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

it('distributes complete deterministic source independently of the installer', async () => {
  const archive = await createDependencySourceArchive();
  const repeated = await createDependencySourceArchive();
  expect(repeated.contents.equals(archive.contents)).toBe(true);
  const zip = await JSZip.loadAsync(archive.contents);
  const names = Object.keys(zip.files);
  const sourceRoots = [
    'LICENSES/dependencies/mediabunny-1.66.8-modified',
    'LICENSES/dependencies/axe-core-4.14.1-modified',
  ];
  const files = [
    'LICENSE',
    'README.md',
    'patch-manifest.json',
    'patch-payload.json.gz',
    'source.patch',
  ];
  expect(names.sort()).toEqual(
    sourceRoots.flatMap((dir) => files.map((name) => dir + '/' + name)).sort()
  );
  for (const dir of sourceRoots)
    expect(await zip.file(dir + '/README.md')!.async('string')).toContain(archive.url);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sniptale-source-archive-'));
  roots.push(root);
  await fs.writeFile(path.join(root, archive.file), archive.contents);
  await expect(verifyDependencySourceArchive(root)).resolves.toEqual({
    file: archive.file,
    sha256: archive.sha256,
  });
  await fs.appendFile(path.join(root, archive.file), 'tampered');
  await expect(verifyDependencySourceArchive(root)).rejects.toThrow('digest mismatch');
  await fs.rm(path.join(root, archive.file));
  await expect(verifyDependencySourceArchive(root)).rejects.toThrow();
}, 15000);
