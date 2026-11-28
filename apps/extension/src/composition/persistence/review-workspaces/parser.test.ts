import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { expect, it } from 'vitest';
import {
  createQuickEditAdvancedContent,
  createQuickEditAdvancedState,
} from '../../../features/video/review/advanced/defaults';
import {
  inspectVideoWorkspace,
  parseVideoWorkspace,
  prepareCanonicalVideoWorkspaceAppend,
} from './parser';
import {
  replayReviewHistory,
  reviewAdvancedContentBaseline,
} from '../../../features/video/review/document';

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
  expect(admittedV42.workspace?.advanced.schemaVersion).toBe(43);
  expect(admittedV42.workspace?.baseline?.advancedContent.schemaVersion).toBe(43);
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
