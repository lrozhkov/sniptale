import { SpeedRamp } from '../../../features/video/review/speed-ramp';
import { readSpeedRamps } from '../../../features/video/review/speed-ramp-storage';
import { planSequenceEdit } from '../../../features/video/review/montage/history';
import '../infrastructure/indexed-db/fake-indexed-db.test-support';
import { deleteDB, openDB, type IDBPDatabase } from 'idb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type {
  RenderPreparation,
  RenderReceipt,
} from '@sniptale/runtime-contracts/video/render-jobs';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import * as events from '../../../features/media-hub/events';
import { createRecordingMediaId } from '../../../features/media-hub/media-id';
import { saveRecordingsBatchSafely } from '../../../workflows/media-hub/store';
import * as assets from '../assets';
import * as residency from '../assets/opfs-residency';
import { createHarness } from '../assets/opfs-store.test-support';
import {
  ASSET_OWNERS_STORE,
  ASSET_REFS_STORE,
  DB_VERSION,
  MEDIA_LIBRARY_STORE,
  STATE_MANAGER_STORE,
  STORE_NAME,
  VIDEO_REVIEW_IDENTITIES_STORE,
  VIDEO_WORKSPACES_STORE,
} from '../infrastructure/indexed-db/core.stores';
import { browserStorage } from '../infrastructure/browser-storage';
import { withIndexedRowProjections } from '../infrastructure/indexed-db/indexed-row-projections';
import { handleDatabaseUpgrade } from '../infrastructure/indexed-db/upgrade/core';
import { moveStoredItemsToTrash, restoreStoredItemsFromTrash } from '../library-lifecycle/trash';
import { deleteMediaAssetWithProjectCascade } from '../media-library/delete-cascade';
import { renameVideoWorkspaceProject } from '../review-workspaces/project-commands';
import {
  readVideoWorkspace,
  readVideoWorkspaceOpening,
  saveVideoWorkspaceSnapshot,
} from '../review-workspaces/store';
import * as capture from '../sync-capture/capture';
import { recoverRecordingAssetPublications } from './asset-publication';
import { getRecording } from './index';
import {
  beginDesktopConsent,
  hasDesktopConsent,
  invalidateDesktopConsent,
  checkDesktopSource,
  claimDesktopJob,
  dispatchPublishedCommand,
  publishDesktopResult,
  readDesktopJob,
  revokeDesktopJob,
  updateDesktopJob,
  type DesktopJob,
} from './render-publication';

let db: IDBPDatabase;
vi.mock('../infrastructure/indexed-db/core', async (original) => ({
  ...(await original<typeof import('../infrastructure/indexed-db/core')>()),
  initDB: async () => db,
}));

const sourceId = 'imported-mp4';
const mediaId = createRecordingMediaId(sourceId);
const aggregateId = 'recording:quick-project:desktop';
const mimeType = 'video/mp4';
const original = new Blob(['source bytes'], { type: mimeType });
const result = new Blob(['result bytes'], { type: mimeType });
const dimensions = { width: 160, height: 90 };
const geometry = { ...dimensions, durationUs: 12_000_000 };
const signal = new AbortController().signal;
const changed = vi.fn();

async function open(name: string) {
  db = withIndexedRowProjections(
    await openDB(name, DB_VERSION, { upgrade: handleDatabaseUpgrade })
  );
}

async function reopen(server = false) {
  const name = db.name;
  db.close();
  await open(name);
  const job = await readDesktopJob(server);
  if (!job) throw new Error('Pending job missing after restart.');
  return job;
}

beforeEach(async () => {
  const harness = createHarness();
  const locks = navigator.locks;
  const namespace = crypto.randomUUID();
  vi.stubGlobal('navigator', {
    storage: {
      getDirectory: harness.options.getOriginRoot,
      estimate: async () => ({ quota: 1024 ** 3, usage: 0 }),
    },
    locks: {
      request: <T>(name: string, opts: LockOptions, action: LockGrantedCallback<T>) =>
        locks.request(namespace + name, opts, action),
    },
  });
  vi.spyOn(events, 'publishMediaHubLibraryChanged').mockImplementation(changed);
  await open(namespace);
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  const name = db.name;
  db.close();
  await deleteDB(name);
});

async function saveVideo(id: string) {
  await saveRecordingsBatchSafely([
    {
      id,
      blob: original,
      filename: 'original.mp4',
      mediaMetadata: { kind: 'video', duration: 12, ...dimensions },
    },
  ]);
  const saved = await getRecording(id);
  if (!saved) throw new Error('Missing fixture recording.');
  return saved;
}

async function request() {
  const { assetId } = await saveVideo(sourceId);
  const source = {
    ...dimensions,
    duration: 12,
    mimeType: 'video/mp4; codecs="avc1"',
    size: original.size,
  };
  const opening = await readVideoWorkspaceOpening({
    aggregateId,
    sourceMediaId: mediaId,
    expectedSourceAssetId: assetId,
    source,
    sequenceSource: { ...source, mediaId, assetId, id: 'local-video', hasAudio: true },
  });
  const base = opening.snapshot.workspace;
  const before = base.baseline!.advancedContent;
  const after = {
    ...before,
    background: {
      enabled: true,
      type: 'solid',
      color: '#203040ff',
      layout: { padding: 0, cornerRadius: 0 },
    },
  };
  const { workspace } = await saveVideoWorkspaceSnapshot({
    aggregateId,
    expectedRevision: base.revision,
    expectedSourceAssetId: assetId,
    expectedDraftRevision: null,
    original: opening.original,
    draft: null,
    workspace: {
      ...base,
      history: [{ target: 'advancedContent', id: 'background', at: 1, before, after }],
      cursor: 1,
    },
  });
  const prepare: RenderPreparation = {
    op: 'prepare',
    key: crypto.randomUUID(),
    snapshot: {
      generation: workspace.generation!,
      revision: workspace.revision,
      recipeVersion: 1,
      features: ['background'],
      engine: 'sniptale-1',
      recipe: { bytes: 42, sha256: 'a'.repeat(64) },
      resources: [{ bytes: original.size, sha256: await residency.hashResidencyBlob(original) }],
    },
    plan: {
      ...geometry,
      profileId: 'avc-mf',
      fps: { numerator: 30, denominator: 1 },
      videoMode: 'render',
      audioMode: 'process',
      preset: 'balanced',
      presetVersion: 1,
    },
  };
  changed.mockClear();
  return {
    owner: 'installation-profile',
    consentGeneration: crypto.randomUUID(),
    prepare,
    aggregateId,
    mediaId,
    sourceAssetId: assetId,
    outputId: crypto.randomUUID(),
  };
}

async function ready() {
  const pending = await claimDesktopJob(await request(), signal);
  const receipt: RenderReceipt = {
    ...geometry,
    sha256: await residency.hashResidencyBlob(result),
    bytes: result.size,
    video: 'avc',
    audio: 'aac',
    container: 'mp4',
    audioReencoded: true,
    videoReencoded: true,
  };
  return updateDesktopJob(
    pending,
    {
      stage: 'ready',
      jobId: crypto.randomUUID(),
      sequence: 3,
      progress: 1000,
      expiresAt: Date.now() + 60_000,
      receipt,
    },
    signal
  );
}

async function publish(job: DesktopJob, active = signal) {
  return publishDesktopResult(
    job,
    await assets.writeBlobToAsset(result),
    active,
    saveRecordingsBatchSafely
  );
}

async function restore(id: string) {
  const targets = [{ kind: 'media', id }] as const;
  await moveStoredItemsToTrash(targets, Date.now());
  await restoreStoredItemsFromTrash(targets, Date.now());
}

function pauseHash() {
  const hash = residency.hashResidencyBlob;
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  vi.spyOn(residency, 'hashResidencyBlob').mockImplementationOnce(async (...args) => {
    const digest = await hash(...args);
    entered.resolve();
    await resume.promise;
    return digest;
  });
  return { entered: entered.promise, resume: resume.resolve };
}

it('claims one immutable render across two writers', async () => {
  const input = await request();
  const alternate = { ...input, outputId: crypto.randomUUID() };
  const writers = await Promise.allSettled([
    claimDesktopJob(input, signal),
    claimDesktopJob(alternate, signal),
  ]);
  expect(writers.filter((writer) => writer.status === 'fulfilled')).toHaveLength(1);
  const job = await readDesktopJob();
  expect(job).toMatchObject({ stage: 'preparing', progress: 0, sequence: -1 });
  const winner = job?.outputId === input.outputId ? input : alternate;
  expect(await claimDesktopJob(winner, signal)).toEqual(job);
  await expect(claimDesktopJob({ ...winner, owner: 'different' }, signal)).rejects.toThrow();
  const next = await updateDesktopJob(job!, { jobId: crypto.randomUUID() }, signal);
  await expect(revokeDesktopJob(job!)).rejects.toThrow();
  await expect(updateDesktopJob(job!, { stage: 'cancelled' }, signal)).rejects.toThrow();
  await expect(updateDesktopJob(next, { stage: 'published' }, signal)).rejects.toThrow();
  expect(await readDesktopJob()).toEqual(next);
});

it('requires a separate local consent generation after a restart', async () => {
  const values: Record<string, unknown> = {};
  vi.spyOn(browserStorage.local, 'set').mockImplementation(async (items) => {
    Object.assign(values, items);
  });
  vi.spyOn(browserStorage.local, 'get').mockImplementation(async () => ({ ...values }));
  vi.spyOn(browserStorage.local, 'remove').mockImplementation(async (key) => {
    if (typeof key === 'string') delete values[key];
  });
  const input = await request();
  const consentGeneration = await beginDesktopConsent(signal);
  const job = await claimDesktopJob({ ...input, consentGeneration }, signal);
  expect(await hasDesktopConsent(await reopen())).toBe(true);
  await invalidateDesktopConsent();
  expect(await hasDesktopConsent(await reopen())).toBe(false);
  expect(await beginDesktopConsent(signal)).not.toBe(consentGeneration);
  expect(await hasDesktopConsent(job)).toBe(false);
});

it('finishes the accepted desktop render when the editor has since saved a speed profile', async () => {
  const job = await ready();
  const current = await readVideoWorkspace(aggregateId);
  const workspace = current!.workspace;
  const sequence = workspace.baseline!.sequence!;
  const motion = SpeedRamp.create(
    { sourceStart: 2, sourceEnd: 10, inSeconds: 0.4, outSeconds: 0.8, curve: 'smooth' },
    { mode: 'speed', rate: 4 }
  );
  const edit = planSequenceEdit(
    sequence,
    {
      kind: 'speed',
      trackIds: [sequence.tracks[0]!.id],
      range: { start: 2, end: 10 },
      rate: 4,
      ramp: motion.store(),
      spacing: 'ripple',
      audio: 'speed',
    },
    () => crypto.randomUUID(),
    undefined,
    undefined,
    undefined,
    readSpeedRamps
  );
  if (!edit) throw new Error('Missing speed edit');
  const saved = await saveVideoWorkspaceSnapshot({
    aggregateId,
    expectedRevision: workspace.revision,
    expectedSourceAssetId: job.sourceAssetId,
    expectedDraftRevision: null,
    draft: null,
    workspace: {
      ...workspace,
      formatVersion: 7,
      history: [
        ...workspace.history,
        { target: 'sequence', action: 'speed', id: 'motion', at: 2, change: edit.change },
      ],
      cursor: workspace.cursor + 1,
    },
  });
  await expect(checkDesktopSource(job, signal)).rejects.toThrow('stale');
  await publish(job);
  expect(await reopen()).toMatchObject({
    stage: 'published',
    outputId: job.outputId,
    prepare: job.prepare,
  });
  expect((await readVideoWorkspace(aggregateId))?.workspace).toEqual(saved.workspace);
});

it('publishes the accepted revision once after a newer project edit', async () => {
  const job = await ready();
  const paused = pauseHash();
  const pending = publish(job);
  await Promise.race([paused.entered, pending]);
  try {
    await renameVideoWorkspaceProject(aggregateId, job.prepare.snapshot.revision, 'Changed');
    await expect(checkDesktopSource(job, signal)).rejects.toThrow('stale');
  } finally {
    paused.resume();
  }
  await pending;
  const saved = await reopen();
  expect(saved).toMatchObject({ stage: 'published', outputId: job.outputId, prepare: job.prepare });
  expect((await getRecording(saved.outputId))?.assetId).toBe(saved.outputAssetId);
  expect((await getRecording(sourceId))?.assetId).toBe(job.sourceAssetId);
  const current = await readVideoWorkspace(aggregateId);
  expect(current?.workspace.revision).toBeGreaterThan(job.prepare.snapshot.revision);
  expect(current?.workspace.project?.name).toBe('Changed');
  await expect(publish(job)).rejects.toThrow();
  expect(await assets.listAssetObjectIds()).toHaveLength(2);
  expect(changed).toHaveBeenCalledExactlyOnceWith('create', [createRecordingMediaId(job.outputId)]);
});

it.each(['delete', 'restore', 'replace', 'generation', 'project restore', 'withdraw'])(
  'does not publish after source deletion, restore or replacement (%s)',
  async (change) => {
    const job = await ready();
    const paused = pauseHash();
    const pending = publish(job);
    await Promise.race([paused.entered, pending]);
    try {
      if (change === 'delete') await db.delete(STORE_NAME, sourceId);
      if (change === 'restore') {
        await restore(mediaId);
        expect((await readVideoWorkspace(aggregateId))?.workspace).toMatchObject({
          generation: job.prepare.snapshot.generation,
          revision: job.prepare.snapshot.revision,
          sourceAssetId: job.sourceAssetId,
        });
      }
      if (change === 'replace') {
        const recording: unknown = await db.get(STORE_NAME, sourceId);
        if (!isRecord(recording)) throw new Error('Missing original.');
        await db.put(STORE_NAME, { ...recording, assetId: crypto.randomUUID() });
      }
      if (change === 'generation') {
        const head: unknown = await db.get(VIDEO_WORKSPACES_STORE, aggregateId);
        if (!isRecord(head)) throw new Error('Missing project.');
        await db.put(VIDEO_WORKSPACES_STORE, { ...head, generation: crypto.randomUUID() });
      }
      if (change === 'project restore') {
        const project = { kind: 'quick-edit-project', id: aggregateId } as const;
        await moveStoredItemsToTrash(
          [{ ...project, expectedRevision: job.prepare.snapshot.revision }],
          Date.now()
        );
        const head = await db.get(VIDEO_WORKSPACES_STORE, aggregateId);
        if (!isRecord(head) || typeof head['revision'] !== 'number')
          throw new Error('Missing project.');
        await restoreStoredItemsFromTrash(
          [{ ...project, expectedRevision: head['revision'] }],
          Date.now()
        );
        const restored = await readVideoWorkspace(aggregateId);
        expect(restored?.workspace.generation).toBe(job.prepare.snapshot.generation);
        expect(restored?.workspace.project?.lifecycle.trashedAt).toBeUndefined();
      }
      if (change === 'withdraw') await revokeDesktopJob();
    } finally {
      paused.resume();
    }
    await expect(pending).rejects.toThrow();
    await expect(checkDesktopSource(job, signal)).rejects.toThrow();
    expect(await db.get(STORE_NAME, job.outputId)).toBeUndefined();
    expect(await assets.listAssetObjectIds()).toEqual([job.sourceAssetId]);
    expect(await readDesktopJob()).toEqual(change === 'withdraw' ? null : job);
    expect(changed).not.toHaveBeenCalled();
  }
);

it.each([
  ['missing generation', { generation: '' }, 'Invalid Quick Edit lifetime.'],
  [
    'retired revision',
    { generation: crypto.randomUUID(), retiredRevision: 1 },
    'Invalid Quick Edit retired revision.',
  ],
] as const)('rejects a corrupt project restore marker (%s)', async (_kind, data, message) => {
  const job = await ready();
  await db.put(VIDEO_REVIEW_IDENTITIES_STORE, {
    key: JSON.stringify(['restored-project', aggregateId]),
    ...data,
  });
  await expect(checkDesktopSource(job, signal)).rejects.toThrow(message);
  await expect(publish(job)).rejects.toThrow(message);
  expect(await db.get(STORE_NAME, job.outputId)).toBeUndefined();
  expect(await assets.listAssetObjectIds()).toEqual([job.sourceAssetId]);
  expect(await readDesktopJob()).toEqual(job);
  expect(changed).not.toHaveBeenCalled();
});

it('never overwrites a recreated output identity', async () => {
  const job = await ready();
  const other = await saveVideo(job.outputId);
  await expect(publish(job)).rejects.toThrow();
  expect((await getRecording(job.outputId))?.assetId).toBe(other.assetId);
  expect(await readDesktopJob()).toEqual(job);
  expect(await assets.listAssetObjectIds()).toEqual(expect.arrayContaining([other.assetId]));
});

it('replays publication only for the committed operation', async () => {
  const job = await ready();
  const writers = await Promise.allSettled([publish(job), publish(job)]);
  expect(writers.filter((writer) => writer.status === 'fulfilled')).toHaveLength(1);
  const saved = await reopen();
  expect(saved).toMatchObject({ stage: 'published', outputId: job.outputId });
  expect((await getRecording(saved.outputId))?.assetId).toBe(saved.outputAssetId);
  expect(await assets.listAssetObjectIds()).toHaveLength(2);
  expect(changed).toHaveBeenCalledExactlyOnceWith('create', [createRecordingMediaId(job.outputId)]);
  const send = vi.fn(async () => true);
  await expect(
    dispatchPublishedCommand({ ...saved, owner: 'foreign' }, signal, send)
  ).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
  await dispatchPublishedCommand(saved, signal, send);
  const confirmed = await updateDesktopJob(saved, { stage: 'acknowledged' }, signal);
  await expect(dispatchPublishedCommand(saved, signal, send)).rejects.toThrow();
  expect(send).toHaveBeenCalledOnce();
  await dispatchPublishedCommand(await reopen(), signal, send);
  await revokeDesktopJob(confirmed);
  expect(send).toHaveBeenCalledTimes(2);
  expect(await readDesktopJob()).toBeNull();
  expect(await getRecording(saved.outputId)).toBeDefined();
});

it('never creates a replayable ready journal for a staged Desktop result', async () => {
  const job = await ready();
  const journal = vi.spyOn(assets, 'createAssetPublicationJournal');
  const controller = new AbortController();
  vi.spyOn(capture, 'captureMediaInTransaction').mockImplementationOnce(async () => {
    controller.abort();
    return null;
  });
  await expect(publish(job, controller.signal)).rejects.toThrow();
  expect(await readDesktopJob()).toEqual(job);
  expect(await assets.listReadyJournals()).toEqual([]);
  expect(await assets.listWritingAssetIds()).toEqual([]);
  await recoverRecordingAssetPublications();
  expect(await db.get(STORE_NAME, job.outputId)).toBeUndefined();
  await publish(job);
  expect(journal).not.toHaveBeenCalled();
  expect(await assets.listWritingAssetIds()).toEqual([]);
});

it('retries a refused write without acknowledging', async () => {
  const job = await ready();
  vi.spyOn(capture, 'captureMediaInTransaction').mockRejectedValueOnce(
    new DOMException('Full', 'QuotaExceededError')
  );
  const staged = await assets.writeBlobToAsset(result);
  await expect(
    publishDesktopResult(job, staged, signal, saveRecordingsBatchSafely)
  ).rejects.toThrow();
  expect(await readDesktopJob()).toEqual(job);
  expect(await db.get(ASSET_REFS_STORE, staged.ref.assetId)).toBeUndefined();
  expect(await db.get(ASSET_OWNERS_STORE, ['recording', job.outputId, 'body'])).toBeUndefined();
  expect(await db.get(MEDIA_LIBRARY_STORE, createRecordingMediaId(job.outputId))).toBeUndefined();
  expect(await db.get(STORE_NAME, job.outputId)).toBeUndefined();
  expect(changed).not.toHaveBeenCalled();
  expect(await assets.listAssetObjectIds()).toEqual([job.sourceAssetId]);
  const send = vi.fn(async () => true);
  await expect(dispatchPublishedCommand(job, signal, send)).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
  const saved = await publish(await reopen());
  expect((await getRecording(job.outputId))?.assetId).toBe(saved.outputAssetId);
  await dispatchPublishedCommand(saved, signal, send);
  expect(send).toHaveBeenCalledOnce();
});

it('reopens after the recording commit without a second publication', async () => {
  const job = await ready();
  const staged = await assets.writeBlobToAsset(result);
  changed.mockImplementationOnce(() => {
    throw new Error('Notification lost');
  });
  await expect(
    publishDesktopResult(job, staged, signal, saveRecordingsBatchSafely)
  ).rejects.toThrow('Notification lost');
  const saved = await reopen();
  expect(saved.outputAssetId).toBe(staged.ref.assetId);
  expect(await (await getRecording(saved.outputId))?.file.text()).toBe(await result.text());
  await expect(publish(job)).rejects.toThrow();
  const send = vi.fn(async () => true).mockRejectedValueOnce(new Error('Lost acknowledgement'));
  await expect(dispatchPublishedCommand(saved, signal, send)).rejects.toThrow(
    'Lost acknowledgement'
  );
  await dispatchPublishedCommand(await reopen(), signal, send);
  expect(send).toHaveBeenCalledTimes(2);
  expect(changed).toHaveBeenCalledOnce();
  expect(await db.count(STORE_NAME)).toBe(2);
});

it('does not restore a published result after deletion', async () => {
  const job = await ready();
  const published = await publish(job);
  await deleteMediaAssetWithProjectCascade(createRecordingMediaId(job.outputId), []);
  const stale = await reopen();
  expect(stale).toEqual(published);
  await expect(publish(job)).rejects.toThrow();
  expect(await db.get(STORE_NAME, job.outputId)).toBeUndefined();
  const send = vi.fn(async () => true);
  await expect(dispatchPublishedCommand(stale, signal, send)).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
  await saveVideo(job.outputId);
  await expect(dispatchPublishedCommand(stale, signal, send)).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
});

it.each(['ack', 'release'])(
  'deletion or replacement after commit blocks ACK and RELEASE after reopening (%s)',
  async (operation) => {
    const saved = await publish(await ready());
    if (operation === 'release') {
      await dispatchPublishedCommand(saved, signal, async () => true);
      await updateDesktopJob(saved, { stage: 'acknowledged' }, signal);
    }
    const job = await reopen();
    const send = vi.fn(async () => true);
    const paused = pauseHash();
    const pending = dispatchPublishedCommand(job, signal, send);
    await Promise.race([paused.entered, pending]);
    try {
      const id = createRecordingMediaId(job.outputId);
      if (operation === 'ack') await restore(id);
      else await deleteMediaAssetWithProjectCascade(id, []);
    } finally {
      paused.resume();
    }
    await expect(pending).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
    expect(await readDesktopJob()).toEqual(job);
  }
);

it.each(['missing', 'changed', 'revoked'])(
  'refuses a published command after restart when the result is %s',
  async (reason) => {
    const saved = await publish(await ready());
    const job = await reopen();
    if (reason === 'missing') await assets.deleteAssetObject(saved.outputAssetId!);
    if (reason === 'changed') {
      const root = await navigator.storage.getDirectory();
      const directory = await (
        await root.getDirectoryHandle('sniptale-assets')
      ).getDirectoryHandle('objects');
      const writer = await (await directory.getFileHandle(saved.outputAssetId!)).createWritable();
      await writer.write(original);
      await writer.close();
    }
    if (reason === 'revoked') await revokeDesktopJob();
    const send = vi.fn(async () => true);
    await expect(dispatchPublishedCommand(job, signal, send)).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
    expect(changed).toHaveBeenCalledOnce();
  }
);

it('allows withdrawal before the host reply and rejects a late acknowledgement', async () => {
  const saved = await publish(await ready());
  const sent = Promise.withResolvers<void>();
  const host = Promise.withResolvers<boolean>();
  const command = dispatchPublishedCommand(saved, signal, () => {
    sent.resolve();
    return host.promise;
  });
  await Promise.race([sent.promise, command]);
  await revokeDesktopJob();
  expect(await readDesktopJob()).toBeNull();
  host.resolve(true);
  await expect(command).resolves.toBe(true);
  await expect(updateDesktopJob(saved, { stage: 'acknowledged' }, signal)).rejects.toThrow();
});

it('refuses malformed pending data and permits unconditional withdrawal', async () => {
  const saved = await ready();
  const row: unknown = await db.get(STATE_MANAGER_STORE, ['native-render-job', 'pending']);
  if (!isRecord(row)) throw new Error('Pending job missing.');
  await db.put(STATE_MANAGER_STORE, { ...row, value: { ...saved, ticket: 'invalid' } });
  await expect(readDesktopJob()).rejects.toThrow();
  await expect(checkDesktopSource(saved, signal)).rejects.toThrow();
  await revokeDesktopJob();
  expect(await readDesktopJob()).toBeNull();
});

const serverResult = new Blob(['result bytes'], { type: 'video/webm' });
async function serverClaim(input: Awaited<ReturnType<typeof request>>) {
  const request = {
    ...input,
    owner: 'paired-server',
    outputId: crypto.randomUUID(),
    prepare: {
      ...input.prepare,
      key: crypto.randomUUID(),
      plan: { ...input.prepare.plan, profileId: 'webcodecs-vp9-opus' },
    },
  };
  const pending = await claimDesktopJob(request, signal);
  return updateDesktopJob(
    pending,
    {
      stage: 'ready',
      jobId: crypto.randomUUID(),
      sequence: 3,
      progress: 1000,
      expiresAt: Date.now() + 60_000,
      receipt: {
        ...geometry,
        sha256: await residency.hashResidencyBlob(serverResult),
        bytes: serverResult.size,
        video: 'vp9',
        audio: 'opus',
        container: 'webm',
        audioReencoded: true,
        videoReencoded: true,
      },
    },
    signal
  );
}

async function commitServer(job: DesktopJob) {
  return publishDesktopResult(
    job,
    await assets.writeBlobToAsset(serverResult),
    signal,
    saveRecordingsBatchSafely
  );
}

it('isolates server and Desktop claims and retries publication once', async () => {
  const input = await request();
  const [desktop, server] = await Promise.all([claimDesktopJob(input, signal), serverClaim(input)]);
  const writers = await Promise.allSettled([commitServer(server), commitServer(server)]);
  expect(writers.filter((writer) => writer.status === 'fulfilled')).toHaveLength(1);
  expect(await reopen()).toEqual(desktop);
  const saved = await readDesktopJob(true);
  if (!saved) throw new Error('Pending server job missing after restart');
  expect(saved).toMatchObject({ stage: 'published', outputId: server.outputId });
  expect(await getRecording(saved.outputId)).toMatchObject({
    assetId: saved.outputAssetId,
    mimeType: 'video/webm',
  });
  const send = vi.fn(async () => true).mockRejectedValueOnce(new Error('Lost acknowledgement'));
  await expect(dispatchPublishedCommand(saved, signal, send)).rejects.toThrow(
    'Lost acknowledgement'
  );
  await dispatchPublishedCommand(saved, signal, send);
  const confirmed = await updateDesktopJob(saved, { stage: 'acknowledged' }, signal);
  await dispatchPublishedCommand(confirmed, signal, send);
  await revokeDesktopJob(confirmed);
  expect(await readDesktopJob(true)).toBeNull();
  expect(await readDesktopJob()).toEqual(desktop);
  expect(changed).toHaveBeenCalledExactlyOnceWith('create', [
    createRecordingMediaId(server.outputId),
  ]);
  expect(await assets.listAssetObjectIds()).toHaveLength(2);
});

it('rejects a stale server publisher after withdrawal and replacement', async () => {
  const input = await request();
  const first = await serverClaim(input);
  const ref = await assets.writeBlobToAsset(serverResult);
  const pause = pauseHash();
  const writing = publishDesktopResult(first, ref, signal, saveRecordingsBatchSafely);
  await pause.entered;
  await revokeDesktopJob(first);
  const current = await serverClaim(input);
  pause.resume();
  await expect(writing).rejects.toThrow();
  expect(await readDesktopJob(true)).toEqual(current);
  expect(await getRecording(first.outputId)).toBeFalsy();
  expect(changed).not.toHaveBeenCalled();
});

it('publishes the pinned server MP4 once and keeps the simultaneous Desktop claim separate', async () => {
  const input = await request();
  const desktop = await claimDesktopJob(input, signal);
  const pending = await claimDesktopJob(
    {
      ...input,
      owner: 'paired-server',
      outputId: crypto.randomUUID(),
      prepare: {
        ...input.prepare,
        key: crypto.randomUUID(),
        plan: {
          ...input.prepare.plan,
          profileId: 'ffmpeg-avc-aac',
          audioMode: 'copy',
          fps: { numerator: 10, denominator: 1 },
        },
      },
    },
    signal
  );
  const receipt: RenderReceipt = {
    ...geometry,
    sha256: await residency.hashResidencyBlob(result),
    bytes: result.size,
    video: 'avc',
    audio: 'aac',
    container: 'mp4',
    audioReencoded: false,
    videoReencoded: true,
  };
  const patch = {
    stage: 'ready',
    jobId: crypto.randomUUID(),
    sequence: 3,
    progress: 1000,
    expiresAt: Date.now() + 60_000,
    receipt,
  } as const;
  await expect(
    updateDesktopJob(pending, { ...patch, receipt: { ...receipt, audioReencoded: true } }, signal)
  ).rejects.toThrow();
  const job = await updateDesktopJob(pending, patch, signal);
  const item = await assets.writeBlobToAsset(result);
  const saved = await publishDesktopResult(job, item, signal, saveRecordingsBatchSafely);
  expect(await reopen()).toEqual(desktop);
  expect(await readDesktopJob(true)).toEqual(saved);
  expect(await getRecording(saved.outputId)).toMatchObject({
    mimeType: 'video/mp4',
    assetId: saved.outputAssetId,
  });
  const send = vi.fn(async () => true).mockRejectedValueOnce(Error('lost'));
  await expect(dispatchPublishedCommand(saved, signal, send)).rejects.toThrow('lost');
  await dispatchPublishedCommand(saved, signal, send);
  expect(changed).toHaveBeenCalledExactlyOnceWith('create', [
    createRecordingMediaId(saved.outputId),
  ]);
  expect(await assets.listAssetObjectIds()).toHaveLength(2);
});

it('pins the server size plan and bitrate and publishes once across competing Gallery writers', async () => {
  const initial = await request();
  const plan = {
    profileId: 'webcodecs-avc-aac',
    width: 1920,
    height: 1080,
    durationUs: 30000000,
    fps: { numerator: 30, denominator: 1 },
    videoMode: 'render',
    audioMode: 'copy',
    preset: 'size',
    presetVersion: 1,
    targetBytes: 8874171,
  } as const;
  const input = {
    ...initial,
    owner: 'server',
    outputId: crypto.randomUUID(),
    prepare: { ...initial.prepare, plan },
  };
  const bitrate = 2190973;
  await expect(claimDesktopJob(input, signal)).rejects.toThrow();
  await expect(claimDesktopJob({ ...initial, bitrate }, signal)).rejects.toThrow();
  const job = await claimDesktopJob({ ...input, bitrate }, signal);
  await expect(claimDesktopJob({ ...input, bitrate: bitrate + 1 }, signal)).rejects.toThrow();
  expect(await reopen(true)).toEqual(job);
  expect(await readDesktopJob()).toBeNull();
  const receipt: RenderReceipt = {
    width: 1920,
    height: 1080,
    durationUs: 30000000,
    container: 'mp4',
    audio: 'aac',
    video: 'avc',
    audioReencoded: false,
    videoReencoded: true,
    bytes: result.size,
    sha256: await residency.hashResidencyBlob(result),
  };
  const patch = {
    stage: 'ready',
    jobId: crypto.randomUUID(),
    progress: 1000,
    sequence: 3,
    receipt,
    expiresAt: Date.now() + 60000,
  } as const;
  await expect(
    updateDesktopJob(job, { ...patch, receipt: { ...receipt, width: 160 } }, signal)
  ).rejects.toThrow();
  const ready = await updateDesktopJob(job, patch, signal);
  const publish = async () =>
    publishDesktopResult(
      ready,
      await assets.writeBlobToAsset(result),
      signal,
      saveRecordingsBatchSafely
    );
  const writers = await Promise.allSettled([publish(), publish()]);
  expect(writers.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
  expect(await readDesktopJob(true)).toMatchObject({
    stage: 'published',
    bitrate,
    prepare: { plan },
  });
  expect(await getRecording(input.outputId)).toMatchObject({
    mimeType: 'video/mp4',
    mediaMetadata: { width: 1920, height: 1080, duration: 30 },
  });
  expect(changed).toHaveBeenCalledExactlyOnceWith('create', [
    createRecordingMediaId(input.outputId),
  ]);
});
