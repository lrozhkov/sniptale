import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import JSZip from 'jszip';
import { expect, it, vi } from 'vitest';

import { createTempRoot, writeFile } from '../qa/test-support/test-helpers';
import { verifyPreparedReleaseAssets } from './verify-release-assets.mjs';

function digest(bytes: string | Buffer) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

const manifest = JSON.parse(fs.readFileSync('apps/extension/manifest.json', 'utf8'));
const zip = `sniptale_${manifest.version}_2026-01-21.zip`;
const evidence = zip.replace('.zip', '-qa-evidence.zip');
const run = { id: '32', number: '15', attempt: '2' };

async function fixture(identity = {}, pkg = {}, detached = '', provenanceBuild = {}) {
  const root = createTempRoot('release-assets-');
  const commit = 'a'.repeat(40);
  const assetRoot = path.join(root, 'release-assets');
  fs.mkdirSync(assetRoot);
  writeFile(root, 'proof-manifest.json', '{"proof":true}\n');
  const build = {
    version: manifest.version,
    versionName: manifest.version_name,
    channel: 'stable',
    sha: commit,
    dirty: false,
    run,
  };
  const archive = new JSZip();
  archive.file('manifest.json', JSON.stringify({ ...manifest, ...pkg }));
  archive.file('build-info.json', JSON.stringify({ ...build, ...identity }));
  const contents = await archive.generateAsync({ type: 'nodebuffer' });
  const subjects: Record<string, string | Buffer> = {
    [zip]: contents,
    [evidence]: 'evidence',
    'sbom.cdx.json': 'sbom',
    'sniptale-dependency-source-0.4.0.zip': 'source',
  };
  const provenance = `${JSON.stringify({
    schemaVersion: 3,
    build: { ...build, ...provenanceBuild },
    dependencySource: { file: 'sniptale-dependency-source-0.4.0.zip', sha256: digest('source') },
    artifactKind: 'sniptale-release-provenance',
    commit,
    releaseProofSha256: digest('{"proof":true}\n'),
    qaEvidence: {
      file: evidence,
      sha256: digest('evidence'),
    },
  })}\n`;
  subjects['provenance.json'] = provenance;
  if (detached) subjects[detached] = 'replacement';
  for (const [name, bytes] of Object.entries(subjects))
    fs.writeFileSync(path.join(assetRoot, name), bytes);
  writeFile(
    assetRoot,
    'SHA256SUMS',
    `${Object.entries(subjects)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([name, bytes]) => `${digest(bytes)}  ${name}`)
      .join('\n')}\n`
  );
  const zipFile = `build/${zip}`;
  const files = [
    { file: zipFile, sha256: digest(contents) },
    { file: '.tmp/licenses/sbom.cdx.json', sha256: digest('sbom') },
  ];
  const verifyProof = vi.fn(() => ({ manifest: { files }, zipFile }));
  const verifySourceArchive = vi.fn(async () => ({
    file: 'sniptale-dependency-source-0.4.0.zip',
    sha256: digest('source'),
  }));
  return { assetRoot, commit, run, root, verifyProof, verifySourceArchive };
}

it('accepts only the exact proof-bound release asset and checksum inventory', async () => {
  const value = await fixture();
  await expect(
    verifyPreparedReleaseAssets({ releaseRoot: value.root, ...value })
  ).resolves.toMatchObject({
    subjectNames: [
      'SHA256SUMS',
      'provenance.json',
      'sbom.cdx.json',
      'sniptale-dependency-source-0.4.0.zip',
      evidence,
      zip,
    ],
  });
  expect(value.verifyProof).toHaveBeenCalledWith(value.root, value.commit, {
    allowPreparedReleaseAssets: true,
  });
});

it('rejects extra, tampered, and proof-detached assets', async () => {
  const extra = await fixture();
  writeFile(extra.assetRoot, 'extra.txt', 'unexpected');
  await expect(verifyPreparedReleaseAssets({ releaseRoot: extra.root, ...extra })).rejects.toThrow(
    'inventory'
  );

  const tampered = await fixture();
  writeFile(tampered.assetRoot, 'sbom.cdx.json', 'changed');
  await expect(
    verifyPreparedReleaseAssets({ releaseRoot: tampered.root, ...tampered })
  ).rejects.toThrow('digest mismatch');

  const detached = await fixture();
  writeFile(detached.root, 'proof-manifest.json', '{"changed":true}\n');
  await expect(
    verifyPreparedReleaseAssets({ releaseRoot: detached.root, ...detached })
  ).rejects.toThrow('does not bind');
});

it('rejects a source archive detached from the checked source inputs', async () => {
  const value = await fixture();
  value.verifySourceArchive.mockResolvedValueOnce({
    file: 'sniptale-dependency-source-0.4.0.zip',
    sha256: digest('other-source'),
  });
  await expect(verifyPreparedReleaseAssets({ releaseRoot: value.root, ...value })).rejects.toThrow(
    'does not bind'
  );
});

it.each([zip, 'sbom.cdx.json'])(
  'rejects a replaced %s even with recomputed release checksums',
  async (file) => {
    const value = await fixture({}, {}, file);
    await expect(
      verifyPreparedReleaseAssets({ releaseRoot: value.root, ...value })
    ).rejects.toThrow('source proof');
  }
);

it('checks manifest, clean channel, commit, run and attempt inside the admitted archive', async () => {
  for (const change of [
    { dirty: true },
    { sha: 'b'.repeat(40) },
    { channel: 'dev' },
    { version: '0.0.0' },
    { run: { ...run, attempt: '3' } },
    { run: { ...run, id: '33' } },
    { run: { ...run, number: '16' } },
  ]) {
    const value = await fixture(change);
    await expect(
      verifyPreparedReleaseAssets({ releaseRoot: value.root, ...value })
    ).rejects.toThrow('build identity');
  }
  const value = await fixture({}, { version_name: 'other' });
  await expect(verifyPreparedReleaseAssets({ releaseRoot: value.root, ...value })).rejects.toThrow(
    'manifest'
  );
  const stale = await fixture({}, {}, '', { run: null });
  await expect(verifyPreparedReleaseAssets({ releaseRoot: stale.root, ...stale })).rejects.toThrow(
    'does not bind'
  );
});
