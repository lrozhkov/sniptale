import { expect, it, vi } from 'vitest';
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

// Exercise rollover and refusal with a small budget; actual defaults have browser capacity proof.
vi.mock('../../../features/editor-history/policy', async (load) => ({
  ...(await load<typeof import('../../../features/editor-history/policy')>()),
  EDITOR_HISTORY_LIMITS: Object.freeze({ maxActions: 50, maxBytes: 8 * 1024 * 1024 }),
}));
