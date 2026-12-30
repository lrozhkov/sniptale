import '../../infrastructure/indexed-db/fake-indexed-db.test-support';
import { IDBFactory } from 'fake-indexeddb';
import type { IDBPDatabase } from 'idb';
import { afterEach, beforeEach, vi } from 'vitest';
import { sha256 } from '@noble/hashes/sha2.js';
import type { RecordingSetManifest } from '../../../../contracts/native-app/recording-set-manifest';
import { createHarness, MemoryFileHandle } from '../../assets/opfs-store.test-support';
import {
  eraseSniptaleDatabaseForPrivacyErasure,
  initDB,
} from '../../infrastructure/indexed-db/core';
import { createCursorTrajectoryBlockPacker } from '../../../../features/video/project/cursor-trajectory/blocks';
import type { CursorTrajectoryDescriptor } from '../../../../features/video/project/cursor-trajectory/types';
import { createRecordingEventsBlockPacker } from '../../../../features/video/project/recording-events/blocks';
import type { RecordingEventsDescriptor } from '../../../../features/video/project/recording-events/types';
import eventsFixture from '../../../../features/video/project/recording-events/fixtures.json';
import { identifyRecordingSet } from './identity';
import { beginRecordingSet, saveSetPart, type SetPermit } from './pending';

export let db: IDBPDatabase;

export function setupSetStorage() {
  beforeEach(async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    const harness = createHarness();
    // The memory handle synthesizes a new File for every read. Real immutable files keep their mtime.
    const read = MemoryFileHandle.prototype.getFile;
    vi.spyOn(MemoryFileHandle.prototype, 'getFile').mockImplementation(async function (
      this: MemoryFileHandle
    ) {
      return new File([await read.call(this)], 'memory-file', { lastModified: 1 });
    });
    const locks = navigator.locks;
    const namespace = crypto.randomUUID();
    vi.stubGlobal('navigator', {
      storage: {
        getDirectory: harness.options.getOriginRoot,
        persist: async () => true,
        estimate: async () => ({ quota: 1024 ** 3, usage: 0 }),
      },
      locks: {
        request: <T>(name: string, opts: LockOptions, action: LockGrantedCallback<T>) =>
          locks.request(namespace + name, opts, action),
      },
    });
    db = await initDB();
  });

  afterEach(async () => {
    try {
      if (indexedDB instanceof IDBFactory) await eraseSniptaleDatabaseForPrivacyErasure();
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });
}

export function setPermit(signal = new AbortController().signal): SetPermit {
  return {
    signal,
    assertCurrent: () => signal.throwIfAborted(),
    verify: async () => signal.throwIfAborted(),
  };
}

export const recipient = {
  hostName: 'org.example.desktop',
  clientId: 'a'.repeat(64),
  extensionId: 'id',
  browserFamily: 'chrome',
  profileKey: 'profile-A',
};
export const limits = {
  maxChunkBytes: 4,
  maxFps: 60,
  maxHeight: 2160,
  maxRecordingBytes: 2 ** 30,
  maxScreenshotBytes: 1024,
  maxWidth: 3840,
};
export function digest(value: string) {
  return Array.from(sha256(new TextEncoder().encode(value)), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
}

export const data = ['part', 'AB', 'part', 'AB'];
export function makeOffer(patch: Partial<RecordingSetManifest> = {}) {
  const manifest: RecordingSetManifest = {
    version: 1,
    deliveryId: 'a'.repeat(32),
    revision: 1,
    primaryKey: '1'.repeat(32),
    durationUs: 1_000_000,
    chunkBytes: 4,
    openEditor: true,
    members: ['1', '2'].map((key) => ({
      key: key.repeat(32),
      role: key === '1' ? 'screen' : 'camera',
      width: 160,
      height: 90,
      fpsNum: 30,
      fpsDen: 1,
      fileDurationUs: 1_000_000,
      audio: 'none',
      totalBytes: 6,
      chunkCount: 2,
      sha256: digest('partAB'),
      runs: [[0, 1_000_000, 0, 1_000_000]],
      audioRuns: [],
    })),
    cursor: null,
    events: null,
    ...patch,
  };
  const manifestJson = JSON.stringify(manifest);
  return {
    type: 'app.recording.set.offer',
    protocolVersion: 2,
    controllerLeaseId: 'lease-1',
    deliveryId: manifest.deliveryId,
    revision: 1,
    manifestSha256: digest(manifestJson),
    acceptId: null,
    manifestJson,
  } as const;
}

export const delivery = identifyRecordingSet(recipient, makeOffer(), limits);
export const permit = setPermit();

export async function begin(acceptId: string | null = null, group = delivery) {
  const transfer = await beginRecordingSet(group, acceptId, permit);
  if (!('progress' in transfer)) throw new Error('Already published.');
  return transfer;
}

export async function staged(group = delivery) {
  let transfer = await begin(null, group);
  for (const [ordinal, bytes] of data.entries()) {
    transfer = await saveSetPart(transfer, ordinal, new Blob([bytes]), digest(bytes), permit);
  }
  return transfer;
}

export function histories() {
  const id = delivery.recordingIds[0]!;
  const trajectoryId = 'd'.repeat(32);
  const c = createCursorTrajectoryBlockPacker(id, trajectoryId);
  const cursorBlocks = c.append({
    kind: 'segment',
    segmentId: 0,
    activeTimeUs: 0,
    width: 160,
    height: 90,
    clock: {
      source: 'dom-event-time',
      timestampQuantumUs: null,
      resolutionBoundUs: null,
      mappingUncertaintyUs: null,
    },
    reason: 'start',
  });
  for (let i = 0; i < 260; i++)
    cursorBlocks.push(
      ...c.append({
        kind: 'sample',
        segmentId: 0,
        observationSeq: i,
        activeTimeUs: i * 1000,
        xQ8: 256,
        yQ8: 512,
        observed: true,
        visible: true,
        event: 'move',
        button: 'none',
        relatedObservationSeq: null,
        anchors: [],
      })
    );
  cursorBlocks.push(
    ...c.append({
      kind: 'boundary',
      segmentId: 0,
      activeTimeUs: 260_000,
      reason: 'stop',
    }),
    ...c.finish()
  );
  const cursor: CursorTrajectoryDescriptor = {
    format: 'cursor-trajectory-v1',
    formatVersion: 1,
    algorithm: 'sed-window-v1',
    encoding: 'json-ascii-int-v1',
    trajectoryId,
    state: 'complete',
    finalized: true,
    ...c.summary(),
  };
  const eventStreamId = eventsFixture.eventStreamId;
  const e = createRecordingEventsBlockPacker(id, eventStreamId);
  const eventBlocks = eventsFixture.blocks.flatMap((block) =>
    block.value.records.flatMap((record) => e.append(record))
  );
  eventBlocks.push(...e.finish());
  const events: RecordingEventsDescriptor = {
    format: 'recording-events-v1',
    formatVersion: 1,
    algorithm: 'lossless-v1',
    encoding: 'json-utf8-v1',
    eventStreamId,
    state: 'incomplete',
    finalized: true,
    ...e.summary(),
  };
  const offer = makeOffer({ cursor, events });
  const group = identifyRecordingSet(recipient, offer, limits, () => true);
  return { cursor, events, cursorBlocks, eventBlocks, offer, group };
}
