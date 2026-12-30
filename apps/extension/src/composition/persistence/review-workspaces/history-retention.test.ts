import { expect, it, vi } from 'vitest';
import { readSpeedRamps } from '../../../features/video/review/speed-ramp-storage';
import { createReviewPrivacy } from '../../../features/video/review/annotation-effects/shape';
import { createQuickEditAdvancedState } from '../../../features/video/review/advanced/defaults';
import { planSequenceEdit } from '../../../features/video/review/montage/history';
import { sequenceFixture } from '../../../features/video/review/montage/test-support';
import {
  applyReviewOperation,
  replayReviewHistory,
  reviewDocumentBaseline,
  reviewAdvancedContentBaseline,
} from '../../../features/video/review/document';
import type { VideoWorkspace } from './contracts';
import { createHistoryRetentionWorkspace } from './history-retention.test-support';
import {
  compactVideoWorkspaceHistory,
  retainedWorkspaceReplacementStart,
} from './history-retention';
import { inspectVideoWorkspace } from './parser';
import {
  materializeAndInspectWorkspaceStorage,
  prepareRampWorkspaceStorage,
} from './storage-format';

it.each([0, 600, 1190])(
  'preserves current and every retained Undo/Redo result around cursor %i',
  (cursor) => {
    const admitted = inspectVideoWorkspace(
      createHistoryRetentionWorkspace({ fragments: 4, cursor })
    );
    if (!admitted.workspace || !admitted.document) throw new Error('Invalid scale proof');
    const { workspace, start } = compactVideoWorkspaceHistory(admitted.workspace);
    const restored = inspectVideoWorkspace(workspace);
    expect(restored.failure).toBeNull();
    expect(restored.document).toEqual(admitted.document);
    expect(workspace.history.length).toBeLessThanOrEqual(50);
    let expected = replayReviewHistory(
      admitted.workspace.history,
      start,
      workspace.source,
      reviewDocumentBaseline(admitted.workspace)
    );
    let actual = replayReviewHistory([], 0, workspace.source, reviewDocumentBaseline(workspace));
    for (let position = 0; position <= workspace.history.length; position++) {
      expect(actual).toEqual(expected);
      if (position < workspace.history.length) {
        actual = applyReviewOperation(actual, workspace.history[position]!, workspace.source);
        expected = applyReviewOperation(
          expected,
          admitted.workspace.history[start + position]!,
          workspace.source
        );
      }
    }
  }
);

it('folds sequence edits into the baseline without changing clip IDs or the retained redo', () => {
  const advanced = createQuickEditAdvancedState();
  const sequence = sequenceFixture();
  let serial = 0;
  const split = planSequenceEdit(
    sequence,
    { kind: 'split', trackId: 'screen', clipId: 'a1', time: 5 },
    () => 'split-' + ++serial
  )!;
  const input: VideoWorkspace = {
    aggregateId: 'review',
    sourceAssetId: 'bytes-A',
    source: { duration: 12, width: 1920, height: 1080, mimeType: 'video/webm', size: 100 },
    formatVersion: 5,
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    cursor: 55,
    project: {
      name: 'Recording',
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
    },
    advanced,
    baseline: {
      annotations: [],
      edits: [],
      canvasComments: [],
      sequence,
      advancedContent: reviewAdvancedContentBaseline(advanced),
    },
    history: [
      { id: 'split', at: 1, target: 'sequence', action: 'split', change: split.change },
      ...Array.from({ length: 60 }, (_, i) => ({
        id: 'note-' + i,
        at: i + 2,
        target: 'annotation' as const,
        before: null,
        after: { id: 'note-' + i, text: 'Memo', anchor: { kind: 'point' as const, time: 1 } },
      })),
    ],
  };
  const original = inspectVideoWorkspace(input);
  expect(original.failure).toBeNull();
  const { workspace, start, end } = compactVideoWorkspaceHistory(original.workspace!);
  expect(start).toBeGreaterThan(0);
  expect(workspace.formatVersion).toBe(5);
  expect(workspace.baseline?.sequence).toEqual(split.after);
  expect(retainedWorkspaceReplacementStart(input, workspace)).toBe(start);
  expect(inspectVideoWorkspace(workspace).document).toEqual(original.document);
  expect(workspace.history.slice(workspace.cursor)).toEqual(input.history.slice(input.cursor, end));
});

it('saves a valid oversized compound action as current baseline with no Undo refusal', () => {
  const advanced = createQuickEditAdvancedState();
  const base = reviewAdvancedContentBaseline(advanced);
  const before = {
    ...base,
    text: {
      version: 1 as const,
      fragments: Array.from({ length: 500 }, (_, index) => ({
        id: `unicode-${index}`,
        start: 1,
        end: 2,
        text: '界'.repeat(1600),
        originalText: '界'.repeat(1600),
        revision: 0,
        timingRevision: 0,
        alignment: 'manual' as const,
        timeDomain: 'result' as const,
        showInVideo: false,
      })),
    },
  };
  const after = {
    ...before,
    background: {
      enabled: true as const,
      type: 'solid' as const,
      color: '#123456ff',
      layout: { padding: 12, cornerRadius: 8 },
    },
  };
  const input: VideoWorkspace = {
    aggregateId: 'recording:oversized',
    formatVersion: 1,
    sourceAssetId: 'synthetic-source',
    source: { duration: 12, width: 640, height: 360, mimeType: 'video/webm', size: 15 },
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    advanced: { ...before, ui: advanced.ui },
    history: [{ id: 'compound', at: 1, target: 'advancedContent', before, after }],
    cursor: 1,
  };
  const admitted = inspectVideoWorkspace(input);
  if (!admitted.workspace || !admitted.document) throw new Error('Invalid oversized proof');
  expect(
    new TextEncoder().encode(JSON.stringify(admitted.workspace.history)).byteLength
  ).toBeGreaterThan(8 * 1024 * 1024);
  const { workspace } = compactVideoWorkspaceHistory(admitted.workspace);
  expect(workspace.history).toEqual([]);
  expect(workspace.cursor).toBe(0);
  expect(inspectVideoWorkspace(workspace).document).toEqual(admitted.document);
  expect(workspace.baseline?.advancedContent.text?.fragments).toHaveLength(500);
});

it('rejects a malformed complete baseline even when its first operation would remove the defect', () => {
  const old = createHistoryRetentionWorkspace({ fragments: 4 });
  const admitted = inspectVideoWorkspace(old);
  if (!admitted.workspace) throw new Error('Invalid baseline proof');
  const { workspace } = compactVideoWorkspaceHistory(admitted.workspace);
  const baseline = workspace.baseline;
  if (!baseline) throw new Error('Missing complete baseline');
  expect(
    inspectVideoWorkspace({
      ...workspace,
      baseline: {
        ...baseline,
        edits: [...baseline.edits, { ...baseline.edits[0], id: 'overlapping' }],
      },
    }).workspace
  ).toBeNull();
  expect(
    inspectVideoWorkspace({
      ...workspace,
      baseline: { ...baseline, annotations: [...baseline.annotations, baseline.annotations[0]] },
    }).workspace
  ).toBeNull();
});

it('retains project metadata through compaction and complete baseline admission', () => {
  const input = {
    ...createHistoryRetentionWorkspace({ fragments: 4, cursor: 600 }),
    formatVersion: 3,
    project: {
      name: 'Permanent project',
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2, trashedAt: 3 },
    },
  };
  const admitted = inspectVideoWorkspace(input);
  if (!admitted.workspace) throw new Error('Invalid project fixture');
  const compacted = compactVideoWorkspaceHistory(admitted.workspace);
  expect(compacted.start).toBeGreaterThan(0);
  expect(compacted.workspace.formatVersion).toBe(4);
  expect(inspectVideoWorkspace(compacted.workspace).workspace?.project).toEqual(input.project);
});

it('does not serialize unchanged admitted operations again for retention', () => {
  const admitted = inspectVideoWorkspace(createHistoryRetentionWorkspace({ fragments: 1 }));
  if (!admitted.workspace) throw new Error('Invalid proof');
  const retained = compactVideoWorkspaceHistory(admitted.workspace).workspace;
  const stringify = vi.spyOn(JSON, 'stringify');
  try {
    compactVideoWorkspaceHistory(retained);
    expect(stringify).not.toHaveBeenCalled();
  } finally {
    stringify.mockRestore();
  }
});

it('admits only a matching retained baseline after immutable operation reuse', () => {
  const admitted = inspectVideoWorkspace(createHistoryRetentionWorkspace({ fragments: 1 }));
  if (!admitted.workspace) throw new Error('Invalid proof');
  const previous = admitted.workspace;
  const compacted = compactVideoWorkspaceHistory(previous);
  const baseline = compacted.workspace.baseline;
  if (!baseline) throw new Error('Missing retained baseline');
  expect(retainedWorkspaceReplacementStart(previous, previous)).toBe(0);
  expect(retainedWorkspaceReplacementStart(previous, compacted.workspace)).toBe(compacted.start);
  expect(
    retainedWorkspaceReplacementStart(previous, {
      ...compacted.workspace,
      history: [],
      baseline: { ...baseline, annotations: [] },
    })
  ).toBeUndefined();
  expect(
    retainedWorkspaceReplacementStart(previous, {
      ...compacted.workspace,
      history: [{ ...compacted.workspace.history[0]!, id: 'unknown-step' }],
    })
  ).toBeUndefined();
  const empty = {
    ...compacted.workspace,
    history: [],
    cursor: 0,
    baseline: replayReviewHistory(
      previous.history,
      previous.cursor,
      previous.source,
      reviewDocumentBaseline(previous)
    ),
  };
  expect(retainedWorkspaceReplacementStart(previous, empty)).toBe(previous.cursor);
});

function longProject() {
  const advanced = createQuickEditAdvancedState();
  const history = Array.from({ length: 54 }, (_, i) => ({
    id: 'step-' + i,
    at: i + 1,
    target: 'annotation' as const,
    before: null,
    after: { id: 'note-' + i, text: 'Memo', anchor: { kind: 'point' as const, time: 1 } },
  }));
  return {
    aggregateId: 'project',
    sourceAssetId: 'bytes-A',
    source: { duration: 12, width: 1920, height: 1080, mimeType: 'video/webm', size: 100 },
    project: { name: 'Project', lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 } },
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    advanced,
    baseline: {
      annotations: [],
      edits: [],
      canvasComments: [],
      advancedContent: reviewAdvancedContentBaseline(advanced),
    },
    history,
    cursor: history.length,
  };
}

const ramp = {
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

it('keeps a review ramp exclusive to redo after folding older operations', () => {
  const base = longProject();
  const edit = {
    id: 'ramp',
    kind: 'speed',
    start: 2,
    end: 10,
    requestedStart: 2,
    requestedEnd: 10,
    rate: 4,
    audio: 'speed',
    ramp,
  };
  const last = { id: 'speed', at: 55, target: 'edit', before: null, after: edit };
  const input = { ...base, formatVersion: 6, history: [...base.history, last] };
  const original = inspectVideoWorkspace(input, readSpeedRamps);
  if (!original.workspace) throw new Error('Expected review with retained redo');
  const before = structuredClone(original.workspace);
  const { workspace, start } = compactVideoWorkspaceHistory(original.workspace);
  expect(start).toBeGreaterThan(0);
  expect(workspace.formatVersion).toBe(6);
  expect(workspace.baseline?.edits).toEqual([]);
  expect(workspace.history.slice(workspace.cursor)).toEqual([last]);
  expect(inspectVideoWorkspace(workspace).workspace).toBeNull();
  expect(inspectVideoWorkspace(workspace, readSpeedRamps).document).toEqual(original.document);
  const redo = inspectVideoWorkspace(
    { ...workspace, cursor: workspace.cursor + 1 },
    readSpeedRamps
  );
  expect(redo.document?.edits).toEqual([edit]);
  const stored = prepareRampWorkspaceStorage(original.workspace, (retained, current) => {
    expect(retained).toEqual(workspace);
    expect(current).toEqual(original.document);
    return [];
  });
  if (!stored) throw new Error('Expected compacted Review');
  expect(stored.head.formatVersion).toBe(9);
  expect(stored.head.historyStart).toBe(0);
  expect(stored.head.historyLength).toBe(workspace.history.length);
  const read = materializeAndInspectWorkspaceStorage(stored.head, stored.rows, readSpeedRamps);
  expect(read.inspected?.workspace).toEqual(workspace);
  expect(read.inspected?.document).toEqual(original.document);
  expect(original.workspace).toEqual(before);
});

it('preserves sequence version and the inherited mask window after the speed edit is gone', () => {
  const base = longProject();
  const shape = createReviewPrivacy(2, 2.4, 0, 'cover');
  const span = { start: 2, end: 3, offset: 0, rate: 4, ramp: { ...ramp, windowEnd: 0.4 } };
  const annotationEffects = {
    enabled: true,
    instances: [],
    shapeClips: [{ ...shape, visualAnchor: [span] }],
  };
  const advanced = { ...base.advanced, annotationEffects };
  const source = sequenceFixture();
  const row = source.tracks[0]!;
  const binding = {
    id: 'link',
    itemId: shape.id,
    kind: 'shape',
    position: 'layer',
    time: 'material',
  };
  const clip = { ...row.clips[0]!, bindings: [binding] };
  const sequence = { ...source, tracks: [{ ...row, clips: [clip] }] };
  const input = {
    ...base,
    formatVersion: 7,
    advanced,
    baseline: {
      ...base.baseline,
      sequence,
      advancedContent: { ...base.baseline.advancedContent, annotationEffects },
    },
  };
  const original = inspectVideoWorkspace(input, readSpeedRamps);
  if (!original.workspace) throw new Error('Expected sequence with a retained mask');
  const before = structuredClone(original.workspace);
  const { workspace, start } = compactVideoWorkspaceHistory(original.workspace);
  expect(start).toBeGreaterThan(0);
  expect(workspace.formatVersion).toBe(7);
  expect(workspace.baseline?.sequence?.tracks[0]?.clips[0]?.ramp).toBeUndefined();
  expect(workspace.advanced.annotationEffects?.shapeClips?.[0]?.visualAnchor).toEqual([span]);
  const stored = prepareRampWorkspaceStorage(original.workspace, () => []);
  if (!stored) throw new Error('Expected compacted Sequence');
  expect(stored.head.formatVersion).toBe(10);
  const read = materializeAndInspectWorkspaceStorage(stored.head, stored.rows, readSpeedRamps);
  expect(read.inspected?.workspace).toEqual(workspace);
  expect(read.inspected?.document).toEqual(original.document);
  expect(inspectVideoWorkspace(workspace).workspace).toBeNull();
  expect(inspectVideoWorkspace(workspace, readSpeedRamps).document).toEqual(original.document);
  expect(original.workspace).toEqual(before);
});

// Exercise rollover and refusal with a small budget; actual defaults have browser capacity proof.
vi.mock('../../../features/editor-history/policy', async (load) => ({
  ...(await load<typeof import('../../../features/editor-history/policy')>()),
  EDITOR_HISTORY_LIMITS: Object.freeze({ maxActions: 50, maxBytes: 8 * 1024 * 1024 }),
}));
