import { expect, it } from 'vitest';
import { MAX_CAPTURE_PROJECT_EXPORTS } from './contracts';
import { createProjectExportParts, parseProjectExportParts } from './project-export-parts';

function exportsForProject(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    entry: { id: `export-${index}`, projectId: 'owner' },
    objectId: `object-${index}`,
  }));
}

it.each([33, 64, 65, MAX_CAPTURE_PROJECT_EXPORTS])(
  'checks the complete ordered inventory for %s saved exports',
  (count) => {
    const entries = exportsForProject(count);
    const inventory = createProjectExportParts('owner', entries);
    expect(inventory.parts.map((part) => part.rows.length)).toEqual(
      Array.from({ length: Math.ceil(count / 32) }, (_, index) => Math.min(32, count - index * 32))
    );
    expect(parseProjectExportParts('owner', JSON.parse(JSON.stringify(inventory))).flat()).toEqual(
      entries
    );
    expect(() => parseProjectExportParts('another', inventory)).toThrow();
  }
);

it('refuses partial, mixed or oversized export inventories before hydration', () => {
  const entries = exportsForProject(65);
  const inventory = createProjectExportParts('owner', entries);
  const [first, second, last] = inventory.parts;
  const other = structuredClone(entries);
  other[64]!.objectId = 'changed-object';
  const revised = createProjectExportParts('owner', other);
  for (const invalid of [
    { ...inventory, count: 64 },
    { ...inventory, parts: [first, second] },
    { ...inventory, parts: [second, first, last] },
    { ...inventory, parts: [first, first, last] },
    { ...inventory, parts: [first, second, revised.parts[2]] },
    { ...inventory, parts: [first, second, { ...last, rows: [] }] },
    { ...inventory, parts: [first, second, { ...last, extra: true }] },
    { ...inventory, parts: [{ ...first, rows: entries.slice(0, 33) }, second, last] },
    { ...inventory, parts: [first, second, { ...last, sha256: '0'.repeat(64) }] },
    { ...inventory, extra: true },
  ])
    expect(() => parseProjectExportParts('owner', invalid)).toThrow();
  expect(() => createProjectExportParts('owner', entries.slice(0, 32))).toThrow();
  expect(() =>
    createProjectExportParts('owner', exportsForProject(MAX_CAPTURE_PROJECT_EXPORTS + 1))
  ).toThrow();
  const repeated = structuredClone(entries);
  repeated[64]!.entry.id = repeated[0]!.entry.id;
  expect(() =>
    parseProjectExportParts('owner', createProjectExportParts('owner', repeated))
  ).toThrow();
});
