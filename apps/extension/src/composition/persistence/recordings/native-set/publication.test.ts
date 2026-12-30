import {
  begin,
  db,
  delivery,
  histories,
  permit,
  setPermit,
  setupSetStorage,
  staged,
} from './fixtures.test-support';
import { expect, it, vi } from 'vitest';
import { createRecordingMediaId } from '../../../../features/media-hub/media-id';
import * as assets from '../../assets';
import * as residency from '../../assets/opfs-residency';
import {
  ASSET_OWNERS_STORE,
  ASSET_REFS_STORE,
  MEDIA_LIBRARY_STORE,
  STORE_NAME,
  NATIVE_TRANSFER_CHUNKS_STORE,
  NATIVE_TRANSFER_SESSIONS_STORE,
  VIDEO_WORKSPACES_STORE,
} from '../../infrastructure/indexed-db/core.stores';
import { moveStoredItemsToTrash, restoreStoredItemsFromTrash } from '../../library-lifecycle/trash';
import {
  deleteVideoWorkspaceProject,
  renameVideoWorkspaceProject,
} from '../../review-workspaces/project-commands';
import { readVideoWorkspace } from '../../review-workspaces/store';
import * as capture from '../../sync-capture/capture';
import { beginRecordingSet, withdrawRecordingSet } from './pending';
import { createNativeRecordingHistoryStore } from '../native-history/store';
import { dispatchSetReceipt, publishRecordingSet, recordingSetHistoryScope } from './publication';

setupSetStorage();
const inspected = 'video/mp4; codecs="avc1.4d4028"';
const inspect = async () => inspected;
const publish = async () => publishRecordingSet(await staged(), permit, inspect);

it('rejects history commits when a secondary member is removed before history starts', async () => {
  const { group } = histories();
  const saved = await publishRecordingSet(await staged(group), permit, inspect);
  const scope = recordingSetHistoryScope(group, saved, permit);
  expect(await db.get(NATIVE_TRANSFER_SESSIONS_STORE, scope.offer.recordingId)).toMatchObject({
    kind: 'recording-set-history',
    metadata: { openEditor: false },
  });
  const reader = createNativeRecordingHistoryStore(undefined, scope);
  await db.delete(STORE_NAME, group.recordingIds[1]!);
  await expect(reader.plan(scope.offer)).rejects.toThrow();
  await withdrawRecordingSet(group.binding, group.manifestSha256, saved.acceptId, permit);
  expect(await db.get(NATIVE_TRANSFER_SESSIONS_STORE, scope.offer.recordingId)).toBeUndefined();
  await expect(beginRecordingSet(group, saved.acceptId, permit)).rejects.toThrow();
});

it('publishes one complete project and verifies every original before replay', async () => {
  const t = await staged();
  const claim = await publishRecordingSet(t, permit, inspect);
  const retry = await beginRecordingSet(delivery, claim.acceptId, permit);
  expect(retry).toEqual(claim);
  expect(new Set(claim.assetIds).size).toBe(2);
  for (const store of [STORE_NAME, MEDIA_LIBRARY_STORE, ASSET_REFS_STORE, ASSET_OWNERS_STORE])
    expect(await db.count(store)).toBe(2);
  expect(await db.count(VIDEO_WORKSPACES_STORE)).toBe(1);
  expect(await db.count(NATIVE_TRANSFER_CHUNKS_STORE)).toBe(0);
  expect(await assets.listWritingAssetIds()).toEqual([]);
  const workspace = (await readVideoWorkspace(claim.projectId))!.workspace;
  expect(workspace.source.mimeType).toBe(inspected);
  for (const source of workspace.baseline!.sequence!.sources) {
    expect(source.mimeType).toBe(inspected);
    expect((await db.get(ASSET_REFS_STORE, source.assetId)).mimeType).toBe('video/mp4');
  }
  expect(workspace.advanced.ui).toMatchObject({ mode: 'advanced', modeSelectionPending: false });
  expect(workspace.baseline?.sequence?.tracks.map((track) => track.visible)).toEqual([true, false]);
  await renameVideoWorkspaceProject(claim.projectId, workspace.revision, 'Edited');
  const sent = vi.fn();
  const hash = vi.spyOn(residency, 'hashResidencyBlob');
  await dispatchSetReceipt(delivery, claim, permit, sent);
  expect(hash).toHaveBeenCalledTimes(2);
  expect(sent).toHaveBeenCalledOnce();
  expect((await readVideoWorkspace(claim.projectId))?.workspace.project?.name).toBe('Edited');
  await assets.deleteAssetObject(claim.assetIds[1]!);
  await expect(dispatchSetReceipt(delivery, claim, permit, sent)).rejects.toThrow();
  expect(sent).toHaveBeenCalledOnce();
  expect(await beginRecordingSet(delivery, claim.acceptId, permit)).toEqual(claim);
});

it('refuses a delayed acknowledgement after deletion or restoration', async () => {
  const claim = await publish();
  const sent = vi.fn();
  const hash = residency.hashResidencyBlob;
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  vi.spyOn(residency, 'hashResidencyBlob').mockImplementationOnce(async (...args) => {
    const digest = await hash(...args);
    entered.resolve();
    await resume.promise;
    return digest;
  });
  const result = dispatchSetReceipt(delivery, claim, permit, sent);
  const rejected = expect(result).rejects.toThrow();
  await entered.promise;
  const items = [{ kind: 'media', id: createRecordingMediaId(delivery.recordingIds[1]!) }] as const;
  try {
    await moveStoredItemsToTrash(items);
    await restoreStoredItemsFromTrash(items);
  } finally {
    resume.resolve();
  }
  await rejected;
  expect(sent).not.toHaveBeenCalled();
});

it('does not re-create a purged project or acknowledge a withdrawn publication', async () => {
  const claim = await publish();
  const workspace = (await readVideoWorkspace(claim.projectId))!.workspace;
  await deleteVideoWorkspaceProject(claim.projectId, workspace.revision);
  await expect(dispatchSetReceipt(delivery, claim, permit, vi.fn())).rejects.toThrow();
  expect(await beginRecordingSet(delivery, claim.acceptId, permit)).toEqual(claim);
  expect(await db.count(VIDEO_WORKSPACES_STORE)).toBe(0);
  await withdrawRecordingSet(delivery.binding, delivery.manifestSha256, claim.acceptId, permit);
  await expect(begin(claim.acceptId)).rejects.toThrow();
  expect(await db.count(STORE_NAME)).toBe(2);
});

it('aborts all additions on a reused identity', async () => {
  const t = await staged();
  const other = { id: delivery.recordingIds[1]!, filename: 'existing.mp4' };
  await db.add(STORE_NAME, other);
  await expect(publishRecordingSet(t, permit, inspect)).rejects.toThrow();
  expect(await db.getAll(STORE_NAME)).toEqual([other]);
  expect(await db.count(MEDIA_LIBRARY_STORE)).toBe(0);
  expect(await db.count(VIDEO_WORKSPACES_STORE)).toBe(0);
  expect(await assets.listAssetObjectIds()).toEqual([]);
});

it('retries after a failed workspace write without partial publication', async () => {
  const t = await staged();
  vi.spyOn(capture, 'captureVideoReviewInTransaction').mockRejectedValueOnce(
    new Error('interrupted')
  );
  await expect(publishRecordingSet(t, permit, inspect)).rejects.toThrow('interrupted');
  expect(await db.count(MEDIA_LIBRARY_STORE)).toBe(0);
  expect(await db.count(VIDEO_WORKSPACES_STORE)).toBe(0);
  expect(await db.count(NATIVE_TRANSFER_CHUNKS_STORE)).toBe(4);
  expect(await assets.listAssetObjectIds()).toEqual([]);
  const resumed = await begin(t.claim.acceptId);
  const claim = await publishRecordingSet(resumed, permit, inspect);
  expect(claim.projectId).toBe(t.claim.projectId);
});

it('aborts at the last workspace write if the native generation is revoked', async () => {
  const t = await staged();
  const controller = new AbortController();
  vi.spyOn(capture, 'captureVideoReviewInTransaction').mockImplementationOnce(async () => {
    controller.abort();
    return null;
  });
  await expect(publishRecordingSet(t, setPermit(controller.signal), inspect)).rejects.toThrow();
  expect(await db.count(STORE_NAME)).toBe(0);
  expect(await db.count(VIDEO_WORKSPACES_STORE)).toBe(0);
  expect(await assets.listAssetObjectIds()).toEqual([]);
});
