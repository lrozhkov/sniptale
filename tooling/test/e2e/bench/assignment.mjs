import { createHash } from 'node:crypto';
import path from 'node:path';

const BASE = 'tooling/test/e2e/';
const EXTENSION = BASE + 'extension-critical/extension-critical-';
// A tag alone never opts a new spec into transfer. Native prompts and capture stay on Linux.
const COMPATIBLE = new Map([
  [
    EXTENSION + 'image-inspector-toolbar.spec.ts',
    /^expanded image inspector toolbar fits at (1280x560|1920x900)$/u,
  ],
  [EXTENSION + 'image-inspector.spec.ts', /^workspace color stays inline (en|ru) (light|dark)$/u],
]);

export function canDistribute(wave) {
  return (
    wave.profile === 'test' &&
    wave.requiresDisplay &&
    !wave.config &&
    wave.builds.length === 1 &&
    wave.builds[0] === 'test' &&
    wave.specs.some((file) => COMPATIBLE.has(file))
  );
}

export function caseInventory(tests) {
  return tests.map((test) => {
    let owner = test.parent;
    const titles = [test.title];
    while (owner && owner.type !== 'file') {
      if (owner.type === 'describe' && owner.title) titles.unshift(owner.title);
      owner = owner.parent;
    }
    const file = path
      .relative(process.cwd(), owner?.location?.file ?? test.location.file)
      .split(path.sep)
      .join('/');
    return {
      file,
      id: test.id,
      expected: test.expectedStatus,
      title: titles.join(' › '),
      portable: test.parent?.type === 'file' && test.tags.includes('@bench-windows'),
    };
  });
}

// The same fingerprint must be observed by the runner, before crediting terminal events.
export function casesDigest(rows) {
  return createHash('sha256')
    .update(JSON.stringify([...rows].sort((a, b) => a.id.localeCompare(b.id, 'en'))))
    .digest('hex');
}

export function assignCases(wave, rows) {
  if (!canDistribute(wave) || !Array.isArray(rows) || !rows.length)
    throw new Error('Empty browser inventory');
  const ids = new Set();
  const files = new Set();
  const windows = [];
  const linux = [];
  for (const row of rows) {
    if (
      !row ||
      typeof row.id !== 'string' ||
      !/^[a-f0-9]{20}-[a-f0-9]{20}$/u.test(row.id) ||
      ids.has(row.id) ||
      !wave.specs.includes(row.file) ||
      typeof row.title !== 'string' ||
      typeof row.portable !== 'boolean' ||
      !['passed', 'skipped'].includes(row.expected)
    )
      throw new Error('Invalid browser inventory');
    files.add(row.file);
    ids.add(row.id);
    const portable =
      row.portable && row.expected === 'passed' && COMPATIBLE.get(row.file)?.test(row.title);
    (portable ? windows : linux).push(row);
  }
  if (wave.specs.some((file) => !files.has(file))) throw new Error('Missing browser files');
  const items = windows.map((row) => row.file.slice(BASE.length) + ' › ' + row.title);
  if (new Set(items).size !== items.length) throw new Error('Ambiguous Windows assignment');
  return { windows, linux, list: items.join('\n') + '\n' };
}
