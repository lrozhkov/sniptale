import { expect, it } from 'vitest';
import { imageHistoryDocumentVersion, parsePersistedImageHistory } from './history-contracts';

it('admits only a known explicit document requirement and keeps unmasked metadata unchanged', () => {
  const base = {
    epoch: 'one',
    cursor: 0,
    actions: [null],
    values: [],
    snapshots: [{ assetId: 'snap' }],
  };
  for (const version of [1, 2]) {
    const previous = { version, ...base };
    expect(parsePersistedImageHistory(previous)).toStrictEqual(previous);
    const marked = { ...previous, requiresDocumentVersion: 6 };
    expect(parsePersistedImageHistory(marked)).toStrictEqual(marked);
    expect(parsePersistedImageHistory({ ...marked, other: true })).toBeNull();
    for (const invalid of [null, undefined, '6', true, 5, 9, {}, NaN])
      expect(
        parsePersistedImageHistory({ ...previous, requiresDocumentVersion: invalid })
      ).toBeNull();
  }
});
it('derives the requirement from every retained compact snapshot and drops it on pruning', () => {
  const legacy = [2, 3, 4, 5].map((version) =>
    JSON.stringify({ version, displayName: '"version":6' })
  );
  const mask = JSON.stringify({ version: 6 });
  expect(imageHistoryDocumentVersion([...legacy, mask])).toBe(6);
  expect(imageHistoryDocumentVersion([mask, ...legacy])).toBe(6);
  expect(imageHistoryDocumentVersion(legacy)).toBeUndefined();
  const pixel = JSON.stringify({ version: 7 });
  expect(imageHistoryDocumentVersion([pixel, mask, ...legacy])).toBe(7);
  const filter = JSON.stringify({ version: 8 });
  expect(imageHistoryDocumentVersion([pixel, filter, mask])).toBe(8);
  expect(imageHistoryDocumentVersion([mask, filter, pixel])).toBe(8);
  for (const invalid of [null, {}, { version: 9 }, { version: '6' }])
    expect(() => imageHistoryDocumentVersion([mask, JSON.stringify(invalid)])).toThrow();
});
