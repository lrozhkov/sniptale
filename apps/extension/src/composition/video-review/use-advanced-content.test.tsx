// @vitest-environment jsdom
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { createCameraFollowSettings } from '../../features/video/project/camera/cursor-policy';
import { EDITOR_AUTOSAVE_POLICY } from '../../features/autosave/policy';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { VideoWorkspaceSnapshot } from '../persistence/review-workspaces/contracts';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import {
  parseVideoWorkspace,
  parseVideoWorkspaceDraft,
} from '../persistence/review-workspaces/parser';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import {
  useReviewAdvancedContent,
  type ReviewContentHistoryTransition,
} from './use-advanced-content';
import { useReviewAudio } from './use-review-audio';
import { createQuickEditAudioClip } from '../../features/video/review/advanced/audio';
vi.mock('../persistence/media-library', () => ({
  listMediaLibrary: vi.fn(async () => []),
}));
vi.mock('../../features/editor-history/policy', async (load) => ({
  ...(await load<typeof import('../../features/editor-history/policy')>()),
  EDITOR_HISTORY_LIMITS: Object.freeze({ maxActions: 12, maxBytes: 8 * 1024 * 1024 }),
}));
import { useReviewSnapshot } from './use-session';
import {
  patchReviewActionAudio,
  type ReviewActionAudioTarget,
} from '../../features/video/review/advanced/action-audio';

let root: Root;
let content: ReturnType<typeof useReviewAdvancedContent>;
function setup(
  overrides?: Partial<NonNullable<Parameters<typeof createVideoReviewSession>[1]>>,
  videoTrackId?: string
) {
  let stored: VideoWorkspaceSnapshot = {
    workspace: {
      aggregateId: 'recording:r',
      sourceAssetId: 'source',
      formatVersion: 1,
      source: { duration: 4, width: 640, height: 360, mimeType: 'video/webm', size: 5 },
      revision: 1,
      cursor: 0,
      history: [],
      advanced: createQuickEditAdvancedState(),
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  };
  const read = vi.fn(async () => structuredClone(stored));
  const commit = vi.fn(
    async (
      args: Parameters<
        NonNullable<Parameters<typeof createVideoReviewSession>[1]>['saveVideoWorkspaceSnapshot']
      >[0]
    ) => {
      const workspace = parseVideoWorkspace(args.workspace);
      if (!workspace) throw new Error('Invalid fixture workspace.');
      const draft =
        args.draft === null
          ? null
          : parseVideoWorkspaceDraft(args.draft, workspace.source.duration);
      if (args.draft !== null && !draft) throw new Error('Invalid fixture draft.');
      expect(args.expectedRevision).toBe(stored.workspace.revision);
      expect(args.expectedDraftRevision).toBe(stored.draft?.revision ?? null);
      expect(args.expectedSourceAssetId).toBe(stored.workspace.sourceAssetId);
      stored = { workspace: { ...workspace, revision: stored.workspace.revision + 1 }, draft };
      return structuredClone(stored);
    }
  );
  const session = createVideoReviewSession(stored, {
    readVideoWorkspace: read,
    moveVideoWorkspaceHistory: read,
    saveVideoWorkspaceAdvanced: read,
    saveVideoWorkspaceDraft: read,
    saveVideoWorkspaceSnapshot: commit,
    commitVideoWorkspace: vi.fn(async () => {
      throw new Error('Buffered edits must use snapshot publication.');
    }),
    ...overrides,
  });
  const renders = vi.fn();
  function Harness() {
    renders();
    const snapshot = useReviewSnapshot(session);
    content = useReviewAdvancedContent(
      session,
      snapshot.document.advancedContent,
      undefined,
      undefined,
      videoTrackId
    );
    return null;
  }
  act(() => root.render(<Harness />));
  return { session, commit, renders };
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  root = createRoot(document.createElement('div'));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('rebases newer buffered mutations onto an acknowledged target and retains their debounce', async () => {
  const { session, commit } = setup();
  const implementation = commit.getMockImplementation()!;
  let release!: () => void;
  commit.mockImplementationOnce(async (args) => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return implementation(args);
  });
  act(() => content.commands.setActionsEnabled(false));
  await act(async () => vi.advanceTimersByTimeAsync(EDITOR_AUTOSAVE_POLICY.delay));
  act(() => content.commands.setZoom((zoom) => ({ ...zoom, enabled: true })));
  await act(async () => {
    release();
    await Promise.resolve();
  });
  expect(content.content).toMatchObject({ actionsEnabled: false, zoom: { enabled: true } });
  expect(content.pending).toBe(true);
  expect(commit).toHaveBeenCalledTimes(1);
  await act(async () => content.flush());
  expect(parseVideoWorkspace(commit.mock.calls[1]?.[0].workspace)?.history.at(-1)).toMatchObject({
    before: { actionsEnabled: false, zoom: { enabled: false } },
    after: { actionsEnabled: false, zoom: { enabled: true } },
  });
  expect(content.pending).toBe(false);
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(2);
});

it('does not acknowledge a new generation with an acquired pre-reset mutation journal', async () => {
  const { commit } = setup();
  const implementation = commit.getMockImplementation()!;
  let release!: () => void;
  commit.mockImplementationOnce(async (args) => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return implementation(args);
  });
  act(() => content.commands.setActionsEnabled(false));
  await act(async () => vi.advanceTimersByTimeAsync(EDITOR_AUTOSAVE_POLICY.delay));
  act(() => {
    content.reset();
    content.commands.setZoom((zoom) => ({ ...zoom, enabled: true }));
  });
  await act(async () => {
    release();
    await Promise.resolve();
  });
  expect(content.pending).toBe(true);
  expect(content.content.zoom.enabled).toBe(true);
  await act(async () => content.flush());
  expect(commit).toHaveBeenCalledTimes(2);
  expect(content.pending).toBe(false);
});

it('writes one action-sound batch, preserves unrelated content and rejects no-op reset history', async () => {
  const { session, commit } = setup();
  const targets: ReviewActionAudioTarget[] = [
    { ref: { kind: 'action', id: 'same' }, family: 'mouse' },
    { ref: { kind: 'signal', id: 'same' }, family: 'typing' },
  ];
  await act(async () =>
    content.commands.setActionAudio((current) =>
      patchReviewActionAudio(current, targets, { enabled: true })
    )
  );
  await act(async () => content.flush());
  expect(commit).toHaveBeenCalledOnce();
  expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
  expect(content.content.actionAudio).toHaveLength(2);
  expect(content.content.audio).toEqual(createQuickEditAdvancedState().audio);
  await act(async () =>
    content.commands.setActionAudio((current) =>
      patchReviewActionAudio(current, targets, { enabled: true })
    )
  );
  await act(async () => content.flush());
  expect(commit).toHaveBeenCalledOnce();
  await act(async () =>
    content.commands.setActionAudio((current) => patchReviewActionAudio(current, targets, null))
  );
  await act(async () => content.flush());
  expect(commit).toHaveBeenCalledTimes(2);
  expect(content.content).not.toHaveProperty('actionAudio');
  await act(async () =>
    content.commands.setActionAudio((current) => patchReviewActionAudio(current, targets, null))
  );
  await act(async () => content.flush());
  expect(commit).toHaveBeenCalledTimes(2);
});

it('publishes camera defaults through the existing native history writer and reset removes only policy', async () => {
  const { session, commit } = setup();
  const cameraFollowDefaults = createCameraFollowSettings('calm');
  act(() => content.commands.setCameraFollowDefaults(cameraFollowDefaults));
  expect(content.content.cameraFollowDefaults).toEqual(cameraFollowDefaults);
  await act(async () => {
    await content.flush();
  });
  expect(commit).toHaveBeenCalledTimes(1);
  expect(session.getSnapshot().document.advancedContent.cameraFollowDefaults).toEqual(
    cameraFollowDefaults
  );
  act(() => content.commands.setCameraFollowDefaults(undefined));
  await act(async () => {
    await content.flush();
  });
  expect(session.getSnapshot().document.advancedContent.cameraFollowDefaults).toBeUndefined();
  expect(commit).toHaveBeenCalledTimes(2);
});

it('retains separate content operations for completed pointer gesture boundaries before debounce', async () => {
  const { session, commit } = setup();
  const region = createQuickEditZoomRegion({ id: 'gesture-focus', at: 0, duration: 1, endMax: 4 });
  act(() => content.commands.setZoom((zoom) => ({ ...zoom, enabled: true, regions: [region] })));
  await act(async () => content.flush());
  expect(commit).toHaveBeenCalledOnce();
  for (const centerX of [0.6, 0.7, 0.8]) {
    act(() => {
      content.endTyping();
      content.commands.setZoom((zoom) => ({
        ...zoom,
        regions: zoom.regions.map((entry) => ({
          ...entry,
          transform: { ...entry.transform, centerX },
        })),
      }));
    });
  }
  await act(async () => content.flush());
  const operations = session.getSnapshot().snapshot.workspace.history.slice(1);
  expect(operations).toHaveLength(3);
  expect(
    operations.map((operation) =>
      operation.target === 'advancedContent'
        ? [
            operation.before.zoom.regions[0]?.transform.centerX,
            operation.after.zoom.regions[0]?.transform.centerX,
          ]
        : null
    )
  ).toEqual([
    [0.5, 0.6],
    [0.6, 0.7],
    [0.7, 0.8],
  ]);
  expect(commit).toHaveBeenCalledTimes(4);
});

it('retries an older failed capture before a later closed command group', async () => {
  const { session, commit } = setup();
  let rejectCapture!: (error: Error) => void;
  commit.mockImplementationOnce(
    async () =>
      new Promise<VideoWorkspaceSnapshot>((_resolve, reject) => {
        rejectCapture = reject;
      })
  );
  act(() => content.commands.setActionsEnabled(false));
  await act(async () => vi.advanceTimersByTimeAsync(EDITOR_AUTOSAVE_POLICY.delay));
  act(() => {
    content.endTyping();
    content.commands.setZoom((zoom) => ({ ...zoom, enabled: true }));
  });
  await act(async () => {
    rejectCapture(new Error('Controlled first capture failure'));
    await Promise.resolve();
  });
  expect(session.getSnapshot()).toMatchObject({ error: 'storage', dirty: true });
  expect(content.content).toMatchObject({ actionsEnabled: false, zoom: { enabled: true } });
  expect(session.getSnapshot().dirty).toBe(true);
  await act(async () => {
    await content.flush();
    await session.saveBuffered();
  });
  const operations = session.getSnapshot().snapshot.workspace.history;
  expect(operations).toHaveLength(2);
  expect(operations[0]).toMatchObject({
    target: 'advancedContent',
    before: { zoom: { enabled: false } },
    after: { actionsEnabled: false, zoom: { enabled: false } },
  });
  expect(operations[0]).not.toHaveProperty('before.actionsEnabled');
  expect(operations[1]).toMatchObject({
    target: 'advancedContent',
    before: { actionsEnabled: false, zoom: { enabled: false } },
    after: { actionsEnabled: false, zoom: { enabled: true } },
  });
  expect(content.pending).toBe(false);
  expect(session.getSnapshot()).toMatchObject({ error: null, dirty: false });
  expect(commit).toHaveBeenCalledTimes(3);
});

it('persists cursor motion visibility with the path and preserves unrelated content', async () => {
  const { session, commit } = setup();
  const motion = {
    id: 'motion',
    start: 0,
    end: 3,
    enabled: true,
    shape: 'arrow' as const,
    size: 48,
    color: '#000000',
    outline: '#ffffff',
    shadow: true,
    easing: 'smooth' as const,
    points: [
      { id: 'a', at: 0, x: 0.2, y: 0.3 },
      { id: 'b', at: 1, x: 0.8, y: 0.6 },
    ],
  };
  act(() => content.commands.setCursorMotions([motion]));
  await act(async () => content.flush());
  act(() => content.commands.setCursorMotionEnabled(false));
  await act(async () => content.flush());
  expect(content.content.cursorMotionEnabled).toBe(false);
  expect(content.content.cursorMotions).toEqual([motion]);
  expect(parseVideoWorkspace(commit.mock.calls[1]?.[0].workspace)?.history.at(-1)).toMatchObject({
    before: { cursorMotions: [motion] },
    after: { cursorMotionEnabled: false, cursorMotions: [motion] },
  });
  const snapshot = session.getSnapshot();
  expect(snapshot.document.advancedContent.audio.original).toEqual({ muted: false, volume: 1 });
  act(() => content.commands.setCursorMotionEnabled(true));
  await act(async () => content.flush());
  expect(content.content.cursorMotions).toEqual([motion]);
  expect(content.content.cursorMotionEnabled).toBe(true);
});

it.each(['original', 'voiceover', 'music'] as const)(
  'retains each completed %s audio processing choice as a separate Undo operation before autosave',
  async (lane) => {
    const { session, commit } = setup();
    let audio!: ReturnType<typeof useReviewAudio>;
    function AudioHarness() {
      const snapshot = useReviewSnapshot(session);
      content = useReviewAdvancedContent(session, snapshot.document.advancedContent);
      audio = useReviewAudio({
        audio: content.content.audio,
        setAudio: content.commands.setAudio,
        timelineDuration: 4,
      });
      return null;
    }
    act(() => root.render(<AudioHarness />));
    if (lane !== 'original') {
      act(() =>
        audio.addImported(
          createQuickEditAudioClip({
            id: 'processing-clip',
            assetId: 'asset:processing',
            timelineStart: 0,
            duration: 2,
            endMax: 4,
          }),
          lane
        )
      );
      await act(async () => content.flush());
      commit.mockClear();
    }
    for (const bypassed of [false, true]) {
      const patch = { audioProcessing: { version: 1 as const, bypassed, effects: [] } };
      act(() =>
        lane === 'original'
          ? audio.setOriginal(patch)
          : audio.patchClip(lane, 'processing-clip', patch)
      );
    }
    await act(async () => content.flush());
    expect(commit).toHaveBeenCalledTimes(2);
    const bypass = (audio: typeof content.content.audio) =>
      lane === 'original'
        ? audio.original.audioProcessing?.bypassed
        : audio[lane][0]?.audioProcessing?.bypassed;
    expect(
      session
        .getSnapshot()
        .snapshot.workspace.history.slice(-2)
        .map((operation) =>
          operation.target === 'advancedContent'
            ? [bypass(operation.before.audio), bypass(operation.after.audio)]
            : null
        )
    ).toEqual([
      [undefined, false],
      [false, true],
    ]);
  }
);

it('issues ordered content capture receipts across no-ops, retry after failure, and reset abandonment', async () => {
  const { session } = setup();
  const initialReceipt = content.commands.readContentCapture();
  expect(initialReceipt.readOutcome()).toEqual({ status: 'accepted', checkpoint: null });

  const originalStageAutosave = session.stageAutosave.bind(session);
  let failCaptureOnce = true;
  const stageSpy = vi.spyOn(session, 'stageAutosave').mockImplementation((key, capture, policy) => {
    if (key === 'content' && failCaptureOnce) {
      failCaptureOnce = false;
      capture().fail(new Error('Controlled capture refusal'));
      return;
    }
    originalStageAutosave(key, capture, policy);
  });

  const outcomes: Array<ReturnType<typeof initialReceipt.readOutcome>> = [];
  let firstReceipt!: typeof initialReceipt;
  let noopReceipt!: typeof initialReceipt;
  act(() => {
    firstReceipt = content.commands.setAnnotationEffects(
      () => ({ enabled: true, instances: [] }),
      true
    );
    firstReceipt.subscribe((outcome) => outcomes.push(outcome));
    noopReceipt = content.commands.setAnnotationEffects(
      () => ({ enabled: true, instances: [] }),
      true
    );
  });
  expect(noopReceipt).toBe(firstReceipt);
  expect(content.commands.readPendingContentCaptures()).toEqual([firstReceipt]);
  // First capture attempt failed: receipt stays pending for retry rather than being abandoned.
  expect(firstReceipt.readOutcome()).toBeNull();
  expect(content.saveFailed).toBe(true);
  stageSpy.mockRestore();

  // Stage a second distinct mutation to trigger schedule() for the still-pending first entry.
  let secondReceipt!: typeof initialReceipt;
  act(() => {
    secondReceipt = content.commands.setAnnotationEffects(
      () => ({ enabled: false, instances: [] }),
      true
    );
  });
  await act(async () => content.flush());
  const [firstOp, secondOp] = session.getSnapshot().snapshot.workspace.history;
  expect(firstOp?.id).toBeTruthy();
  expect(secondOp?.id).toBeTruthy();
  expect(firstReceipt.readOutcome()).toEqual({ status: 'accepted', checkpoint: firstOp!.id });
  expect(outcomes).toEqual([{ status: 'accepted', checkpoint: firstOp!.id }]);
  expect(secondReceipt.readOutcome()).toEqual({ status: 'accepted', checkpoint: secondOp!.id });
  expect(content.commands.readPendingContentCaptures()).toEqual([]);

  // Abandoning a pending capture via reset settles it as abandoned so later edits cannot adopt it.
  let abandonedReceipt!: typeof initialReceipt;
  const abandonedOutcomes: Array<ReturnType<typeof initialReceipt.readOutcome>> = [];
  act(() => {
    abandonedReceipt = content.commands.setAnnotationEffects(
      () => ({ enabled: true, instances: [] }),
      true
    );
    abandonedReceipt.subscribe((outcome) => abandonedOutcomes.push(outcome));
  });
  expect(abandonedReceipt.readOutcome()).toBeNull();
  act(() => content.reset());
  expect(abandonedReceipt.readOutcome()).toEqual({ status: 'abandoned' });
  expect(abandonedOutcomes).toEqual([{ status: 'abandoned' }]);
  expect(content.commands.readPendingContentCaptures()).toEqual([]);
});

it('flushes multiple closed pending groups on unmount without throwing or dropping edits', async () => {
  const { session, commit } = setup();
  let firstReceipt!: ReturnType<typeof content.commands.readContentCapture>;
  let secondReceipt!: ReturnType<typeof content.commands.readContentCapture>;
  act(() => {
    firstReceipt = content.commands.setAnnotationEffects(
      () => ({ enabled: true, instances: [] }),
      true
    );
    secondReceipt = content.commands.setAnnotationEffects(
      () => ({ enabled: false, instances: [] }),
      true
    );
  });
  expect(firstReceipt.readOutcome()).toBeNull();
  expect(secondReceipt.readOutcome()).toBeNull();

  await act(async () => {
    root.unmount();
  });
  await act(async () => {
    await session.flush();
  });

  const operations = session.getSnapshot().snapshot.workspace.history;
  expect(operations).toHaveLength(2);
  expect(operations[0]).toMatchObject({
    target: 'advancedContent',
    after: { annotationEffects: { enabled: true, instances: [] } },
  });
  expect(operations[1]).toMatchObject({
    target: 'advancedContent',
    before: { annotationEffects: { enabled: true, instances: [] } },
    after: { annotationEffects: { enabled: false, instances: [] } },
  });
  expect(firstReceipt.readOutcome()).toEqual({ status: 'accepted', checkpoint: operations[0]!.id });
  expect(secondReceipt.readOutcome()).toEqual({
    status: 'accepted',
    checkpoint: operations[1]!.id,
  });
  expect(session.getSnapshot()).toMatchObject({ error: null, dirty: false });
  expect(commit).toHaveBeenCalled();
});

it('flushes a held publication, queued rebase, and trailing closed group on unmount', async () => {
  let releaseAdmission!: () => void;
  const acquireSyncCheckpointEdit = vi
    .fn<
      NonNullable<
        NonNullable<Parameters<typeof createVideoReviewSession>[1]>['acquireSyncCheckpointEdit']
      >
    >()
    .mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        releaseAdmission = resolve;
      });
      return { release: async () => undefined };
    })
    .mockImplementation(async () => ({ release: async () => undefined }));
  const { session, commit } = setup({ acquireSyncCheckpointEdit });

  act(() => content.commands.setActionsEnabled(false));
  await act(async () => vi.advanceTimersByTimeAsync(EDITOR_AUTOSAVE_POLICY.delay));
  expect(acquireSyncCheckpointEdit).toHaveBeenCalledTimes(1);

  let trailingReceipt!: ReturnType<typeof content.commands.readContentCapture>;
  act(() => {
    content.commands.setZoom((zoom) => ({ ...zoom, enabled: true }));
    trailingReceipt = content.commands.setAnnotationEffects(
      () => ({ enabled: true, instances: [] }),
      true
    );
  });
  expect(trailingReceipt.readOutcome()).toBeNull();

  await act(async () => {
    root.unmount();
  });
  await act(async () => {
    releaseAdmission();
    await Promise.resolve();
  });
  await act(async () => {
    await session.flush();
  });

  const operations = session.getSnapshot().snapshot.workspace.history;
  expect(operations).toHaveLength(3);
  expect(operations[0]).toMatchObject({
    target: 'advancedContent',
    after: { actionsEnabled: false, zoom: { enabled: false } },
  });
  expect(operations[1]).toMatchObject({
    target: 'advancedContent',
    before: { actionsEnabled: false, zoom: { enabled: false } },
    after: { actionsEnabled: false, zoom: { enabled: true } },
  });
  expect(operations[2]).toMatchObject({
    target: 'advancedContent',
    before: { actionsEnabled: false, zoom: { enabled: true } },
    after: {
      actionsEnabled: false,
      zoom: { enabled: true },
      annotationEffects: { enabled: true, instances: [] },
    },
  });
  expect(trailingReceipt.readOutcome()).toEqual({
    status: 'accepted',
    checkpoint: operations[2]!.id,
  });
  expect(session.getSnapshot()).toMatchObject({ error: null, dirty: false });
  expect(commit).toHaveBeenCalled();
});

it('tracks owner-confirmed compaction, branch pruning, and baseline replacement transitions', async () => {
  const { session } = setup();
  const transitions: ReviewContentHistoryTransition[] = [];
  const unsubscribe = content.commands.subscribeContentHistoryTransitions((transition) => {
    transitions.push(transition);
  });
  try {
    const initialBaseline = content.commands.readContentBaseline();
    const initialCapture = content.commands.readContentCapture();
    expect(initialCapture.readOutcome()).toEqual({ status: 'accepted', checkpoint: null });
    expect(initialCapture.readBaseline?.()).toBe(initialBaseline);

    // 1. Prefix compaction under configured maxActions (12) emits compacted with exact op IDs.
    act(() => {
      content.commands.setAnnotationEffects(() => ({ enabled: true, instances: [] }), true);
    });
    await act(async () => content.flush());
    const firstOpId = session.getSnapshot().snapshot.workspace.history[0]!.id;
    for (let step = 1; step <= 13; step++) {
      act(() => {
        content.commands.setActionsEnabled(step % 2 === 0);
        content.endTyping();
      });
      await act(async () => content.flush());
    }
    const compacted = transitions.find((item) => item.kind === 'compacted');
    expect(compacted).toBeDefined();
    if (compacted?.kind === 'compacted') {
      expect(compacted.fromBaseline).toBe(initialBaseline);
      expect(compacted.compactedIds).toContain(firstOpId);
      expect(compacted.toBaseline).not.toBe(initialBaseline);
      expect(compacted.retainedIds.has(firstOpId)).toBe(false);
    }
    const postCompactionBaseline = content.commands.readContentBaseline();
    expect(postCompactionBaseline).not.toBe(initialBaseline);

    // 2. Different branch replacement emits branch with same baseline and pruned redo IDs.
    transitions.length = 0;
    await act(async () => {
      await session.history('undo');
    });
    const undoneOpId = session.getSnapshot().snapshot.workspace.history.at(-1)!.id;
    act(() => {
      content.commands.setZoom((zoom) => ({ ...zoom, enabled: true }));
      content.endTyping();
    });
    await act(async () => content.flush());
    const branch = transitions.find((item) => item.kind === 'branch');
    expect(branch).toBeDefined();
    if (branch?.kind === 'branch') {
      expect(branch.baseline).toBe(postCompactionBaseline);
      expect(branch.retainedIds.has(undoneOpId)).toBe(false);
    }

    // 3. Real session.reset() emits replaced with a fresh baseline token.
    transitions.length = 0;
    await act(async () => {
      await session.reset();
    });
    const replaced = transitions.find((item) => item.kind === 'replaced');
    expect(replaced).toBeDefined();
    expect(content.commands.readContentBaseline()).not.toBe(postCompactionBaseline);
  } finally {
    unsubscribe();
  }
});

it('does not trigger a redundant rerender on documentContent updates when no optimistic entry is active', async () => {
  const { session } = setup();
  const renders = vi.fn();
  let directContent!: ReturnType<typeof useReviewAdvancedContent>;
  function DirectHarness({
    documentContent,
  }: {
    documentContent: Parameters<typeof useReviewAdvancedContent>[1];
  }) {
    renders();
    directContent = useReviewAdvancedContent(session, documentContent);
    return null;
  }
  act(() =>
    root.render(<DirectHarness documentContent={session.getSnapshot().document.advancedContent} />)
  );
  act(() => directContent.commands.setActionsEnabled(false));
  await act(async () => directContent.flush());
  act(() =>
    root.render(<DirectHarness documentContent={session.getSnapshot().document.advancedContent} />)
  );
  expect(directContent.pending).toBe(false);
  expect(directContent.content.actionsEnabled).toBe(false);

  await act(async () => {
    await session.history('undo');
  });
  renders.mockClear();
  act(() =>
    root.render(<DirectHarness documentContent={session.getSnapshot().document.advancedContent} />)
  );
  expect(directContent.content.actionsEnabled).toBeUndefined();
  expect(renders).toHaveBeenCalledTimes(1);
});

it('keeps an independent remote change in a later gesture queued before the acknowledgement', async () => {
  const { session } = setup();
  let capture: Parameters<typeof session.stageAutosave>[1] | undefined;
  vi.spyOn(session, 'stageAutosave').mockImplementation((key, read) => {
    if (key === 'content') capture = read;
  });
  act(() => content.commands.setZoom((zoom) => ({ ...zoom, enabled: true })));
  const sent = capture!();
  if (sent.change.kind !== 'content') throw Error('capture');
  act(() => {
    content.endTyping();
    content.commands.setZoom((zoom) => ({ ...zoom, enabled: false }));
  });
  const merged = { ...sent.change.content, actionsEnabled: false };
  await act(async () => {
    await session.applyEditorChange({ kind: 'content', content: merged }, () => true);
  });
  const checkpoint = session.getSnapshot().snapshot.workspace.history[0]!.id;
  act(() => sent.acknowledge({ checkpoint, version: 'merged', rebased: true }));
  expect(content.content).toMatchObject({ actionsEnabled: false, zoom: { enabled: false } });
  expect(capture!().change).toMatchObject({
    content: { actionsEnabled: false, zoom: { enabled: false } },
  });
});

it('retains the focus creator across pending groups and clears it on reset', () => {
  setup(undefined, 'camera');
  const region = createQuickEditZoomRegion({ id: 'pending', at: 0, duration: 2 });
  act(() => content.commands.setZoom((zoom) => ({ ...zoom, regions: [region] })));
  expect(content.pendingFocusOwners?.get(region.id)).toBe('camera');
  act(() => content.endTyping());
  act(() => content.commands.setZoom((zoom) => ({ ...zoom, enabled: true })));
  expect(content.pendingFocusOwners?.get(region.id)).toBe('camera');
  act(() => content.commands.setZoom((zoom) => ({ ...zoom, regions: [] })));
  expect(content.pendingFocusOwners).toBeUndefined();
  act(() => content.commands.setZoom((zoom) => ({ ...zoom, regions: [region] })));
  act(() => content.reset());
  expect(content.pendingFocusOwners).toBeUndefined();
});
