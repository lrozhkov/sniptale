import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { verifyPackagedBuild } from '../release/package/verify-packaged-build.mjs';
import { productVersion } from '../release/package/build-identity.mjs';

import { isExecutedAsScript } from '../qa/runtime/process/shared-cli.mjs';
import { verifyDependencySourceArchive } from '../release/package/dependency-source-archive.mjs';
import { verifyReleaseProof } from './verify-main-proof.mjs';

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function requireRegularFile(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new Error(`Release asset is not a regular file: ${file}`);
  }
}

function parseChecksums(file) {
  const entries = new Map();
  for (const line of fs.readFileSync(file, 'utf8').trimEnd().split('\n')) {
    const match = line.match(/^([a-f0-9]{64}) {2}([A-Za-z0-9._-]+)$/u);
    if (!match || entries.has(match[2])) throw new Error('Release asset checksums are malformed.');
    entries.set(match[2], match[1]);
  }
  return entries;
}

export function releaseBuild(commit, { id, number, attempt }) {
  const version = productVersion(JSON.parse(fs.readFileSync('package.json', 'utf8')).version);
  const manifest = JSON.parse(fs.readFileSync('apps/extension/manifest.json', 'utf8'));
  if (
    !/^[a-f0-9]{40}$/u.test(commit) ||
    ![id, number, attempt].every(
      (field) => typeof field === 'string' && /^[1-9][0-9]*$/u.test(field)
    ) ||
    manifest.version !== version ||
    !manifest.version_name
  )
    throw new Error('Invalid release source or producing run.');
  return {
    version,
    versionName: manifest.version_name,
    channel: 'stable',
    sha: commit,
    dirty: false,
    run: { id, number, attempt },
  };
}

export async function verifyPreparedReleaseAssets({
  releaseRoot,
  commit,
  run,
  verifyProof = verifyReleaseProof,
  verifySourceArchive = verifyDependencySourceArchive,
}) {
  const verified = verifyProof(releaseRoot, commit, { allowPreparedReleaseAssets: true });
  const assetRoot = path.join(releaseRoot, 'release-assets');
  const dependencySource = await verifySourceArchive(assetRoot);
  const zipName = path.basename(verified.zipFile);
  const evidenceName = `${path.basename(zipName, '.zip')}-qa-evidence.zip`;
  const subjectNames = [
    zipName,
    evidenceName,
    dependencySource.file,
    'provenance.json',
    'sbom.cdx.json',
  ].sort();
  const expectedNames = [...subjectNames, 'SHA256SUMS'].sort();
  const actualNames = fs.readdirSync(assetRoot).sort();
  if (JSON.stringify(actualNames) !== JSON.stringify(expectedNames)) {
    throw new Error('Prepared release asset inventory is not exact.');
  }
  for (const name of actualNames) requireRegularFile(path.join(assetRoot, name));
  const checksums = parseChecksums(path.join(assetRoot, 'SHA256SUMS'));
  if (JSON.stringify([...checksums.keys()].sort()) !== JSON.stringify(subjectNames)) {
    throw new Error('Prepared release checksum subject inventory is not exact.');
  }
  for (const [name, expected] of checksums) {
    if (sha256(path.join(assetRoot, name)) !== expected) {
      throw new Error(`Prepared release asset digest mismatch: ${name}`);
    }
  }
  const build = releaseBuild(commit, run);
  const prefix = 'sniptale_' + build.version + '_';
  if (
    !zipName.startsWith(prefix) ||
    !/^\d{4}-\d{2}-\d{2}\.zip$/u.test(zipName.slice(prefix.length)) ||
    verified.zipFile !== 'build/' + zipName
  ) {
    throw new Error('Release ZIP name differs from the product version.');
  }
  for (const [file, name] of [
    [verified.zipFile, zipName],
    ['.tmp/licenses/sbom.cdx.json', 'sbom.cdx.json'],
  ]) {
    const matches = verified.manifest.files.filter((entry) => entry.file === file);
    if (matches.length !== 1 || matches[0].sha256 !== checksums.get(name)) {
      throw new Error('Prepared asset differs from the source proof: ' + name);
    }
  }
  await verifyPackagedBuild(fs.readFileSync(path.join(assetRoot, zipName)), build);
  const proofSha256 = sha256(path.join(releaseRoot, 'proof-manifest.json'));
  const provenance = JSON.parse(fs.readFileSync(path.join(assetRoot, 'provenance.json'), 'utf8'));
  if (
    provenance.schemaVersion !== 3 ||
    provenance.artifactKind !== 'sniptale-release-provenance' ||
    provenance.commit !== commit ||
    !isDeepStrictEqual(provenance.build, build) ||
    provenance.releaseProofSha256 !== proofSha256 ||
    provenance.dependencySource?.file !== dependencySource.file ||
    provenance.dependencySource?.sha256 !== dependencySource.sha256 ||
    checksums.get(dependencySource.file) !== dependencySource.sha256 ||
    provenance.qaEvidence?.file !== evidenceName ||
    provenance.qaEvidence?.sha256 !== checksums.get(evidenceName)
  ) {
    throw new Error('Prepared release provenance does not bind the admitted proof and evidence.');
  }
  return { assetRoot, subjectNames: expectedNames };
}

if (isExecutedAsScript(import.meta.url)) {
  const [releaseRoot, commit, id, number, attempt] = process.argv.slice(2);
  if (!releaseRoot || !/^[a-f0-9]{40}$/u.test(commit ?? '')) {
    throw new Error(
      'Usage: verify-release-assets.mjs <release-proof-root> <commit> <run-id> <run-number> <attempt>'
    );
  }
  process.stdout.write(
    `${JSON.stringify(await verifyPreparedReleaseAssets({ releaseRoot, commit, run: { id, number, attempt } }))}\n`
  );
}
