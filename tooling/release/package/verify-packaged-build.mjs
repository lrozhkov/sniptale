import { isDeepStrictEqual } from 'node:util';

import JSZip from 'jszip';

import { productVersion } from './build-identity.mjs';

/** Inspect the bytes from the ZIP, including the identity of the original producing run. */
export async function verifyPackagedBuild(bytes, expected) {
  const zip = await JSZip.loadAsync(bytes);
  const read = async (name) => {
    const file = zip.file(name);
    if (!file) throw Error(`Missing packaged ${name}.`);
    return JSON.parse(await file.async('string'));
  };
  const manifest = await read('manifest.json');
  if (
    manifest.version !== productVersion(expected.version) ||
    manifest.version_name !== expected.versionName ||
    !isDeepStrictEqual(await read('build-info.json'), expected)
  )
    throw Error('Packaged manifest or build identity does not match the source build.');
}
