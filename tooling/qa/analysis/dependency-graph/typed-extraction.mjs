import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const sessions = new AsyncLocalStorage();
let native;
let parser;

export async function loadTypedExtractor() {
  const base = import.meta.resolve('dependency-cruiser');
  native = await import(new URL('../extract/tsc/extract.mjs', base).href);
  parser = await import(new URL('../extract/tsc/parse.mjs', base).href);
}

export function shouldUse(options, file) {
  return native.shouldUse(options, file);
}

export function withExtractionCache(session, run) {
  return sessions.run(session, run);
}

// Only cache the extractor's raw syntax. Resolution and every global rule still run in cruise.
export function extract(options, file, transpileOptions) {
  const session = sessions.getStore();
  if (!session || transpileOptions !== undefined || !/\.[cm]?tsx?$/u.test(file)) {
    return native.extract(options, file, transpileOptions);
  }
  const absolute = path.join(options.baseDir, file);
  const bytes = fs.readFileSync(absolute);
  const digest = createHash('sha256')
    .update(
      JSON.stringify([
        absolute,
        options.exoticRequireStrings,
        options.moduleSystems,
        options.detectJSDocImports,
        options.detectProcessBuiltinModuleCalls,
        options.detectImportsInAmbientModules,
      ])
    )
    .update(bytes)
    .digest('hex');
  const hit = session.previous.get(digest);
  if (hit) {
    session.next.set(digest, hit);
    session.reused++;
    return structuredClone(hit);
  }
  const facts = native.extract(options, file, transpileOptions);
  session.parsed++;
  // Bind the new entry to the exact source the native parser saw, including on a racing edit.
  if (parser.getASTCached(absolute, transpileOptions).text !== bytes.toString('utf8')) {
    throw new Error(`Dependency source changed during extraction: ${file}`);
  }
  const copy = JSON.parse(JSON.stringify(facts));
  if (isDeepStrictEqual(copy, facts)) session.next.set(digest, copy);
  return facts;
}
