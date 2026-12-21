import { readFileSync } from 'node:fs';
import {
  replayReviewHistory,
  reviewAdvancedContentBaseline,
} from '../../../features/video/review/document';
import { readReviewAnnotationEffectDocument } from '../../../features/video/review/annotation-effects/validation';
import type { ReviewAnnotationEffectSnapshot } from '../../../features/video/review/annotation-effects/types';
import { expect, it } from 'vitest';
import { createQuickEditAdvancedState } from '../../../features/video/review/advanced/defaults';
import { compositionOf } from '../../../features/video/review/montage/composition';
import { planSequenceEdit } from '../../../features/video/review/montage/history';
import { createQuickEditZoomRegion } from '../../../features/video/review/advanced/zoom';
import { sequenceFixture } from '../../../features/video/review/montage/test-support';
import type { VideoWorkspace } from './contracts';
import type { ReviewOperation } from '../../../features/video/review/types';
import {
  cloneAdmittedVideoWorkspace,
  getAdmittedVideoWorkspaceDocument,
  getAdmittedVideoWorkspaceSnapshot,
  parseVideoWorkspace,
} from './parser';
import {
  WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
  WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL,
  computeWorkspaceReferenceCounts,
  materializeAndInspectWorkspaceStorage,
  materializeWorkspaceStorage,
  projectAssetRowKeys,
  workspaceStorageCurrentDocumentRow,
  workspaceStorageEffectSnapshotsRow,
  workspaceStorageHead,
  workspaceStorageRows,
} from './storage-format';

const workspace: VideoWorkspace = {
  aggregateId: 'review',
  formatVersion: 1,
  source: { duration: 12, width: 640, height: 360, mimeType: 'video/webm', size: 15 },
  sourceAssetId: 'bytes',
  revision: 1,
  cursor: 1,
  createdAt: 1,
  updatedAt: 1,
  advanced: createQuickEditAdvancedState(),
  history: [
    {
      id: 'annotation',
      at: 1,
      target: 'annotation',
      before: null,
      after: { id: 'text', text: 'Retained text', anchor: { kind: 'point', time: 2 } },
    },
  ],
};

it('materializes the complete retained logical history from unordered physical rows', () => {
  const head = workspaceStorageHead(workspace, ['indexed:v1']);
  expect(head).not.toHaveProperty('history');
  expect(head).not.toHaveProperty('advanced');
  const assembled = materializeWorkspaceStorage(head, workspaceStorageRows(workspace).reverse());
  expect(parseVideoWorkspace(assembled)).toEqual(workspace);
});

it.each([
  { name: 'gap', rows: workspaceStorageRows(workspace).slice(0, 1) },
  {
    name: 'duplicate',
    rows: [workspaceStorageRows(workspace)[0], workspaceStorageRows(workspace)[0]],
  },
  {
    name: 'wrong identity',
    rows: workspaceStorageRows(workspace).map((row) => ({ ...row, aggregateId: 'other' })),
  },
  {
    name: 'extra operation',
    rows: [
      ...workspaceStorageRows(workspace),
      { aggregateId: 'review', ordinal: 2, operation: null },
    ],
  },
  {
    name: 'wrong baseline role',
    rows: [
      { aggregateId: 'review', ordinal: 0, operation: workspace.history[0] },
      workspaceStorageRows(workspace)[1],
    ],
  },
])('refuses $name without converting the evidence into empty history', ({ rows }) => {
  const head = workspaceStorageHead(workspace, []);
  const before = structuredClone({ head, rows });
  expect(parseVideoWorkspace(materializeWorkspaceStorage(head, rows))).toBeNull();
  expect({ head, rows }).toEqual(before);
});

it('retains legacy read admission and refuses future or orphan evidence', () => {
  expect(materializeWorkspaceStorage(workspace, [])).toBe(workspace);
  expect(
    parseVideoWorkspace(materializeWorkspaceStorage(workspace, workspaceStorageRows(workspace)))
  ).toBeNull();
  expect(
    parseVideoWorkspace(materializeWorkspaceStorage(undefined, workspaceStorageRows(workspace)))
  ).toBeNull();
  const future = { ...workspaceStorageHead(workspace, []), formatVersion: 3 };
  expect(materializeWorkspaceStorage(future, [])).toBe(future);
  expect(
    parseVideoWorkspace(materializeWorkspaceStorage(future, workspaceStorageRows(workspace)))
  ).toBeNull();
});

it('leaves invalid retained redo to the full logical admission owner', () => {
  const head = { ...workspaceStorageHead(workspace, []), cursor: 0 };
  const rows = [
    workspaceStorageRows(workspace)[0],
    { aggregateId: 'review', ordinal: 1, operation: { target: 'annotation' } },
  ];
  expect(parseVideoWorkspace(materializeWorkspaceStorage(head, rows))).toBeNull();
});

it.each([3, 4] as const)(
  'roundtrips logical project format %s through its own physical head without changing rows',
  (formatVersion) => {
    const input: VideoWorkspace = {
      ...workspace,
      formatVersion,
      ...(formatVersion === 4
        ? {
            baseline: {
              annotations: [],
              edits: [],
              canvasComments: [],
              advancedContent: reviewAdvancedContentBaseline(workspace.advanced),
            },
          }
        : {}),
      project: {
        name: 'Saved edit',
        lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2, trashedAt: 3 },
      },
    };
    const head = workspaceStorageHead(input, ['indexed:v1']);
    expect(head.formatVersion).toBe(formatVersion === 4 ? 7 : 4);
    expect(head.project).toEqual(input.project);
    const rows = workspaceStorageRows(input);
    const before = structuredClone({ head, rows });
    expect(parseVideoWorkspace(materializeWorkspaceStorage(head, rows))).toEqual(input);
    expect({ head, rows }).toEqual(before);
    expect(
      parseVideoWorkspace(materializeWorkspaceStorage({ ...head, formatVersion: 8 }, rows))
    ).toBeNull();
    expect(
      parseVideoWorkspace(materializeWorkspaceStorage({ ...head, project: undefined }, rows))
    ).toBeNull();
  }
);

it.each([2, 4] as const)(
  'refuses mixed physical format %s evidence even when its inline document looks valid',
  (formatVersion) => {
    const project = {
      name: 'Project',
      lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 1 },
    };
    const mixed = {
      ...workspaceStorageHead(workspace, []),
      formatVersion,
      ...(formatVersion === 4 ? { project } : {}),
      history: workspace.history,
      advanced: workspace.advanced,
      baseline: {
        annotations: [],
        edits: [],
        canvasComments: [],
        advancedContent: reviewAdvancedContentBaseline(workspace.advanced),
      },
    };
    const before = structuredClone(mixed);
    expect(
      parseVideoWorkspace(materializeWorkspaceStorage(mixed, workspaceStorageRows(workspace)))
    ).toBeNull();
    expect(mixed).toEqual(before);
  }
);

function sequenceWorkspace() {
  const { sourceMediaId: _opening, ...original } = format6Workspace();
  const sequence = sequenceFixture();
  let serial = 0;
  const allocate = () => 'asset-' + ++serial;
  const insert = planSequenceEdit(
    sequence,
    {
      kind: 'insert',
      trackId: 'screen',
      newTrack: false,
      ripple: true,
      time: 12,
      source: {
        ...sequence.sources[0]!,
        id: 'B',
        assetId: 'bytes-B',
        mediaId: 'media-B',
        duration: 4,
      },
    },
    allocate
  )!;
  const scene = compositionOf(insert.after);
  const style = planSequenceEdit(
    insert.after,
    {
      kind: 'composition',
      value: {
        ...scene,
        initial: {
          ...scene.initial,
          background: {
            enabled: true,
            type: 'image',
            assetId: 'project-asset:poster',
            imageFit: 'cover',
            layout: { padding: 8, cornerRadius: 2 },
          },
        },
      },
    },
    allocate
  )!;
  const input: VideoWorkspace = {
    ...original,
    formatVersion: 5,
    sourceAssetId: 'bytes-A',
    source: { duration: 12, width: 1920, height: 1080, mimeType: 'video/webm', size: 100 },
    baseline: { ...original.baseline!, sequence },
    history: [
      { id: 'insert-B', at: 1, target: 'sequence', action: 'insert', change: insert.change },
      { id: 's1', at: 2, target: 'sequence', action: 'composition', change: style.change },
    ],
  };
  return { input, insert, style };
}

it('roundtrips format 8 with a sequence cursor, effect registry, retained redo and no opening media ID', () => {
  const { input, insert, style } = sequenceWorkspace();
  const head = workspaceStorageHead(input, [], 4);
  const rows = workspaceStorageRows(input, 4);
  expect(head).toMatchObject({
    formatVersion: 8,
    historyStart: 4,
    historyLength: 2,
    cursor: 1,
    historyOperationIds: ['insert-B', 's1'],
    hasEffectSnapshotsRow: true,
  });
  expect(head.referenceCounts).toEqual({
    [projectAssetRowKeys(new Set(['project-asset:poster']))[0]!]: 1,
  });
  expect(rows.map((row) => row.ordinal)).toEqual([-2, -1, 0, 5, 6]);
  const evidence = structuredClone({ head, rows });
  const { inspected } = materializeAndInspectWorkspaceStorage(head, [...rows].reverse());
  expect(inspected?.workspace).toEqual(input);
  expect(inspected?.document?.sequence).toEqual(insert.after);
  expect(
    replayReviewHistory(
      inspected!.workspace!.history,
      2,
      input.source,
      inspected!.workspace!.baseline!
    ).sequence
  ).toEqual(style.after);
  expect({ head, rows }).toEqual(evidence);
});

it('admits only a reproducible legacy binding ID after moving across an empty interval', () => {
  const { input } = sequenceWorkspace();
  const baseline = input.baseline!;
  const sequence = baseline.sequence!;
  const track = sequence.tracks[0]!;
  const clip = { ...track.clips[0]!, start: 4 };
  const history: ReviewOperation[] = [];
  let before = baseline.advancedContent;
  for (const start of [5, 6, 0, 7]) {
    const region = createQuickEditZoomRegion({ id: 'eye', at: start, duration: 2 });
    const after = { ...before, zoom: { enabled: true, regions: [region] } };
    history.push({
      id: 'move-' + start,
      at: history.length + 1,
      target: 'advancedContent',
      before,
      after,
    });
    before = after;
  }
  const seed = { ...baseline, sequence: { ...sequence, tracks: [{ ...track, clips: [clip] }] } };
  const workspace = { ...input, baseline: seed, history, cursor: history.length };
  const current = replayReviewHistory(history, history.length, input.source, seed);
  const local = current.sequence!.tracks[0]!.clips[0]!;
  expect(local.bindings?.[0]?.id).toBe('visual-1');
  function open(id: string) {
    const saved = structuredClone(current);
    saved.sequence!.tracks[0]!.clips[0]!.bindings![0]!.id = id;
    const head = workspaceStorageHead(workspace, [], 0, saved);
    const rows = workspaceStorageRows(workspace, 0, saved);
    const evidence = structuredClone({ head, rows });
    const result = materializeAndInspectWorkspaceStorage(head, rows);
    expect({ head, rows }).toEqual(evidence);
    return result.inspected?.document;
  }
  expect(open('visual-2')).toEqual(current);
  expect(open('visual-99')).toBeNull();
});

it('rejects missing, mixed and stale sequence rows without falling back to an inline logical 5', () => {
  const { input } = sequenceWorkspace();
  const head = workspaceStorageHead(input, []);
  const rows = workspaceStorageRows(input);
  const evidence = structuredClone({ head, rows });
  const staleCurrent = workspaceStorageCurrentDocumentRow({ ...input, cursor: 2 });
  const stale = { ...input.history[0]!, id: 's1' };
  for (const [candidate, fragments] of [
    [input, []],
    [input, rows],
    [{ ...head, formatVersion: 7 }, rows],
    [{ ...head, formatVersion: 9 }, rows],
    [{ ...head, project: undefined }, rows],
    [{ ...head, referenceCounts: {} }, rows],
    [head, rows.slice(1)],
    [head, rows.map((row) => (row.ordinal === -1 ? staleCurrent : row))],
    [head, rows.map((row) => (row.ordinal === 2 ? { ...row, operation: stale } : row))],
  ] as const) {
    expect(parseVideoWorkspace(materializeWorkspaceStorage(candidate, fragments))).toBeNull();
  }
  expect({ head, rows }).toEqual(evidence);
});

function format6Snapshot(): ReviewAnnotationEffectSnapshot {
  const source = readFileSync(
    'apps/extension/src/features/video/project/effect-bundle/fixtures/retained/' +
      'callout.sniptale-animation.json',
    'utf8'
  );
  const doc = readReviewAnnotationEffectDocument(source);
  if (!doc) throw new Error('Missing callout effect fixture');
  const sha256 = 'a'.repeat(64);
  return {
    id: `effect:${sha256}`,
    schemaVersion: 'sniptale.animation.v1',
    kind: 'standalone',
    documentId: doc.id,
    sha256,
    source,
    retainedByteLength: new TextEncoder().encode(source).byteLength,
    assets: [],
  };
}

function format6Workspace(): VideoWorkspace {
  const baseAdvanced = createQuickEditAdvancedState();
  const advanced = {
    ...baseAdvanced,
    ui: {
      ...baseAdvanced.ui,
      mode: 'advanced' as const,
      liveSeekEnabled: false,
      tracks: { actions: true, zoom: true, audio: true },
    },
    recoveryV1: JSON.stringify({ note: 'retained-ui-recovery' }),
  };
  return {
    ...workspace,
    aggregateId: 'review-f6',
    generation: 'gen-f6',
    sourceMediaId: 'media:original',
    formatVersion: 4,
    project: {
      name: 'Format 6 project',
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2, trashedAt: 3 },
    },
    baseline: {
      annotations: [{ id: 'base-note', text: 'Base', anchor: { kind: 'point', time: 1 } }],
      edits: [],
      canvasComments: [],
      advancedContent: reviewAdvancedContentBaseline(advanced),
    },
    effectSnapshots: [format6Snapshot()],
    advanced,
    cursor: 1,
    history: [
      {
        id: 'op-applied',
        at: 1,
        target: 'annotation',
        before: null,
        after: { id: 'applied', text: 'Applied', anchor: { kind: 'point', time: 2 } },
      },
      {
        id: 'op-redo',
        at: 2,
        target: 'annotation',
        before: null,
        after: { id: 'redo', text: 'Redo', anchor: { kind: 'point', time: 3 } },
      },
    ],
  };
}

it('roundtrips format 4 through format 7 with ordinal -2 effectSnapshots and -1 document', () => {
  const input = format6Workspace();
  const head = workspaceStorageHead(input, ['indexed:v1'], 5);
  expect(head.formatVersion).toBe(7);
  expect(head.hasEffectSnapshotsRow).toBe(true);
  expect(head.historyStart).toBe(5);
  expect(head.historyLength).toBe(2);
  expect(head.cursor).toBe(1);
  expect(head.project).toEqual(input.project);
  expect(head).not.toHaveProperty('history');
  expect(head).not.toHaveProperty('advanced');
  expect(head).not.toHaveProperty('baseline');
  expect(head).not.toHaveProperty('effectSnapshots');
  expect(head.ui).toEqual(input.advanced.ui);
  expect(head).not.toHaveProperty('document');

  const rows = workspaceStorageRows(input, 5);
  expect(rows).toHaveLength(5);
  const baselineRow = rows.find((row) => row.ordinal === 0);
  expect(baselineRow).not.toHaveProperty('ui');
  expect(baselineRow).not.toHaveProperty('effectSnapshots');
  const effectSnapshotsRow = workspaceStorageEffectSnapshotsRow(input);
  expect(WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL).toBe(-2);
  expect(effectSnapshotsRow).toEqual({
    aggregateId: input.aggregateId,
    ordinal: WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL,
    effectSnapshots: input.effectSnapshots,
  });
  expect(rows).toContainEqual(effectSnapshotsRow);
  const currentRow = workspaceStorageCurrentDocumentRow(input);
  const expectedDoc = replayReviewHistory(
    input.history,
    input.cursor,
    input.source,
    input.baseline!
  );
  expect(currentRow).toEqual({
    aggregateId: input.aggregateId,
    ordinal: WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
    document: expectedDoc,
  });
  expect(WORKSPACE_CURRENT_DOCUMENT_ORDINAL).toBe(-1);
  expect(rows).toContainEqual(currentRow);

  const before = structuredClone({ head, rows });
  const assembled = materializeWorkspaceStorage(head, [...rows].reverse());
  expect(parseVideoWorkspace(assembled)).toEqual(input);
  expect({ head, rows }).toEqual(before);

  // Without effectSnapshots (undefined): no ordinal -2 row, rowCount = historyLength + 2.
  const { effectSnapshots: _omitted, ...withoutEffects } = input;
  const headNoEffects = workspaceStorageHead(withoutEffects, ['indexed:v1'], 5);
  const rowsNoEffects = workspaceStorageRows(withoutEffects, 5);
  expect(headNoEffects.formatVersion).toBe(7);
  expect(headNoEffects.hasEffectSnapshotsRow).toBe(false);
  expect(rowsNoEffects).toHaveLength(4);
  expect(rowsNoEffects.some((row) => row.ordinal === WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL)).toBe(
    false
  );
  const parsedNoEffects = parseVideoWorkspace(
    materializeWorkspaceStorage(headNoEffects, rowsNoEffects)
  );
  expect(parsedNoEffects).toEqual(withoutEffects);
  expect(parsedNoEffects?.effectSnapshots).toBeUndefined();

  // With empty effectSnapshots ([]): ordinal -2 row retained, roundtrips as [] rather than undefined.
  const withEmptyEffects: VideoWorkspace = { ...withoutEffects, effectSnapshots: [] };
  const headEmptyEffects = workspaceStorageHead(withEmptyEffects, ['indexed:v1'], 5);
  const rowsEmptyEffects = workspaceStorageRows(withEmptyEffects, 5);
  expect(headEmptyEffects.hasEffectSnapshotsRow).toBe(true);
  expect(rowsEmptyEffects).toHaveLength(5);
  expect(rowsEmptyEffects).toContainEqual({
    aggregateId: withEmptyEffects.aggregateId,
    ordinal: WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL,
    effectSnapshots: [],
  });
  const parsedEmptyEffects = parseVideoWorkspace(
    materializeWorkspaceStorage(headEmptyEffects, rowsEmptyEffects)
  );
  expect(parsedEmptyEffects?.effectSnapshots).toEqual([]);
  // Removing ordinal -2 when effectSnapshots is [] must be refused on full admission.
  expect(
    parseVideoWorkspace(
      materializeWorkspaceStorage(
        headEmptyEffects,
        rowsEmptyEffects.filter((row) => row.ordinal !== WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL)
      )
    )
  ).toBeNull();
});

it.each([
  {
    name: 'missing ordinal -1',
    mutate: (head: Record<string, unknown>, rows: unknown[]) => ({
      head,
      rows: rows.filter((row) => (row as { ordinal?: number }).ordinal !== -1),
    }),
  },
  {
    name: 'duplicate ordinal -1',
    mutate: (head: Record<string, unknown>, rows: unknown[]) => ({
      head,
      rows: [...rows, rows.find((row) => (row as { ordinal?: number }).ordinal === -1)],
    }),
  },
  {
    name: 'invalid negative ordinal -3',
    mutate: (head: Record<string, unknown>, rows: unknown[]) => ({
      head,
      rows: rows.map((row) =>
        (row as { ordinal?: number }).ordinal === -1 ? { ...(row as object), ordinal: -3 } : row
      ),
    }),
  },
  {
    name: 'wrong aggregateId on ordinal -1',
    mutate: (head: Record<string, unknown>, rows: unknown[]) => ({
      head,
      rows: rows.map((row) =>
        (row as { ordinal?: number }).ordinal === -1
          ? { ...(row as object), aggregateId: 'other' }
          : row
      ),
    }),
  },
  {
    name: 'ordinal -1 carrying operation field',
    mutate: (head: Record<string, unknown>, rows: unknown[]) => ({
      head,
      rows: rows.map((row) =>
        (row as { ordinal?: number }).ordinal === -1
          ? { ...(row as object), operation: workspace.history[0] }
          : row
      ),
    }),
  },
  {
    name: 'stale ordinal -1 document at redo cursor',
    mutate: (head: Record<string, unknown>, rows: unknown[], input: VideoWorkspace) => ({
      head,
      rows: rows.map((row) =>
        (row as { ordinal?: number }).ordinal === -1
          ? {
              aggregateId: input.aggregateId,
              ordinal: -1,
              document: replayReviewHistory(input.history, 2, input.source, input.baseline!),
            }
          : row
      ),
    }),
  },
  {
    name: 'format 6 head missing project',
    mutate: (head: Record<string, unknown>, rows: unknown[]) => ({
      head: { ...head, project: undefined },
      rows,
    }),
  },
  {
    name: 'format 6 head with inline document',
    mutate: (head: Record<string, unknown>, rows: unknown[]) => ({
      head: { ...head, document: {} },
      rows,
    }),
  },
  {
    name: 'future physical format 8',
    mutate: (head: Record<string, unknown>, rows: unknown[]) => ({
      head: { ...head, formatVersion: 8 },
      rows,
    }),
  },
  {
    name: 'legacy format 5 paired with unexpected ordinal -1',
    mutate: (head: Record<string, unknown>, rows: unknown[]) => ({
      head: { ...head, formatVersion: 5 },
      rows,
    }),
  },
  {
    name: 'tampered format 6 historyBytes accounting',
    mutate: (head: Record<string, unknown>, rows: unknown[]) => ({
      head: { ...head, historyBytes: 1 },
      rows,
    }),
  },
  {
    name: 'tampered format 6 referenceCounts accounting',
    mutate: (head: Record<string, unknown>, rows: unknown[]) => ({
      head: { ...head, referenceCounts: { 'project-asset:ghost': 1 } },
      rows,
    }),
  },
  {
    name: 'format 6 head missing ui',
    mutate: ({ ui: _ui, ...head }: Record<string, unknown>, rows: unknown[]) => ({ head, rows }),
  },
  {
    name: 'format 6 head with invalid ui',
    mutate: (head: Record<string, unknown>, rows: unknown[]) => ({
      head: { ...head, ui: { mode: 'broken' } },
      rows,
    }),
  },
  {
    name: 'format 6 ordinal 0 carrying duplicate ui',
    mutate: (head: Record<string, unknown>, rows: unknown[], input: VideoWorkspace) => ({
      head,
      rows: rows.map((row) =>
        (row as { ordinal?: number }).ordinal === 0
          ? { ...(row as object), ui: input.advanced.ui }
          : row
      ),
    }),
  },
  {
    name: 'tampered format 6 historyOperationIds',
    mutate: (head: Record<string, unknown>, rows: unknown[]) => ({
      head: { ...head, historyOperationIds: ['op-redo', 'op-applied'] },
      rows,
    }),
  },
  {
    name: 'tampered format 6 effectSchemas',
    mutate: (head: Record<string, unknown>, rows: unknown[]) => ({
      head: { ...head, effectSchemas: [] },
      rows,
    }),
  },
  {
    name: 'tampered format 6 baselineSchemaVersion',
    mutate: (head: Record<string, unknown>, rows: unknown[]) => ({
      head: { ...head, baselineSchemaVersion: 42 },
      rows,
    }),
  },
  {
    name: 'tampered format 6 currentDocumentDigest',
    mutate: (head: Record<string, unknown>, rows: unknown[]) => ({
      head: { ...head, currentDocumentDigest: '0'.repeat(64) },
      rows,
    }),
  },
  {
    name: 'invalid format 6 typing operationId constraint',
    mutate: (head: Record<string, unknown>, rows: unknown[]) => ({
      head: {
        ...head,
        typing: {
          actionId: '11111111-1111-4111-8111-111111111111',
          writeId: '22222222-2222-4222-8222-222222222222',
          target: { kind: 'text', fragmentId: 'frag-1', field: 'text' },
          operationId: null,
        },
      },
      rows,
    }),
  },
  {
    name: 'missing ordinal -2 when hasEffectSnapshotsRow is true',
    mutate: (head: Record<string, unknown>, rows: unknown[]) => ({
      head,
      rows: rows.filter((row) => (row as { ordinal?: number }).ordinal !== -2),
    }),
  },
  {
    name: 'extra ordinal -2 when hasEffectSnapshotsRow is false',
    mutate: (head: Record<string, unknown>, rows: unknown[]) => ({
      head: { ...head, hasEffectSnapshotsRow: false },
      rows,
    }),
  },
  {
    name: 'format 7 head missing hasEffectSnapshotsRow',
    mutate: (
      { hasEffectSnapshotsRow: _ignored, ...head }: Record<string, unknown>,
      rows: unknown[]
    ) => ({ head, rows }),
  },
  {
    name: 'format 7 ordinal 0 carrying effectSnapshots',
    mutate: (head: Record<string, unknown>, rows: unknown[], input: VideoWorkspace) => ({
      head,
      rows: rows.map((row) =>
        (row as { ordinal?: number }).ordinal === 0
          ? { ...(row as object), effectSnapshots: input.effectSnapshots }
          : row
      ),
    }),
  },
  {
    name: 'format 7 ordinal -2 carrying extra key',
    mutate: (head: Record<string, unknown>, rows: unknown[]) => ({
      head,
      rows: rows.map((row) =>
        (row as { ordinal?: number }).ordinal === -2 ? { ...(row as object), extra: true } : row
      ),
    }),
  },
])('refuses malformed format 7 $name without mutating evidence', ({ mutate }) => {
  const input = format6Workspace();
  const baseHead = workspaceStorageHead(input, [], 0) as unknown as Record<string, unknown>;
  const baseRows = workspaceStorageRows(input, 0);
  const { head, rows } = mutate(baseHead, baseRows, input);
  const before = structuredClone({ head, rows });
  expect(parseVideoWorkspace(materializeWorkspaceStorage(head, rows))).toBeNull();
  expect({ head, rows }).toEqual(before);
});

it('retains cold read compatibility for legacy physical format 5 rows without ordinal -1', () => {
  const input = format6Workspace();
  const {
    ui: legacyUi,
    hasEffectSnapshotsRow: _hasEffectSnapshotsRow,
    ...f7Head
  } = workspaceStorageHead(input, ['indexed:v1'], 0);
  const legacyHead = { ...f7Head, formatVersion: 5 };
  const legacyRows = workspaceStorageRows(input, 0)
    .filter((row) => row.ordinal !== -1 && row.ordinal !== -2)
    .map((row) =>
      row.ordinal === 0 ? { ...row, ui: legacyUi, effectSnapshots: input.effectSnapshots } : row
    );
  expect(parseVideoWorkspace(materializeWorkspaceStorage(legacyHead, legacyRows))).toEqual(input);
});

it('retains cold read compatibility for legacy format 6 with ordinal 0 effectSnapshots', () => {
  const input = format6Workspace();
  const { hasEffectSnapshotsRow: _hasEffectSnapshotsRow, ...f7Head } = workspaceStorageHead(
    input,
    ['indexed:v1'],
    0
  );
  const legacyF6Head = {
    ...f7Head,
    formatVersion: 6,
    referenceCounts: computeWorkspaceReferenceCounts(input, false),
  };
  const legacyF6Rows = workspaceStorageRows(input, 0)
    .filter((row) => row.ordinal !== WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL)
    .map((row) => (row.ordinal === 0 ? { ...row, effectSnapshots: input.effectSnapshots } : row));
  const { logical, inspected } = materializeAndInspectWorkspaceStorage(
    legacyF6Head,
    legacyF6Rows,
    'retained'
  );
  expect(inspected?.workspace).toEqual(input);
  expect(parseVideoWorkspace(logical)).toEqual(input);
});

function format6LongWorkspace(operationCount = 520): VideoWorkspace {
  const advanced = createQuickEditAdvancedState();
  let currentContent = reviewAdvancedContentBaseline(advanced);
  const history: ReviewOperation[] = [];
  for (let index = 0; index < operationCount; index++) {
    const nextContent = {
      ...currentContent,
      zoom: { ...currentContent.zoom, enabled: index % 2 === 0 },
    };
    history.push({
      id: `f6-op-${index}`,
      at: index + 1,
      target: 'advancedContent',
      before: currentContent,
      after: nextContent,
    });
    currentContent = nextContent;
  }
  return {
    ...workspace,
    aggregateId: 'review-f6-long',
    generation: 'gen-f6-long',
    sourceMediaId: 'media:original',
    formatVersion: 4,
    project: {
      name: 'Format 6 long project',
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: operationCount + 1 },
    },
    baseline: {
      annotations: [],
      edits: [],
      canvasComments: [],
      advancedContent: reviewAdvancedContentBaseline(advanced),
    },
    advanced,
    cursor: history.length,
    history,
    updatedAt: operationCount + 1,
  };
}

it('retains admitted provenance and document on retained Format 6 cold inspection with 520 ops', () => {
  const input = format6LongWorkspace(520);
  const head = structuredClone(workspaceStorageHead(input, ['indexed:v1'], 0));
  const rows = structuredClone(workspaceStorageRows(input, 0));

  const retained = materializeAndInspectWorkspaceStorage(head, [...rows].reverse(), 'retained');
  expect(retained.inspected?.failure).toBeNull();
  expect(retained.inspected?.workspace).toEqual(input);
  const expectedDoc = replayReviewHistory(
    input.history,
    input.cursor,
    input.source,
    input.baseline!
  );
  expect(retained.inspected?.document).toEqual(expectedDoc);
  expect(getAdmittedVideoWorkspaceSnapshot(retained.inspected?.workspace)).not.toBeNull();
  expect(getAdmittedVideoWorkspaceDocument(retained.inspected?.workspace)).toEqual(expectedDoc);
  const cloned = cloneAdmittedVideoWorkspace(retained.inspected!.workspace!);
  expect(cloned).not.toBeNull();
  expect(getAdmittedVideoWorkspaceDocument(cloned)).toEqual(expectedDoc);

  const transient = materializeAndInspectWorkspaceStorage(
    structuredClone(head),
    structuredClone(rows),
    'transient'
  );
  expect(transient.inspected?.failure).toBeNull();
  expect(getAdmittedVideoWorkspaceSnapshot(transient.inspected?.workspace)).toBeNull();
  expect(cloneAdmittedVideoWorkspace(transient.inspected!.workspace!)).toBeNull();

  const tampered = materializeAndInspectWorkspaceStorage(
    { ...structuredClone(head), currentDocumentDigest: '0'.repeat(64) },
    structuredClone(rows),
    'retained'
  );
  expect(tampered.inspected).toBeNull();
});

it('separates immutable effectSnapshots from ordinal 0 baseline into ordinal -2 physical row', () => {
  const input = format6Workspace();
  const rows = workspaceStorageRows(input, 5);
  const baselineRow = rows.find((row) => row.ordinal === 0);
  const effectSnapshotsRow = rows.find((row) => row.ordinal === -2);

  expect(baselineRow).toBeDefined();
  expect(baselineRow).not.toHaveProperty('effectSnapshots');
  expect(effectSnapshotsRow).toEqual({
    aggregateId: input.aggregateId,
    ordinal: -2,
    effectSnapshots: input.effectSnapshots,
  });

  const baselineBytes = new TextEncoder().encode(JSON.stringify(baselineRow)).byteLength;
  const effectSnapshotsBytes = new TextEncoder().encode(
    JSON.stringify(input.effectSnapshots)
  ).byteLength;
  expect(baselineBytes).toBeLessThan(effectSnapshotsBytes);
});
