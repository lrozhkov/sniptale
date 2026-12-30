// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { readSpeedRamps } from '../../features/video/review/speed-ramp-storage';
import { mixedReviewCatalog, reviewAttemptFixture } from './review-format.test-support';
import { createCatalogProjection, readCatalogHistory } from './catalog-history';
import { syncCatalogRootKey } from './catalog-graph';
import {
  MAX_CATALOG_MANIFEST_BYTES,
  MAX_CATALOG_METADATA_BYTES,
} from '../../composition/persistence/sync-catalog/limits';
import { compactCatalogAttempt, expandCatalogAttempt } from './catalog-archive';
import { fixture, projectWithExportsAttempt } from './incoming.test-support';
import {
  createSyncAttempt,
  hashSyncText,
  parseSyncAttemptText,
  UnsupportedSyncVersionError,
} from './wire-record';

async function archive() {
  const { selected } = await fixture();
  const physical = await createSyncAttempt(selected.operationText, selected.attemptId);
  const body = new Blob([physical.recordText]);
  return { selected, physical, body, compact: compactCatalogAttempt(selected, body) };
}

it('retains a bounded index and one immutable physical body for a 33-export revision', async () => {
  const selected = await projectWithExportsAttempt();
  const physical = await createSyncAttempt(selected.operationText, selected.attemptId);
  const body = new Blob([physical.recordText]);
  const compact = compactCatalogAttempt({ ...selected, ...physical }, body);
  expect(compact.operation.envelope).toBeNull();
  expect(compact.operationText).toBe('');
  expect(compact.compact?.operationSha256).toBe(hashSyncText(selected.operationText));
  expect(compact.body).toBe(body);
  expect(compact).not.toHaveProperty('recordText');
  expect(JSON.stringify(compact)).not.toContain('projectExports');
  expect(new TextEncoder().encode(JSON.stringify(compact)).byteLength).toBeLessThan(body.size);
  const expanded = await expandCatalogAttempt(structuredClone(compact), 'space');
  expect(expanded.operationText).toBe(selected.operationText);
  expect(expanded.operation).toEqual(selected.operation);
  expect(expanded.objects).toEqual(selected.objects);
  expect(expanded.recordKey).toBe(selected.recordKey);
  expect(expanded).not.toHaveProperty('body');
  expect(expanded).not.toHaveProperty('compact');
});

it('detaches the archive index and rechecks the full attempt without changing its mappings', async () => {
  const { selected, compact } = await archive();
  const expanded = await expandCatalogAttempt(selected, 'space');
  selected.operation.parents.push('foreign');
  selected.objects[0]!.remoteKey = 'foreign';
  expect(await expandCatalogAttempt(compact, 'space')).toEqual(expanded);
  await expect(expandCatalogAttempt(selected, 'space')).rejects.toThrow();
  await expect(expandCatalogAttempt(expanded, 'foreign')).rejects.toThrow();
});

it('rejects altered archive bytes, operation identity, mappings and dependency evidence', async () => {
  const { selected, compact, physical } = await archive();
  const other = await createSyncAttempt(selected.operationText, crypto.randomUUID());
  const changed = structuredClone(compact);
  changed.objects[0]!.remoteKey = other.objects[0]!.remoteKey;
  const forged = structuredClone(compact);
  forged.compact!.objects[0]!.size++;
  const modified = structuredClone(compact);
  modified.compact!.operationSha256 = 'a'.repeat(64);
  const ancestry = structuredClone(compact);
  ancestry.operation.parents.push('other');
  for (const invalid of [
    changed,
    forged,
    modified,
    ancestry,
    { ...compact, recordKey: other.recordKey },
    { ...compact, body: new Blob([other.recordText]) },
    { ...compact, body: new Blob(['\ufeff', physical.recordText]) },
    { ...compact, body: new Blob([new Uint8Array([0xff])]) },
    { ...compact, body: new Blob([physical.recordText.slice(1)]) },
    { ...compact, body: new Blob([physical.recordText + ' ']) },
  ])
    await expect(expandCatalogAttempt(invalid, 'space')).rejects.toThrow();
  await expect(expandCatalogAttempt(compact, 'foreign')).rejects.toThrow();
});

it('rejects an oversized archive body before decoding its bytes', async () => {
  const { compact } = await archive();
  const body = new Blob([new Uint8Array(MAX_CATALOG_MANIFEST_BYTES + 1)]);
  const read = vi.spyOn(body, 'arrayBuffer');
  await expect(expandCatalogAttempt({ ...compact, body }, 'space')).rejects.toThrow();
  expect(read).not.toHaveBeenCalled();
});

it('rechecks ramp roots in both compact and full catalog attempts', async () => {
  const { operation, review, records } = await mixedReviewCatalog();
  const projection = createCatalogProjection(
    'space',
    MAX_CATALOG_METADATA_BYTES + 1,
    readSpeedRamps
  );
  for (const record of records)
    projection.add(
      await parseSyncAttemptText(record.recordText, readSpeedRamps),
      new Blob([record.recordText])
    );
  const graph = await projection.finish();
  expect(graph.operations.get(operation.operationId)?.operationText).toBe(review.operationText);
  const parsed = await parseSyncAttemptText(review.recordText, readSpeedRamps);
  const full = {
    operation: parsed.operation,
    operationText: review.operationText,
    objects: parsed.objects,
    recordKey: review.recordKey,
    attemptId: review.attemptId,
  };
  const compact = compactCatalogAttempt(full, new Blob([review.recordText]));
  expect(compact.operation.envelope).toBeNull();
  for (const row of [full, compact]) {
    expect(await expandCatalogAttempt(row, 'space')).toEqual(full);
    await expect(expandCatalogAttempt(row, 'other', readSpeedRamps)).rejects.toThrow();
    await expect(
      expandCatalogAttempt({ ...row, recordKey: records[0]!.recordKey }, 'space', readSpeedRamps)
    ).rejects.toThrow();
    const forged = structuredClone(row);
    forged.objects[0]!.remoteKey = forged.objects[0]!.remoteKey.replace(
      review.attemptId,
      records[0]!.attemptId
    );
    await expect(expandCatalogAttempt(forged, 'space', readSpeedRamps)).rejects.toThrow();
  }
});

it('refuses incomplete or substituted ramp history during catalog expansion', async () => {
  const { records, review, operation } = await mixedReviewCatalog();
  const toRow = (item: Pick<typeof review, 'recordKey' | 'recordText'>) => ({
    manifestKey: item.recordKey,
    text: '',
    size: new Blob([item.recordText]).size,
    body: new Blob([item.recordText]),
  });
  const rows = records.map(toRow);
  const future = reviewAttemptFixture({ ...operation, version: 9 });
  await expect(
    readCatalogHistory('space', [...rows.slice(0, -1), toRow(future)])
  ).rejects.toBeInstanceOf(UnsupportedSyncVersionError);
  const graph = await readCatalogHistory('space', rows);
  expect(graph.operations.get(operation.operationId)?.operationText).toBe(review.operationText);
  const missing = await readCatalogHistory('space', [toRow(review)], readSpeedRamps);
  expect(
    missing.roots.get(syncCatalogRootKey('video-review', operation.rootId))?.unavailableDependencies
  ).toEqual(['recording:one', 'recording:two']);
  const orphan = JSON.parse(review.operationText);
  orphan.parents = ['missing'];
  await expect(
    readCatalogHistory(
      'space',
      [...rows.slice(0, -1), toRow(reviewAttemptFixture(orphan))],
      readSpeedRamps
    )
  ).rejects.toMatchObject({ code: 'unavailable' });
  await expect(
    readCatalogHistory(
      'space',
      [
        ...rows.slice(0, -1),
        { ...toRow(review), manifestKey: rows[0]!.manifestKey.replace(/0/g, '1') },
      ],
      readSpeedRamps
    )
  ).rejects.toThrow();
  await expect(readCatalogHistory('other', rows, readSpeedRamps)).rejects.toThrow();
});
