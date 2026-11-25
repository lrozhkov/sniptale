// @vitest-environment jsdom
import { parseVideoWorkspace } from '../../composition/persistence/review-workspaces/parser';
import { createReviewCommandFixture } from './editor-fixture.test-support';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import {
  createQuickEditAdvancedContent,
  createQuickEditAdvancedState,
} from '../../features/video/review/advanced/defaults';
import { createCanvasComment } from '../../features/video/review/comments';
import type { ReviewDocument, ReviewSelection } from '../../features/video/review/types';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import type { VideoWorkspaceSnapshot } from '../../composition/persistence/review-workspaces/contracts';
import { useReviewEditorWiring } from './use-review-wiring';

const mocks = vi.hoisted(() => ({
  comments: vi.fn(),
  canvas: vi.fn(),
  audio: vi.fn(),
  lifecycle: vi.fn(),
  shortcuts: vi.fn(),
  prepare: vi.fn(),
  project: vi.fn(() => ({ markers: [], warnings: 2 })),
}));

vi.mock('../../features/video/review/telemetry', async (original) => ({
  ...(await original<typeof import('../../features/video/review/telemetry')>()),
  projectReviewTelemetry: mocks.project,
}));
vi.mock('./use-review-comments', () => ({ useReviewCommentActions: mocks.comments }));
vi.mock('./use-canvas-comments', () => ({ useCanvasComments: mocks.canvas }));
vi.mock('./use-review-audio', () => ({ useReviewAudio: mocks.audio }));
vi.mock('./use-review-selection', () => ({ useReviewSelectionLifecycle: mocks.lifecycle }));
vi.mock('./use-review-shortcuts', () => ({ useReviewEditorShortcuts: mocks.shortcuts }));
vi.mock('./use-export', () => ({ prepareReviewExporter: mocks.prepare }));

type WiringArgs = Parameters<typeof useReviewEditorWiring>[0];
type SelectionSetter = (value: string | null) => void;
type ShortcutBinding = {
  undo(): Promise<void>;
  redo(): Promise<void>;
  cancelDrawing(): void;
  pointTool(): void;
  addComment(): void;
  toggleCut(): void;
};
type LifecycleBinding = {
  deleteCanvas(id: string): void;
  deleteAnnotationEffect(id: string): void;
};

it('wires selection, flush, history, and shortcut boundaries through one owner', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const comments = { add: vi.fn(), select: vi.fn() };
  const canvas = { flushTexts: vi.fn(), onDelete: vi.fn() };
  const audio = {
    removeClip: vi.fn(),
    removeOriginal: vi.fn(),
    setOriginalTool: vi.fn(),
    setOriginalRangeSelected: vi.fn(),
  };
  const removeSelection = vi.fn();
  mocks.comments.mockReturnValue(comments);
  mocks.canvas.mockReturnValue(canvas);
  mocks.audio.mockReturnValue(audio);
  mocks.lifecycle.mockReturnValue(removeSelection);
  mocks.prepare.mockReturnValue({ prepared: true });
  const advanced = createQuickEditAdvancedState();
  const reviewDocument: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  reviewDocument.canvasComments.push(createCanvasComment({ id: 'canvas-a', at: 1 }));
  const annotationEffects = { remove: vi.fn() };
  const session = { flush: vi.fn(), flushAutosave: vi.fn(), history: vi.fn(), commit: vi.fn() };
  const advancedState = { flush: vi.fn(), setAudio: vi.fn() };
  const setActiveSelection = vi.fn();
  const setTimelineSelection = vi.fn();
  const setCutting = vi.fn();
  const cuts = { cutting: true, setCutting, remove: vi.fn(), toggle: vi.fn() };
  const root = createRoot(document.createElement('div'));
  let result!: ReturnType<typeof useReviewEditorWiring>;
  const args = {
    session,
    document: reviewDocument,
    advanced,
    advancedState,
    annotationEffects,
    exporter: { phase: 'idle', index: { boundaries: [0, 1] } },
    zoom: { remove: vi.fn(), setDrawing: vi.fn(), change: vi.fn() },
    activeSelection: { kind: 'canvas-comment', id: 'canvas-a' } satisfies ReviewSelection,
    setActiveSelection,
    clearAnnotation: vi.fn(),
    time: 1,
    playbackRange: null,
    timelineDuration: 4,
    busy: false,
    canStart: () => true,
    run: async (action: () => Promise<unknown>) => action(),
    composer: { annotation: null, before: null },
    video: { current: null },
    seek: vi.fn(),
    setTimelineSelection,
    setCutting,
    telemetry: { markers: [] },
    sourceDuration: 4,
    sourceGeometry: { width: 320, height: 180 },
    actionsVisible: true,
    play: vi.fn(),
    timelineSelection: { kind: 'point', time: 1 },
    cuts,
  } as unknown as WiringArgs;
  args.commands = createReviewCommandFixture(
    () => ({
      duration: args.sourceDuration,
      time: args.time,
      document: args.document,
      advanced: args.advanced,
      selection: args.activeSelection,
      timelineSelection: args.timelineSelection,
      range: args.playbackRange,
      session: args.session,
    }),
    {
      pause: () => args.video.current?.pause(),
      beforeAction: (action) => (args.beforeAction ? args.beforeAction(action) : action()),
    }
  );
  function Harness() {
    result = useReviewEditorWiring(args);
    return null;
  }
  try {
    await act(async () => root.render(<Harness />));
    expect(result.telemetry).toBe(true);
    expect(mocks.project).toHaveBeenCalledWith(
      args.telemetry,
      args.sourceDuration,
      true,
      undefined
    );
    expect(result.projected.warnings).toBe(2);
    expect(result.projected.captureCapabilities).toBeNull();
    const capabilities = {
      version: 1 as const,
      pointer: 'unavailable' as const,
      keyboard: 'available' as const,
      wheel: 'unknown' as const,
      coverage: 'document' as const,
    };
    args.telemetry = { ...args.telemetry!, capabilities };
    await act(async () => root.render(<Harness />));
    expect(result.projected.captureCapabilities).toEqual(capabilities);
    expect(result.exporter).toEqual({ prepared: true });

    const canvasSelection = mocks.canvas.mock.lastCall?.[0].onSelectionChange as SelectionSetter;
    const audioSelection = mocks.audio.mock.lastCall?.[0].onSelectionChange as (
      value: { lane: 'music'; id: string } | null
    ) => void;
    canvasSelection('canvas-a');
    canvasSelection(null);
    audioSelection({ lane: 'music', id: 'audio-a' });
    audioSelection(null);
    expect(setActiveSelection).toHaveBeenCalledTimes(4);
    const originalSelection = mocks.audio.mock.lastCall?.[0].onOriginalSelection as SelectionSetter;
    originalSelection(null);
    originalSelection('gain-a');
    expect(setTimelineSelection).toHaveBeenLastCalledWith({ kind: 'point', time: 1 });
    expect(setActiveSelection).toHaveBeenLastCalledWith(
      { kind: 'original-audio', id: 'gain-a' },
      expect.objectContaining({
        document: reviewDocument,
        advanced,
        scope: expect.objectContaining({ session }),
      })
    );

    const deleteFocus = mocks.lifecycle.mock.lastCall?.[0].deleteCursorFocus as (
      id: string
    ) => void;
    const setPath = vi.fn();
    Object.assign(advancedState, { setCursorFocusPath: setPath });
    deleteFocus('missing');
    expect(setPath).toHaveBeenCalledOnce();
    expect(setPath.mock.lastCall![0].segments).toEqual([]);
    const lifecycle = mocks.lifecycle.mock.lastCall?.[0] as LifecycleBinding;
    lifecycle.deleteAnnotationEffect('visual-a');
    expect(annotationEffects.remove).toHaveBeenCalledWith('visual-a');
    lifecycle.deleteCanvas('missing');
    lifecycle.deleteCanvas('canvas-a');
    const selectionActions = mocks.lifecycle.mock.lastCall![0];
    selectionActions.clearAnnotation();
    selectionActions.deleteZoomLink('zoom-link');
    expect(args.clearAnnotation).toHaveBeenCalledWith(null);
    expect(args.zoom.change).toHaveBeenCalledWith('zoom-link', { linkTo: null });
    expect(canvas.onDelete).toHaveBeenCalledWith(reviewDocument.canvasComments[0]);

    const shortcuts = mocks.shortcuts.mock.lastCall?.[0] as ShortcutBinding;
    const cancelAnnotationTool = vi.fn(() => false).mockReturnValueOnce(true);
    result.annotationToolCancellation.current = cancelAnnotationTool;
    await shortcuts.undo();
    await shortcuts.redo();
    const selectionCalls = setTimelineSelection.mock.calls.length;
    const pointerCalls = args.zoom.setDrawing.mock.calls.length;
    shortcuts.cancelDrawing();
    expect(setTimelineSelection).toHaveBeenCalledTimes(selectionCalls);
    expect(args.zoom.setDrawing).toHaveBeenCalledTimes(pointerCalls);
    shortcuts.cancelDrawing();
    shortcuts.pointTool();
    shortcuts.addComment();
    shortcuts.toggleCut();
    expect(cancelAnnotationTool).toHaveBeenCalledTimes(4);
    expect(advancedState.flush).toHaveBeenCalledTimes(2);
    expect(canvas.flushTexts).toHaveBeenCalledTimes(2);
    expect(session.flushAutosave).toHaveBeenCalledTimes(2);
    expect(session.history.mock.calls.map(([direction]) => direction)).toEqual(['undo', 'redo']);
    expect(setTimelineSelection).toHaveBeenCalledWith({ kind: 'point', time: 1 });
    expect(comments.add).toHaveBeenCalledWith();
    expect(cuts.toggle).toHaveBeenCalledWith('cut');
    expect(args.zoom.setDrawing).toHaveBeenCalledTimes(3);
    expect(args.zoom.setDrawing).toHaveBeenLastCalledWith(false);
    const initial: VideoWorkspaceSnapshot = {
      workspace: {
        aggregateId: 'recording:r',
        sourceAssetId: 'source',
        formatVersion: 1,
        source: { duration: 4, width: 640, height: 360, mimeType: 'video/webm', size: 5 },
        revision: 2,
        cursor: 1,
        createdAt: 1,
        updatedAt: 1,
        advanced,
        history: [
          {
            id: 'note-op',
            at: 1,
            target: 'annotation',
            before: null,
            after: { id: 'note', text: 'Saved', anchor: { kind: 'point', time: 1 } },
          },
        ],
      },
      draft: null,
    };
    const persist = vi.fn<
      NonNullable<Parameters<typeof createVideoReviewSession>[1]>['saveVideoWorkspaceSnapshot']
    >(async ({ workspace: input, expectedRevision }) => {
      const workspace = parseVideoWorkspace(input);
      if (!workspace) throw new Error('Invalid fixture workspace.');
      return { workspace: { ...workspace, revision: expectedRevision + 1 }, draft: null };
    });
    persist.mockRejectedValueOnce(new Error('Quota'));
    args.session = createVideoReviewSession(initial, {
      moveVideoWorkspaceHistory: vi.fn(),
      readVideoWorkspace: vi.fn(async () => structuredClone(initial)),
      saveVideoWorkspaceSnapshot: persist,
      saveVideoWorkspaceDraft: vi.fn(),
      saveVideoWorkspaceAdvanced: vi.fn(),
      commitVideoWorkspace: vi.fn(),
    });
    args.run = async (action) => {
      try {
        await action();
      } catch {
        /* UI reporter retains the error. */
      }
    };
    await act(async () => root.render(<Harness />));
    expect(await result.moveHistory('start')).toBe(true);
    expect(args.session.getSnapshot().document.annotations).toHaveLength(0);
    await expect(args.session.saveBuffered()).rejects.toThrow('Quota');
    expect(args.session.getSnapshot()).toMatchObject({ dirty: true, error: 'storage' });
    await args.session.saveBuffered();
    expect(persist).toHaveBeenCalledTimes(2);
    expect(args.session.getSnapshot()).toMatchObject({ dirty: false, error: null });
    advancedState.flush.mockRejectedValueOnce(new Error('Staged content'));
    expect(await result.moveHistory('start')).toBe(false);
    expect(persist).toHaveBeenCalledTimes(2);
    args.telemetry = null;
    Reflect.deleteProperty(args, 'sourceGeometry');
    await act(async () => root.render(<Harness />));
    expect(result.telemetry).toBe(false);
    expect(result.cursorFocusPath.segments).toEqual([]);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
