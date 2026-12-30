// @vitest-environment jsdom
import { act, useContext } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ReviewTimelineCloneScope as CloneSurface } from './timeline-clone-action';
import { ReviewTimelineBatchInspector as BatchSurface } from './timeline-batch-inspector';
import { ReviewInspectorCloneContext } from './inspector-sections';
import { ReviewTimelineMultiSelectionContext } from './selection-actions';
import {
  createQuickEditAdvancedState,
  createQuickEditAdvancedContent,
} from '../../features/video/review/advanced/defaults';
import {
  applyReviewOperation,
  CANONICAL_REVIEW_EDIT_FLAGS,
  reviewAdvancedContentBaseline,
} from '../../features/video/review/document';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { projectReviewVoiceover } from '../../features/video/review/voiceover-edits';
import { createQuickEditAudioClip } from '../../features/video/review/advanced/audio';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import type {
  ReviewEdit,
  ReviewOperation,
  ReviewSelection,
} from '../../features/video/review/types';
type FixtureState = ReturnType<typeof import('./use-editor-state').useReviewEditorState>;
function ReviewTimelineBatchInspector(props: { state: FixtureState; duration: number }) {
  const { state } = props;
  return (
    <BatchSurface
      document={state.snapshot.document}
      advanced={state.advanced}
      markers={state.projected.markers}
      cursorFocusPath={state.cursorFocusPath}
      cursorFocusKeys={state.cursorFocusKeys}
      busy={state.busy || state.editing.exporter.phase !== 'idle'}
      duration={props.duration}
      commands={{
        session: state.session,
        run: state.run,
        drainAdvanced: state.drainAdvanced,
        flushAdvanced: state.flushAdvanced,
        canStart: state.canStart,
        setMessage: state.setMessage,
      }}
    />
  );
}
function ReviewTimelineCloneScope(props: {
  state: FixtureState;
  duration: number;
  children: React.ReactNode;
}) {
  const { state } = props;
  return (
    <CloneSurface
      document={state.snapshot?.document ?? state.session.getSnapshot().document}
      advanced={state.advanced}
      selection={state.activeSelection}
      busy={state.busy || state.editing.exporter.phase !== 'idle'}
      duration={props.duration}
      commands={{
        session: state.session,
        run: state.run,
        drainAdvanced: state.drainAdvanced,
        flushAdvanced: state.flushAdvanced,
        canStart: state.canStart,
        setMessage: state.setMessage,
      }}
    >
      {props.children}
    </CloneSurface>
  );
}
vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

it('copies edits through accepted history and refuses unavailable or separately owned commands', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  const documentState = {
    advancedContent: createQuickEditAdvancedContent(),
    edits: [
      {
        id: 'a',
        kind: 'speed',
        start: 0,
        end: 1,
        requestedStart: 0,
        requestedEnd: 1,
        rate: 2,
        audio: 'speed',
      },
    ] as ReviewEdit[],
  };
  let admitted = true;
  const commit = vi.fn(async (operation) => {
    if (operation.target === 'edit') documentState.edits.push(operation.after);
  });
  const message = vi.fn(),
    flush = vi.fn();
  const state = {
    activeSelection: { kind: 'edit', id: 'a' } as ReviewSelection,
    advanced,
    busy: false,
    editing: { exporter: { phase: 'idle' } },
    canStart: () => admitted,
    flushAdvanced: flush,
    run: async (action: () => Promise<void>) => action(),
    session: { getSnapshot: () => ({ document: documentState }), commit },
    setMessage: message,
  } as unknown as Parameters<typeof ReviewTimelineCloneScope>[0]['state'];
  function Commands() {
    return useContext(ReviewInspectorCloneContext);
  }
  const render = (duration = 4) =>
    act(() =>
      root.render(
        <ReviewTimelineCloneScope state={state} duration={duration}>
          <Commands />
        </ReviewTimelineCloneScope>
      )
    );
  const copy = () => act(async () => host.querySelector('button')!.click());
  try {
    render();
    admitted = false;
    await copy();
    expect(commit).not.toHaveBeenCalled();
    admitted = true;
    await copy();
    expect(documentState.edits).toHaveLength(2);
    expect(documentState.edits[1]).toMatchObject({ kind: 'speed', start: 1, end: 2, rate: 2 });
    expect(documentState.edits[1]!.id).not.toBe('a');
    expect(flush).toHaveBeenCalled();
    render(1);
    await copy();
    expect(message).toHaveBeenCalledWith('gallery.videoReview.timelineSelectionCloneUnavailable');
    expect(documentState.edits).toHaveLength(2);
    for (const selection of [
      { kind: 'none' },
      { kind: 'zoom', id: 'focus' },
      { kind: 'annotation-effect', id: 'annotation' },
      { kind: 'cursor-motion', id: 'cursor' },
    ] as ReviewSelection[]) {
      state.activeSelection = selection;
      render();
      expect(host.querySelector('button')).toBeNull();
    }
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it.each(['cut', 'freeze'] as const)(
  'removes a mixed %s selection and unregisters Delete on dismissal or incomplete selection',
  async (kind) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const advanced = createQuickEditAdvancedState();
    if (kind === 'freeze') advanced.ui.mode = 'advanced';
    const documentState = {
      advancedContent: createQuickEditAdvancedContent(),
      edits: [
        kind === 'freeze'
          ? {
              id: 'a',
              kind: 'freeze',
              start: 0,
              end: 0,
              requestedStart: 0,
              requestedEnd: 0,
              duration: 2,
              frameTime: 0,
              frameDuration: 0.04,
            }
          : { id: 'a', kind: 'cut', start: 0, end: 1 },
        { id: 'b', kind: 'speed', start: 2, end: 3, rate: 2 },
      ] as ReviewEdit[],
    };
    const group = {
      keys: ['edit:a', 'edit:b'],
      clear: vi.fn(),
      captureModified: () => false,
      deleteAction: { current: null as (() => void) | null },
    };
    const commit = vi.fn(async (operation) => {
      if (operation.target === 'editBatch') {
        const removed = new Set(
          operation.operations.map((step: { before: { id: string } }) => step.before.id)
        );
        documentState.edits = documentState.edits.filter((edit) => !removed.has(edit.id));
      } else if (operation.target === 'edit')
        documentState.edits = documentState.edits.filter((edit) => edit.id !== operation.before.id);
    });
    const state = {
      advanced,
      snapshot: { document: documentState },
      projected: { markers: [] },
      cursorFocusKeys: [],
      busy: false,
      editing: { exporter: { phase: 'idle' } },
      canStart: () => true,
      flushAdvanced: vi.fn(),
      run: async (action: () => Promise<void>) => action(),
      session: { getSnapshot: () => ({ document: documentState }), commit },
      setMessage: vi.fn(),
    } as unknown as Parameters<typeof ReviewTimelineBatchInspector>[0]['state'];
    const render = () =>
      act(() =>
        root.render(
          <ReviewTimelineMultiSelectionContext value={group}>
            <ReviewTimelineBatchInspector state={state} duration={4} />
          </ReviewTimelineMultiSelectionContext>
        )
      );
    try {
      const clear = () =>
        host.querySelector<HTMLButtonElement>(
          '[aria-label="gallery.videoReview.timelineSelectionClear"]'
        )!;
      render();
      if (kind === 'freeze')
        expect(
          host.querySelector('[aria-label="gallery.videoReview.timelineSelectionClone"]')
        ).toBeNull();
      expect(group.deleteAction.current).not.toBeNull();
      state.busy = true;
      render();
      expect(clear().disabled).toBe(true);
      await act(async () => clear().click());
      expect(group.clear).not.toHaveBeenCalled();
      state.busy = false;
      render();
      expect(clear().disabled).toBe(false);
      await act(async () => group.deleteAction.current!());
      expect(documentState.edits).toEqual([]);
      expect(group.clear).toHaveBeenCalledOnce();
      group.keys = ['edit:missing', 'edit:also-missing'];
      render();
      expect(group.deleteAction.current).toBeNull();
      await act(async () => clear().click());
      expect(group.clear).toHaveBeenCalledTimes(2);
    } finally {
      act(() => root.unmount());
      expect(group.deleteAction.current).toBeNull();
      host.remove();
      vi.unstubAllGlobals();
    }
  }
);

it('shows mixed mute states and changes only the selected clips across audio lanes', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  const content = createQuickEditAdvancedContent();
  const clip = (id: string, volume: number, muted: boolean) => ({
    ...createQuickEditAudioClip({
      id,
      assetId: `asset:${id}`,
      timelineStart: 0,
      duration: 1,
      endMax: 4,
    }),
    volume,
    muted,
  });
  const otherVoice = clip('other-voice', 0.4, false);
  const otherMusic = clip('other-music', 0.7, true);
  content.audio.voiceover = [clip('voice', 0, false), otherVoice];
  content.audio.music = [clip('music', 0.5, true), otherMusic];
  advanced.audio = content.audio;
  const documentState = { advancedContent: content, edits: [] };
  const commit = vi.fn();
  const clear = vi.fn();
  const state = {
    advanced,
    snapshot: { document: documentState },
    projected: { markers: [] },
    cursorFocusKeys: [],
    busy: false,
    editing: { exporter: { phase: 'idle' } },
    canStart: () => true,
    flushAdvanced: vi.fn(),
    run: async (action: () => Promise<void>) => action(),
    session: { getSnapshot: () => ({ document: documentState }), commit },
    setMessage: vi.fn(),
  } as unknown as Parameters<typeof ReviewTimelineBatchInspector>[0]['state'];
  const render = (keys: string[]) =>
    act(async () =>
      root.render(
        <ReviewTimelineMultiSelectionContext
          value={{
            keys,
            clear,
            captureModified: () => false,
            deleteAction: { current: null },
          }}
        >
          <ReviewTimelineBatchInspector state={state} duration={4} />
        </ReviewTimelineMultiSelectionContext>
      )
    );
  try {
    await render(['audio:other-voice', 'audio:music']);
    const mute = host.querySelector<HTMLButtonElement>(
      '[aria-label="gallery.videoReview.timelineSelectionMute"]'
    )!;
    expect(mute.getAttribute('aria-pressed')).toBe('mixed');
    expect(mute.textContent).toContain('gallery.videoReview.clickMixed');
    await act(async () => mute.click());
    expect(commit).toHaveBeenCalledOnce();
    expect(commit.mock.lastCall?.[0].after.audio).toMatchObject({
      voiceover: [
        { id: 'voice', volume: 0, muted: false },
        { ...otherVoice, muted: true },
      ],
      music: [{ id: 'music', volume: 0.5, muted: true }, otherMusic],
    });
    commit.mockClear();
    await render(['audio:voice', 'audio:music']);
    const unmute = host.querySelector<HTMLButtonElement>(
      '[aria-label="gallery.videoReview.timelineSelectionUnmute"]'
    )!;
    expect(unmute.getAttribute('aria-pressed')).toBe('true');
    expect(unmute.textContent).not.toContain('gallery.videoReview.clickMixed');
    await act(async () => unmute.click());
    expect(commit).toHaveBeenCalledOnce();
    expect(commit.mock.lastCall?.[0].after.audio).toMatchObject({
      voiceover: [{ id: 'voice', volume: 1, muted: false }, otherVoice],
      music: [{ id: 'music', volume: 0.5, muted: false }, otherMusic],
    });
    expect(clear).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('copies cursor groups and preserves the accepted document when space is unavailable', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  advanced.cursorMotions = ['a', 'b'].map((id, index) => ({
    id,
    start: index,
    end: index + 1,
    enabled: true,
    shape: 'arrow',
    size: 48,
    color: '#000000',
    outline: '#ffffff',
    shadow: true,
    easing: 'smooth',
    points: [
      { id: `${id}:start`, at: 0, x: 0.2, y: 0.3 },
      { id: `${id}:end`, at: 1, x: 0.7, y: 0.8 },
    ],
  }));
  const documentState = {
    advancedContent: { ...createQuickEditAdvancedContent(), cursorMotions: advanced.cursorMotions },
    edits: [],
  };
  const commit = vi.fn(async (operation) => {
    documentState.advancedContent = operation.after;
  });
  const message = vi.fn();
  const group = {
    keys: ['cursor-motion:a', 'cursor-motion:b'],
    clear: vi.fn(),
    captureModified: () => false,
    deleteAction: { current: null as (() => void) | null },
  };
  const state = {
    advanced,
    snapshot: { document: documentState },
    projected: { markers: [] },
    cursorFocusKeys: [],
    editing: { exporter: { phase: 'idle' } },
    canStart: () => true,
    flushAdvanced: vi.fn(),
    run: async (action: () => Promise<void>) => action(),
    session: { getSnapshot: () => ({ document: documentState }), commit },
    setMessage: message,
  } as unknown as Parameters<typeof ReviewTimelineBatchInspector>[0]['state'];
  const render = (duration: number) =>
    act(() =>
      root.render(
        <ReviewTimelineMultiSelectionContext value={group}>
          <ReviewTimelineBatchInspector state={state} duration={duration} />
        </ReviewTimelineMultiSelectionContext>
      )
    );
  const copy = () =>
    act(async () =>
      host
        .querySelector<HTMLButtonElement>(
          '[aria-label="gallery.videoReview.timelineSelectionClone"]'
        )!
        .click()
    );
  try {
    render(2);
    await copy();
    expect(commit).not.toHaveBeenCalled();
    expect(message).toHaveBeenCalledWith('gallery.videoReview.timelineSelectionCloneUnavailable');
    render(4);
    await copy();
    expect(commit).toHaveBeenCalledOnce();
    expect(documentState.advancedContent.cursorMotions).toHaveLength(4);
    expect(advanced.cursorMotions).toHaveLength(2);
    expect(group.clear).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('protects hidden cut transitions during batch delete and clone', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'basic';
  const cutWithTransition: ReviewEdit = {
    id: 'cut-join',
    kind: 'cut',
    start: 0,
    end: 1,
    requestedStart: 0,
    requestedEnd: 1,
    transition: { type: 'dissolve', before: 0.25, after: 0.25 },
  };
  const speedEdit: ReviewEdit = {
    id: 'speed-1',
    kind: 'speed',
    start: 2,
    end: 3,
    requestedStart: 2,
    requestedEnd: 3,
    rate: 2,
    audio: 'speed',
  };
  const documentState = {
    advancedContent: createQuickEditAdvancedContent(),
    edits: [cutWithTransition, speedEdit] as ReviewEdit[],
  };
  const commit = vi.fn(async (operation) => {
    if (operation.target === 'editBatch') {
      const removed = new Set(
        operation.operations.map((step: { before: { id: string } }) => step.before.id)
      );
      documentState.edits = documentState.edits.filter((edit) => !removed.has(edit.id));
    } else if (operation.target === 'edit') {
      if (operation.after === null)
        documentState.edits = documentState.edits.filter((edit) => edit.id !== operation.before.id);
      else documentState.edits = [...documentState.edits, operation.after];
    }
  });
  const message = vi.fn();
  const group = {
    keys: ['edit:cut-join', 'edit:speed-1'],
    clear: vi.fn(),
    captureModified: () => false,
    deleteAction: { current: null as (() => void) | null },
  };
  const state = {
    advanced,
    snapshot: { document: documentState },
    projected: { markers: [] },
    cursorFocusKeys: [],
    busy: false,
    editing: { exporter: { phase: 'idle' } },
    canStart: () => true,
    flushAdvanced: vi.fn(),
    run: async (action: () => Promise<void>) => action(),
    session: { getSnapshot: () => ({ document: documentState }), commit },
    setMessage: message,
  } as unknown as Parameters<typeof ReviewTimelineBatchInspector>[0]['state'];
  const render = () =>
    act(() =>
      root.render(
        <ReviewTimelineMultiSelectionContext value={group}>
          <ReviewTimelineBatchInspector state={state} duration={6} />
        </ReviewTimelineMultiSelectionContext>
      )
    );
  const clickClone = () =>
    act(async () =>
      host
        .querySelector<HTMLButtonElement>(
          '[aria-label="gallery.videoReview.timelineSelectionClone"]'
        )!
        .click()
    );
  try {
    render();
    // 1. Batch delete refuses entire batch before any session mutation in Simple mode.
    await act(async () => group.deleteAction.current!());
    expect(commit).not.toHaveBeenCalled();
    expect(documentState.edits).toHaveLength(2);
    expect(group.clear).not.toHaveBeenCalled();
    expect(message).toHaveBeenCalledExactlyOnceWith(
      'gallery.videoReview.simpleConflictHiddenCutTransition'
    );

    // 2. Simple batch clone uses projected edit data so the cloned cut has no hidden transition.
    message.mockClear();
    await clickClone();
    expect(commit).toHaveBeenCalledTimes(2);
    const clonedCut = documentState.edits.find(
      (edit) => edit.kind === 'cut' && edit.id !== 'cut-join'
    );
    expect(clonedCut).toMatchObject({ kind: 'cut', start: 1, end: 2 });
    expect(
      clonedCut && 'transition' in clonedCut ? clonedCut.transition : undefined
    ).toBeUndefined();
    expect(cutWithTransition.transition).toEqual({ type: 'dissolve', before: 0.25, after: 0.25 });

    // 3. Simple batch clone refuses before any commit when the new cut would cover a hidden freeze.
    commit.mockClear();
    message.mockClear();
    const hiddenFreeze: ReviewEdit = {
      id: 'freeze-1',
      kind: 'freeze',
      start: 2.5,
      end: 2.5,
      requestedStart: 2.5,
      requestedEnd: 2.5,
      duration: 1,
      frameTime: 2.46,
      frameDuration: 0.04,
    };
    documentState.edits = [cutWithTransition, clonedCut!, speedEdit, hiddenFreeze];
    render();
    await clickClone();
    expect(commit).not.toHaveBeenCalled();
    expect(message).toHaveBeenCalledExactlyOnceWith(
      'gallery.videoReview.simpleConflictHiddenFreeze'
    );

    // 4. Advanced mode preserves cut transitions on clone and permits batch deletion.
    commit.mockClear();
    message.mockClear();
    advanced.ui.mode = 'advanced';
    documentState.edits = [cutWithTransition, speedEdit];
    render();
    await clickClone();
    const advancedClonedCut = documentState.edits.find(
      (edit) => edit.kind === 'cut' && edit.id !== 'cut-join'
    );
    expect(advancedClonedCut).toMatchObject({
      kind: 'cut',
      start: 1,
      end: 2,
      transition: { type: 'dissolve', before: 0.25, after: 0.25 },
    });
    commit.mockClear();
    await act(async () => group.deleteAction.current!());
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit.mock.calls[0]?.[0]).toMatchObject({ target: 'editBatch' });
    expect(documentState.edits.some((edit) => edit.id === 'cut-join')).toBe(false);
    expect(documentState.edits.some((edit) => edit.id === 'speed-1')).toBe(false);
    expect(group.clear).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('preserves hidden music placement through Simple clone plans', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'basic';
  // Freeze hold 0.5 (duration 1s), cut 1..2, and 2x speed 4..5 produce a 5.5s result timeline:
  // 0..0.5 src, 0.5..1.5 hold, 1.5..2 src(0.5..1), 2..4 src(2..4), 4..4.5 speed(4..5), 4.5..5.5 src(5..6).
  // Cloning cut 1..2 places a cut at 2..3 (not covering hold 0.5), shrinking the result to 4.5s.
  const holdEdit: ReviewEdit = {
    id: 'hold-1',
    kind: 'freeze',
    start: 0.5,
    end: 0.5,
    requestedStart: 0.5,
    requestedEnd: 0.5,
    duration: 1,
    frameTime: 0.46,
    frameDuration: 0.04,
  };
  const cutEdit: ReviewEdit = {
    id: 'cut-1',
    kind: 'cut',
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
  };
  const speedEdit: ReviewEdit = {
    id: 'speed-1',
    kind: 'speed',
    start: 4,
    end: 5,
    requestedStart: 4,
    requestedEnd: 5,
    rate: 2,
    audio: 'speed',
  };
  // The added Cut hides one second, and the original phase must remain restorable.
  const heldMusicClip = {
    id: 'music-held',
    assetId: 'asset-music',
    timelineStart: 1,
    sourceOffset: 0,
    duration: 4.5,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    timeDomain: 'result' as const,
  };
  // Non-hold result-domain music is safely anchored onto the source clock by canonical Cut replay.
  const nonHoldMusicClip = {
    id: 'music-free',
    assetId: 'asset-music-free',
    timelineStart: 0.5,
    sourceOffset: 0,
    duration: 1,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    timeDomain: 'result' as const,
  };
  const documentState = {
    annotations: [],
    canvasComments: [],
    advancedContent: {
      ...createQuickEditAdvancedContent(),
      audio: {
        ...createQuickEditAdvancedContent().audio,
        music: [heldMusicClip],
      },
    },
    edits: [holdEdit, cutEdit, speedEdit] as ReviewEdit[],
  };
  const source = { duration: 6, width: 1, height: 1, mimeType: 'video/webm', size: 1 };
  const commit = vi.fn(async (operation: ReviewOperation) => {
    const admitted =
      operation.target === 'edit' ? { ...operation, ...CANONICAL_REVIEW_EDIT_FLAGS } : operation;
    Object.assign(documentState, applyReviewOperation(documentState, admitted, source));
  });
  const message = vi.fn();
  const group = {
    keys: ['edit:cut-1', 'edit:speed-1'],
    clear: vi.fn(),
    captureModified: () => false,
    deleteAction: { current: null as (() => void) | null },
  };
  const state = {
    activeSelection: { kind: 'edit', id: 'cut-1' } as ReviewSelection,
    advanced,
    snapshot: { document: documentState },
    projected: { markers: [] },
    cursorFocusKeys: [],
    busy: false,
    editing: { exporter: { phase: 'idle' } },
    canStart: () => true,
    flushAdvanced: vi.fn(),
    run: async (action: () => Promise<void>) => action(),
    session: { getSnapshot: () => ({ document: documentState }), commit },
    setMessage: message,
  } as unknown as Parameters<typeof ReviewTimelineBatchInspector>[0]['state'];
  function CloneButton() {
    return useContext(ReviewInspectorCloneContext);
  }
  try {
    // 1. Simple keeps the original sample phase while applying the new Cut.
    act(() =>
      root.render(
        <ReviewTimelineCloneScope state={state} duration={6}>
          <CloneButton />
        </ReviewTimelineCloneScope>
      )
    );
    await act(async () => host.querySelector<HTMLButtonElement>('button')!.click());
    expect(commit).toHaveBeenCalledTimes(1);
    expect(message).not.toHaveBeenCalled();
    const added = documentState.edits.find(
      (edit) => edit.kind === 'cut' && edit.id !== cutEdit.id
    )!;
    expect(documentState.advancedContent.audio.music[0]).toMatchObject({
      id: heldMusicClip.id,
      duration: heldMusicClip.duration,
      freezePlacement: expect.arrayContaining([expect.objectContaining({ freezeId: holdEdit.id })]),
    });
    expect(
      projectReviewVoiceover(
        documentState.advancedContent.audio.music,
        buildReviewTimeMap(6, documentState.edits),
        'fill'
      )
    ).toMatchObject([
      { timelineStart: 1, sourceOffset: 0, duration: 1 },
      { timelineStart: 2, sourceOffset: 2, duration: 2.5 },
    ]);
    const undo = applyReviewOperation(
      documentState,
      {
        id: 'undo-clone',
        at: 2,
        target: 'edit',
        before: added,
        after: null,
        ...CANONICAL_REVIEW_EDIT_FLAGS,
      },
      source
    );
    expect(
      projectReviewVoiceover(
        undo.advancedContent.audio.music,
        buildReviewTimeMap(6, undo.edits),
        'fill'
      )
    ).toMatchObject([{ timelineStart: 1, sourceOffset: 0, duration: 4.5 }]);

    // 2. The same retained placement permits the ordered Simple batch.
    documentState.edits = [holdEdit, cutEdit, speedEdit];
    documentState.advancedContent.audio.music = [heldMusicClip];
    commit.mockClear();
    act(() =>
      root.render(
        <ReviewTimelineMultiSelectionContext value={group}>
          <ReviewTimelineBatchInspector state={state} duration={6} />
        </ReviewTimelineMultiSelectionContext>
      )
    );
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(
          '[aria-label="gallery.videoReview.timelineSelectionClone"]'
        )!
        .click()
    );
    expect(commit).toHaveBeenCalledTimes(2);
    expect(documentState.edits).toHaveLength(5);
    expect(documentState.advancedContent.audio.music[0]).toMatchObject({ id: heldMusicClip.id });
    expect(message).not.toHaveBeenCalled();

    // 3. Simple batch clone succeeds when only non-hold result-domain music is present.
    commit.mockClear();
    documentState.edits = [cutEdit, speedEdit];
    documentState.advancedContent = {
      ...documentState.advancedContent,
      audio: {
        ...documentState.advancedContent.audio,
        music: [nonHoldMusicClip],
      },
    };
    act(() =>
      root.render(
        <ReviewTimelineMultiSelectionContext value={group}>
          <ReviewTimelineBatchInspector state={state} duration={6} />
        </ReviewTimelineMultiSelectionContext>
      )
    );
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(
          '[aria-label="gallery.videoReview.timelineSelectionClone"]'
        )!
        .click()
    );
    expect(commit).toHaveBeenCalledTimes(2);
    expect(message).not.toHaveBeenCalled();
    expect(documentState.edits).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'cut', start: 2, end: 3 }),
        expect.objectContaining({ kind: 'speed', start: 5, end: 6 }),
      ])
    );

    // 4. Advanced mode retains existing clone behavior even with hold-overlapping result music.
    commit.mockClear();
    message.mockClear();
    advanced.ui.mode = 'advanced';
    documentState.edits = [holdEdit, cutEdit, speedEdit];
    documentState.advancedContent = {
      ...documentState.advancedContent,
      audio: {
        ...documentState.advancedContent.audio,
        music: [heldMusicClip],
      },
    };
    act(() =>
      root.render(
        <ReviewTimelineMultiSelectionContext value={group}>
          <ReviewTimelineBatchInspector state={state} duration={6} />
        </ReviewTimelineMultiSelectionContext>
      )
    );
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(
          '[aria-label="gallery.videoReview.timelineSelectionClone"]'
        )!
        .click()
    );
    expect(commit).toHaveBeenCalledTimes(2);
    expect(message).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('groups Source timeline deletes and preserves mixed selection and refusal behavior', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.zoom.regions = [createQuickEditZoomRegion({ id: 'z1', at: 0.5, duration: 1 })];
  const speedEdit: ReviewEdit = {
    id: 'speed-1',
    kind: 'speed',
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
    rate: 2,
    audio: 'speed',
  };
  const cutEdit: ReviewEdit = {
    id: 'cut-1',
    kind: 'cut',
    start: 3,
    end: 4,
    requestedStart: 3,
    requestedEnd: 4,
  };
  const freezeEdit: ReviewEdit = {
    id: 'freeze-1',
    kind: 'freeze',
    start: 5,
    end: 5,
    requestedStart: 5,
    requestedEnd: 5,
    duration: 1,
    frameTime: 4.96,
    frameDuration: 0.04,
  };
  const documentState = {
    advancedContent: structuredClone(reviewAdvancedContentBaseline(advanced)),
    edits: [speedEdit, cutEdit, freezeEdit] as ReviewEdit[],
    annotations: [],
    canvasComments: [],
  };
  let failCommit = false;
  const commit = vi.fn(async (operation) => {
    if (failCommit) throw new Error('refused');
    if (operation.target === 'editBatch') {
      const removed = new Set(
        operation.operations.map((step: { before: { id: string } }) => step.before.id)
      );
      documentState.edits = documentState.edits.filter((edit) => !removed.has(edit.id));
    } else if (operation.target === 'timelineDeleteBatch') {
      const removed = new Set(
        operation.edits.map((step: { before: { id: string } }) => step.before.id)
      );
      documentState.edits = documentState.edits.filter((edit) => !removed.has(edit.id));
      documentState.advancedContent = operation.after;
    } else if (operation.target === 'edit' && operation.after === null) {
      documentState.edits = documentState.edits.filter((edit) => edit.id !== operation.before.id);
    } else if (operation.target === 'advancedContent') {
      documentState.advancedContent = operation.after;
    }
  });
  const group = {
    keys: ['edit:speed-1', 'edit:cut-1'],
    clear: vi.fn(),
    captureModified: () => false,
    deleteAction: { current: null as (() => void) | null },
  };
  const state = {
    advanced,
    snapshot: { document: documentState },
    projected: { markers: [] },
    cursorFocusKeys: [],
    busy: false,
    editing: { exporter: { phase: 'idle' } },
    canStart: () => true,
    flushAdvanced: vi.fn(),
    run: async (action: () => Promise<void>) => {
      try {
        await action();
        return true;
      } catch {
        return false;
      }
    },
    session: { getSnapshot: () => ({ document: documentState }), commit },
    setMessage: vi.fn(),
  } as unknown as Parameters<typeof ReviewTimelineBatchInspector>[0]['state'];
  const render = () =>
    act(() =>
      root.render(
        <ReviewTimelineMultiSelectionContext value={group}>
          <ReviewTimelineBatchInspector state={state} duration={6} />
        </ReviewTimelineMultiSelectionContext>
      )
    );
  const clickDelete = () =>
    act(async () =>
      host
        .querySelector<HTMLButtonElement>(
          '[aria-label="gallery.videoReview.timelineSelectionDelete"]'
        )!
        .click()
    );
  try {
    // 1. Refusal on commit preserves source-only timeline selection and edits.
    failCommit = true;
    render();
    await clickDelete();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(group.clear).not.toHaveBeenCalled();
    expect(documentState.edits.map((edit) => edit.id)).toEqual(['speed-1', 'cut-1', 'freeze-1']);

    // 2. Source-only delete commits one editBatch and leaves independent freeze untouched.
    failCommit = false;
    commit.mockClear();
    await clickDelete();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit.mock.calls[0]?.[0]).toMatchObject({
      target: 'editBatch',
      operations: [
        { before: speedEdit, after: null },
        { before: cutEdit, after: null },
      ],
    });
    expect(documentState.edits).toEqual([freezeEdit]);
    expect(group.clear).toHaveBeenCalledTimes(1);

    // 3. Mixed timeline selection (edit + zoom) commits one atomic timelineDeleteBatch operation.
    commit.mockClear();
    group.clear.mockClear();
    documentState.edits = [speedEdit, cutEdit, freezeEdit];
    documentState.advancedContent = structuredClone(reviewAdvancedContentBaseline(advanced));
    group.keys = ['edit:cut-1', 'focus:z1'];
    render();
    await clickDelete();
    expect(commit.mock.calls.map(([op]) => op.target)).toEqual(['timelineDeleteBatch']);
    expect(commit.mock.calls[0]?.[0]).toMatchObject({
      target: 'timelineDeleteBatch',
      edits: [{ before: cutEdit, after: null }],
    });
    expect(documentState.edits.map((edit) => edit.id)).toEqual(['speed-1', 'freeze-1']);
    expect(documentState.advancedContent.zoom.regions).toEqual([]);
    expect(group.clear).toHaveBeenCalledTimes(1);

    // 4. Refusal on mixed commit preserves edits, advanced content, and selection.
    failCommit = true;
    commit.mockClear();
    group.clear.mockClear();
    documentState.edits = [speedEdit, cutEdit, freezeEdit];
    documentState.advancedContent = structuredClone(reviewAdvancedContentBaseline(advanced));
    group.keys = ['edit:speed-1', 'focus:z1'];
    render();
    await clickDelete();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit.mock.calls[0]?.[0]).toMatchObject({
      target: 'timelineDeleteBatch',
      edits: [{ before: speedEdit, after: null }],
    });
    expect(documentState.edits.map((edit) => edit.id)).toEqual(['speed-1', 'cut-1', 'freeze-1']);
    expect(documentState.advancedContent.zoom.regions.map((region) => region.id)).toEqual(['z1']);
    expect(group.clear).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('uses drainAdvanced for clone, batch mute and batch remove', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  const content = createQuickEditAdvancedContent();
  content.audio.voiceover = [
    createQuickEditAudioClip({ id: 'v1', assetId: 'a1', timelineStart: 0, duration: 1, endMax: 4 }),
  ];
  content.audio.music = [
    createQuickEditAudioClip({ id: 'm1', assetId: 'a2', timelineStart: 1, duration: 1, endMax: 4 }),
  ];
  advanced.audio = content.audio;
  const documentState = {
    advancedContent: content,
    edits: [
      {
        id: 'spd',
        kind: 'speed',
        start: 0,
        end: 1,
        requestedStart: 0,
        requestedEnd: 1,
        rate: 2,
        audio: 'speed',
      },
    ] as ReviewEdit[],
  };
  const drainAdvanced = vi.fn(async () => undefined);
  const flushAdvanced = vi.fn(async () => undefined);
  const commit = vi.fn(async (operation) => {
    if (operation.target === 'advancedContent') documentState.advancedContent = operation.after;
    else if (operation.target === 'edit' && operation.after)
      documentState.edits.push(operation.after);
  });
  const state = {
    activeSelection: { kind: 'edit', id: 'spd' } as ReviewSelection,
    advanced,
    snapshot: { document: documentState },
    projected: { markers: [] },
    cursorFocusKeys: [],
    busy: false,
    editing: { exporter: { phase: 'idle' } },
    canStart: () => true,
    drainAdvanced,
    flushAdvanced,
    run: async (action: () => Promise<void>) => action(),
    session: { getSnapshot: () => ({ document: documentState }), commit },
    setMessage: vi.fn(),
  } as unknown as FixtureState;
  function CloneButton() {
    return useContext(ReviewInspectorCloneContext);
  }
  const group = {
    keys: ['audio:v1', 'audio:m1'],
    clear: vi.fn(),
    captureModified: () => false,
    deleteAction: { current: null as (() => void) | null },
  };
  try {
    act(() =>
      root.render(
        <ReviewTimelineCloneScope state={state} duration={4}>
          <CloneButton />
        </ReviewTimelineCloneScope>
      )
    );
    await act(async () => host.querySelector<HTMLButtonElement>('button')!.click());
    expect(drainAdvanced).toHaveBeenCalledTimes(1);
    expect(flushAdvanced).not.toHaveBeenCalled();

    act(() =>
      root.render(
        <ReviewTimelineMultiSelectionContext value={group}>
          <ReviewTimelineBatchInspector state={state} duration={4} />
        </ReviewTimelineMultiSelectionContext>
      )
    );
    const mute = host.querySelector<HTMLButtonElement>(
      '[aria-label="gallery.videoReview.timelineSelectionMute"]'
    )!;
    expect(mute.getAttribute('aria-pressed')).toBe('false');
    expect(mute.textContent).not.toContain('gallery.videoReview.clickMixed');
    await act(async () => mute.click());
    expect(drainAdvanced).toHaveBeenCalledTimes(2);
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(
          '[aria-label="gallery.videoReview.timelineSelectionDelete"]'
        )!
        .click()
    );
    expect(drainAdvanced).toHaveBeenCalledTimes(3);
    expect(flushAdvanced).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
