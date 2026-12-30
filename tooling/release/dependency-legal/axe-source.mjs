import { gzipSync } from 'node:zlib';
import { resolveRepositoryRegularFile } from '../../qa/policy/paths/repository-contained-paths.mjs';
import { readProofInput } from '../../qa/proof/contracts/proof-input.mjs';
import { transformAxeSource } from '../package/axe-static.mjs';
import { sha256 } from '../policy/oss-release-policy.mjs';

const INTEGRITY =
  'sha512-FHfa+lmNjQZfJz1q8wKqIDwC6DExcHt/pkjNQb09a3NPjCKg2rhu5qb2S4r76ASyFNNtuFooJpZe37OgudVGtQ==';
const LICENSE = 'af175b9d96ee93c21a036152e1b905b0b95304d4ae8c2c921c7609100ba8df7e';
const THIRD_PARTY = '4f8563870d0fca38bbc3e00b6f670cb7fa9f380ba9f26a7f7d1184a6b18b1653';

// The nine edits in this exact upstream file are isolated changes to single lines.
function patchLines(original, result) {
  const before = original.split('\n');
  const after = result.split('\n');
  const rows = ['--- a/axe.js', '+++ b/axe.js'];
  let edits = 0;
  for (const [index, line] of before.entries()) {
    if (after[index] === line) continue;
    edits++;
    rows.push(
      `@@ -${index},3 +${index},3 @@`,
      ' ' + before[index - 1],
      '-' + line,
      '+' + after[index],
      ' ' + before[index + 1]
    );
  }
  if (before.length !== after.length || edits !== 9)
    throw new Error('Review the axe-core source patch.');
  return Buffer.from(rows.join('\n') + '\n');
}

function instructions(record, archive) {
  return [
    '# Modified axe-core source',
    '',
    `Sniptale uses axe-core ${record.version} under MPL-2.0. ` +
      'Keep the original copyright notices and LICENSE. ' +
      `Get the changes from [${archive.file}](${archive.url}). ` +
      'The extension uses globalThis and precompiled rules. ' +
      'It rejects compilation of text at run time.',
    '',
    `Get the [original package](${record.resolved}).`,
    '',
    `Check the package against \`${record.integrity}\`.`,
    '',
    'Check the package integrity before extraction. Check the SHA-256 digests of LICENSE, ' +
      'source.patch and patch-payload.json.gz against patch-manifest.json. ' +
      'Compare the digest of the original axe.js with beforeSha256. ' +
      'Use gunzipSync and JSON.parse to read the compressed UTF-8 data. ' +
      'Write only the value of the axe.js key to axe.js in the extracted package. ' +
      'Compare its digest with afterSha256. Use source.patch to examine the same changes.',
    '',
  ].join('\n');
}

/** Reproduce the build input and its corresponding source without changing the npm installation. */
export function axeSourceFiles(record, archive) {
  if (
    record.packagePath !== 'node_modules/axe-core' ||
    record.version !== '4.14.1' ||
    record.licenseExpression !== 'MPL-2.0' ||
    record.resolved !== 'https://registry.npmjs.org/axe-core/-/axe-core-4.14.1.tgz' ||
    record.integrity !== INTEGRITY
  )
    throw new Error('Modified axe-core package identity drift.');
  function read(name) {
    const file = resolveRepositoryRegularFile(record.repoRoot, record.packagePath + '/' + name);
    return readProofInput(file);
  }
  const mpl = read('LICENSE');
  const thirdParty = read('LICENSE-3RD-PARTY.txt');
  if (sha256(mpl) !== LICENSE || sha256(thirdParty) !== THIRD_PARTY)
    throw new Error('Modified axe-core license drift.');
  const notices = thirdParty
    .toString()
    .replace(/[ \t]+$/gmu, '')
    .trimEnd();
  const license = Buffer.from(mpl.toString().trimEnd() + '\n\n' + notices + '\n');
  const original = read('axe.js').toString('utf8');
  const result = transformAxeSource(original);
  const patch = patchLines(original, result);
  const payload = gzipSync(JSON.stringify({ 'axe.js': result }), { level: 9 });
  // Keep the gzip header independent of the platform and the build time.
  payload.writeUInt32LE(0, 4);
  payload[9] = 3;
  const manifest = {
    package: record.packageName,
    version: record.version,
    resolved: record.resolved,
    integrity: record.integrity,
    license: { sha256: sha256(license) },
    payload: { sha256: sha256(payload) },
    sourcePatchSha256: sha256(patch),
    files: [{ path: 'axe.js', beforeSha256: sha256(original), afterSha256: sha256(result) }],
  };
  return {
    'patch-payload.json.gz': payload,
    'patch-manifest.json': Buffer.from(JSON.stringify(manifest, null, 2) + '\n'),
    'source.patch': patch,
    LICENSE: license,
    'README.md': Buffer.from(instructions(record, archive)),
  };
}
