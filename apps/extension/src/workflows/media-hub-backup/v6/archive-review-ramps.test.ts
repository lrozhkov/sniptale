import { expect, it, vi } from 'vitest';
import { createArchiveWriter, openArchiveReader } from '../../../composition/archive-transfer';
import {
  readRampWorkspaceOpening,
  saveRampWorkspaceSnapshot,
} from '../../../composition/persistence/review-workspaces/store';
import { saveProjectAsset, getProjectAsset } from '../../../composition/persistence/projects';
import { collectReviewAssetReferences } from '../../../composition/persistence/review-workspaces/asset-refs';
import { deleteVideoWorkspaceProject } from '../../../composition/persistence/review-workspaces/project-commands';
import { retainedSequenceSources } from '../../../composition/persistence/review-workspaces/sequence-sources';
import { createArchiveMemorySink } from '../../../composition/archive-transfer/test-support';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  beginArchiveRestoreRoot,
  createAssetPublicationJournal,
  publishReadyJournalWithRetry,
  readArchiveRestoreSession,
  writeBlobToAsset,
} from '../../../composition/persistence/assets';
import { createLibraryLifecycle } from '../../../composition/persistence/library-lifecycle/contracts';
import { buildRecordingMediaEntry } from '../../../composition/persistence/media-library/entry-mapping';
import { putRecordingBackupRestore } from '../../../composition/persistence/recordings/backup-restore';
import {
  db,
  setupSetStorage,
} from '../../../composition/persistence/recordings/native-set/fixtures.test-support';
import { readSpeedRamps, type RampFormat } from '../../../features/video/review/speed-ramp-storage';
import { differenceOfSequence } from '../../../features/video/review/montage/history';
import {
  replayReviewHistory,
  reviewAdvancedContentBaseline,
} from '../../../features/video/review/document';
import type { RampWorkspace } from '../../../composition/persistence/review-workspaces/contracts';
import {
  annotation,
  sequenceWithSources,
  workspace,
} from '../../../composition/persistence/review-workspaces/backup-restore.test-support';
import {
  createVideoWorkspaceStore,
  replaceRampWorkspaceStorage,
} from '../../../composition/persistence/review-workspaces/storage';
import { exportMediaHubBackupV6, type MediaHubBackupExportPlanV6 } from './export';
import { inspectMediaHubBackupV6 } from './inspect';
import { parseBackupRootEnvelope } from './shared-object-envelope';
import { decodeBackupMetadata } from './metadata-transport';
import { stageArchiveRootObjects } from './staging';
import { buildMediaHubBackupExportPlanFromLibraryV6 } from './inventory';
import { createMediaHubBackupExportOptions } from './options';
import { parsePortableMediaMetadata } from './root-codecs/media';
import { abortMediaHubBackupRestore, createMediaHubRestoreSession } from './restore-session';
import { restoreMediaHubBackupV6 } from './restore';
import { mediaLibraryRootPublisher } from './root-publication/media';

setupSetStorage();

const projectStores = ['video_workspaces', 'video_workspace_history', 'video_workspace_drafts'];
async function original(id: string, startedAt: number) {
  const { ref } = await writeBlobToAsset(new Blob([id.repeat(6)], { type: 'video/webm' }));
  const recordingGroup = {
    role: 'display' as const,
    groupId: 'group-' + id,
    order: 0,
    sourceLabel: null,
    startedAt,
  };
  const entry = {
    id,
    filename: id + '.webm',
    assetId: ref.assetId,
    mimeType: ref.mimeType,
    size: ref.size,
    createdAt: 1,
    lifecycle: createLibraryLifecycle('library', 1),
    recordingGroup,
  };
  const media = buildRecordingMediaEntry(entry);
  const journal = await createAssetPublicationJournal({
    assetRefs: [ref],
    domain: 'recording',
    payload: { id },
  });
  await publishReadyJournalWithRetry(journal, async () => {
    const tx = db.transaction(
      ['media_library', 'recordings', 'recording_telemetry', 'asset_owners', 'asset_refs'],
      'readwrite'
    );
    await putRecordingBackupRestore({
      entry,
      ref,
      ownerStore: tx.objectStore('asset_owners'),
      refStore: tx.objectStore('asset_refs'),
      recordingStore: tx.objectStore('recordings'),
      telemetryStore: tx.objectStore('recording_telemetry'),
    });
    await tx.objectStore('media_library').put(media);
    await tx.done;
  });
  return {
    ...workspace.source,
    id,
    duration: 12,
    assetId: ref.assetId,
    mediaId: media.id,
    hasAudio: true,
    recording: { id, role: recordingGroup.role, groupId: recordingGroup.groupId, startedAt },
  };
}

function selection(...mediaAssetIds: string[]) {
  return createMediaHubBackupExportOptions({
    scope: 'selected',
    selected: { mediaAssetIds, scenarioProjectIds: [], videoProjectIds: [] },
  });
}

async function archive(plan: MediaHubBackupExportPlanV6, reviewReader?: RampFormat) {
  const sink = createArchiveMemorySink();
  await exportMediaHubBackupV6({
    plan,
    sink: sink.sink,
    ...(reviewReader ? { reviewReader } : {}),
  });
  return sink.blob();
}

it('rejects a first sample mismatch across separately archived recording roots', async () => {
  const project = sequenceWithSources(0, await original('a', 0), await original('b', 3.125));
  const tx = db.transaction(projectStores, 'readwrite');
  await createVideoWorkspaceStore(tx).put(project);
  await tx.done;
  const plan = await buildMediaHubBackupExportPlanFromLibraryV6(selection(project.aggregateId));
  const source = plan.roots.find((item) => item.descriptor.rootId === 'recording:b')!;
  const payload = await source.load();
  const metadata = parsePortableMediaMetadata(payload.metadata, {
    allowLibraryRelationships: true,
  });
  // Both observations inside the separate original agree. Only the project still says 3.125.
  const group = { ...metadata.entry.recordingGroup!, startedAt: 0 };
  metadata.entry.recordingGroup = group;
  metadata.recording!.entry.recordingGroup = group;
  source.load = async () => ({ ...payload, metadata: JSON.parse(JSON.stringify(metadata)) });
  const file = await archive(plan);
  await expect(inspectMediaHubBackupV6(file)).rejects.toThrow('matching archive original');
  metadata.entry.recordingGroup = { ...group, startedAt: 3.125 };
  await expect(inspectMediaHubBackupV6(await archive(plan))).rejects.toThrow(
    'matching archive original'
  );
  metadata.recording!.entry.recordingGroup = metadata.entry.recordingGroup;
  const carrier = plan.roots.find((item) => item.descriptor.rootId === 'recording:a')!;
  const primary = await carrier.load();
  const entry = parsePortableMediaMetadata(primary.metadata, { allowLibraryRelationships: true });
  expect(entry.entry.recordingGroup?.startedAt).toBe(0);
  delete entry.recording!.entry.recordingGroup!.startedAt;
  carrier.load = async () => ({ ...primary, metadata: JSON.parse(JSON.stringify(entry)) });
  await expect(inspectMediaHubBackupV6(await archive(plan))).rejects.toThrow(
    'matching archive original'
  );
});

const speed = {
  version: 1,
  mode: 'speed',
  curve: 'smooth',
  sourceStart: 2,
  sourceEnd: 10,
  seconds: 2.45,
  inSeconds: 0.4,
  outSeconds: 0.8,
  windowStart: 0,
  windowEnd: 2.45,
} as const;

async function projects() {
  const a = await original('a', 0);
  const b = await original('b', 3.125);
  const legacy = sequenceWithSources(0, a, b);
  const control = { ...legacy, aggregateId: 'recording:quick-project:control' };
  const tx = db.transaction(projectStores, 'readwrite');
  await createVideoWorkspaceStore(tx).put(control);
  await tx.done;
  const sequence = replayReviewHistory(legacy.history, 2, legacy.source, legacy.baseline).sequence!;
  const row = sequence.tracks[0]!;
  const clip = { ...row.clips[0]!, sourceStart: 2, sourceEnd: 10, rate: 4, ramp: speed };
  const change = differenceOfSequence(sequence, {
    ...sequence,
    tracks: [{ ...row, clips: [clip] }],
  });
  legacy.history.push({ id: 'ramp', target: 'sequence', action: 'speed', at: 3, change });
  const montage = { ...legacy, formatVersion: 7 as const };
  const review: RampWorkspace = {
    ...legacy,
    aggregateId: 'recording:quick-project:review',
    formatVersion: 6,
    baseline: {
      edits: [],
      annotations: [],
      canvasComments: [],
      advancedContent: reviewAdvancedContentBaseline(legacy.advanced),
    },
    history: [
      {
        id: 'speed',
        at: 3,
        target: 'edit',
        before: null,
        after: {
          id: 'speed',
          kind: 'speed',
          start: 2,
          end: 10,
          requestedStart: 2,
          requestedEnd: 10,
          rate: 4,
          audio: 'speed',
          ramp: speed,
        },
      },
    ],
  };
  const draft = {
    aggregateId: review.aggregateId,
    revision: 7,
    annotation,
    before: null,
    updatedAt: 4,
  };
  const store = db.transaction(projectStores, 'readwrite');
  for (const entry of [review, montage]) await replaceRampWorkspaceStorage(store, entry);
  await store.objectStore('video_workspace_drafts').put(draft);
  await store.done;
  return { a, b, review, montage, draft, control };
}

async function selectedArchive(...ids: string[]) {
  const plan = await buildMediaHubBackupExportPlanFromLibraryV6(selection(...ids), {
    reader: readSpeedRamps,
  });
  return archive(plan, readSpeedRamps);
}

async function open(file: Blob, strategy: 'duplicate' | 'replace' | 'skip') {
  const { session } = await createMediaHubRestoreSession({
    file,
    strategy,
    reviewReader: readSpeedRamps,
  });
  return session.operationId;
}

function restore(
  file: Blob,
  operationId: string,
  signal?: AbortSignal,
  onProgress?: (progress: { rootsComplete: number }) => void
) {
  return restoreMediaHubBackupV6({
    file,
    operationId,
    reviewReader: readSpeedRamps,
    publishers: [mediaLibraryRootPublisher],
    ...(signal ? { signal } : {}),
    ...(onProgress ? { onProgress } : {}),
  });
}

it('exports selected ramp projects and restores full snapshots from the inspected ZIP', async () => {
  const { review, montage, draft } = await projects();
  const file = await selectedArchive(review.aggregateId, montage.aggregateId);
  const inspection = await inspectMediaHubBackupV6(file, readSpeedRamps);
  expect(inspection.rootKeys).toHaveLength(4);
  expect(inspection.linkedProjectKinds?.size).toBe(2);
  expect(inspection.manifest.layout).toBe('library-folders-v7');
  expect(inspection.manifest.sharedObjects?.length).toBeGreaterThan(0);
  await expect(
    buildMediaHubBackupExportPlanFromLibraryV6(selection(montage.aggregateId))
  ).rejects.toThrow();
  const restored = await restore(file, await open(file, 'duplicate'));
  expect(restored.status).toBe('completed');
  expect(restored.committedRoots).toHaveLength(4);
  const target = (id: string) => restored.rootIdMap['media:library-item:' + id]!;
  for (const project of [review, montage]) {
    const id = target(project.aggregateId);
    expect(id).not.toBe(project.aggregateId);
    const head = await db.get('video_workspaces', id);
    expect(head.formatVersion).toBe(project.formatVersion === 6 ? 9 : 10);
    const reopened = await readRampWorkspaceOpening(readSpeedRamps, id);
    expect(reopened.workspace).toMatchObject({
      formatVersion: project.formatVersion,
      cursor: 0,
      sourceMediaId: target('recording:a'),
    });
    expect(reopened.workspace.generation).not.toBe(project.generation);
    expect(reopened.workspace.sourceAssetId).not.toBe(project.sourceAssetId);
    if (project.formatVersion === 6) {
      expect(reopened.workspace.history).toEqual(project.history);
      expect(reopened.draft).toMatchObject({ aggregateId: id, annotation: draft.annotation });
    } else {
      const sources = retainedSequenceSources(reopened.workspace);
      expect(sources.map((s) => s.mediaId)).toEqual([target('recording:a'), target('recording:b')]);
      expect(sources.map((s) => s.recording?.startedAt)).toEqual([0, 3.125]);
      const { history, source, baseline } = reopened.workspace;
      expect(
        replayReviewHistory(history, history.length, source, baseline).sequence?.tracks[0]?.clips[0]
          ?.ramp
      ).toEqual(speed);
    }
  }
  vi.stubGlobal('chrome', { storage: { local: { get: async () => ({}) } } });
  const all = await buildMediaHubBackupExportPlanFromLibraryV6(
    createMediaHubBackupExportOptions({ scope: 'all' }),
    { reader: readSpeedRamps }
  );
  const full = await inspectMediaHubBackupV6(await archive(all, readSpeedRamps), readSpeedRamps);
  expect(full.linkedProjectKinds?.size).toBe(5);
  for (const id of [review.aggregateId, montage.aggregateId]) {
    expect(full.linkedProjectKinds?.get(id)).toBe('video-review');
    expect(full.linkedProjectKinds?.get(target(id))).toBe('video-review');
  }
});

it('rejects an incompatible mixed archive before the first publication', async () => {
  const { control, review, montage } = await projects();
  const controlFile = await archive(
    await buildMediaHubBackupExportPlanFromLibraryV6(selection(control.aggregateId))
  );
  expect((await inspectMediaHubBackupV6(controlFile)).linkedProjectKinds?.size).toBe(1);
  const file = await selectedArchive(control.aggregateId, review.aggregateId, montage.aggregateId);
  const inspected = await inspectMediaHubBackupV6(file, readSpeedRamps);
  expect(inspected.linkedProjectKinds?.size).toBe(3);
  const before = await db.getAll('asset_operations');
  await expect(createMediaHubRestoreSession({ file, strategy: 'duplicate' })).rejects.toThrow();
  const input = await openArchiveReader(file);
  const output = createArchiveMemorySink();
  const writer = createArchiveWriter(output.sink);
  let changed = 0;
  try {
    const descriptor = inspected.descriptors.find((item) => item.rootId === montage.aggregateId)!;
    const raw = await input.entry(descriptor.metadataPath)!.text(1024 * 1024);
    const parsed = parseBackupRootEnvelope(JSON.parse(raw), inspected.manifest);
    const { envelope } = await decodeBackupMetadata(
      input,
      parsed.envelope,
      undefined,
      readSpeedRamps
    );
    const onBytesRead = vi.fn();
    await expect(stageArchiveRootObjects({ reader: input, envelope, onBytesRead })).rejects.toThrow(
      'Portable video review'
    );
    expect(onBytesRead).not.toHaveBeenCalled();
    for (const entry of input.entries()) {
      // These small fixtures contain only JSON and ASCII original bytes.
      const text = await input.entry(entry.path)!.text(1024 * 1024);
      const invalid = text.replace('"formatVersion":7', '"formatVersion":8');
      if (text !== invalid) changed++;
      await writer.addText(entry.path, invalid);
    }
    await writer.close();
  } finally {
    await input.close();
  }
  expect(changed).toBe(1);
  await expect(open(output.blob(), 'duplicate')).rejects.toMatchObject({
    phase: 'read',
    reason: 'metadata-invalid',
  });
  expect(await db.getAll('asset_operations')).toEqual(before);
});

it('resumes only the incomplete ramp root and refuses a different archive', async () => {
  const { review, control } = await projects();
  const file = await selectedArchive(review.aggregateId);
  const op = await open(file, 'duplicate');
  const stop = new AbortController();
  await expect(
    restore(file, op, stop.signal, (progress) => {
      if (progress.rootsComplete === 1) stop.abort();
    })
  ).rejects.toMatchObject({ name: 'AbortError' });
  const first = await readArchiveRestoreSession(op);
  expect(first?.status).toBe('pending');
  expect(first?.committedRoots).toEqual(['media:library-item:recording:a']);
  const rows = await db.getAll('recordings');
  await expect(restore(await selectedArchive(control.aggregateId), op)).rejects.toThrow(
    'does not match'
  );
  expect(await readArchiveRestoreSession(op)).toEqual(first);
  const session = await restore(file, op);
  expect(session.status).toBe('completed');
  expect(session.committedRoots).toHaveLength(2);
  expect(session.rootIdMap).toMatchObject(first!.rootIdMap);
  expect(await db.getAll('recordings')).toEqual(rows);
  await expect(restore(file, op)).rejects.toThrow('unavailable');
  expect(await db.getAll('recordings')).toEqual(rows);
});

it('replaces a ramp project atomically and fences old writers after recreation', async () => {
  const { review, draft } = await projects();
  const id = review.aggregateId;
  const file = await selectedArchive(id);
  const previous = await readRampWorkspaceOpening(readSpeedRamps, id);
  const original = await db.get('recordings', 'a');
  const result = await restore(file, await open(file, 'replace'));
  expect(result.rootIdMap['media:library-item:' + id]).toBe(id);
  const replaced = await readRampWorkspaceOpening(readSpeedRamps, id);
  expect(replaced.workspace.generation).not.toBe(previous.workspace.generation);
  expect(replaced.workspace.revision).toBeGreaterThan(previous.workspace.revision);
  expect(replaced.draft?.revision).toBeGreaterThan(draft.revision);
  await expect(
    saveRampWorkspaceSnapshot(previous, { workspace: review, draft })
  ).rejects.toMatchObject({ code: 'conflict' });
  await deleteVideoWorkspaceProject(id, replaced.workspace.revision, {
    reader: readSpeedRamps,
    expectedGeneration: replaced.workspace.generation,
  });
  expect(await db.get('video_workspaces', id)).toBeUndefined();
  await restore(file, await open(file, 'replace'));
  const current = await readRampWorkspaceOpening(readSpeedRamps, id);
  expect(current.workspace.revision).toBeGreaterThan(replaced.workspace.revision);
  expect(current.workspace.generation).not.toBe(replaced.workspace.generation);
  await expect(
    saveRampWorkspaceSnapshot(replaced, {
      workspace: { ...replaced.workspace, formatVersion: 6 },
      draft: replaced.draft,
    })
  ).rejects.toMatchObject({ code: 'conflict' });
  expect(await readRampWorkspaceOpening(readSpeedRamps, id)).toEqual(current);
  expect(await db.get('recordings', 'a')).toEqual(original);
});

it('duplicates a ramp sequence through committed identities and skips only a usable root', async () => {
  const { montage } = await projects();
  const id = montage.aggregateId;
  const file = await selectedArchive(id);
  const complete = await readRampWorkspaceOpening(readSpeedRamps, id);
  const history = () => db.getAllFromIndex('video_workspace_history', 'aggregateId', id);
  const rows = await history();
  const row = await db.get('video_workspace_history', [id, 1]);
  await db.delete('video_workspace_history', [id, 1]);
  const before = await db.get('video_workspaces', id);
  for (const strategy of ['skip', 'replace'] as const) {
    const op = await open(file, strategy);
    await expect(restore(file, op)).rejects.toThrow();
    const raw = await db.get('asset_operations', op);
    expect({ status: raw.status, root: raw.currentRoot, committed: raw.committedRoots }).toEqual({
      status: 'aborted',
      root: null,
      committed: ['media:library-item:recording:a', 'media:library-item:recording:b'],
    });
    expect((await readArchiveRestoreSession(op))?.committedRoots).toEqual(raw.committedRoots);
    await expect(restore(file, op)).rejects.toThrow('unavailable');
    expect(await db.get('video_workspaces', id)).toEqual(before);
    expect(await db.get('video_workspace_history', [id, 1])).toBeUndefined();
    expect(
      (await history()).map((r) => r.ordinal),
      strategy
    ).toEqual(rows.map((r) => r.ordinal).filter((o) => o !== 1));
  }
  await db.put('video_workspace_history', row);
  // Re-inserting an individual row cannot restore the invalidated header summaries.
  await expect(readRampWorkspaceOpening(readSpeedRamps, id)).rejects.toMatchObject({
    code: 'invalid',
  });
  const repair = db.transaction(projectStores, 'readwrite');
  await replaceRampWorkspaceStorage(repair, montage);
  await repair.done;
  expect(await history()).toEqual(rows);
  expect(await readRampWorkspaceOpening(readSpeedRamps, id)).toEqual(complete);
  const repaired = await db.get('video_workspaces', id);
  const restored = await restore(file, await open(file, 'skip'));
  expect(restored.skippedRoots).toHaveLength(3);
  expect(await db.get('video_workspaces', id)).toEqual(repaired);
  const duplicate = await restore(file, await open(file, 'duplicate'));
  const target = (old: string) => duplicate.rootIdMap['media:library-item:' + old]!;
  const reopened = await readRampWorkspaceOpening(readSpeedRamps, target(id));
  expect(reopened.workspace.generation).not.toBe(before.generation);
  expect(retainedSequenceSources(reopened.workspace).map((s) => s.mediaId)).toEqual([
    target('recording:a'),
    target('recording:b'),
  ]);
  expect(await db.get('video_workspaces', id)).toEqual(repaired);
});

it('rejects incompatible capture and retries the original ramp publication without loss', async () => {
  const { review } = await projects();
  const file = await selectedArchive(review.aggregateId);
  const op = await open(file, 'duplicate');
  const before = await db.getAll('video_workspaces');
  await db.put('sync_capture', {
    version: 1,
    kind: 'profile',
    key: 'profile',
    enabled: true,
    createdAt: 1,
    spaceId: 'space',
    connectionGeneration: 1,
    checkpointIntervalMs: 0,
  });
  await expect(open(file, 'replace')).rejects.toThrow('compatible sync');
  await expect(restore(file, op)).rejects.toThrow('compatible sync');
  expect((await readArchiveRestoreSession(op))?.committedRoots).toEqual([]);
  expect(await db.getAll('video_workspaces')).toEqual(before);
  expect(await db.count('recordings')).toBe(2);
  await db.delete('sync_capture', 'profile');
  const accepted = await restore(file, op);
  expect(accepted.committedRoots).toHaveLength(2);
  expect(await db.count('recordings')).toBe(3);
  expect(await db.count('video_workspaces')).toBe(before.length + 1);
});

function failSessionWrite(op: string, match: (session: Record<string, unknown>) => boolean) {
  const put = IDBObjectStore.prototype.put;
  const abort = vi.fn((tx: IDBTransaction) => tx.abort());
  const fault = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value: unknown,
    key?: IDBValidKey
  ) {
    const request = key === undefined ? put.call(this, value) : put.call(this, value, key);
    if (
      this.name === 'asset_operations' &&
      isRecord(value) &&
      value['operationId'] === op &&
      match(value)
    )
      request.addEventListener('success', () => abort(this.transaction), { once: true });
    return request;
  });
  return (attempts: number) => {
    fault.mockRestore();
    expect(abort).toHaveBeenCalledTimes(attempts);
  };
}

it('rolls back a failed terminal status change and keeps the published originals', async () => {
  const { review } = await projects();
  const file = await selectedArchive(review.aggregateId);
  const op = await open(file, 'duplicate');
  const controller = new AbortController();
  await expect(
    restore(file, op, controller.signal, (progress) => {
      if (progress.rootsComplete === 1) controller.abort();
    })
  ).rejects.toMatchObject({ name: 'AbortError' });
  const committed = await db.getAll('recordings');
  expect(committed).toHaveLength(3);
  const before = await beginArchiveRestoreRoot(op, 'media:library-item:' + review.aggregateId);
  const assertAborted = failSessionWrite(op, (session) => session['status'] === 'aborted');
  await expect(abortMediaHubBackupRestore(op)).rejects.toThrow();
  assertAborted(1);
  expect(await readArchiveRestoreSession(op)).toEqual(before);
  await abortMediaHubBackupRestore(op);
  const ended = await readArchiveRestoreSession(op);
  expect(ended).toMatchObject({
    status: 'aborted',
    currentRoot: null,
    committedRoots: before.committedRoots,
    rootIdMap: before.rootIdMap,
  });
  await expect(restore(file, op)).rejects.toThrow('unavailable');
  expect(await db.getAll('recordings')).toEqual(committed);
});

it('refuses a legacy replacement of a ramp project without altering the project', async () => {
  const { control, montage } = await projects();
  const id = control.aggregateId;
  const file = await archive(await buildMediaHubBackupExportPlanFromLibraryV6(selection(id)));
  const tx = db.transaction(projectStores, 'readwrite');
  await replaceRampWorkspaceStorage(tx, { ...montage, aggregateId: id });
  await tx.done;
  const before = await readRampWorkspaceOpening(readSpeedRamps, id);
  const { session } = await createMediaHubRestoreSession({ file, strategy: 'replace' });
  await expect(
    restoreMediaHubBackupV6({
      file,
      operationId: session.operationId,
      publishers: [mediaLibraryRootPublisher],
    })
  ).rejects.toThrow('unrelated project');
  expect(await readRampWorkspaceOpening(readSpeedRamps, id)).toEqual(before);
  expect(await readArchiveRestoreSession(session.operationId)).toMatchObject({
    status: 'aborted',
    currentRoot: null,
    committedRoots: ['media:library-item:recording:a', 'media:library-item:recording:b'],
  });
});

it('keeps a ramp replacement atomic when its publication checkpoint fails', async () => {
  const { review } = await projects();
  const id = review.aggregateId;
  const asset = new Blob(['private background'], { type: 'image/png' });
  await saveProjectAsset('bg', asset, asset.type, 'bg.png', 1, { publishToLibrary: false });
  const advanced = {
    ...review.advanced,
    background: {
      enabled: true,
      type: 'image',
      imageFit: 'cover',
      assetId: 'project-asset:bg',
      layout: { padding: 8, cornerRadius: 12 },
    } as const,
  };
  const tx = db.transaction(projectStores, 'readwrite');
  await replaceRampWorkspaceStorage(tx, {
    ...review,
    advanced,
    baseline: {
      ...review.baseline!,
      advancedContent: reviewAdvancedContentBaseline(advanced),
    },
  });
  await tx.done;
  const file = await selectedArchive(id);
  const op = await open(file, 'replace');
  const before = await readRampWorkspaceOpening(readSpeedRamps, id);
  const assets = await db.getAll('project_assets');
  const assertAborted = failSessionWrite(
    op,
    (session) =>
      Array.isArray(session['committedRoots']) &&
      session['committedRoots'].includes('media:library-item:' + id)
  );
  await expect(restore(file, op)).rejects.toThrow();
  // The publication owner retries the entire transaction on a transient failure.
  assertAborted(3);
  expect(await readRampWorkspaceOpening(readSpeedRamps, id)).toEqual(before);
  expect(await db.getAll('project_assets')).toEqual(assets);
  expect((await getProjectAsset('bg')).status).toBe('ready');
  expect(await readArchiveRestoreSession(op)).toMatchObject({
    status: 'aborted',
    currentRoot: null,
    committedRoots: ['media:library-item:recording:a'],
  });
  const result = await restore(file, await open(file, 'replace'));
  expect(result.status).toBe('completed');
  const restored = await readRampWorkspaceOpening(readSpeedRamps, id);
  expect(restored.workspace.generation).not.toBe(before.workspace.generation);
  const refs = [...collectReviewAssetReferences(restored.workspace)];
  expect(refs).toHaveLength(1);
  const target = refs[0]!.slice('project-asset:'.length);
  expect(target).not.toBe('bg');
  const current = await getProjectAsset(target);
  expect(current.status).toBe('ready');
  if (current.status === 'ready') expect(await current.entry.file.text()).toBe(await asset.text());
  expect((await getProjectAsset('bg')).status).toBe('not-found');
});
