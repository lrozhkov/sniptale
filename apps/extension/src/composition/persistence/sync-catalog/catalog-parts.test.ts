// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createCatalogParts, parseCatalogParts, readCatalogParts } from './catalog-parts';

vi.mock('./limits', () => ({
  MAX_CATALOG_METADATA_BYTES: 1024,
  MAX_CATALOG_HISTORY_ENTRIES: 8,
  MAX_CATALOG_HISTORY_PARTS: 2,
  MAX_CATALOG_MANIFEST_BYTES: 512,
}));

const scope = { spaceId: 'space', connectionGeneration: 1, profileCreatedAt: 2 };
function row(manifestKey: string, count = 510) {
  const body = new Blob(['x'.repeat(count)]);
  return { manifestKey, size: body.size, text: '', body };
}

it('splits by exact UTF-8 bytes and covers every key independent of listing order', async () => {
  const entries = [row('aa'), row('é'), row('й', 1)];
  const archive = await createCatalogParts(scope, 'active', entries);
  if (!archive) throw new Error('Expected archive');
  expect(archive.parts.map((part) => part.body.size)).toEqual([1020, 1]);
  const reversed = await createCatalogParts(scope, 'active', [...entries].reverse());
  expect(reversed?.coverage).toBe(archive.coverage);
  const larger = await createCatalogParts(scope, 'active', [row('aa'), row('é', 511)]);
  expect(larger?.parts).toHaveLength(2);
  expect(larger?.coverage).not.toBe(archive.coverage);
  const parsed = parseCatalogParts(scope, 'active', structuredClone(archive));
  if (!parsed) throw new Error('Expected a checked index');
  const read = await readCatalogParts(parsed);
  expect(read?.map((item) => item.manifestKey)).toEqual(['aa', 'é', 'й']);
  expect(await read?.[2]?.body.text()).toBe('x');
});

it('reuses unchanged Blob parts of a growing scan and rehashes replacements', async () => {
  const rows = [row('a', 512)];
  const first = await createCatalogParts(scope, 'draft', rows);
  if (!first) throw new Error('Expected first draft');
  rows.push(row('b', 512));
  const second = await createCatalogParts(scope, 'draft', rows);
  if (!second) throw new Error('Expected second draft');
  expect(second.parts[0]?.body).toBe(first.parts[0]?.body);
  rows[0] = { ...row('a', 512), body: new Blob(['z'.repeat(512)]) };
  const active = await createCatalogParts(scope, 'active', rows);
  if (!active) throw new Error('Expected active archive');
  expect(active.parts[0]?.sha256).not.toEqual(first.parts[0]?.sha256);
  expect(active.parts[1]?.body).toBe(second.parts[1]?.body);
  expect(await (await readCatalogParts(active))?.[0]?.body.text()).toBe('z'.repeat(512));
});

it('rejects duplicate keys, mixed bodies, unsafe fields and every archive limit', async () => {
  for (const entries of [
    [],
    [row('a'), row('a')],
    [row('../bad')],
    [row('a'), { ...row('b'), text: 'extra' }],
    [{ ...row('a'), secret: true }],
    [{ ...row('a'), size: 9 }],
    [row('a', 513)],
    [row('a', 512), row('b', 512), row('c', 512)],
    [row('a'.repeat(800), 1), row('b'.repeat(800), 1)],
    Array.from({ length: 9 }, (_, index) => row(String(index), 1)),
  ])
    expect(await createCatalogParts(scope, 'active', entries)).toBeNull();
});

it('rejects missing, reordered, foreign, truncated and substituted history parts', async () => {
  const archive = await createCatalogParts(scope, 'active', [row('a', 512), row('b', 512)]);
  if (!archive) throw new Error('Expected archive');
  const [first, second] = archive.parts;
  if (!first || !second) throw new Error('Expected two parts');
  expect(parseCatalogParts(scope, 'draft', archive)).toBeNull();
  expect(parseCatalogParts({ ...scope, profileCreatedAt: 9 }, 'active', archive)).toBeNull();
  for (const value of [
    { ...archive, extra: true },
    { ...archive, coverage: 'f'.repeat(64) },
    { ...archive, parts: [first] },
    { ...archive, parts: [second, first] },
    { ...archive, parts: [first, first] },
    { ...archive, parts: [first, { ...second, sha256: '0'.repeat(64) }] },
    { ...archive, parts: [first, { ...second, entries: [['other', 512]] }] },
    { ...archive, parts: [first, { ...second, body: second.body.slice(1) }] },
  ])
    expect(parseCatalogParts(scope, 'active', value)).toBeNull();
  const corrupt = {
    ...archive,
    parts: [first, { ...second, body: new Blob(['y'.repeat(second.body.size)]) }],
  };
  const index = parseCatalogParts(scope, 'active', corrupt);
  if (!index) throw new Error('Expected an intact index with damaged bytes');
  expect(await readCatalogParts(index)).toBeNull();
});
