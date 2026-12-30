import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

import { readOwnerSyntax, runOwnerCheck } from './owner-syntax.mjs';

const roots: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'qa-owner-syntax-'));
  roots.push(root);
  const parser = join(root, 'parser.mjs');
  writeFileSync(parser, 'v1');
  const cache = join(root, '.tmp/qa/source-index');
  const options = { root, owner: 'target-only', reuseSyntax: true, implementation: [parser] };
  const path = 'file.ts';
  const text = "readFileSync('private/input.txt')";
  const parse = vi.fn(() => [{ kind: 'reader', line: 1, specifier: 'private/input.txt' }]);
  const scan = (afterRead?: () => void) =>
    runOwnerCheck(options, (index: unknown) => {
      const references = readOwnerSyntax(index, path, text, parse);
      afterRead?.();
      return references;
    });
  return { root, path, parser, cache, options, text, parse, scan };
}

it('keeps only offsets, rejects damaged records and rechecks parser and flag changes', () => {
  const { cache, parser, scan, parse } = fixture();
  const file = join(cache, 'target-only.json');
  const expected = {
    violations: [{ kind: 'reader', line: 1, specifier: 'private/input.txt' }],
    ownerSyntax: { parsed: 1, reused: 0 },
  };
  expect(scan()).toEqual(expected);
  const raw = readFileSync(file, 'utf8');
  expect(raw).not.toContain('private');
  expect(scan()).toMatchObject({
    violations: expected.violations,
    ownerSyntax: { parsed: 0, reused: 1 },
  });
  expect(parse).toHaveBeenCalledOnce();
  const damaged = JSON.parse(raw);
  damaged.entries[0][1] = [];
  writeFileSync(file, JSON.stringify(damaged));
  expect(scan()).toEqual(expected);
  writeFileSync(file, '{');
  expect(scan()).toEqual(expected);
  vi.stubEnv('NODE_OPTIONS', '--enable-source-maps');
  expect(scan()).toEqual(expected);
  writeFileSync(parser, 'v2');
  const prior = readFileSync(file, 'utf8');
  expect(scan(() => writeFileSync(parser, 'v3'))).toEqual(expected);
  expect(readFileSync(file, 'utf8')).toBe(prior);
  expect(scan()).toEqual(expected);
  rmSync(parser);
  expect(scan()).toEqual({ violations: expected.violations });
});

it('isolates paths and workers and preserves failures without requiring a writable index', () => {
  const { root, path, cache, options, text, parse, scan } = fixture();
  const expected = scan().violations;
  const again = (owner: string) =>
    runOwnerCheck({ ...options, owner }, (index: unknown) =>
      readOwnerSyntax(index, 'copy.ts', text, () => [
        { kind: 'module', specifier: 'private/input.txt', line: 1 },
      ])
    );
  expect(again('target-only').ownerSyntax).toEqual({ parsed: 1, reused: 0 });
  expect(again('app-core').ownerSyntax).toEqual({ parsed: 1, reused: 0 });
  expect(again('target-only').ownerSyntax).toEqual({ parsed: 0, reused: 1 });
  expect(readdirSync(cache).sort()).toEqual(['app-core.json', 'target-only.json']);
  expect(() =>
    runOwnerCheck(options, (index: unknown) =>
      readOwnerSyntax(index, path, text + '!', () => {
        throw new Error('parse failure');
      })
    )
  ).toThrow('parse failure');
  expect(again('target-only').ownerSyntax).toEqual({ parsed: 0, reused: 1 });
  rmSync(cache, { recursive: true });
  mkdirSync(join(root, '.tmp/qa'), { recursive: true });
  writeFileSync(cache, 'not a directory');
  parse.mockClear();
  expect(scan().violations).toEqual(expected);
  expect(scan().violations).toEqual(expected);
  expect(parse).toHaveBeenCalledTimes(2);
});
