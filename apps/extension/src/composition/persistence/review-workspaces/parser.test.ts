import { createHash } from 'node:crypto';
import { EDITOR_HISTORY_LIMITS } from '../../../features/editor-history/policy';
import { readSpeedRamps } from '../../../features/video/review/speed-ramp-storage';
import { readFileSync } from 'node:fs';
import { QUICK_EDIT_ADVANCED_SCHEMA_VERSION } from '../../../features/video/review/advanced/types';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { expect, it } from 'vitest';
import {
  createQuickEditAdvancedContent,
  createQuickEditAdvancedState,
} from '../../../features/video/review/advanced/defaults';
import {
  advanceAdmittedVideoWorkspaceMetadata,
  reviewOperationSupportsBaselineSchema,
  alignWorkspaceHistoryOperations,
  parseAdmittedVideoWorkspace,
  cloneAdmittedVideoWorkspace,
  getAdmittedVideoWorkspaceDocument,
  getAdmittedVideoWorkspaceSnapshot,
  inspectVideoWorkspace,
  parseVideoWorkspace,
  prepareCanonicalVideoWorkspaceAppend,
  tryAdmitLocalAdvancedContentAppend,
  tryAdmitLocalSourceEditAppend,
} from './parser';
import {
  materializeAndInspectWorkspaceStorage,
  workspaceStorageHead,
  workspaceStorageRows,
} from './storage-format';
import type { VideoWorkspace } from './contracts';
import { readReviewAnnotationEffectDocument } from '../../../features/video/review/annotation-effects/validation';
import type { ReviewAnnotationEffectSnapshot } from '../../../features/video/review/annotation-effects/types';
import { parseReviewOperation } from '../../../features/video/review/validation';
import type { ReviewOperation } from '../../../features/video/review/types';
import {
  replayReviewHistory,
  reviewAdvancedContentBaseline,
} from '../../../features/video/review/document';
import { buildReviewTimeMap } from '../../../features/video/review/timeline';
import { createCanvasComment } from '../../../features/video/review/comments';
import { createReviewPrivacy } from '../../../features/video/review/annotation-effects/shape';
import {
  differenceOfSequence,
  planSequenceEdit,
} from '../../../features/video/review/montage/history';
import { sequenceFixture } from '../../../features/video/review/montage/test-support';

function workspace() {
  return {
    aggregateId: 'private-record',
    sourceAssetId: 'private-asset',
    formatVersion: 1,
    source: { duration: 10, width: 640, height: 360, size: 6, mimeType: 'video/webm' },
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    cursor: 0,
    history: [],
    advanced: createQuickEditAdvancedState(),
  };
}

function projectWithSequence() {
  const input = workspace();
  const sequence = sequenceFixture(input.source.duration);
  const halfSpeed = planSequenceEdit(
    sequence,
    {
      kind: 'speed',
      trackIds: ['screen'],
      range: { start: 0, end: 10 },
      rate: 0.5,
    },
    () => 'slowed'
  )!;
  const baseline = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: reviewAdvancedContentBaseline(input.advanced),
  };
  const project = {
    name: 'Sequence',
    lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 1 },
  };
  const operation = {
    id: 'scale',
    at: 1,
    target: 'sequence',
    action: 'speed',
    change: halfSpeed.change,
  };
  return {
    legacy: { ...input, formatVersion: 4, project, baseline },
    next: { ...input, formatVersion: 5, project, baseline: { ...baseline, sequence } },
    operation,
    slowed: halfSpeed.after,
  };
}

it('gates sequence baselines and redo independently of legacy time edits and project metadata', () => {
  const { legacy, next, operation } = projectWithSequence();
  const cut = { id: 'cut', kind: 'cut', start: 1, end: 2, requestedStart: 1, requestedEnd: 2 };
  const old = { id: 'remove', target: 'edit', at: 2, before: null, after: cut };
  expect(parseVideoWorkspace({ ...legacy, history: [old] })).not.toBeNull();
  expect(parseVideoWorkspace({ ...next, history: [operation] })).not.toBeNull();
  for (const invalid of [
    { ...next, formatVersion: 6 },
    { ...next, formatVersion: 4 },
    { ...next, project: undefined },
    { ...next, baseline: undefined },
    { ...next, baseline: legacy.baseline },
    { ...next, baseline: { ...next.baseline, edits: [cut] } },
    { ...next, history: [old] },
    { ...legacy, history: [operation] },
    { ...next, history: [operation, { ...operation, id: 'repeat' }] },
  ]) {
    const before = structuredClone(invalid);
    expect(parseVideoWorkspace(invalid)).toBeNull();
    expect(invalid).toEqual(before);
  }
});

it('checks annotations and canvas comments against each sequence revision including redo', () => {
  const { next, operation, slowed } = projectWithSequence();
  const notes = [
    {
      id: 'n1',
      at: 2,
      target: 'annotation',
      before: null,
      after: { id: 'line', text: 'At 14 s', anchor: { kind: 'point', time: 14 } },
    },
    {
      id: 'n2',
      at: 3,
      target: 'canvasComment',
      before: null,
      after: createCanvasComment({ id: 'box', at: 14 }),
    },
  ];
  const history = [operation, ...notes];
  const end = inspectVideoWorkspace({ ...next, history, cursor: history.length });
  expect(end.failure).toBeNull();
  expect(end.document?.sequence).toEqual(slowed);
  expect(end.document?.annotations).toEqual([notes[0]!.after]);
  expect(end.document?.canvasComments).toEqual([notes[1]!.after]);
  expect(inspectVideoWorkspace({ ...next, history }).document).toEqual(next.baseline);
  for (const note of notes) {
    expect(inspectVideoWorkspace({ ...next, history: [note, operation] }).failure).toMatchObject({
      check: 'history-replay',
      operationIndex: 0,
      target: note.target,
    });
  }
});

it.each(['baseline', 'redo', 'editBatch', 'timelineDeleteBatch'] as const)(
  'requires the companion-clock schema for Freeze settings in %s',
  (placement) => {
    const advanced = createQuickEditAdvancedState();
    const content = reviewAdvancedContentBaseline(advanced);
    const freeze = {
      id: 'hold',
      kind: 'freeze' as const,
      start: 5,
      end: 5,
      requestedStart: 5,
      requestedEnd: 5,
      duration: 2,
      frameTime: 4.96,
      frameDuration: 0.04,
    };
    const changed = { ...freeze, shiftCamera: false, shiftAudio: true };
    const cut = {
      id: 'cut',
      kind: 'cut' as const,
      start: 2,
      end: 3,
      requestedStart: 2,
      requestedEnd: 3,
    };
    const quieter = {
      ...content,
      audio: { ...content.audio, original: { ...content.audio.original, volume: 0.5 } },
    };
    const value = (schemaVersion: number, stored: typeof freeze = changed) => {
      const step = { before: stored, after: null };
      const operations = [step, { before: cut, after: null }];
      const op = { id: 'command', at: 2 };
      return {
        ...workspace(),
        formatVersion: 4,
        project: {
          name: 'Freeze',
          lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
        },
        advanced: { ...advanced, schemaVersion },
        baseline: {
          edits: placement === 'redo' ? [freeze] : [stored, cut],
          annotations: [],
          canvasComments: [],
          advancedContent: { ...content, schemaVersion },
        },
        history:
          placement === 'baseline'
            ? []
            : [
                placement === 'redo'
                  ? { ...op, target: 'edit', before: freeze, after: { ...stored, duration: 3 } }
                  : placement === 'editBatch'
                    ? { ...op, target: 'editBatch', operations }
                    : {
                        ...op,
                        target: 'timelineDeleteBatch',
                        edits: [step],
                        before: content,
                        after: quieter,
                      },
              ],
      };
    };
    expect(inspectVideoWorkspace(value(48)).failure).toMatchObject({ check: 'advanced-state' });
    expect(inspectVideoWorkspace(value(QUICK_EDIT_ADVANCED_SCHEMA_VERSION)).failure).toBeNull();
    expect(inspectVideoWorkspace(value(48, freeze)).failure).toBeNull();
  }
);

it.each([0, 1, 2])(
  'returns the admitted document at cursor %s with complete redo validation',
  (cursor) => {
    const before = createQuickEditAdvancedContent();
    const muted = {
      ...before,
      audio: { ...before.audio, original: { ...before.audio.original, muted: true } },
    };
    const quieter = {
      ...muted,
      audio: { ...muted.audio, original: { ...muted.audio.original, volume: 0.5 } },
    };
    const raw = {
      ...workspace(),
      cursor,
      history: [
        { id: 'mute', at: 1, target: 'advancedContent', before, after: muted },
        { id: 'volume', at: 2, target: 'advancedContent', before: muted, after: quieter },
      ],
    };
    const original = structuredClone(raw);
    const result = inspectVideoWorkspace(raw);
    expect(result.failure).toBeNull();
    expect(result.workspace?.history).toHaveLength(2);
    expect(result.document?.advancedContent).toEqual([before, muted, quieter][cursor]);
    expect(raw).toEqual(original);
  }
);
it.each(['fixed', 'follow-video', undefined] as const)(
  'preserves schema 10 zoom policy %s when reopening the workspace',
  (zoomBehavior) => {
    const raw = workspace();
    const advanced = {
      ...raw.advanced,
      schemaVersion: 10,
      background: { enabled: false, ...(zoomBehavior ? { zoomBehavior } : {}) },
    };
    const result = inspectVideoWorkspace({ ...raw, advanced });
    expect(result.failure).toBeNull();
    expect(result.workspace?.advanced.background.zoomBehavior).toBe(zoomBehavior);
    expect(inspectVideoWorkspace(result.workspace).workspace).toEqual(result.workspace);
  }
);

it.each(['window', 'content'] as const)('reopens the new %s zoom policy', (zoomBehavior) => {
  const raw = workspace();
  const result = inspectVideoWorkspace({
    ...raw,
    advanced: { ...raw.advanced, background: { enabled: false, zoomBehavior } },
  });
  expect(result.failure).toBeNull();
  expect(result.workspace?.advanced.background.zoomBehavior).toBe(zoomBehavior);
});
it('identifies no-change history position in the retained redo suffix without content', () => {
  const content = createQuickEditAdvancedContent();
  const raw = {
    ...workspace(),
    history: [
      {
        id: 'private-operation',
        at: 1,
        target: 'advancedContent',
        before: content,
        after: content,
      },
    ],
  };
  const result = inspectVideoWorkspace(raw);
  expect(result.workspace).toBeNull();
  expect(result.document).toBeNull();
  expect(result.failure).toEqual({
    check: 'history-replay',
    reason: 'no-change',
    operationIndex: 0,
    target: 'advancedContent',
    cursor: 0,
    historyLength: 1,
  });
  expect(JSON.stringify(result.failure)).not.toMatch(/private|schemaVersion|regions/);
});
it('locates malformed and duplicate operations separately', () => {
  const operation = {
    id: 'private-operation',
    at: 1,
    target: 'annotation',
    before: null,
    after: { id: 'private-note', text: 'PRIVATE_CONTENT', anchor: { kind: 'point', time: 1 } },
  };
  expect(
    inspectVideoWorkspace({ ...workspace(), history: [operation, operation] }).failure
  ).toMatchObject({ check: 'history-operation', reason: 'duplicate-operation', operationIndex: 1 });
  expect(
    inspectVideoWorkspace({ ...workspace(), history: [{ secret: 'PRIVATE_CONTENT' }] }).failure
  ).toMatchObject({ check: 'history-operation', reason: 'invalid', operationIndex: 0 });
});
it('separates source and advanced-state validation while retaining strict admission', () => {
  expect(inspectVideoWorkspace({ ...workspace(), source: null }).failure?.check).toBe(
    'source-metadata'
  );
  expect(
    inspectVideoWorkspace({ ...workspace(), advanced: { schemaVersion: 999 } }).failure?.check
  ).toBe('advanced-state');
  expect(inspectVideoWorkspace(workspace()).failure).toBeNull();
});
it('bounds diagnostic counts and never copies arbitrary values', () => {
  const result = inspectVideoWorkspace({
    ...workspace(),
    cursor: 999999999,
    filename: 'PRIVATE_CONTENT',
  });
  expect(result.failure).toMatchObject({
    check: 'workspace-envelope',
    cursor: 1000000,
    historyLength: 0,
  });
  expect(JSON.stringify(result.failure)).not.toContain('PRIVATE_CONTENT');
});

it('opens legacy header history at every undo position without losing unrelated content', () => {
  const content = createQuickEditAdvancedContent();
  const first = { ...content, windowHeader: { kind: 'browser', title: 'Old tab' } };
  const renamed = { ...content, windowHeader: { kind: 'browser', title: 'Renamed tab' } };
  const changed = {
    ...renamed,
    audio: { ...content.audio, original: { ...content.audio.original, volume: 0.5 } },
  };
  const withoutHeader = { ...content, audio: changed.audio };
  const history = [
    { id: 'header-add', at: 1, target: 'advancedContent', before: content, after: first },
    { id: 'header-title', at: 2, target: 'advancedContent', before: first, after: renamed },
    { id: 'volume', at: 3, target: 'advancedContent', before: renamed, after: changed },
    {
      id: 'header-remove',
      at: 4,
      target: 'advancedContent',
      before: changed,
      after: withoutHeader,
    },
  ];
  for (let cursor = 0; cursor <= history.length; cursor++) {
    const raw = { ...workspace(), cursor, history };
    const original = structuredClone(raw);
    const result = inspectVideoWorkspace(raw);
    expect(result.failure).toBeNull();
    expect(result.workspace?.history.map((op) => op.id)).toEqual(['volume']);
    expect(result.workspace?.cursor).toBe(cursor >= 3 ? 1 : 0);
    if (!result.workspace) throw new Error('Legacy workspace admission failed');
    expect(result.document).toEqual(
      replayReviewHistory(
        result.workspace.history,
        result.workspace.cursor,
        result.workspace.source,
        reviewAdvancedContentBaseline(result.workspace.advanced)
      )
    );
    expect(inspectVideoWorkspace(result.workspace).workspace).toEqual(result.workspace);
    expect(raw).toEqual(original);
  }
});

it('does not hide corrupt before-values or unrelated no-ops behind a discarded header', () => {
  const content = createQuickEditAdvancedContent();
  const legacy = { ...content, windowHeader: { kind: 'browser', title: 'Old' } };
  const operation = {
    id: 'header',
    at: 1,
    target: 'advancedContent',
    before: content,
    after: legacy,
  };
  const stale = {
    ...content,
    audio: { ...content.audio, original: { ...content.audio.original, volume: 0.3 } },
  };
  expect(
    inspectVideoWorkspace({
      ...workspace(),
      history: [
        { ...operation, before: stale, after: { ...stale, windowHeader: legacy.windowHeader } },
      ],
    }).failure
  ).toMatchObject({ check: 'history-replay', reason: 'before-mismatch', operationIndex: 0 });
  expect(
    inspectVideoWorkspace({ ...workspace(), history: [{ ...operation, before: legacy }] }).failure
  ).toMatchObject({ check: 'history-replay', reason: 'no-change' });
  expect(
    inspectVideoWorkspace({
      ...workspace(),
      history: [operation, { ...operation, id: 'corrupt', before: content, after: content }],
    }).failure
  ).toMatchObject({ check: 'history-replay', reason: 'no-change', operationIndex: 1 });
  expect(
    inspectVideoWorkspace({ ...workspace(), history: [operation, operation] }).failure
  ).toMatchObject({ reason: 'duplicate-operation', operationIndex: 1 });
  expect(
    inspectVideoWorkspace({
      ...workspace(),
      history: [
        {
          ...operation,
          after: { ...legacy, windowHeader: { ...legacy.windowHeader, theme: 'invalid' } },
        },
      ],
    }).failure
  ).toMatchObject({ check: 'history-operation', operationIndex: 0 });
});

it('retains current header operations and the baseline header when reopening', () => {
  const content = createQuickEditAdvancedContent();
  const after = { ...content, windowHeader: { ...DEFAULT_WINDOW_HEADER, title: 'Current' } };
  const operation = { id: 'modern', at: 1, target: 'advancedContent', before: content, after };
  const parsed = inspectVideoWorkspace({ ...workspace(), cursor: 1, history: [operation] });
  expect(parsed.failure).toBeNull();
  expect(parsed.workspace?.history).toEqual([operation]);
  expect(parsed.workspace?.cursor).toBe(1);
  const baseline = inspectVideoWorkspace({
    ...workspace(),
    advanced: { ...workspace().advanced, windowHeader: after.windowHeader },
  });
  expect(baseline.workspace?.advanced.windowHeader).toEqual(after.windowHeader);
});

it.each([0, 1, 2, 3])(
  'reopens mixed compact and full content history at cursor %s without writes',
  (cursor) => {
    const before = createQuickEditAdvancedContent();
    const first = { ...before, actionsEnabled: false };
    const muted = { ...first, audio: { ...first.audio, original: { muted: true, volume: 0.5 } } };
    const final = { ...muted, actionsEnabled: true };
    const raw = {
      ...workspace(),
      cursor,
      history: [
        { id: 'content', at: 1, target: 'advancedContent', before, after: first },
        {
          id: 'gain',
          at: 2,
          target: 'sourceAudio',
          before: { muted: false, volume: 1 },
          after: { muted: true, volume: 0.5 },
        },
        { id: 'compound', at: 3, target: 'advancedContent', before: muted, after: final },
      ],
    };
    const original = structuredClone(raw);
    const admitted = inspectVideoWorkspace(raw);
    expect(admitted.failure).toBeNull();
    expect(admitted.document?.advancedContent).toEqual([before, first, muted, final][cursor]);
    expect(admitted.workspace?.history).toHaveLength(3);
    expect(inspectVideoWorkspace(admitted.workspace).workspace).toEqual(admitted.workspace);
    expect(raw).toEqual(original);
  }
);
it('rejects stale compact gain in unapplied redo and leaves raw history intact', () => {
  const raw = {
    ...workspace(),
    history: [
      {
        id: 'gain',
        at: 1,
        target: 'sourceAudio',
        before: { muted: true, volume: 1 },
        after: { muted: false, volume: 0.5 },
      },
    ],
  };
  const original = structuredClone(raw);
  expect(inspectVideoWorkspace(raw)).toMatchObject({
    workspace: null,
    document: null,
    failure: {
      check: 'history-replay',
      reason: 'before-mismatch',
      operationIndex: 0,
      target: 'sourceAudio',
    },
  });
  expect(raw).toEqual(original);
});

it.each([3, 4])(
  'admits permanent project metadata in logical format %s without modifying input',
  (formatVersion) => {
    const raw = {
      ...workspace(),
      formatVersion,
      ...(formatVersion === 4
        ? {
            baseline: {
              annotations: [],
              edits: [],
              canvasComments: [],
              advancedContent: createQuickEditAdvancedContent(),
            },
          }
        : {}),
      project: {
        name: 'Retained project',
        lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2, trashedAt: 3 },
      },
    };
    const before = structuredClone(raw);
    const admitted = inspectVideoWorkspace(raw);
    expect(admitted.failure).toBeNull();
    expect(admitted.workspace?.project).toEqual(raw.project);
    expect(inspectVideoWorkspace(admitted.workspace).workspace).toEqual(admitted.workspace);
    expect(raw).toEqual(before);
  }
);

it.each([
  undefined,
  null,
  { name: '', lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 } },
  { name: 'x'.repeat(257), lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 } },
  { name: 'Project', lifecycle: { storageClass: 'temporary', savedAt: null, updatedAt: 1 } },
  { name: 'Project', lifecycle: { storageClass: 'library', savedAt: null, updatedAt: 1 } },
  { name: 'Project', lifecycle: { storageClass: 'library', savedAt: -1, updatedAt: 1 } },
  { name: 'Project', lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: -1 } },
  {
    name: 'Project',
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1, trashedAt: -1 },
  },
])('rejects invalid project metadata without exposing values in diagnostics', (project) => {
  const raw = { ...workspace(), formatVersion: 3, project };
  const before = structuredClone(raw);
  const result = inspectVideoWorkspace(raw);
  expect(result.workspace).toBeNull();
  expect(result.failure).toMatchObject({ check: 'project-metadata', reason: 'invalid' });
  expect(JSON.stringify(result.failure)).not.toContain('Project');
  expect(raw).toEqual(before);
});

it.each([1, 2, 5])(
  'refuses project metadata in legacy or future logical format %s',
  (formatVersion) => {
    expect(
      inspectVideoWorkspace({
        ...workspace(),
        formatVersion,
        project: {
          name: 'Project',
          lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
        },
      }).workspace
    ).toBeNull();
  }
);

it('keeps transient history admission equivalent for current, redo and refused graphs', () => {
  const note = { id: 'note', text: 'Original', anchor: { kind: 'point', time: 1 } };
  const operation = { id: 'add-note', at: 1, target: 'annotation', before: null, after: note };
  const edit = {
    id: 'edit-note',
    at: 2,
    target: 'annotation',
    before: note,
    after: { ...note, text: 'Updated' },
  };
  const valid = { ...workspace(), history: [operation, edit], cursor: 1 };
  for (const input of [
    valid,
    { ...valid, cursor: 0 },
    { ...valid, cursor: 2 },
    { ...valid, history: [operation, { ...edit, before: { ...note, text: 'Mismatch' } }] },
    { ...valid, history: [operation, { ...edit, id: operation.id }] },
    { ...valid, history: [operation, { ...edit, after: { ...note, text: 42 } }] },
  ]) {
    expect(inspectVideoWorkspace(input, 'transient')).toEqual(inspectVideoWorkspace(input));
  }
  const result = inspectVideoWorkspace(valid, 'transient');
  expect(result.workspace).not.toBeNull();
  expect(Object.isFrozen(result.workspace?.history[0])).toBe(false);
});

it('keeps the compatibility parser usable as a direct array callback', () => {
  const input = workspace();
  expect([input].map(parseVideoWorkspace)).toEqual([inspectVideoWorkspace(input).workspace]);
});

it.each([2, 3])(
  'reopens legacy Cut -> edited textClip history at cursor %s including redo tail without before-mismatch',
  async (cursor) => {
    const { createReviewAnnotationTextClip } =
      await import('../../../features/video/review/annotation-effects/text-animation');
    const { buildReviewTimeMap } = await import('../../../features/video/review/timeline');
    const base = createQuickEditAdvancedContent();
    const clip = createReviewAnnotationTextClip('t1', 'Old', 4, 7, 0);
    const withClip = {
      ...base,
      annotationEffects: { enabled: true, instances: [], textClips: [clip] },
    };
    const cut = {
      id: 'legacy-cut',
      kind: 'cut' as const,
      start: 1,
      end: 2,
      requestedStart: 1,
      requestedEnd: 2,
    };
    const afterCut = {
      ...withClip,
      audio: { ...withClip.audio, voiceoverSegments: buildReviewTimeMap(10, [cut]) },
    };
    const edited = {
      ...afterCut,
      annotationEffects: {
        ...afterCut.annotationEffects,
        textClips: [{ ...clip, text: 'Edited' }],
      },
    };
    const raw = {
      ...workspace(),
      formatVersion: 3,
      project: {
        name: 'Retained project',
        lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2 },
      },
      cursor,
      history: [
        { id: 'op0', at: 1, target: 'advancedContent', before: base, after: withClip },
        {
          id: 'op1',
          at: 2,
          target: 'edit',
          before: null,
          after: cut,
          preserveFocusAnchors: true,
          preserveUnderCuts: true,
          preserveVisualAnchors: true,
          preserveVoiceoverAnchors: true,
          preserveTextAnchors: true,
          preserveResultText: true,
          normalizeVoiceoverTempo: true,
        },
        { id: 'op2', at: 3, target: 'advancedContent', before: afterCut, after: edited },
      ],
    };
    const original = structuredClone(raw);
    const result = inspectVideoWorkspace(raw);
    expect(result.failure).toBeNull();
    expect(result.workspace).not.toBeNull();
    expect(result.workspace?.history.map((op) => op.id)).toEqual(['op0', 'op1', 'op2']);
    const op1 = result.workspace?.history[1];
    expect(op1?.target).toBe('edit');
    if (op1?.target === 'edit') expect(op1.preserveAnnotationTextAnchors).toBeUndefined();
    const reopenedClip = result.document?.advancedContent.annotationEffects?.textClips?.[0];
    expect(reopenedClip?.visualAnchor).toBeUndefined();
    expect(reopenedClip && 'visualAnchor' in reopenedClip).toBe(false);
    expect(reopenedClip?.text).toBe(cursor === 3 ? 'Edited' : 'Old');
    expect(raw).toEqual(original);
  }
);

it('enforces projected text work on portable baselines, redo tails, and disjoint scalar layouts', async () => {
  const { createReviewAnnotationTextClip } =
    await import('../../../features/video/review/annotation-effects/text-animation');
  const full = 'Д'.repeat(4096);
  const a = {
    ...createReviewAnnotationTextClip('a', full, 4, 8, 0),
    visualAnchor: [{ start: 4, end: 8, offset: 0, rate: 1 }],
  };
  const b = createReviewAnnotationTextClip('b', full, 0, 4, 1);
  const c = createReviewAnnotationTextClip('c', full, 0, 4, 2);
  const bLater = createReviewAnnotationTextClip('b-later', full, 4, 8, 1);
  const cLater = createReviewAnnotationTextClip('c-later', full, 4, 8, 2);
  const cut = {
    id: 'cut-1',
    kind: 'cut' as const,
    start: 0,
    end: 4,
    requestedStart: 0,
    requestedEnd: 4,
  };
  const project = {
    name: 'Retained project',
    lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 2 },
  };
  const base = createQuickEditAdvancedState();
  const baseContent = reviewAdvancedContentBaseline(base);

  // 1. Over-budget raw complete baseline (formatVersion 4, empty history) is rejected without leaking text.
  const overAdvanced = {
    ...base,
    annotationEffects: { enabled: true, instances: [], textClips: [a, b, c] },
  };
  const overBaseline = inspectVideoWorkspace({
    ...workspace(),
    formatVersion: 4,
    project,
    advanced: overAdvanced,
    baseline: {
      annotations: [],
      edits: [cut],
      canvasComments: [],
      advancedContent: reviewAdvancedContentBaseline(overAdvanced),
    },
    history: [],
    cursor: 0,
  });
  expect(overBaseline.workspace).toBeNull();
  expect(overBaseline.failure).toMatchObject({ check: 'history-replay', reason: 'text-invalid' });
  expect(JSON.stringify(overBaseline.failure)).not.toContain('Д');

  // 2. Over-budget operation in inactive redo tail (cursor 1 of 2) is rejected.
  const withValidClips = {
    ...baseContent,
    annotationEffects: { enabled: true, instances: [], textClips: [a, b, c] },
  };
  const overRedo = inspectVideoWorkspace({
    ...workspace(),
    formatVersion: 3,
    project,
    cursor: 1,
    history: [
      { id: 'op0', at: 1, target: 'advancedContent', before: baseContent, after: withValidClips },
      {
        id: 'op1',
        at: 2,
        target: 'edit',
        before: null,
        after: {
          id: 'speed-1',
          kind: 'speed',
          start: 0,
          end: 8,
          requestedStart: 0,
          requestedEnd: 8,
          rate: 2,
          audio: 'mute',
        },
      },
    ],
  });
  expect(overRedo.workspace).toBeNull();
  expect(overRedo.failure).toMatchObject({
    check: 'history-replay',
    reason: 'text-invalid',
    operationIndex: 1,
    target: 'edit',
  });

  // 3. Disjoint projected layout ([0,4) vs [4,8)) with overlapping stored scalars [4,8] is admitted.
  const disjointAdvanced = {
    ...base,
    annotationEffects: { enabled: true, instances: [], textClips: [a, bLater, cLater] },
  };
  const admitted = inspectVideoWorkspace({
    ...workspace(),
    formatVersion: 4,
    project,
    advanced: disjointAdvanced,
    baseline: {
      annotations: [],
      edits: [cut],
      canvasComments: [],
      advancedContent: reviewAdvancedContentBaseline(disjointAdvanced),
    },
    history: [],
    cursor: 0,
  });
  expect(admitted.failure).toBeNull();
  expect(admitted.document?.advancedContent.annotationEffects?.textClips).toEqual([
    a,
    bLater,
    cLater,
  ]);
});

it('gates preserveAnnotationTextAnchors and textClip visualAnchor on raw schema v43 envelopes', async () => {
  const { createReviewAnnotationTextClip } =
    await import('../../../features/video/review/annotation-effects/text-animation');
  const project = {
    name: 'Retained project',
    lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 2 },
  };
  const baseV43 = createQuickEditAdvancedState();
  const baseV42 = { ...baseV43, schemaVersion: 42 };
  const baseContentV43 = reviewAdvancedContentBaseline(baseV43);
  const baseContentV42 = { ...baseContentV43, schemaVersion: 42 };
  const cut = {
    id: 'cut-1',
    kind: 'cut' as const,
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
  };
  const flaggedCutOp = {
    id: 'op-flagged-cut',
    at: 2,
    target: 'edit' as const,
    before: null,
    after: cut,
    preserveVisualAnchors: true as const,
    preserveAnnotationTextAnchors: true as const,
  };
  const legacyCutOp = {
    id: 'op-legacy-cut',
    at: 2,
    target: 'edit' as const,
    before: null,
    after: cut,
  };
  const unanchoredClip = createReviewAnnotationTextClip('t1', 'Legacy', 4, 7, 0);
  const anchoredClip = {
    ...unanchoredClip,
    visualAnchor: [{ start: 4, end: 7, offset: 0, rate: 1 }],
  };

  // 1. Valid pre-flag v42 workspace (format 4 complete baseline + unapplied redo) loads cleanly.
  const validV42 = {
    ...workspace(),
    formatVersion: 4,
    project,
    advanced: {
      ...baseV42,
      annotationEffects: { enabled: true, instances: [], textClips: [unanchoredClip] },
    },
    baseline: {
      annotations: [],
      edits: [],
      canvasComments: [],
      advancedContent: {
        ...baseContentV42,
        annotationEffects: { enabled: true, instances: [], textClips: [unanchoredClip] },
      },
    },
    history: [legacyCutOp],
    cursor: 0,
  };
  const validV42Copy = structuredClone(validV42);
  const admittedV42 = inspectVideoWorkspace(validV42);
  expect(admittedV42.failure).toBeNull();
  expect(admittedV42.workspace?.advanced.schemaVersion).toBe(QUICK_EDIT_ADVANCED_SCHEMA_VERSION);
  expect(admittedV42.workspace?.baseline?.advancedContent.schemaVersion).toBe(
    QUICK_EDIT_ADVANCED_SCHEMA_VERSION
  );
  expect(validV42).toEqual(validV42Copy);

  // 2. Reject preserveAnnotationTextAnchors under raw v42 envelope even with no textClips (active or redo).
  for (const cursor of [0, 1]) {
    const oldAdvanced = inspectVideoWorkspace({
      ...workspace(),
      formatVersion: 3,
      project,
      advanced: baseV42,
      history: [flaggedCutOp],
      cursor,
    });
    expect(oldAdvanced.workspace).toBeNull();
    expect(oldAdvanced.failure).toMatchObject({ check: 'advanced-state', reason: 'invalid' });
  }

  // 3. Reject preserveAnnotationTextAnchors when raw advanced is omitted (legacy format 1).
  const { advanced: _omittedAdvanced, ...withoutAdvanced } = workspace();
  const missingAdvanced = inspectVideoWorkspace({
    ...withoutAdvanced,
    formatVersion: 1,
    history: [flaggedCutOp],
    cursor: 1,
  });
  expect(missingAdvanced.workspace).toBeNull();
  expect(missingAdvanced.failure).toMatchObject({ check: 'advanced-state', reason: 'invalid' });

  // 4. Reject preserveAnnotationTextAnchors when complete baseline raw schemaVersion is 42.
  const oldBaseline = inspectVideoWorkspace({
    ...workspace(),
    formatVersion: 4,
    project,
    advanced: baseV43,
    baseline: {
      annotations: [],
      edits: [],
      canvasComments: [],
      advancedContent: baseContentV42,
    },
    history: [flaggedCutOp],
    cursor: 1,
  });
  expect(oldBaseline.workspace).toBeNull();
  expect(oldBaseline.failure).toMatchObject({ check: 'advanced-state', reason: 'invalid' });

  // 5. Reject textClip visualAnchor under raw v42 in advanced or redo history operation.
  expect(
    inspectVideoWorkspace({
      ...workspace(),
      formatVersion: 3,
      project,
      advanced: {
        ...baseV42,
        annotationEffects: { enabled: true, instances: [], textClips: [anchoredClip] },
      },
      history: [],
      cursor: 0,
    }).workspace
  ).toBeNull();
  expect(
    inspectVideoWorkspace({
      ...workspace(),
      formatVersion: 3,
      project,
      advanced: baseV43,
      history: [
        {
          id: 'op-old-anchor',
          at: 1,
          target: 'advancedContent',
          before: baseContentV42,
          after: {
            ...baseContentV42,
            annotationEffects: { enabled: true, instances: [], textClips: [anchoredClip] },
          },
        },
      ],
      cursor: 0,
    }).workspace
  ).toBeNull();

  // 6. Admit preserveAnnotationTextAnchors under raw v43 envelope even with zero textClips.
  const validV43 = inspectVideoWorkspace({
    ...workspace(),
    formatVersion: 4,
    project,
    advanced: baseV43,
    baseline: {
      annotations: [],
      edits: [],
      canvasComments: [],
      advancedContent: baseContentV43,
    },
    history: [flaggedCutOp],
    cursor: 1,
  });
  expect(validV43.failure).toBeNull();
  expect(validV43.workspace?.history[0]).toMatchObject({
    id: 'op-flagged-cut',
    preserveVisualAnchors: true,
    preserveAnnotationTextAnchors: true,
  });
});

it('rejects flag-only preserveAnnotationTextAnchors without preserveVisualAnchors as history-operation', () => {
  const project = {
    name: 'Retained project',
    lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 2 },
  };
  const baseV43 = createQuickEditAdvancedState();
  const baseV42 = { ...baseV43, schemaVersion: 42 };
  const flagOnlyCutOp = {
    id: 'op-flag-only-cut',
    at: 2,
    target: 'edit' as const,
    before: null,
    after: {
      id: 'cut-1',
      kind: 'cut' as const,
      start: 1,
      end: 2,
      requestedStart: 1,
      requestedEnd: 2,
    },
    preserveAnnotationTextAnchors: true as const,
  };
  for (const advanced of [baseV43, baseV42]) {
    const rejected = inspectVideoWorkspace({
      ...workspace(),
      formatVersion: 3,
      project,
      advanced,
      history: [flagOnlyCutOp],
      cursor: 1,
    });
    expect(rejected.workspace).toBeNull();
    expect(rejected.failure).toMatchObject({
      check: 'history-operation',
      reason: 'invalid',
      operationIndex: 0,
    });
  }
});

it('refuses non-canonical text anchors and excess projected work across v43 import, replay, and append', async () => {
  const { createReviewAnnotationTextClip } =
    await import('../../../features/video/review/annotation-effects/text-animation');
  const project = {
    name: 'Bounded projection',
    lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 2 },
  };
  const baseV43 = createQuickEditAdvancedState();
  const baseContent = reviewAdvancedContentBaseline(baseV43);
  const full = 'Д'.repeat(4096);
  const repeatedSpans = [
    { start: 0, end: 2, offset: 0, rate: 1 },
    { start: 0, end: 2, offset: 2, rate: 1 },
  ];

  // 1. Overlapping physical spans are rejected at parser admission even when disabled or blank.
  for (const clip of [
    {
      ...createReviewAnnotationTextClip('dup-on', 'Title', 0, 4, 0),
      visualAnchor: repeatedSpans,
    },
    {
      ...createReviewAnnotationTextClip('dup-off', '', 0, 4, 0),
      enabled: false,
      visualAnchor: repeatedSpans,
    },
  ]) {
    const advanced = {
      ...baseV43,
      annotationEffects: { enabled: true, instances: [], textClips: [clip] },
    };
    const rejected = inspectVideoWorkspace({
      ...workspace(),
      formatVersion: 4,
      project,
      advanced,
      baseline: {
        annotations: [],
        edits: [],
        canvasComments: [],
        advancedContent: reviewAdvancedContentBaseline(advanced),
      },
      history: [],
      cursor: 0,
    });
    expect(rejected.workspace).toBeNull();
  }

  // 2. Multi-edit Speed + Freeze + Cut valid v43 workspace is admitted; normal append over budget is refused.
  const speed = {
    id: 'spd-1',
    kind: 'speed' as const,
    start: 0,
    end: 4,
    requestedStart: 0,
    requestedEnd: 4,
    rate: 2,
    audio: 'mute' as const,
  };
  const freeze = {
    id: 'hold-1',
    kind: 'freeze' as const,
    start: 4,
    end: 4,
    requestedStart: 4,
    requestedEnd: 4,
    duration: 2,
    frameTime: 4,
    frameDuration: 0.04,
  };
  const clipA = {
    ...createReviewAnnotationTextClip('a', full, 0, 4, 0),
    visualAnchor: [
      { start: 0, end: 4, offset: 0, rate: 2 },
      { start: 0, end: 2, offset: 2, rate: 1, freezeId: 'hold-1', sourceTime: 4 },
    ],
  };
  const clipB = createReviewAnnotationTextClip('b', full, 0, 4, 1);
  const validAdvanced = {
    ...baseV43,
    annotationEffects: { enabled: true, instances: [], textClips: [clipA, clipB] },
  };
  const admitted = inspectVideoWorkspace({
    ...workspace(),
    formatVersion: 4,
    project,
    advanced: validAdvanced,
    baseline: {
      annotations: [],
      edits: [speed, freeze],
      canvasComments: [],
      advancedContent: reviewAdvancedContentBaseline(validAdvanced),
    },
    history: [],
    cursor: 0,
  });
  expect(admitted.failure).toBeNull();
  expect(admitted.workspace).not.toBeNull();

  const clipC = createReviewAnnotationTextClip('c', 'Extra', 0, 1, 2);
  const overContent = {
    ...reviewAdvancedContentBaseline(validAdvanced),
    annotationEffects: { enabled: true, instances: [], textClips: [clipA, clipB, clipC] },
  };
  const overOp = {
    id: 'op-over',
    at: 2,
    target: 'advancedContent' as const,
    before: baseContent,
    after: overContent,
  };
  expect(
    prepareCanonicalVideoWorkspaceAppend(admitted.workspace!, overOp, undefined, {
      ...admitted.document!,
      advancedContent: overContent,
    })
  ).toBeNull();
});

it('rejects v43 cut replay that generates a zero-width text anchor and admits normal append/reopen', async () => {
  const { createReviewAnnotationTextClip } =
    await import('../../../features/video/review/annotation-effects/text-animation');
  const project = {
    name: 'Generated anchor guard',
    lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 2 },
  };
  const priorCut = {
    id: 'cut-prior',
    kind: 'cut' as const,
    start: 0,
    end: 9,
    requestedStart: 0,
    requestedEnd: 9,
  };
  const nextCut = {
    id: 'cut-next',
    kind: 'cut' as const,
    start: 9,
    end: 9.25,
    requestedStart: 9,
    requestedEnd: 9.25,
  };
  const cutOp = {
    id: 'op-cut-anchor',
    at: 2,
    target: 'edit' as const,
    before: null,
    after: nextCut,
    preserveVisualAnchors: true as const,
    preserveAnnotationTextAnchors: true as const,
  };
  const makeWorkspace = (start: number, end: number) => {
    const clip = createReviewAnnotationTextClip('title', 'Title', start, end, 0);
    const advanced = {
      ...createQuickEditAdvancedState(),
      annotationEffects: { enabled: true, instances: [], textClips: [clip] },
    };
    return {
      ...workspace(),
      formatVersion: 4 as const,
      project,
      advanced,
      baseline: {
        annotations: [],
        edits: [priorCut],
        canvasComments: [],
        advancedContent: reviewAdvancedContentBaseline(advanced),
      },
      history: [cutOp],
      cursor: 1,
    };
  };

  // Unrepresentable tiny title [0.5, 0.5000000000000001] collapses to zero-width span and is refused atomically.
  const rejected = inspectVideoWorkspace(makeWorkspace(0.5, 0.5000000000000001));
  expect(rejected.workspace).toBeNull();
  expect(rejected.failure).toMatchObject({
    check: 'history-replay',
    reason: 'text-invalid',
    operationIndex: 0,
    target: 'edit',
  });

  // Legitimate common title [0.25, 0.75] anchors cleanly, appends a follow-up edit, and reopens.
  const admitted = inspectVideoWorkspace(makeWorkspace(0.25, 0.75));
  expect(admitted.failure).toBeNull();
  const anchored = admitted.document!.advancedContent.annotationEffects!.textClips![0]!;
  expect(anchored.visualAnchor).toEqual([{ start: 9.25, end: 9.75, offset: 0, rate: 1 }]);
  const editedContent = {
    ...admitted.document!.advancedContent,
    annotationEffects: {
      enabled: true,
      instances: [],
      textClips: [{ ...anchored, text: 'Updated' }],
    },
  };
  const editOp = {
    id: 'op-edit-title',
    at: 3,
    target: 'advancedContent' as const,
    before: admitted.document!.advancedContent,
    after: editedContent,
  };
  const appended = prepareCanonicalVideoWorkspaceAppend(admitted.workspace!, editOp, undefined, {
    ...admitted.document!,
    advancedContent: editedContent,
  });
  expect(appended).not.toBeNull();
  const reopened = inspectVideoWorkspace(appended);
  expect(reopened.failure).toBeNull();
  expect(reopened.document?.advancedContent.annotationEffects?.textClips?.[0]?.text).toBe(
    'Updated'
  );
});

it.each([0, 1])('admits Freeze audio Cut at cursor %s only in schema 48', (cursor) => {
  const advanced = createQuickEditAdvancedState();
  const content = reviewAdvancedContentBaseline(advanced);
  content.audio.music = [
    {
      id: 'music',
      assetId: 'project-asset:music',
      timeDomain: 'result',
      timelineStart: 2.4,
      duration: 7,
      sourceOffset: 0.25,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    },
  ];
  const freeze = {
    id: 'hold',
    kind: 'freeze' as const,
    start: 5,
    end: 5,
    requestedStart: 5,
    requestedEnd: 5,
    duration: 2,
    frameTime: 5,
    frameDuration: 0.1,
  };
  const raw = {
    ...workspace(),
    formatVersion: 4,
    project: {
      name: 'Freeze audio',
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
    },
    advanced,
    baseline: { edits: [freeze], annotations: [], canvasComments: [], advancedContent: content },
    cursor,
    history: [
      {
        id: 'cut',
        at: 2,
        target: 'edit',
        before: null,
        after: { id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
        preserveVoiceoverAnchors: true,
        preserveAudioAnchors: true,
        preserveHeldAudioAnchors: true,
      },
    ],
  };
  const admitted = inspectVideoWorkspace(raw);
  expect(admitted.failure).toBeNull();
  expect(admitted.workspace?.history).toMatchObject([{ preserveHeldAudioAnchors: true }]);
  if (cursor === 1) {
    const derived = admitted.document!.advancedContent;
    expect(derived.audio.music[0]?.freezePlacement).toContainEqual({
      start: 0,
      end: 2,
      offset: 2.6,
      rate: 1,
      freezeId: 'hold',
      sourceTime: 5,
    });
    const compacted = {
      ...raw,
      advanced: { ...advanced, ...derived },
      cursor: 0,
      history: [],
      baseline: admitted.document,
    };
    expect(inspectVideoWorkspace(compacted).document?.advancedContent.audio.music).toEqual(
      derived.audio.music
    );
    const malformed = structuredClone(derived);
    malformed.audio.music[0]!.freezePlacement![0]!.rate = 1.1;
    expect(
      inspectVideoWorkspace({
        ...compacted,
        advanced: { ...advanced, ...malformed },
        baseline: { ...admitted.document, advancedContent: malformed },
      }).workspace
    ).toBeNull();
    expect(
      inspectVideoWorkspace({
        ...compacted,
        baseline: { ...admitted.document, advancedContent: { ...derived, schemaVersion: 47 } },
      }).workspace
    ).toBeNull();
  }
  expect(
    inspectVideoWorkspace({ ...raw, advanced: { ...advanced, schemaVersion: 47 } }).workspace
  ).toBeNull();
  expect(
    inspectVideoWorkspace({
      ...raw,
      history: [{ ...raw.history[0], preserveAudioAnchors: undefined }],
    }).workspace
  ).toBeNull();
  expect(
    inspectVideoWorkspace({
      ...raw,
      baseline: { ...raw.baseline, advancedContent: { ...content, schemaVersion: 47 } },
    }).workspace
  ).toBeNull();
});

it('fences preserveAudioAnchors on schema v44 while replaying legacy v43 audio Cuts', () => {
  const project = {
    name: 'Audio anchor fence',
    lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 2 },
  };
  const clip = (id: string, timelineStart: number, duration: number) => ({
    id,
    assetId: `project-asset:${id}`,
    timelineStart,
    sourceOffset: 0,
    duration,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    timeDomain: 'result' as const,
  });
  const baseV43 = { ...createQuickEditAdvancedState(), schemaVersion: 43 };
  const baseContentV43 = {
    ...reviewAdvancedContentBaseline(createQuickEditAdvancedState()),
    schemaVersion: 43,
  };
  const withAudioV43 = {
    ...baseContentV43,
    audio: {
      ...baseContentV43.audio,
      music: [clip('m-in', 2.5, 1.2), clip('m-across', 4.2, 2), clip('m-after', 8, 1.5)],
      voiceover: [clip('v-in', 2.5, 1.2), clip('v-across', 4.2, 2), clip('v-after', 8, 1.5)],
    },
  };
  const cut = {
    id: 'cut-1',
    kind: 'cut' as const,
    start: 2,
    end: 5,
    requestedStart: 2,
    requestedEnd: 5,
  };
  const legacyCutOp = {
    id: 'op-legacy-cut',
    at: 2,
    target: 'edit' as const,
    before: null,
    after: cut,
    preserveVoiceoverAnchors: true as const,
  };
  const afterLegacyCut = {
    ...withAudioV43,
    audio: {
      ...withAudioV43.audio,
      voiceoverSegments: buildReviewTimeMap(10, [cut]),
      music: [{ ...clip('m-across', 2, 2) }, { ...clip('m-after', 5, 1.5) }],
      voiceover: [{ ...clip('v-across', 2, 2) }, { ...clip('v-after', 5, 1.5) }],
    },
  };
  const editedAfterLegacy = {
    ...afterLegacyCut,
    audio: {
      ...afterLegacyCut.audio,
      music: afterLegacyCut.audio.music.map((item) => ({ ...item, volume: 0.7 })),
    },
  };
  // 1. Legacy v43 Cut + redo tail replays without before-mismatch or synthetic sourceAnchor.
  for (const cursor of [0, 1, 2, 3]) {
    const legacy = inspectVideoWorkspace({
      ...workspace(),
      formatVersion: 3,
      project,
      advanced: baseV43,
      history: [
        {
          id: 'op0',
          at: 1,
          target: 'advancedContent',
          before: baseContentV43,
          after: withAudioV43,
        },
        legacyCutOp,
        {
          id: 'op2',
          at: 3,
          target: 'advancedContent',
          before: afterLegacyCut,
          after: editedAfterLegacy,
        },
      ],
      cursor,
    });
    expect(legacy.failure).toBeNull();
    expect(legacy.workspace?.advanced.schemaVersion).toBe(QUICK_EDIT_ADVANCED_SCHEMA_VERSION);
    if (cursor >= 2) {
      expect(legacy.document?.advancedContent.audio.music.map((item) => item.id)).toEqual([
        'm-across',
        'm-after',
      ]);
      expect(legacy.document?.advancedContent.audio.music[0]?.sourceAnchor).toBeUndefined();
    }
  }

  // 2. Reject preserveAudioAnchors under raw v43 envelope (advanced or complete baseline).
  const flaggedCutOp = { ...legacyCutOp, id: 'op-v44-cut', preserveAudioAnchors: true as const };
  for (const cursor of [0, 1]) {
    const oldAdvanced = inspectVideoWorkspace({
      ...workspace(),
      formatVersion: 3,
      project,
      advanced: baseV43,
      history: [flaggedCutOp],
      cursor,
    });
    expect(oldAdvanced.workspace).toBeNull();
    expect(oldAdvanced.failure).toMatchObject({ check: 'advanced-state', reason: 'invalid' });

    const oldBaseline = inspectVideoWorkspace({
      ...workspace(),
      formatVersion: 4,
      project,
      advanced: createQuickEditAdvancedState(),
      baseline: {
        annotations: [],
        edits: [],
        canvasComments: [],
        advancedContent: baseContentV43,
      },
      history: [flaggedCutOp],
      cursor,
    });
    expect(oldBaseline.workspace).toBeNull();
    expect(oldBaseline.failure).toMatchObject({ check: 'advanced-state', reason: 'invalid' });
  }

  // 3. Admit v44 Cut with preserveAudioAnchors preserving inside/across/after clips.
  const v44Advanced = {
    ...createQuickEditAdvancedState(),
    audio: withAudioV43.audio,
  };
  const admittedV44 = inspectVideoWorkspace({
    ...workspace(),
    formatVersion: 4,
    project,
    advanced: v44Advanced,
    baseline: {
      annotations: [],
      edits: [],
      canvasComments: [],
      advancedContent: reviewAdvancedContentBaseline(v44Advanced),
    },
    history: [flaggedCutOp],
    cursor: 1,
  });
  expect(admittedV44.failure).toBeNull();
  expect(admittedV44.document?.advancedContent.audio.music.map((item) => item.id)).toEqual([
    'm-in',
    'm-across',
    'm-after',
  ]);
  expect(admittedV44.document?.advancedContent.audio.voiceover.map((item) => item.id)).toEqual([
    'v-in',
    'v-across',
    'v-after',
  ]);
  expect(admittedV44.document?.advancedContent.audio.music[0]?.sourceAnchor).toEqual([
    { start: 2.5, end: 3.7, offset: 0, duration: 1.2 },
  ]);
});

it('rejects raw v44 redo Cut exceeding generated audio anchor budget and gates sourceAnchor rate on v44', () => {
  const project = {
    name: 'Audio anchor budget & rate gate',
    lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 2 },
  };
  // 1. Compact raw v44 workspace with over-budget flagged Cut in unapplied redo suffix (cursor 0).
  const speeds = Array.from({ length: 85 }, (_, index) => ({
    id: `spd-${index}`,
    kind: 'speed' as const,
    start: index * 2 + 1,
    end: index * 2 + 2,
    requestedStart: index * 2 + 1,
    requestedEnd: index * 2 + 2,
    rate: 2 as const,
    audio: 'speed' as const,
  }));
  const manyClips = Array.from({ length: 100 }, (_, index) => ({
    id: `m-${index}`,
    assetId: `project-asset:m-${index}`,
    timelineStart: 0,
    sourceOffset: 0,
    duration: 150,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    timeDomain: 'result' as const,
  }));
  const overBudgetAdvanced = {
    ...createQuickEditAdvancedState(),
    audio: {
      original: { muted: false, volume: 1 },
      voiceover: [],
      music: manyClips,
    },
  };
  const redoOverBudget = inspectVideoWorkspace({
    ...workspace(),
    formatVersion: 4,
    project,
    source: { ...workspace().source, duration: 200 },
    advanced: overBudgetAdvanced,
    baseline: {
      annotations: [],
      edits: speeds,
      canvasComments: [],
      advancedContent: reviewAdvancedContentBaseline(overBudgetAdvanced),
    },
    history: [
      {
        id: 'redo-cut-over-budget',
        at: 2,
        target: 'edit' as const,
        before: null,
        after: {
          id: 'cut-tail',
          kind: 'cut' as const,
          start: 198,
          end: 199,
          requestedStart: 198,
          requestedEnd: 199,
        },
        preserveVoiceoverAnchors: true as const,
        preserveAudioAnchors: true as const,
      },
    ],
    cursor: 0,
  });
  expect(redoOverBudget.workspace).toBeNull();
  expect(redoOverBudget.failure).toMatchObject({
    check: 'history-replay',
    reason: 'voiceover-invalid',
    operationIndex: 0,
    target: 'edit',
  });

  // 2. sourceAnchor[].rate is rejected under raw v43 in advanced, baseline, and advancedContent ops, admitted on v44.
  const segments = buildReviewTimeMap(10, [
    {
      id: 'spd-2x',
      kind: 'speed',
      start: 2,
      end: 6,
      requestedStart: 2,
      requestedEnd: 6,
      rate: 2,
      audio: 'speed',
    },
    { id: 'cut-1', kind: 'cut', start: 2, end: 3, requestedStart: 2, requestedEnd: 3 },
  ]);
  const ratedClip = {
    id: 'v-rated',
    assetId: 'project-asset:v-rated',
    timelineStart: 2,
    sourceOffset: 0,
    duration: 2,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    sourceAnchor: [
      { start: 2, end: 3, offset: 0, duration: 0.5, rate: 2 },
      { start: 3, end: 6, offset: 0.5, duration: 1.5 },
    ],
  };
  const ratedAudio = {
    original: { muted: false, volume: 1 },
    voiceover: [ratedClip],
    music: [],
    voiceoverSegments: segments,
  };
  const ratedAdvanced = { ...createQuickEditAdvancedState(), audio: ratedAudio };
  const ratedContent = reviewAdvancedContentBaseline(ratedAdvanced);
  const baseV43 = { ...createQuickEditAdvancedState(), schemaVersion: 43 };
  const baseContentV43 = {
    ...reviewAdvancedContentBaseline(createQuickEditAdvancedState()),
    schemaVersion: 43,
  };

  // Raw v43 advanced state carrying sourceAnchor[].rate is rejected.
  expect(
    inspectVideoWorkspace({
      ...workspace(),
      formatVersion: 3,
      project,
      advanced: { ...ratedAdvanced, schemaVersion: 43 },
      history: [],
      cursor: 0,
    }).workspace
  ).toBeNull();

  // Raw v43 baseline.advancedContent carrying sourceAnchor[].rate is rejected.
  expect(
    inspectVideoWorkspace({
      ...workspace(),
      formatVersion: 4,
      project,
      advanced: createQuickEditAdvancedState(),
      baseline: {
        annotations: [],
        edits: [],
        canvasComments: [],
        advancedContent: { ...ratedContent, schemaVersion: 43 },
      },
      history: [],
      cursor: 0,
    }).workspace
  ).toBeNull();

  // Raw v43 advancedContent history op carrying sourceAnchor[].rate is rejected.
  expect(
    inspectVideoWorkspace({
      ...workspace(),
      formatVersion: 3,
      project,
      advanced: baseV43,
      history: [
        {
          id: 'op-rated-v43',
          at: 1,
          target: 'advancedContent',
          before: baseContentV43,
          after: { ...ratedContent, schemaVersion: 43 },
        },
      ],
      cursor: 1,
    }).workspace
  ).toBeNull();

  // Raw v44 workspace carrying sourceAnchor[].rate is admitted cleanly.
  const admittedRated = inspectVideoWorkspace({
    ...workspace(),
    formatVersion: 4,
    project,
    advanced: ratedAdvanced,
    baseline: {
      annotations: [],
      edits: [],
      canvasComments: [],
      advancedContent: ratedContent,
    },
    history: [],
    cursor: 0,
  });
  expect(admittedRated.failure).toBeNull();
  expect(admittedRated.document?.advancedContent.audio.voiceover[0]?.sourceAnchor?.[0]?.rate).toBe(
    2
  );
});

it('gates webcam Cut replay on both advanced versions, including the redo branch', () => {
  const advanced = createQuickEditAdvancedState();
  const baseline = {
    annotations: [],
    edits: [],
    canvasComments: [],
    advancedContent: reviewAdvancedContentBaseline(advanced),
  };
  const operation = {
    id: 'op-camera-cut',
    at: 2,
    target: 'edit',
    before: null,
    after: { id: 'c1', kind: 'cut', start: 2, end: 5, requestedStart: 2, requestedEnd: 5 },
    preserveVisualAnchors: true,
    preserveWebcamAnchors: true,
  };
  const candidate = {
    ...workspace(),
    formatVersion: 4,
    project: {
      name: 'Webcam Cut',
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2 },
    },
    advanced,
    baseline,
    history: [operation],
  };
  for (const cursor of [0, 1]) {
    expect(inspectVideoWorkspace({ ...candidate, cursor }).workspace?.history).toEqual([operation]);
    expect(
      inspectVideoWorkspace({
        ...candidate,
        cursor,
        advanced: { ...advanced, schemaVersion: 45 },
      }).workspace
    ).toBeNull();
    expect(
      inspectVideoWorkspace({
        ...candidate,
        cursor,
        baseline: {
          ...baseline,
          advancedContent: { ...baseline.advancedContent, schemaVersion: 45 },
        },
      }).workspace
    ).toBeNull();
  }
});

it('gates v45 interaction anchors on active history, redo suffix, and complete baseline', () => {
  const project = {
    name: 'V45 Gate',
    lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 2 },
  };
  const baseV44 = { ...createQuickEditAdvancedState(), schemaVersion: 44 as const };
  const baseV45 = { ...createQuickEditAdvancedState(), schemaVersion: 45 as const };
  const press = {
    timeDomain: 'result' as const,
    id: 'k-1',
    family: 'keyboard' as const,
    start: 2.4,
    end: 2.6,
    label: 'K',
    keys: ['K'],
    button: 0,
    x: 0.5,
    y: 0.5,
  };
  const anchoredPress = {
    ...press,
    visualAnchor: [{ start: 2.4, end: 2.6, offset: 0, rate: 1 }],
  };
  const cutOp = {
    id: 'op-cut-v45',
    at: 2,
    target: 'edit' as const,
    before: null,
    after: { id: 'c1', kind: 'cut' as const, start: 2, end: 5, requestedStart: 2, requestedEnd: 5 },
    preserveVisualAnchors: true as const,
    preserveInteractionAnchors: true as const,
  };
  // Reject v44 workspace carrying preserveInteractionAnchors in active history or unapplied redo suffix.
  for (const cursor of [0, 1]) {
    expect(
      inspectVideoWorkspace({
        ...workspace(),
        formatVersion: 3,
        project,
        advanced: baseV44,
        history: [cutOp],
        cursor,
      }).workspace
    ).toBeNull();
  }
  // Reject v44 complete baseline with v45 advanced carrying preserveInteractionAnchors.
  expect(
    inspectVideoWorkspace({
      ...workspace(),
      formatVersion: 4,
      project,
      advanced: baseV45,
      baseline: {
        annotations: [],
        edits: [],
        canvasComments: [],
        advancedContent: {
          ...reviewAdvancedContentBaseline(createQuickEditAdvancedState()),
          schemaVersion: 44,
        },
      },
      history: [cutOp],
      cursor: 1,
    }).workspace
  ).toBeNull();
  // Reject v44 advancedContent carrying interactionTimeline.presses[].visualAnchor.
  expect(
    inspectVideoWorkspace({
      ...workspace(),
      formatVersion: 3,
      project,
      advanced: {
        ...baseV44,
        interactionTimeline: { presses: [anchoredPress], overrides: [] },
      },
      history: [],
      cursor: 0,
    }).workspace
  ).toBeNull();
  // Admit v45 workspace with preserveInteractionAnchors and anchored interactionTimeline.
  const admitted = inspectVideoWorkspace({
    ...workspace(),
    formatVersion: 4,
    project,
    advanced: {
      ...baseV45,
      interactionTimeline: { presses: [press], overrides: [] },
    },
    baseline: {
      annotations: [],
      edits: [],
      canvasComments: [],
      advancedContent: {
        ...reviewAdvancedContentBaseline(createQuickEditAdvancedState()),
        schemaVersion: 45,
        interactionTimeline: { presses: [press], overrides: [] },
      },
    },
    history: [cutOp],
    cursor: 1,
  });
  expect(admitted.failure).toBeNull();
  expect(admitted.document?.advancedContent.interactionTimeline?.presses[0]?.visualAnchor).toEqual([
    { start: 2.4, end: 2.6, offset: 0, rate: 1 },
  ]);
  // Preserve unflagged legacy v44 replay including unapplied redo suffix.
  const legacyCut = {
    id: 'op-cut-legacy',
    at: 2,
    target: 'edit' as const,
    before: null,
    after: { id: 'c1', kind: 'cut' as const, start: 2, end: 5, requestedStart: 2, requestedEnd: 5 },
  };
  const legacy = inspectVideoWorkspace({
    ...workspace(),
    formatVersion: 3,
    project,
    advanced: {
      ...baseV44,
      interactionTimeline: { presses: [press], overrides: [] },
    },
    history: [legacyCut],
    cursor: 0,
  });
  expect(legacy.failure).toBeNull();
  expect(legacy.workspace?.history).toHaveLength(1);
});

it('rejects over-budget v45 interaction projection in raw baseline and unapplied redo suffix', () => {
  const project = {
    name: 'Interaction projection budget',
    lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 2 },
  };
  const longSource = { ...workspace().source, duration: 200 };
  const speedEdits = Array.from({ length: 100 }, (_, i) => ({
    id: `spd-${i}`,
    kind: 'speed' as const,
    start: i * 2,
    end: i * 2 + 1,
    requestedStart: i * 2,
    requestedEnd: i * 2 + 1,
    rate: 2 as const,
    audio: 'speed' as const,
  }));
  const anchoredPresses = Array.from({ length: 170 }, (_, i) => ({
    id: `p-${i}`,
    family: 'keyboard' as const,
    timeDomain: 'result' as const,
    start: 0,
    end: 200,
    label: 'K',
    keys: ['K'],
    button: 0,
    x: 0.5,
    y: 0.5,
    visualAnchor: [{ start: 0, end: 200, offset: 0, rate: 1 }],
  }));
  const baseV45 = createQuickEditAdvancedState();
  const emptyContent = reviewAdvancedContentBaseline(baseV45);
  const heavyContent = {
    ...emptyContent,
    interactionTimeline: { presses: anchoredPresses, overrides: [] },
  };
  // 1. Over-budget raw complete baseline rejected with interaction-invalid.
  const baselineRejected = inspectVideoWorkspace({
    ...workspace(),
    formatVersion: 4,
    source: longSource,
    project,
    advanced: { ...baseV45, interactionTimeline: heavyContent.interactionTimeline },
    baseline: {
      annotations: [],
      edits: speedEdits,
      canvasComments: [],
      advancedContent: heavyContent,
    },
    history: [],
    cursor: 0,
  });
  expect(baselineRejected.workspace).toBeNull();
  expect(baselineRejected.failure).toMatchObject({
    check: 'history-replay',
    reason: 'interaction-invalid',
  });

  // 2. Over-budget unapplied redo suffix (cursor 0) rejected with interaction-invalid.
  const redoRejected = inspectVideoWorkspace({
    ...workspace(),
    formatVersion: 4,
    source: longSource,
    project,
    advanced: baseV45,
    baseline: {
      annotations: [],
      edits: speedEdits,
      canvasComments: [],
      advancedContent: emptyContent,
    },
    history: [
      {
        id: 'op-redo-heavy',
        at: 2,
        target: 'advancedContent',
        before: emptyContent,
        after: heavyContent,
      },
    ],
    cursor: 0,
  });
  expect(redoRejected.workspace).toBeNull();
  expect(redoRejected.failure).toMatchObject({
    check: 'history-replay',
    reason: 'interaction-invalid',
    operationIndex: 0,
    target: 'advancedContent',
  });
});

it('admits editBatch workspaces, enforces schema v43-v46 fences, and keeps legacy history intact', () => {
  const cut = {
    id: 'cut-1',
    kind: 'cut' as const,
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
  };
  const speed = {
    id: 'speed-1',
    kind: 'speed' as const,
    start: 4,
    end: 6,
    requestedStart: 4,
    requestedEnd: 6,
    rate: 2 as const,
    audio: 'speed' as const,
  };
  const baseAdvanced = createQuickEditAdvancedState();
  const project = {
    name: 'Batch project',
    lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 2 },
  };
  const addCut = { id: 'op1', at: 1, target: 'edit', before: null, after: cut };
  const addSpeed = { id: 'op2', at: 2, target: 'edit', before: null, after: speed };
  const batchDelete = {
    id: 'op3',
    at: 3,
    target: 'editBatch',
    operations: [
      { before: cut, after: null },
      { before: speed, after: null },
    ],
    preserveFocusAnchors: true,
    preserveUnderCuts: true,
    preserveVisualAnchors: true,
    preserveAnnotationTextAnchors: true,
    preserveInteractionAnchors: true,
    preserveWebcamAnchors: true,
    preserveVoiceoverAnchors: true,
    preserveAudioAnchors: true,
    preserveTextAnchors: true,
    preserveResultText: true,
    normalizeVoiceoverTempo: true,
  };

  // Admits current workspace with editBatch at active cursor and undone cursor.
  for (const cursor of [2, 3]) {
    const inspected = inspectVideoWorkspace({
      ...workspace(),
      formatVersion: 3,
      project,
      advanced: baseAdvanced,
      history: [addCut, addSpeed, batchDelete],
      cursor,
    });
    expect(inspected.failure).toBeNull();
    expect(inspected.document?.edits.map((edit) => edit.id)).toEqual(
      cursor === 3 ? [] : ['cut-1', 'speed-1']
    );
  }

  // Enforces schemaVersion 43/44/45/46 fences on editBatch flags just like edit.
  const fencedCases = [
    { version: 42, flags: { preserveVisualAnchors: true, preserveAnnotationTextAnchors: true } },
    { version: 43, flags: { preserveVoiceoverAnchors: true, preserveAudioAnchors: true } },
    { version: 44, flags: { preserveVisualAnchors: true, preserveInteractionAnchors: true } },
    { version: 45, flags: { preserveVisualAnchors: true, preserveWebcamAnchors: true } },
  ] as const;
  for (const { version, flags } of fencedCases) {
    const rejected = inspectVideoWorkspace({
      ...workspace(),
      formatVersion: 3,
      project,
      advanced: { ...baseAdvanced, schemaVersion: version },
      history: [
        addCut,
        addSpeed,
        {
          id: `batch-v${version}`,
          at: 3,
          target: 'editBatch',
          operations: [
            { before: cut, after: null },
            { before: speed, after: null },
          ],
          ...flags,
        },
      ],
      cursor: 3,
    });
    expect(rejected.workspace).toBeNull();
    expect(rejected.failure).toMatchObject({ check: 'advanced-state', reason: 'invalid' });
  }
});

it('admits timelineDeleteBatch workspaces at active/redo cursors and enforces schema v43-v46 fences', () => {
  const cut = {
    id: 'cut-m1',
    kind: 'cut' as const,
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
  };
  const baseAdvanced = createQuickEditAdvancedState();
  const baseContent = reviewAdvancedContentBaseline(baseAdvanced);
  const project = {
    name: 'Mixed batch project',
    lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 2 },
  };
  const addCut = { id: 'op1', at: 1, target: 'edit', before: null, after: cut };
  const afterContent = { ...baseContent, zoom: { ...baseContent.zoom, enabled: true } };
  const mixedDelete = {
    id: 'op2',
    at: 2,
    target: 'timelineDeleteBatch',
    edits: [{ before: cut, after: null }],
    before: baseContent,
    after: afterContent,
  };

  for (const cursor of [1, 2]) {
    const inspected = inspectVideoWorkspace({
      ...workspace(),
      formatVersion: 3,
      project,
      advanced: baseAdvanced,
      history: [addCut, mixedDelete],
      cursor,
    });
    expect(inspected.failure).toBeNull();
    expect(inspected.document?.edits.map((edit) => edit.id)).toEqual(
      cursor === 2 ? [] : ['cut-m1']
    );
    expect(inspected.document?.advancedContent.zoom.enabled).toBe(cursor === 2);
  }

  const fencedCases = [
    { version: 42, flags: { preserveVisualAnchors: true, preserveAnnotationTextAnchors: true } },
    { version: 43, flags: { preserveVoiceoverAnchors: true, preserveAudioAnchors: true } },
    { version: 44, flags: { preserveVisualAnchors: true, preserveInteractionAnchors: true } },
    { version: 45, flags: { preserveVisualAnchors: true, preserveWebcamAnchors: true } },
  ] as const;
  for (const { version, flags } of fencedCases) {
    const rejected = inspectVideoWorkspace({
      ...workspace(),
      formatVersion: 3,
      project,
      advanced: { ...baseAdvanced, schemaVersion: version },
      history: [
        addCut,
        {
          ...mixedDelete,
          id: `mixed-v${version}`,
          before: { ...baseContent, schemaVersion: version },
          after: { ...afterContent, schemaVersion: version },
          ...flags,
        },
      ],
      cursor: 2,
    });
    expect(rejected.workspace).toBeNull();
    expect(rejected.failure).toMatchObject({ check: 'advanced-state', reason: 'invalid' });
  }
});

it('retains admitted provenance for retained inspect and parse on 520-op workspaces, not transient ones', () => {
  const advanced = createQuickEditAdvancedState();
  const baselineContent = reviewAdvancedContentBaseline(advanced);
  let currentContent = baselineContent;
  const history: ReviewOperation[] = [];
  for (let index = 0; index < 520; index++) {
    const nextContent = {
      ...currentContent,
      zoom: { ...currentContent.zoom, enabled: index % 2 === 0 },
    };
    history.push({
      id: `retained-op-${index}`,
      at: index + 1,
      target: 'advancedContent',
      before: currentContent,
      after: nextContent,
    });
    currentContent = nextContent;
  }
  const raw = {
    ...workspace(),
    formatVersion: 4 as const,
    project: {
      name: 'Retained 520-op project',
      lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 521 },
    },
    baseline: {
      annotations: [],
      edits: [],
      canvasComments: [],
      advancedContent: baselineContent,
    },
    advanced,
    history,
    cursor: history.length,
    updatedAt: 521,
  };

  const inspected = inspectVideoWorkspace(structuredClone(raw), 'retained');
  expect(inspected.failure).toBeNull();
  expect(inspected.workspace).not.toBeNull();
  expect(getAdmittedVideoWorkspaceSnapshot(inspected.workspace)).not.toBeNull();
  expect(getAdmittedVideoWorkspaceDocument(inspected.workspace)).toEqual(inspected.document);
  expect(cloneAdmittedVideoWorkspace(inspected.workspace!)).not.toBeNull();

  const nextOp: Extract<ReviewOperation, { target: 'advancedContent' }> = {
    id: 'retained-op-520',
    at: 522,
    target: 'advancedContent',
    before: currentContent,
    after: {
      ...currentContent,
      zoom: { ...currentContent.zoom, enabled: !currentContent.zoom.enabled },
    },
  };
  const parsedOp = parseReviewOperation(nextOp, inspected.workspace!.source.duration);
  expect(parsedOp?.target).toBe('advancedContent');
  const fast = tryAdmitLocalAdvancedContentAppend({
    workspace: inspected.workspace!,
    rawOperation: nextOp,
    operation: parsedOp as Extract<ReviewOperation, { target: 'advancedContent' }>,
  });
  expect(fast.status).toBe('admitted');
  if (fast.status === 'admitted') {
    expect(fast.workspace.history).toHaveLength(521);
    expect(fast.workspace.cursor).toBe(521);
    expect(parseVideoWorkspace(JSON.parse(JSON.stringify(fast.workspace)))).toEqual(fast.workspace);
  }

  const parsed = parseVideoWorkspace(structuredClone(raw));
  expect(parsed).not.toBeNull();
  expect(getAdmittedVideoWorkspaceSnapshot(parsed)).not.toBeNull();
  expect(cloneAdmittedVideoWorkspace(parsed!)).not.toBeNull();

  const transient = inspectVideoWorkspace(structuredClone(raw), 'transient');
  expect(transient.failure).toBeNull();
  expect(getAdmittedVideoWorkspaceSnapshot(transient.workspace)).toBeNull();
  expect(cloneAdmittedVideoWorkspace(transient.workspace!)).toBeNull();

  inspected.workspace!.updatedAt += 1;
  expect(cloneAdmittedVideoWorkspace(inspected.workspace!)).toBeNull();
  expect(
    tryAdmitLocalAdvancedContentAppend({
      workspace: inspected.workspace!,
      rawOperation: nextOp,
      operation: parsedOp as Extract<ReviewOperation, { target: 'advancedContent' }>,
    })
  ).toEqual({ status: 'fallback' });
});

it('retains immutable admitted metadata across clone, append, and advance with isolation', () => {
  const source = readFileSync(
    'apps/extension/public/video-effects/animations/frame.sniptale-animation.json',
    'utf8'
  );
  const sha256 = createHash('sha256').update(source).digest('hex');
  const effect = readReviewAnnotationEffectDocument(source)!;
  const frameSnapshot: ReviewAnnotationEffectSnapshot = {
    id: `effect:${sha256}`,
    sha256,
    source,
    schemaVersion: 'sniptale.animation.v1',
    kind: 'standalone',
    documentId: effect.id,
    retainedByteLength: new TextEncoder().encode(source).byteLength,
    assets: [],
  };
  const advanced = createQuickEditAdvancedState();
  const baselineContent = reviewAdvancedContentBaseline(advanced);
  const withRadius = (content: typeof baselineContent, radius: number): typeof baselineContent => ({
    ...content,
    annotationEffects: {
      enabled: true,
      instances: [
        {
          id: 'frame-annotation-1',
          snapshotId: frameSnapshot.id,
          start: 1,
          end: 3,
          enabled: true,
          attachment: 'content',
          controls: { radius },
          order: 0,
          transform: { x: 0.1, y: 0.1, width: 0.5, height: 0.3, rotation: 0 },
        },
      ],
    },
  });
  const firstAfter = withRadius(baselineContent, 18);
  const secondAfter = withRadius(firstAfter, 22);
  const raw: VideoWorkspace = {
    ...workspace(),
    formatVersion: 4,
    project: {
      name: 'Format 6 immutable metadata project',
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 3 },
    },
    baseline: {
      annotations: [],
      edits: [],
      canvasComments: [],
      advancedContent: baselineContent,
    },
    advanced,
    effectSnapshots: [frameSnapshot],
    history: [
      {
        id: 'f6-meta-op-0',
        at: 1,
        target: 'advancedContent',
        before: baselineContent,
        after: firstAfter,
      },
      {
        id: 'f6-meta-op-1',
        at: 2,
        target: 'advancedContent',
        before: firstAfter,
        after: secondAfter,
      },
    ],
    cursor: 2,
    updatedAt: 3,
  };

  const head = structuredClone(workspaceStorageHead(raw, ['indexed:v1'], 0));
  const rows = structuredClone(workspaceStorageRows(raw, 0));
  const { inspected } = materializeAndInspectWorkspaceStorage(
    head,
    [...rows].reverse(),
    'retained'
  );
  expect(inspected?.failure).toBeNull();
  const opened = inspected!.workspace!;
  const admitted0 = getAdmittedVideoWorkspaceSnapshot(opened)!;
  expect(admitted0).not.toBeNull();

  const cloned = cloneAdmittedVideoWorkspace(opened)!;
  expect(cloned).not.toBeNull();
  expect(cloned).not.toBe(opened);
  expect(cloned.history).not.toBe(opened.history);
  expect(cloned.effectSnapshots).toBe(admitted0.effectSnapshots);
  expect(cloned.effectSnapshots?.[0]).toBe(admitted0.effectSnapshots?.[0]);
  expect(cloned.baseline).toBe(admitted0.baseline);
  expect(cloned.project).toBe(admitted0.project);
  expect(cloned.source).toBe(admitted0.source);
  expect(cloned.advanced).toBe(admitted0.advanced);

  const after3 = withRadius(secondAfter, 26);
  const rawOp1: Extract<ReviewOperation, { target: 'advancedContent' }> = {
    id: 'f6-meta-op-2',
    at: 4,
    target: 'advancedContent',
    before: secondAfter,
    after: after3,
  };
  const parsedOp1 = parseReviewOperation(rawOp1, cloned.source.duration) as Extract<
    ReviewOperation,
    { target: 'advancedContent' }
  >;
  const append1 = tryAdmitLocalAdvancedContentAppend({
    workspace: cloned,
    rawOperation: rawOp1,
    operation: parsedOp1,
  });
  expect(append1.status).toBe('admitted');
  if (append1.status !== 'admitted') throw new Error('Expected admitted first append');

  const after4 = withRadius(after3, 30);
  const rawOp2: Extract<ReviewOperation, { target: 'advancedContent' }> = {
    id: 'f6-meta-op-3',
    at: 5,
    target: 'advancedContent',
    before: after3,
    after: after4,
  };
  const parsedOp2 = parseReviewOperation(rawOp2, append1.workspace.source.duration) as Extract<
    ReviewOperation,
    { target: 'advancedContent' }
  >;
  const append2 = tryAdmitLocalAdvancedContentAppend({
    workspace: append1.workspace,
    rawOperation: rawOp2,
    operation: parsedOp2,
  });
  expect(append2.status).toBe('admitted');
  if (append2.status !== 'admitted') throw new Error('Expected admitted second append');

  expect(append1.workspace).not.toBe(cloned);
  expect(append2.workspace).not.toBe(append1.workspace);
  expect(append1.workspace.history).not.toBe(cloned.history);
  expect(append2.workspace.history).not.toBe(append1.workspace.history);
  expect(cloned.history).toHaveLength(2);
  expect(append1.workspace.history).toHaveLength(3);
  expect(append2.workspace.history).toHaveLength(4);

  expect(append1.workspace.effectSnapshots).toBe(cloned.effectSnapshots);
  expect(append2.workspace.effectSnapshots).toBe(append1.workspace.effectSnapshots);
  expect(append2.workspace.effectSnapshots?.[0]).toBe(append1.workspace.effectSnapshots?.[0]);
  expect(append1.workspace.baseline).toBe(cloned.baseline);
  expect(append2.workspace.baseline).toBe(append1.workspace.baseline);
  expect(append1.workspace.project).toBe(cloned.project);
  expect(append2.workspace.project).toBe(append1.workspace.project);
  expect(append1.workspace.source).toBe(cloned.source);
  expect(append2.workspace.source).toBe(append1.workspace.source);
  expect(append1.workspace.advanced).toBe(cloned.advanced);
  expect(append2.workspace.advanced).toBe(append1.workspace.advanced);

  const acked = advanceAdmittedVideoWorkspaceMetadata(
    append2.workspace,
    append2.workspace.revision + 1,
    append2.workspace.updatedAt + 10
  )!;
  expect(acked).not.toBeNull();
  expect(acked).not.toBe(append2.workspace);
  expect(acked.history).not.toBe(append2.workspace.history);
  expect(acked.revision).toBe(append2.workspace.revision + 1);
  expect(acked.updatedAt).toBe(append2.workspace.updatedAt + 10);
  expect(acked.effectSnapshots).toBe(append2.workspace.effectSnapshots);
  expect(acked.effectSnapshots?.[0]).toBe(append2.workspace.effectSnapshots?.[0]);
  expect(acked.baseline).toBe(append2.workspace.baseline);
  expect(acked.project).toBe(append2.workspace.project);
  expect(acked.source).toBe(append2.workspace.source);
  expect(acked.advanced).toBe(append2.workspace.advanced);
  expect(parseVideoWorkspace(JSON.parse(JSON.stringify(acked)))).toEqual(acked);

  // Retained metadata references must be deeply frozen so callers cannot mutate accepted snapshots.
  expect(Object.isFrozen(acked.effectSnapshots)).toBe(true);
  expect(Object.isFrozen(acked.effectSnapshots?.[0])).toBe(true);
  expect(Object.isFrozen(acked.baseline)).toBe(true);
  expect(Object.isFrozen(acked.baseline?.advancedContent)).toBe(true);
  expect(Object.isFrozen(acked.project)).toBe(true);
  expect(Object.isFrozen(acked.source)).toBe(true);
  expect(Object.isFrozen(acked.advanced)).toBe(true);
  expect(() => {
    append1.workspace.effectSnapshots![0]!.source = 'tampered';
  }).toThrow(TypeError);
  expect(() => {
    append1.workspace.baseline!.edits.push({
      id: 'tampered-cut',
      kind: 'cut',
      start: 0,
      end: 1,
      requestedStart: 0,
      requestedEnd: 1,
    });
  }).toThrow(TypeError);
  expect(() => {
    append1.workspace.project!.name = 'Tampered';
  }).toThrow(TypeError);
  expect(acked.effectSnapshots?.[0]?.source).toBe(frameSnapshot.source);
  expect(acked.baseline?.edits).toEqual([]);
  expect(acked.project?.name).toBe('Format 6 immutable metadata project');

  // Existing mutable parser output remains mutable, isolated from accepted workspaces, and falls back once mutated.
  opened.project!.name = 'Mutated parser output';
  opened.effectSnapshots![0]!.source = 'mutated-source';
  expect(cloned.project?.name).toBe('Format 6 immutable metadata project');
  expect(acked.project?.name).toBe('Format 6 immutable metadata project');
  expect(acked.effectSnapshots?.[0]?.source).toBe(frameSnapshot.source);
  expect(cloneAdmittedVideoWorkspace(opened)).toBeNull();
  expect(
    advanceAdmittedVideoWorkspaceMetadata(opened, opened.revision + 1, opened.updatedAt + 1)
  ).toBeNull();
  expect(
    tryAdmitLocalAdvancedContentAppend({
      workspace: opened,
      rawOperation: rawOp1,
      operation: parsedOp1,
    })
  ).toEqual({ status: 'fallback' });

  // Untrusted mutable workspaces must never enter the fast path.
  const untrusted = structuredClone(raw);
  expect(cloneAdmittedVideoWorkspace(untrusted)).toBeNull();
  expect(
    advanceAdmittedVideoWorkspaceMetadata(
      untrusted,
      untrusted.revision + 1,
      untrusted.updatedAt + 1
    )
  ).toBeNull();
  expect(
    tryAdmitLocalAdvancedContentAppend({
      workspace: untrusted,
      rawOperation: rawOp1,
      operation: parsedOp1,
    })
  ).toEqual({ status: 'fallback' });
});

it('checks both sides of a recut against the baseline and reuses only identical edits', () => {
  const freeze = {
    kind: 'freeze' as const,
    id: 'hold',
    start: 1,
    end: 1,
    requestedStart: 1,
    requestedEnd: 1,
    duration: 1,
    frameTime: 1,
    frameDuration: 0.04,
  };
  const changed = { ...freeze, shiftAudio: false };
  const content = createQuickEditAdvancedContent();
  const operation: ReviewOperation = {
    target: 'timelineInsertBatch',
    preserveUnderCuts: true,
    preserveFocusAnchors: true,
    id: 'recut',
    at: 1,
    edits: [{ kind: 'replace', before: freeze, after: changed }],
    before: content,
    after: content,
  };
  for (const edits of [
    operation.edits,
    [changed],
    [{ kind: 'replace' as const, before: changed, after: null }],
  ]) {
    expect(reviewOperationSupportsBaselineSchema({ ...operation, edits }, 48)).toBe(false);
    expect(reviewOperationSupportsBaselineSchema({ ...operation, edits }, 49)).toBe(true);
  }
  const input = {
    ...workspace(),
    formatVersion: 4,
    project: { name: 'Recut', lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 } },
    baseline: { edits: [freeze], annotations: [], canvasComments: [], advancedContent: content },
    history: [operation],
    cursor: 1,
  };
  const admitted = parseAdmittedVideoWorkspace(input)!;
  expect(inspectVideoWorkspace(input).failure).toBeNull();
  expect(admitted).not.toBeNull();
  const copy = structuredClone(admitted);
  const aligned = alignWorkspaceHistoryOperations(copy, admitted);
  expect(aligned?.get(0)).toBe(admitted.history[0]);
  const stale = structuredClone(admitted);
  stale.history[0] = {
    ...operation,
    edits: [{ kind: 'replace' as const, before: freeze, after: null }],
  };
  expect(alignWorkspaceHistoryOperations(stale, admitted)?.size).toBe(0);
});

function logicalRampProjects() {
  const { legacy, next, operation } = projectWithSequence();
  const ramp = {
    version: 1,
    mode: 'speed',
    sourceStart: 2,
    sourceEnd: 10,
    seconds: 2.45,
    inSeconds: 0.4,
    outSeconds: 0.8,
    curve: 'smooth',
    windowStart: 0,
    windowEnd: 2.45,
  } as const;
  const edit = {
    id: 'speed',
    kind: 'speed',
    start: 2,
    end: 10,
    requestedStart: 2,
    requestedEnd: 10,
    audio: 'speed',
    rate: 4,
    ramp,
  } as const;
  const sequence = next.baseline.sequence;
  const row = sequence.tracks[0]!;
  const clip = { ...row.clips[0]!, sourceStart: 2, sourceEnd: 10, rate: 4, ramp };
  const changed = { ...sequence, tracks: [{ ...row, clips: [clip] }] };
  const review = { id: 'speed-op', target: 'edit', at: 1, before: null, after: edit };
  const montage = { ...operation, change: differenceOfSequence(sequence, changed) };
  return { legacy, next, review, montage, changed, edit };
}

it('refuses ramp baselines and redo in legacy logical projects', () => {
  const { legacy, next, review, montage, changed, edit } = logicalRampProjects();
  for (const input of [
    { ...legacy, baseline: { ...legacy.baseline, edits: [edit] } },
    { ...legacy, history: [review] },
    { ...next, baseline: { ...next.baseline, sequence: changed } },
    { ...next, history: [montage] },
  ]) {
    const before = structuredClone(input);
    expect(parseVideoWorkspace(input)).toBeNull();
    expect(
      parseAdmittedVideoWorkspace({ ...input, formatVersion: input.formatVersion + 2 })
    ).toBeNull();
    expect(input).toEqual(before);
  }
  expect(parseVideoWorkspace(legacy)).toEqual(legacy);
  expect(parseVideoWorkspace(next)).toEqual(next);
});

it('refuses an inherited mask ramp as the only new data in a format 5 project', () => {
  const { next } = projectWithSequence();
  const shape = createReviewPrivacy(2, 2.4, 0, 'cover');
  const binding = {
    id: 'mask',
    kind: 'shape',
    itemId: shape.id,
    time: 'material',
    position: 'layer',
  } as const;
  const row = next.baseline.sequence.tracks[0]!;
  const clip = { ...row.clips[0]!, bindings: [binding] };
  const sequence = { ...next.baseline.sequence, tracks: [{ ...row, clips: [clip] }] };
  const snapshot = (visualAnchor: typeof shape.visualAnchor) => {
    const annotationEffects = {
      enabled: true,
      instances: [],
      shapeClips: [{ ...shape, visualAnchor }],
    };
    const advanced = { ...next.advanced, annotationEffects };
    const advancedContent = { ...next.baseline.advancedContent, annotationEffects };
    return { ...next, advanced, baseline: { ...next.baseline, advancedContent, sequence } };
  };
  const span = { start: 2, end: 3, offset: 0, rate: 4 };
  const ramp = {
    version: 1,
    mode: 'speed',
    sourceStart: 2,
    sourceEnd: 10,
    seconds: 2.45,
    inSeconds: 0.4,
    outSeconds: 0.8,
    curve: 'smooth',
    windowStart: 0,
    windowEnd: 0.4,
  } as const;
  const input = snapshot([{ ...span, ramp }]);
  const before = structuredClone(input);
  expect(parseVideoWorkspace(input)).toBeNull();
  const current = { ...input, formatVersion: 7 };
  const inspected = inspectVideoWorkspace(current, readSpeedRamps);
  expect(inspected.workspace).toEqual(current);
  expect(inspected.document?.advancedContent).toEqual(current.baseline.advancedContent);
  const damaged = snapshot([{ ...span, ramp: { ...ramp, windowEnd: 0.25 } }]);
  expect(
    inspectVideoWorkspace({ ...current, advanced: damaged.advanced }, readSpeedRamps).workspace
  ).toBeNull();
  expect(input).toEqual(before);
  const old = snapshot([span]);
  expect(parseVideoWorkspace(old)).toEqual(old);
});

it('isolates full ramp inspection from legacy admission and checks the hidden redo suffix', () => {
  const { legacy, next, review, montage, changed, edit } = logicalRampProjects();
  const reviewProject = { ...legacy, formatVersion: 6, history: [review] };
  const sequenceProject = { ...next, formatVersion: 7, history: [montage] };
  const read = (input: unknown) => inspectVideoWorkspace(input, readSpeedRamps);
  const broken = { ...review, after: { ...edit, ramp: { ...edit.ramp, windowEnd: 1 } } };
  const attempts = [
    { ...reviewProject, history: [broken] },
    { ...reviewProject, history: [review, review] },
    { ...sequenceProject, cursor: 2 },
    { ...sequenceProject, formatVersion: 6 },
    { ...reviewProject, formatVersion: 7 },
    { ...reviewProject, formatVersion: 8 },
    legacy,
    next,
  ];
  for (const raw of attempts) expect(read(raw).workspace).toBeNull();
  for (const project of [reviewProject, sequenceProject]) {
    const input = JSON.parse(JSON.stringify(project));
    expect(parseVideoWorkspace(input)).toBeNull();
    const inspected = read(input);
    expect(inspected.workspace).toEqual(project);
    expect(inspected.document).toEqual(project.baseline);
    expect(getAdmittedVideoWorkspaceSnapshot(inspected.workspace)).toBeNull();
    expect(getAdmittedVideoWorkspaceDocument(inspected.workspace)).toBeNull();
    expect(parseAdmittedVideoWorkspace(inspected.workspace)).toBeNull();
    const applied = read({ ...input, cursor: 1 });
    if (project.formatVersion === 6) expect(applied.document?.edits).toEqual([edit]);
    else expect(applied.document?.sequence).toEqual(changed);
    expect(input).toEqual(project);
  }
});

it('keeps inspected ramps out of legacy speed history when the next edit triggers compaction', () => {
  const { legacy, edit, review } = logicalRampProjects();
  const { ramp, ...fixed } = edit;
  const speed = (index: number) => ({ ...fixed, rate: index % 2 ? 0.5 : 2 });
  const history = Array.from({ length: EDITOR_HISTORY_LIMITS.maxActions }, (_, index) => ({
    ...review,
    id: `speed-${index}`,
    at: index + 1,
    before: index ? speed(index - 1) : null,
    after: speed(index),
  }));
  const opened = parseAdmittedVideoWorkspace({ ...legacy, history, cursor: history.length });
  if (!opened) throw new Error('Expected a complete legacy history');
  const before = history.at(-1)!.after;
  const operation = { ...review, at: history.length + 1, before, after: fixed };
  const inspected = inspectVideoWorkspace(
    {
      ...legacy,
      formatVersion: 6,
      baseline: { ...legacy.baseline, edits: [before] },
      history: [{ ...operation, after: { ...fixed, ramp } }],
      cursor: 1,
    },
    readSpeedRamps
  );
  const transient = inspected.workspace?.history[0];
  if (transient?.target !== 'edit') throw new Error('Expected inspected speed edit');
  expect(tryAdmitLocalSourceEditAppend(opened, transient).status).toBe('fallback');
  expect(parseReviewOperation(transient, opened.source.duration)).toBeNull();
  expect(getAdmittedVideoWorkspaceDocument(opened)?.edits).toEqual([before]);

  const constant = parseReviewOperation(operation, opened.source.duration);
  if (constant?.target !== 'edit') throw new Error('Expected constant speed edit');
  const saved = tryAdmitLocalSourceEditAppend(opened, constant);
  if (saved.status !== 'admitted') throw new Error('Expected legacy speed compaction');
  expect(saved.workspace.formatVersion).toBe(4);
  expect(saved.workspace.baseline?.edits).toEqual([speed(0)]);
  expect(saved.workspace.history).toHaveLength(history.length);
  expect(saved.workspace.history[0]?.id).toBe(history[1]!.id);
  expect(inspectVideoWorkspace(saved.workspace).document?.edits).toEqual([fixed]);
  expect(
    inspectVideoWorkspace({ ...saved.workspace, cursor: history.length - 1 }).document?.edits
  ).toEqual([before]);
  expect(opened.baseline?.edits).toEqual([]);
  expect(getAdmittedVideoWorkspaceDocument(opened)?.edits).toEqual([before]);
});

it('retains missing and zero recording starts across a ramp redo without a save admission', () => {
  const { next, montage, changed } = logicalRampProjects();
  const original = next.baseline.sequence;
  const source = original.sources[0]!;
  const recording = { id: 'a', groupId: 'session', role: 'display' };
  const makeProject = (stamp: { startedAt?: number }) => {
    const member = { ...source, mediaId: 'recording:a', recording: { ...recording, ...stamp } };
    const sequence = { ...original, sources: [member] };
    return {
      ...next,
      formatVersion: 7,
      baseline: { ...next.baseline, sequence },
      history: [montage],
      cursor: 1,
    };
  };
  const read = (stamp: { startedAt?: number }) =>
    inspectVideoWorkspace(makeProject(stamp), readSpeedRamps);
  expect(read({ startedAt: -1 }).workspace).toBeNull();
  for (const stamp of [{}, { startedAt: 0 }, { startedAt: 3.125 }]) {
    const result = read(stamp);
    expect(result.document?.sequence?.sources[0]?.recording).toStrictEqual({
      ...recording,
      ...stamp,
    });
    expect(result.document?.sequence?.tracks).toEqual(changed.tracks);
    expect(getAdmittedVideoWorkspaceSnapshot(result.workspace)).toBeNull();
  }
});
