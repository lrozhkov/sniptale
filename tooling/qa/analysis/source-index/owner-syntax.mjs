import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { readSourceIndexCache, writeSourceIndexCache } from './persistence.mjs';

const KINDS = {
  'package-boundaries': ['import', 're-export', 'dynamic-import', 'mock', 'require'],
  'app-core': ['module'],
  'target-only': ['module', 'reader'],
};

function revisionFor(root, owner, implementation) {
  try {
    const hash = createHash('sha256').update(
      JSON.stringify([
        1,
        owner,
        path.resolve(root),
        process.cwd(),
        process.version,
        process.execArgv,
        process.env.NODE_OPTIONS,
      ])
    );
    for (const file of [
      new URL(import.meta.url),
      new URL('./persistence.mjs', import.meta.url),
      new URL('../source/source-snapshot.mjs', import.meta.url),
      new URL('../source/typescript-ast-helpers.mjs', import.meta.url),
      createRequire(import.meta.url).resolve('typescript'),
      ...implementation,
    ]) {
      hash.update(createHash('sha256').update(readFileSync(file)).digest());
    }
    return hash.digest('hex');
  } catch {
    return null;
  }
}

function checksum(revision, entries) {
  return createHash('sha256').update(revision).update(JSON.stringify(entries)).digest('hex');
}

function previousEntries(file, revision) {
  try {
    const saved = readSourceIndexCache(file);
    if (!Array.isArray(saved?.entries) || saved.checksum !== checksum(revision, saved.entries))
      return new Map();
    const previous = new Map(saved.entries);
    return previous.size === saved.entries.length ? previous : new Map();
  } catch {
    return new Map();
  }
}

// Keep positions only. URL arguments and other source strings stay in the current file.
function pack(source, references) {
  const spans = [];
  for (const { kind, specifier, line = 0 } of references) {
    const start = source.indexOf(specifier);
    // Escaped literals can differ from their spelling. Let the original parser handle them.
    if (start < 0) return null;
    spans.push([kind, start, start + specifier.length, line]);
  }
  return spans;
}

function unpack(owner, source, spans) {
  if (!Array.isArray(spans)) return null;
  const references = [];
  for (const span of spans) {
    if (!Array.isArray(span) || span.length !== 4) return null;
    const [kind, start, end, line] = span;
    if (
      !KINDS[owner].includes(kind) ||
      !Number.isSafeInteger(start) ||
      start < 0 ||
      !Number.isSafeInteger(end) ||
      end < start ||
      end > source.length ||
      !Number.isSafeInteger(line) ||
      (owner === 'package-boundaries' ? line !== 0 : line < 1)
    )
      return null;
    references.push({ kind, specifier: source.slice(start, end), ...(line ? { line } : {}) });
  }
  return references;
}

export function readOwnerSyntax(index, file, source, parse) {
  if (!index) return parse();
  const key = createHash('sha256').update(file).update('\0').update(source).digest('hex');
  const spans = index.previous.get(key);
  const cached = unpack(index.owner, source, spans);
  if (cached) {
    index.reused++;
    index.next.set(key, spans);
    return cached;
  }
  index.parsed++;
  const references = parse();
  const packed = pack(source, references);
  if (packed) index.next.set(key, packed);
  return references;
}

/** Only focused checks opt in. Each worker resolves every reference and applies current rules. */
export function runOwnerCheck({ root, owner, implementation, reuseSyntax }, scan) {
  const revision =
    reuseSyntax && Object.hasOwn(KINDS, owner) ? revisionFor(root, owner, implementation) : null;
  if (!revision) return { violations: scan() };
  const file = path.resolve(root, '.tmp/qa/source-index', owner + '.json');
  const previous = previousEntries(file, revision);
  const index = { owner, previous, next: new Map(), parsed: 0, reused: 0 };
  const violations = scan(index);
  const { next, parsed, reused } = index;
  if (
    (parsed || next.size !== previous.size) &&
    revision === revisionFor(root, owner, implementation)
  ) {
    const entries = [...next];
    writeSourceIndexCache(file, { entries, checksum: checksum(revision, entries) });
  }
  return { violations, ownerSyntax: { parsed, reused } };
}
