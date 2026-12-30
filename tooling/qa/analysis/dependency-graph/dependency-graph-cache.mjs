import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import path from 'node:path';

import { readSourceIndexCache, writeSourceIndexCache } from '../source-index/persistence.mjs';

const base = import.meta.resolve('dependency-cruiser');
const extractor = new URL('../extract/extract-dependencies.mjs', base).href;
const adapter = new URL('./typed-extraction.mjs', import.meta.url).href;
let installation;

// This release has no public per-file cache. Redirect just its TypeScript extractor import,
// only while linking that module. A different layout or version uses unmodified cruise.
async function installCache() {
  // Bind the native module instance that cruise will load, even inside a transformed test.
  const bridge = createRequire(import.meta.url)('./typed-extraction.mjs');
  await bridge.loadTypedExtractor();
  const hook = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL === extractor && specifier === './tsc/extract.mjs') {
        return { url: adapter, shortCircuit: true };
      }
      return next(specifier, context);
    },
  });
  try {
    await import(extractor);
  } finally {
    hook.deregister();
  }
  return bridge.withExtractionCache;
}

function cacheRevision() {
  const typescript = createRequire(base).resolve('typescript');
  const hash = createHash('sha256').update(
    JSON.stringify([1, process.version, process.cwd(), base])
  );
  for (const file of [
    new URL(import.meta.url),
    new URL(adapter),
    new URL('../extract/tsc/extract.mjs', base),
    new URL('../extract/tsc/extract-typescript-deps.mjs', base),
    new URL('../extract/tsc/parse.mjs', base),
    new URL('../utl/typescript-facade.mjs', base),
    typescript,
    // The local TypeScript entry is a shim. Its compiler can change independently.
    createRequire(typescript).resolve('@typescript/old'),
  ]) {
    hash.update(createHash('sha256').update(fs.readFileSync(file)).digest());
  }
  return hash.digest('hex');
}

function checksum(revision, entries) {
  return createHash('sha256').update(revision).update(JSON.stringify(entries)).digest('hex');
}

function readEntries(file, revision) {
  const saved = readSourceIndexCache(file);
  if (
    !Array.isArray(saved?.entries) ||
    saved.checksum !== checksum(revision, saved.entries) ||
    !saved.entries.every(
      (entry) =>
        Array.isArray(entry) &&
        entry.length === 2 &&
        typeof entry[0] === 'string' &&
        Array.isArray(entry[1]) &&
        entry[1].every(
          (item) => typeof item?.module === 'string' && typeof item.moduleSystem === 'string'
        )
    )
  )
    return new Map();
  return new Map(saved.entries);
}

export async function cruiseWithSyntaxCache(run, version) {
  if (version !== '18.9.1') return run();
  let withCache;
  let revision;
  try {
    installation ??= installCache();
    withCache = await installation;
    revision = cacheRevision();
  } catch {
    return run();
  }

  const file = path.resolve('.tmp/qa/source-index/dependency-cruiser.json');
  const previous = readEntries(file, revision);
  const next = new Map();
  const session = { previous, next, parsed: 0, reused: 0 };
  const result = await withCache(session, run);
  if (next.size && (session.parsed || previous.size !== next.size)) {
    const entries = [...next];
    writeSourceIndexCache(file, { entries, checksum: checksum(revision, entries) });
  }
  return { ...result, extraction: { parsed: session.parsed, reused: session.reused } };
}
