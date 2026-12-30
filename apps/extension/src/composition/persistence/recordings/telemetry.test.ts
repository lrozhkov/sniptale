import {
  deleteRecordingTelemetry,
  saveNativeRecordingHistory,
  saveRecordingTelemetry,
  getRecordingTelemetry,
} from './telemetry';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecordingActionEvent } from '../../../features/video/project/types';
import type { RecordingTelemetryEntry } from './contracts';

const { initDbMock, logger } = vi.hoisted(() => ({
  initDbMock: vi.fn(),
  logger: {
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  },
}));

it('retains the immutable trajectory reference and all raw facts on save and retry', async () => {
  const db = createDb();
  initDbMock.mockResolvedValue(db);
  const entry: RecordingTelemetryEntry = {
    recordingId: 'blocks-roundtrip',
    captureMode: 'TAB',
    createdAt: 1,
    updatedAt: 2,
    viewport: null,
    cursorTrack: null,
    cursorTrajectory: {
      format: 'cursor-trajectory-v1',
      formatVersion: 1,
      algorithm: 'sed-window-v1',
      encoding: 'json-ascii-int-v1',
      trajectoryId: 'a'.repeat(32),
      state: 'unavailable',
      finalized: true,
      totalBlocks: 0,
      totalRecords: 0,
      totalSamples: 0,
      totalBytes: 0,
      streamSha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    },
    actionEvents: Array.from({ length: 3000 }, (_, index) => ({
      id: `click-${index}`,
      kind: 'CLICK',
      time: index / 1000,
      duration: 0.1,
      label: 'Click',
      preset: 'CLICK_RIPPLE',
      point: null,
      data: { targetId: 'same' },
    })),
    signals: Array.from({ length: 700 }, (_, index) => ({
      id: `signal-${index}`,
      kind: 'typing',
      startTime: index,
      endTime: index,
      point: null,
      data: { targetType: 'checkbox', eventCount: 1 },
    })),
  };
  await saveRecordingTelemetry(entry);
  await saveRecordingTelemetry(entry);
  expect(db.put).toHaveBeenCalledTimes(2);
  db.get.mockResolvedValue(structuredClone(db.put.mock.calls[0]?.[1]));
  const saved = await getRecordingTelemetry(entry.recordingId);
  expect(saved?.cursorTrajectory).toEqual(entry.cursorTrajectory);
  expect(saved?.actionEvents).toHaveLength(3000);
  expect(saved?.signals).toHaveLength(700);
  await expect(
    saveRecordingTelemetry({
      ...entry,
      cursorTrajectory: { ...entry.cursorTrajectory!, totalBytes: -1 },
    })
  ).rejects.toThrow('Invalid recording telemetry entry');
  expect(db.put).toHaveBeenCalledTimes(2);
});

vi.mock('../infrastructure/indexed-db/core', () => ({
  RECORDING_TELEMETRY_STORE: 'recording_telemetry',
  initDB: initDbMock,
}));

vi.mock('@sniptale/platform/observability/logger', () => ({
  createLogger: () => logger,
}));

function createDb() {
  const db = {
    delete: vi.fn(),
    get: vi.fn(),
    put: vi.fn(),
  };
  return {
    ...db,
    transaction: vi.fn((_stores: string[], _mode: string) => ({
      objectStore: (name: string) => ({
        put: (value: unknown) => db.put(name, value),
        delete: (key: string) => db.delete(name, key),
        get: async () => undefined,
        index: () => ({
          getAll: async () => [],
          count: async () => 0,
          openCursor: async () => null,
        }),
      }),
      done: Promise.resolve(),
      abort: vi.fn(),
    })),
  };
}

it('refuses a set snapshot when the caller has no live history grant', async () => {
  const db = createDb();
  initDbMock.mockResolvedValue(db);
  db.get.mockResolvedValue({
    id: 'primary',
    kind: 'recording-set-history',
    controllerLeaseId: 'lease',
    binding: 'a'.repeat(64),
    sha256: 'b'.repeat(64),
    createdAt: 0,
    updatedAt: 1,
    expiresAt: 100,
    metadata: { width: 160, height: 90, openEditor: false },
  });
  await expect(saveNativeRecordingHistory('primary', 'events')).rejects.toThrow();
  expect(db.put).not.toHaveBeenCalled();
});

describe('shared recording telemetry db', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('persists and deletes telemetry entries through the dedicated store', async () => {
    const db = createDb();
    initDbMock.mockResolvedValue(db);

    const entry: RecordingTelemetryEntry = {
      actionEvents: [],
      captureMode: 'TAB',
      createdAt: 1,
      cursorTrack: null,
      recordingId: 'recording-1',
      signals: [],
      updatedAt: 2,
      viewport: null,
    };

    await saveRecordingTelemetry(entry);
    await deleteRecordingTelemetry('recording-1');

    expect(db.put).toHaveBeenCalledWith('recording_telemetry', entry);
    expect(db.delete).toHaveBeenCalledWith('recording_telemetry', 'recording-1');
  });

  it('drops invalid telemetry entries loaded from IndexedDB', async () => {
    const db = createDb();
    db.get.mockResolvedValue({ recordingId: 5 });
    initDbMock.mockResolvedValue(db);

    await expect(getRecordingTelemetry('recording-1')).resolves.toBeUndefined();

    expect(logger.warn).toHaveBeenCalledWith(
      'Ignoring invalid recording telemetry entry from IndexedDB',
      {
        recordingId: 'recording-1',
      }
    );
  });

  it('rejects invalid writes and entries stored under a mismatched recording identity', async () => {
    const db = createDb();
    db.get.mockResolvedValue({
      actionEvents: [],
      captureMode: null,
      createdAt: 1,
      cursorTrack: null,
      recordingId: 'recording-stale',
      signals: [],
      updatedAt: 2,
      viewport: null,
    });
    initDbMock.mockResolvedValue(db);

    await expect(
      saveRecordingTelemetry({
        actionEvents: [],
        captureMode: null,
        createdAt: 2,
        cursorTrack: null,
        recordingId: 'recording-1',
        signals: [],
        updatedAt: 1,
        viewport: null,
      })
    ).rejects.toThrow('Invalid recording telemetry entry.');
    expect(db.put).not.toHaveBeenCalled();

    await expect(getRecordingTelemetry('recording-1')).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      'Ignoring invalid recording telemetry entry from IndexedDB',
      { recordingId: 'recording-1' }
    );
  });
});

it('roundtrips native time provenance without changing existing event times', async () => {
  const action: RecordingActionEvent = {
    id: 'raw-click',
    kind: 'CLICK',
    time: 1.25,
    duration: 0.25,
    point: { x: -20, y: 40 },
    label: 'Click',
    data: { button: 0 },
    preset: 'CLICK_RIPPLE',
    animation: { start: 1, end: 1.5, duration: 0.5 },
    sourceAnchor: {
      kind: 'recording-source',
      recordingId: 'native',
      sourceClipId: 'raw-source',
      sourceTime: 1.25,
    },
    timeBasis: 'project',
  };

  const db = createDb();
  initDbMock.mockResolvedValue(db);
  const entry: RecordingTelemetryEntry = {
    recordingId: 'native',
    createdAt: 1,
    updatedAt: 1,
    captureMode: 'SCREEN',
    viewport: null,
    cursorTrack: null,
    actionEvents: [action],
    signals: [],
    provenance: {
      source: 'native',
      normalizationVersion: 1,
      timeUnit: 'seconds',
      coordinateSpace: 'desktop',
    },
  };
  await saveRecordingTelemetry(entry);
  db.get.mockResolvedValue(structuredClone(db.put.mock.calls.at(-1)![1]));
  expect(await getRecordingTelemetry('native')).toEqual(entry);
});

it('roundtrips recording-image points, unavailable geometry and raw client points independently', async () => {
  const action: RecordingActionEvent = {
    id: 'click',
    kind: 'CLICK',
    label: 'Click',
    time: 1,
    duration: 0.1,
    preset: 'CLICK_RIPPLE',
    data: {},
    point: { x: 320, y: 180 },
    recordingPoint: { x: 0.25, y: 0.75 },
  };
  const entry: RecordingTelemetryEntry = {
    recordingId: 'tab',
    createdAt: 1,
    updatedAt: 1,
    captureMode: 'TAB',
    viewport: null,
    cursorTrack: null,
    actionEvents: [action, { ...action, id: 'unavailable', recordingPoint: null }],
    signals: [],
  };
  const db = createDb();
  initDbMock.mockResolvedValue(db);
  await saveRecordingTelemetry(entry);
  db.get.mockResolvedValue(structuredClone(db.put.mock.calls.at(-1)![1]));
  expect(await getRecordingTelemetry('tab')).toEqual(entry);
  db.get.mockResolvedValue({
    ...entry,
    actionEvents: [{ ...action, recordingPoint: { x: 2, y: 0.5 } }],
  });
  expect(await getRecordingTelemetry('tab')).toBeUndefined();
  await expect(
    saveRecordingTelemetry({
      ...entry,
      actionEvents: [{ ...action, recordingPoint: { x: 2, y: 0.5 } }],
    })
  ).rejects.toThrow('Invalid recording telemetry entry.');
});

it('preserves every raw typing interval on publication and read without mutating stored input', async () => {
  const db = createDb();
  initDbMock.mockResolvedValue(db);
  const entry: RecordingTelemetryEntry = {
    actionEvents: [],
    captureMode: null,
    createdAt: 1,
    updatedAt: 1,
    recordingId: 'noise',
    cursorTrack: null,
    viewport: null,
    signals: [
      { id: 'a', kind: 'typing', startTime: 0, endTime: 1, point: null, data: {} },
      { id: 'b', kind: 'typing', startTime: 1.5, endTime: 3, point: null, data: {} },
      { id: 'short', kind: 'typing', startTime: 5, endTime: 6, point: null, data: {} },
    ],
  };
  db.get.mockResolvedValue(entry);
  await saveRecordingTelemetry(entry);
  const read = await getRecordingTelemetry('noise');
  expect(read?.signals).toEqual(entry.signals);
  expect(db.put).toHaveBeenCalledWith('recording_telemetry', read);
  expect(entry.signals).toHaveLength(3);
  expect(entry.signals[0]!.endTime).toBe(1);
});

it('preserves click target semantics through save and read without changing event identity', async () => {
  const db = createDb();
  initDbMock.mockResolvedValue(db);
  const entry: RecordingTelemetryEntry = {
    recordingId: 'semantic',
    captureMode: 'TAB',
    createdAt: 1,
    updatedAt: 1,
    cursorTrack: null,
    signals: [],
    viewport: null,
    actionEvents: [
      {
        id: 'click',
        kind: 'CLICK',
        time: 2,
        duration: 0.2,
        point: null,
        label: 'Save',
        preset: 'NONE',
        data: {
          targetKind: 'button',
          targetSource: 'html',
          targetTag: 'button',
          targetId: 'original',
        },
      },
    ],
  };
  await saveRecordingTelemetry(entry);
  db.get.mockResolvedValue(structuredClone(db.put.mock.calls.at(-1)?.[1]));
  const restored = await getRecordingTelemetry('semantic');
  expect(restored?.actionEvents).toEqual(entry.actionEvents);
});

it('stores and reloads observation descriptors and timing quality without projecting or losing IDs', async () => {
  const db = createDb();
  initDbMock.mockResolvedValue(db);
  const entry: RecordingTelemetryEntry = {
    recordingId: 'raw',
    captureMode: 'TAB',
    createdAt: 1,
    updatedAt: 2,
    viewport: null,
    cursorTrack: null,
    actionEvents: [],
    signals: [],
    observationClock: {
      version: 1,
      domain: 'observation',
      segments: [
        {
          id: 'phase',
          documentId: 'doc',
          timeOriginMs: 100000,
          startedAtTimestampMs: 5000,
          observationStartSeconds: 5,
          mediaStartEstimateSeconds: 0.4,
          mapping: null,
        },
      ],
    },
    capabilities: {
      version: 1,
      pointer: 'available',
      keyboard: 'available',
      wheel: 'available',
      coverage: 'document',
      timing: { mode: 'approximate', accuracyMs: null },
    },
  };
  await saveRecordingTelemetry(entry);
  db.get.mockResolvedValue(structuredClone(db.put.mock.calls.at(-1)?.[1]));
  expect(await getRecordingTelemetry('raw')).toEqual(entry);
});
