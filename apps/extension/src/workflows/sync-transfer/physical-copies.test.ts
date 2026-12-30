// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { fixture } from './incoming.test-support';
import {
  assignPhysicalCopy,
  checkedPhysicalCopies,
  type PhysicalFileCopies,
} from './physical-copies';
import { createSyncAttempt, hashSyncText } from './wire-record';

function file(objectId: string, ...keys: string[]): PhysicalFileCopies {
  return { objectId, keys: new Set(keys), size: 3, sha256: hashSyncText('exp') };
}

it('keeps checked bindings in catalog order and removes repeated keys before staging', async () => {
  const { catalog } = await fixture(false, true);
  const selected = catalog.operations.get('media-op')!;
  const [first, second] = selected.attempts;
  const repeated = await createSyncAttempt(
    selected.operationText,
    '00000000-0000-0000-0000-000000000004',
    first!.objects
  );
  selected.attempts.push({ ...first!, ...repeated });
  const copies = await checkedPhysicalCopies(selected, new AbortController().signal);
  expect([...copies.keys()]).toEqual(['original']);
  expect([...copies.get('original')!.keys]).toEqual([
    first!.objects[0]!.remoteKey,
    second!.objects[0]!.remoteKey,
  ]);
  selected.attempts[2]!.objects[0]!.remoteKey = second!.objects[0]!.remoteKey;
  await expect(checkedPhysicalCopies(selected, new AbortController().signal)).rejects.toMatchObject(
    {
      code: 'selection-changed',
    }
  );
});

it('moves a chain of identical exports only after the free key passes verification', async () => {
  const first = file('first', 'x', 'y');
  const second = file('second', 'y', 'w');
  const third = file('third', 'x');
  const owners = new Map([
    ['x', first],
    ['y', second],
  ]);
  const signal = new AbortController().signal;
  const available = vi.fn(async () => false);
  expect(await assignPhysicalCopy(third, owners, available, signal)).toBe(false);
  expect(owners).toEqual(
    new Map([
      ['x', first],
      ['y', second],
    ])
  );
  available.mockResolvedValue(true);
  expect(await assignPhysicalCopy(third, owners, available, signal)).toBe(true);
  expect(owners).toEqual(
    new Map([
      ['x', third],
      ['y', first],
      ['w', second],
    ])
  );
  expect(available.mock.calls).toEqual([
    [second, 'w'],
    [second, 'w'],
  ]);
});

it('never lends a verified key to a different digest or length', async () => {
  const first = file('first', 'x', 'y');
  const second = file('second', 'x');
  const owners = new Map([['x', first]]);
  const signal = new AbortController().signal;
  const available = vi.fn(async () => true);
  for (const other of [
    { ...second, sha256: hashSyncText('src') },
    { ...second, size: 4 },
  ])
    expect(await assignPhysicalCopy(other, owners, available, signal)).toBe(false);
  expect(available).not.toHaveBeenCalled();
  expect(owners).toEqual(new Map([['x', first]]));
});
