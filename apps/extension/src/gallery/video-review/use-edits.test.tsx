// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { ReviewEdit } from '../../features/video/review/types';
import {
  createQuickEditAdvancedContent,
  createQuickEditAdvancedState,
} from '../../features/video/review/advanced/defaults';
import { createReviewCommandFixture } from './editor-fixture.test-support';
import { useReviewEdits } from './use-edits';
import { useReviewEditingTools } from './use-review-editing';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import type { VideoWorkspaceSnapshot } from '../../composition/persistence/review-workspaces/contracts';
import { parseVideoWorkspace } from '../../composition/persistence/review-workspaces/parser';
import { useReviewAdvanced } from './use-advanced';
import { useReviewSnapshot } from './use-session';

it('refuses a whole move when independent keyframe snapping would resize the edit', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  const existing: ReviewEdit = {
    id: 'cut',
    kind: 'cut',
    start: 0,
    end: 2,
    requestedStart: 0,
    requestedEnd: 2,
    transition: { type: 'dissolve', before: 0.25, after: 0.75 },
  };
  const commit = vi.fn(async () => true);
  let hook!: ReturnType<typeof useReviewEdits>;
  function Harness() {
    hook = useReviewEdits({
      duration: 10,
      boundaries: [0, 2, 4, 7, 9, 10],
      snapToKeyframes: true,
      edits: [existing],
      pause: vi.fn(),
      seek: vi.fn(),
      setSelection: vi.fn(),
      commit,
    });
    return null;
  }
  try {
    act(() => root.render(<Harness />));
    await act(async () => hook.commitRange({ kind: 'range', start: 4, end: 6 }, existing));
    expect(commit).not.toHaveBeenCalled();
    await act(async () => hook.commitRange({ kind: 'range', start: 7, end: 9 }, existing));
    expect(commit).toHaveBeenCalledWith(
      existing,
      expect.objectContaining({ start: 7, end: 9, transition: existing.transition }),
      undefined
    );
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('keeps creation defaults separate from inspector edits and preserves both after a failed commit', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  let hook!: ReturnType<typeof useReviewEdits>;
  let accepted = true;
  const operations: { before: ReviewEdit | null; after: ReviewEdit | null }[] = [];
  function Harness() {
    const [edits, setEdits] = useState<ReviewEdit[]>([]);
    hook = useReviewEdits({
      duration: 6,
      boundaries: [0, 2, 4, 6],
      edits,
      pause: vi.fn(),
      seek: vi.fn(),
      setSelection: vi.fn(),
      commit: async (before, after) => {
        if (!accepted) return false;
        operations.push({ before, after });
        setEdits((current) => [
          ...current.filter((item) => item.id !== before?.id),
          ...(after ? [after] : []),
        ]);
        return true;
      },
    });
    return null;
  }
  try {
    act(() => root.render(<Harness />));
    await act(async () => {
      await hook.changeRate(4);
      await hook.changeAudio('mute');
    });
    expect(operations).toHaveLength(0);
    await act(async () => hook.commitRange({ kind: 'range', start: 2, end: 4 }, null, 'speed'));
    expect(operations).toHaveLength(1);
    expect(hook.selected).toMatchObject({ kind: 'speed', rate: 4, audio: 'mute' });
    const original = hook.selected!;
    expect(hook.rate).toBe(4);
    expect(hook.audio).toBe('mute');
    await act(async () => {
      await hook.changeRate(1.5);
      await hook.changeAudio('speed');
    });
    expect(operations).toHaveLength(1);
    expect(hook.selected).toEqual(original);
    expect(hook.rate).toBe(1.5);
    expect(hook.audio).toBe('speed');
    accepted = false;
    await act(async () => hook.changeSelectedRate(2));
    expect(hook.selected).toEqual(original);
    expect(operations).toHaveLength(1);
    accepted = true;
    await act(async () => hook.changeSelectedRate(2));
    expect(operations[1]).toMatchObject({
      before: original,
      after: { id: original.id, rate: 2 },
    });
    expect(hook.rate).toBe(1.5);
    expect(operations).toHaveLength(2);
    expect(hook.mode).toBeNull();
    expect(hook.selected?.id).toBe(original.id);
    await act(async () => hook.select(hook.selected!));
    expect(hook.mode).toBeNull();
    expect(hook.rate).toBe(1.5);
    await act(async () => hook.commitRange({ kind: 'range', start: 4, end: 6 }, hook.selected));
    expect(operations[2]).toMatchObject({
      before: { kind: 'speed', rate: 2 },
      after: { kind: 'speed', rate: 2, start: 4, end: 6 },
    });
    expect(hook.mode).toBeNull();
    expect(hook.rate).toBe(1.5);
    await act(async () => hook.remove());
    expect(operations[3]).toMatchObject({ before: { kind: 'speed' }, after: null });
    expect(hook.selected).toBeNull();
    expect(hook.mode).toBeNull();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('switches tools without applying a stale range while another timeline object is selected', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  const commit = vi.fn(async () => true);
  let hook!: ReturnType<typeof useReviewEdits>;
  function Harness({ selectedObject }: { selectedObject: boolean }) {
    hook = useReviewEdits({
      duration: 6,
      boundaries: [0, 2, 4, 6],
      edits: [],
      selection: { kind: 'range', start: 2, end: 4 },
      selectedObject,
      pause: vi.fn(),
      seek: vi.fn(),
      setSelection: vi.fn(),
      commit,
    });
    return null;
  }
  try {
    act(() => root.render(<Harness selectedObject />));
    await act(async () => hook.toggle('cut'));
    expect(hook.mode).toBeNull();
    expect(commit).toHaveBeenCalledTimes(1);
    await act(async () => hook.toggle('speed'));
    expect(hook.mode).toBeNull();
    expect(commit).toHaveBeenCalledTimes(2);
    await act(async () => hook.toggle('speed'));
    expect(hook.mode).toBeNull();
    expect(commit).toHaveBeenCalledTimes(3);
    act(() => root.render(<Harness selectedObject={false} />));
    await act(async () => hook.toggle('cut'));
    expect(commit).toHaveBeenCalledTimes(4);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('applies a tool immediately to an existing selected interval and selects the new edit', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  const commit = vi.fn(async () => true),
    seek = vi.fn(),
    onSelectedEditIdChange = vi.fn();
  let hook!: ReturnType<typeof useReviewEdits>;
  function Harness() {
    hook = useReviewEdits({
      duration: 6,
      boundaries: [0, 2, 4, 6],
      edits: [],
      selection: { kind: 'range', start: 2, end: 4 },
      pause: vi.fn(),
      seek,
      setSelection: vi.fn(),
      commit,
      onSelectedEditIdChange,
    });
    return null;
  }
  try {
    act(() => root.render(<Harness />));
    await act(async () => hook.toggle('cut'));
    expect(commit).toHaveBeenCalledOnce();
    expect(commit).toHaveBeenCalledWith(
      null,
      expect.objectContaining({ kind: 'cut', start: 2, end: 4 }),
      undefined
    );
    expect(onSelectedEditIdChange).toHaveBeenCalledWith(expect.any(String), undefined, {
      kind: 'preserve',
    });
    expect(seek).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('rejects duplicate and failed interval commands without losing selection, and does not seek on resize', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  let resolve!: (accepted: boolean) => void;
  const commit = vi.fn(
    () =>
      new Promise<boolean>((done) => {
        resolve = done;
      })
  );
  const seek = vi.fn(),
    setSelection = vi.fn(),
    onSelectedEditIdChange = vi.fn();
  const existing = {
    id: 'speed',
    requestedStart: 0,
    requestedEnd: 1,
    kind: 'speed' as const,
    start: 0,
    end: 1,
    rate: 2 as const,
    audio: 'speed' as const,
  };
  let hook!: ReturnType<typeof useReviewEdits>;
  function Harness() {
    hook = useReviewEdits({
      duration: 6,
      boundaries: [0, 1, 2, 3, 4, 6],
      edits: [existing],
      selection: { kind: 'range', start: 2, end: 4 },
      pause: vi.fn(),
      seek,
      setSelection,
      commit,
      onSelectedEditIdChange,
    });
    return null;
  }
  try {
    act(() => root.render(<Harness />));
    expect(hook.canApply('cut', { kind: 'range', start: 0, end: 2 })).toBe(true);
    let pending!: Promise<boolean | void>;
    act(() => {
      pending = hook.toggle('cut');
    });
    await act(async () => hook.toggle('cut'));
    expect(commit).toHaveBeenCalledOnce();
    await act(async () => {
      resolve(false);
      await pending;
    });
    expect(setSelection).not.toHaveBeenCalled();
    expect(onSelectedEditIdChange).not.toHaveBeenCalled();
    act(() => {
      pending = hook.commitRange({ kind: 'range', start: 0, end: 2 }, existing);
    });
    await act(async () => {
      resolve(true);
      await pending;
    });
    expect(seek).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('keeps each cut transition through resize and refuses failed property commits', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  const first: ReviewEdit = {
    id: 'a',
    kind: 'cut',
    start: 2,
    end: 4,
    requestedStart: 2,
    requestedEnd: 4,
  };
  const second: ReviewEdit = {
    id: 'b',
    kind: 'cut',
    start: 6,
    end: 8,
    requestedStart: 6,
    requestedEnd: 8,
  };
  let hook!: ReturnType<typeof useReviewEdits>;
  let accepted = true;
  let current: ReviewEdit[] = [];
  function Harness() {
    const [edits, setEdits] = useState([first, second]);
    current = edits;
    hook = useReviewEdits({
      duration: 10,
      boundaries: [0, 2, 4, 6, 8, 10],
      snapToKeyframes: false,
      edits,
      pause: vi.fn(),
      seek: vi.fn(),
      setSelection: vi.fn(),
      commit: async (before, after) => {
        if (!accepted) return false;
        setEdits((items) => items.map((item) => (item.id === before?.id && after ? after : item)));
        return true;
      },
    });
    return null;
  }
  const transition = { type: 'dissolve' as const, before: 0.25, after: 0.75 };
  try {
    act(() => root.render(<Harness />));
    act(() => hook.select(first));
    await act(async () => {
      await hook.changeSelectedTransition(transition);
    });
    expect(hook.selected).toEqual({ ...first, transition });
    expect(current.find((edit) => edit.id === 'b')).toEqual(second);
    await act(async () => {
      await hook.commitRange({ kind: 'range', start: 2.5, end: 4.5 }, hook.selected);
    });
    expect(hook.selected).toMatchObject({ start: 2.5, end: 4.5, transition });
    accepted = false;
    await act(async () => {
      await hook.changeSelectedTransition(null);
    });
    expect(hook.selected).toMatchObject({ transition });
    accepted = true;
    await act(async () => {
      await hook.changeSelectedTransition(null);
    });
    expect(hook.selected).not.toHaveProperty('transition');
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it.each(['cut', 'speed'] as const)(
  'places %s immediately, retries a refused command without arming a drawing mode',
  async (kind) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const root = createRoot(document.createElement('div'));
    const commit = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const select = vi.fn();
    let hook!: ReturnType<typeof useReviewEdits>;
    function Harness() {
      hook = useReviewEdits({
        duration: 6,
        boundaries: [0, 2, 4, 6],
        edits: [],
        pause: vi.fn(),
        seek: vi.fn(),
        setSelection: vi.fn(),
        onSelectedEditIdChange: select,
        commit,
      });
      return null;
    }
    try {
      act(() => root.render(<Harness />));
      await act(async () => hook.toggle(kind));
      expect(hook.mode).toBeNull();
      expect(select).not.toHaveBeenCalled();
      await act(async () => hook.toggle(kind));
      expect(hook.mode).toBeNull();
      expect(hook.cutting).toBe(false);
      expect(select).toHaveBeenCalledWith(expect.any(String), undefined, { kind: 'preserve' });
      expect(commit).toHaveBeenCalledTimes(2);
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  }
);

it('inserts a transition from the captured playhead inside a retained ruler range', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  const prior: ReviewEdit = {
    id: 'prior',
    kind: 'transition',
    start: 1,
    end: 3,
    split: 2,
    requestedStart: 1,
    requestedEnd: 3,
    effect: { type: 'dissolve' },
  };
  const range = { start: 2, end: 6 };
  const edits = [prior];
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const commands = createReviewCommandFixture(() => ({
    duration: 10,
    time: 4,
    advanced,
    range,
    document: {
      annotations: [],
      edits,
      canvasComments: [],
      advancedContent: createQuickEditAdvancedContent(),
    },
  }));
  const commit = vi.fn(async () => true);
  let hook!: ReturnType<typeof useReviewEdits>;
  function Harness() {
    hook = useReviewEdits({
      duration: 10,
      edits,
      commit,
      pause: vi.fn(),
      seek: vi.fn(),
      setSelection: vi.fn(),
    });
    return null;
  }
  try {
    act(() => root.render(<Harness />));
    await act(async () => hook.toggle('transition', commands.capture()!));
    expect(commit).toHaveBeenCalledWith(
      null,
      expect.objectContaining({ kind: 'transition', start: 4, split: 5, end: 6 }),
      expect.anything()
    );
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('retains the standalone split offset on movement and sets it from inspector timing', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  const edit: ReviewEdit = {
    id: 'join',
    kind: 'transition',
    start: 1,
    split: 2,
    end: 4,
    requestedStart: 1,
    requestedEnd: 4,
    effect: { type: 'dissolve' },
  };
  const hold: ReviewEdit = {
    id: 'hold',
    kind: 'freeze',
    start: 4,
    end: 4,
    requestedStart: 4,
    requestedEnd: 4,
    duration: 2,
    frameTime: 3.98,
    frameDuration: 0.04,
  };
  const commit = vi.fn(async () => true);
  let hook!: ReturnType<typeof useReviewEdits>;
  function Harness() {
    hook = useReviewEdits({
      duration: 12,
      edits: [edit, hold],
      commit,
      pause: vi.fn(),
      seek: vi.fn(),
      setSelection: vi.fn(),
      selectedEditId: edit.id,
    });
    return null;
  }
  try {
    act(() => root.render(<Harness />));
    await act(async () => {
      expect(await hook.commitRange({ kind: 'range', start: 2, end: 5 }, edit)).toBe(true);
    });
    expect(commit.mock.calls[0]).toEqual(
      expect.arrayContaining([expect.objectContaining({ start: 2, end: 5, split: 3 })])
    );
    commit.mockClear();
    await act(async () => hook.commitRange({ kind: 'range', start: 5.25, end: 8.25 }, edit));
    expect(commit.mock.calls[0]).toEqual(
      expect.arrayContaining([expect.objectContaining({ start: 5.25, end: 8.25, split: 6.25 })])
    );
    await act(async () =>
      hook.changeSelectedTransition({ type: 'fade-black', before: 2, after: 1, scope: 'video' })
    );
    expect(commit.mock.calls[1]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          start: 1,
          end: 4,
          split: 3,
          effect: { type: 'fade-black', scope: 'video' },
        }),
      ])
    );
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function mount(overrides: Partial<Parameters<typeof useReviewEdits>[0]> = {}) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const commit = vi.fn(async () => true);
  const onInvalid = vi.fn();
  const onConflict = vi.fn();
  const pause = vi.fn();
  const seek = vi.fn();
  const setSelection = vi.fn();
  const root = createRoot(document.createElement('div'));
  let hook!: ReturnType<typeof useReviewEdits>;
  let props: Parameters<typeof useReviewEdits>[0] = {
    mode: 'basic',
    duration: 10,
    boundaries: [0, 2, 4, 6, 8, 10],
    snapToKeyframes: true,
    edits: [],
    selection: { kind: 'range', start: 0, end: 2 },
    pause,
    seek,
    setSelection,
    commit,
    onInvalid,
    onConflict,
    ...overrides,
  };
  function Probe() {
    hook = useReviewEdits(props);
    return null;
  }
  const render = () => act(() => root.render(<Probe />));
  render();
  dispose = () => act(() => root.unmount());
  return {
    get: () => hook,
    commit,
    onInvalid,
    onConflict,
    rerender(next: Partial<Parameters<typeof useReviewEdits>[0]>) {
      props = { ...props, ...next };
      render();
    },
  };
}

it('changes only the selected companion lane for a Freeze', async () => {
  const freeze: ReviewEdit = {
    id: 'hold',
    kind: 'freeze',
    start: 4,
    end: 4,
    requestedStart: 4,
    requestedEnd: 4,
    duration: 2,
    frameTime: 3.96,
    frameDuration: 0.04,
  };
  const probe = mount({ mode: 'advanced', edits: [freeze], selectedEditId: freeze.id });
  expect(probe.get().changeSelectedFreezeShift('audio', true)).toBeUndefined();
  expect(probe.commit).not.toHaveBeenCalled();

  const cameraOff = { ...freeze, shiftCamera: false };
  await act(() => probe.get().changeSelectedFreezeShift('camera', false));
  expect(probe.commit).toHaveBeenLastCalledWith(freeze, cameraOff);

  probe.rerender({ edits: [cameraOff] });
  await act(() => probe.get().changeSelectedFreezeShift('audio', false));
  expect(probe.commit).toHaveBeenLastCalledWith(cameraOff, { ...cameraOff, shiftAudio: false });
  await act(() => probe.get().changeSelectedFreezeShift('camera', true));
  expect(probe.commit).toHaveBeenLastCalledWith(cameraOff, { ...cameraOff, shiftCamera: true });

  probe.rerender({ mode: 'basic' });
  expect(probe.get().changeSelectedFreezeShift('audio', false)).toBeUndefined();
  expect(probe.commit).toHaveBeenCalledTimes(3);
});

it('gates advanced mutations in Simple and accepts compatible edits', async () => {
  const freeze: ReviewEdit = {
    id: 'freeze-1',
    kind: 'freeze',
    start: 7,
    end: 7,
    requestedStart: 7,
    requestedEnd: 7,
    duration: 2,
    frameTime: 6.96,
    frameDuration: 0.04,
  };
  const cutWithTransition: ReviewEdit = {
    id: 'cut-join',
    kind: 'cut',
    start: 2,
    end: 4,
    requestedStart: 2,
    requestedEnd: 4,
    transition: { type: 'dissolve', before: 0.3, after: 0.3 },
  };
  const probe = mount({
    mode: 'basic',
    edits: [cutWithTransition, freeze],
    selectedEditId: 'cut-join',
  });

  // Standalone transition and freeze edits are gated off in basic mode.
  expect(probe.get().canApply('transition', { kind: 'range', start: 4, end: 6 })).toBe(false);
  expect(await act(() => probe.get().toggle('transition'))).toBe(false);
  expect(
    probe.get().changeSelectedTransition({ type: 'dissolve', before: 0.4, after: 0.4 })
  ).toBeUndefined();
  expect(probe.get().moveFreeze(freeze, 5)).toBeUndefined();
  expect(probe.get().changeFreezeDuration(freeze, 3)).toBeUndefined();
  expect(probe.commit).not.toHaveBeenCalled();

  // Adding a cut covering a hidden freeze is refused with hidden-freeze conflict.
  const freezeCutResult = await act(() =>
    probe.get().commitRange({ kind: 'range', start: 6, end: 8 }, null, 'cut')
  );
  expect(freezeCutResult).toBe(false);
  expect(probe.onConflict).toHaveBeenCalledExactlyOnceWith('hidden-freeze');
  expect(probe.commit).not.toHaveBeenCalled();

  // Deleting a cut with a hidden cut.transition is refused with hidden-cut-transition conflict.
  probe.onConflict.mockClear();
  const deleteResult = await act(() => probe.get().remove());
  expect(deleteResult).toBe(false);
  expect(probe.onConflict).toHaveBeenCalledExactlyOnceWith('hidden-cut-transition');
  expect(probe.commit).not.toHaveBeenCalled();

  // Resizing a cut with a hidden cut.transition preserves canonical rawBefore and after.transition.
  const projectedCut: ReviewEdit = {
    id: 'cut-join',
    kind: 'cut',
    start: 2,
    end: 4,
    requestedStart: 2,
    requestedEnd: 4,
  };
  const resizeResult = await act(() =>
    probe.get().commitRange({ kind: 'range', start: 2, end: 6 }, projectedCut)
  );
  expect(resizeResult).toBe(true);
  expect(probe.commit).toHaveBeenCalledExactlyOnceWith(
    cutWithTransition,
    expect.objectContaining({
      id: 'cut-join',
      kind: 'cut',
      start: 2,
      end: 6,
      transition: cutWithTransition.transition,
    }),
    undefined
  );

  // Adding a non-conflicting speed edit succeeds in basic mode.
  probe.commit.mockClear();
  const speedResult = await act(() =>
    probe.get().commitRange({ kind: 'range', start: 6, end: 8 }, null, 'speed')
  );
  expect(speedResult).toBe(true);
  expect(probe.commit).toHaveBeenCalledOnce();
});

it('protects saved music in Simple and preserves Advanced cut behavior', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let saved: VideoWorkspaceSnapshot = {
    workspace: {
      aggregateId: 'recording:music-guard',
      sourceAssetId: 'asset:source',
      formatVersion: 1,
      source: { duration: 6, width: 1280, height: 720, mimeType: 'video/webm', size: 200 },
      revision: 1,
      cursor: 0,
      advanced: createQuickEditAdvancedState(),
      history: [],
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  };
  const session = createVideoReviewSession(structuredClone(saved), {
    saveVideoWorkspaceDraft: vi.fn(async () => structuredClone(saved)),
    saveVideoWorkspaceAdvanced: vi.fn(async () => structuredClone(saved)),
    saveVideoWorkspaceSnapshot: vi.fn(async (args) => {
      const workspace = parseVideoWorkspace(args.workspace);
      if (!workspace) throw new Error('Invalid fixture publication');
      saved = {
        workspace: { ...workspace, revision: saved.workspace.revision + 1 },
        draft: null,
      };
      return structuredClone(saved);
    }),
    commitVideoWorkspace: vi.fn(async () => structuredClone(saved)),
    moveVideoWorkspaceHistory: vi.fn(async () => structuredClone(saved)),
    readVideoWorkspace: vi.fn(async () => structuredClone(saved)),
    acquireSyncCheckpointEdit: vi.fn(async () => ({ release: vi.fn(async () => undefined) })),
  });
  // Admit a Freeze hold at 1s (duration 2s -> 8s result: 0..1 src, 1..3 hold, 3..8 src 1..6),
  // a hold-overlapping result-domain music clip (2..7s, opaque in result time), and a non-hold
  // result-domain music clip (4..5s -> source 2..3s, canonically anchored onto source time on Cut).
  const holdEdit: ReviewEdit = {
    id: 'hold-1',
    kind: 'freeze',
    start: 1,
    end: 1,
    requestedStart: 1,
    requestedEnd: 1,
    duration: 2,
    frameTime: 0.96,
    frameDuration: 0.04,
  };
  await session.commit({
    id: 'admit-hold',
    at: 1,
    target: 'edit',
    before: null,
    after: holdEdit,
  });
  const beforeContent = session.getSnapshot().document.advancedContent;
  await session.commit({
    id: 'admit-music',
    at: 2,
    target: 'advancedContent',
    before: beforeContent,
    after: {
      ...beforeContent,
      audio: {
        ...beforeContent.audio,
        music: [
          {
            id: 'music-held',
            assetId: 'project-asset:music-held',
            timelineStart: 2,
            sourceOffset: 0,
            duration: 5,
            volume: 1,
            muted: false,
            fadeIn: 0,
            fadeOut: 0,
            timeDomain: 'result',
          },
          {
            id: 'music-free',
            assetId: 'project-asset:music-free',
            timelineStart: 4,
            sourceOffset: 0,
            duration: 1,
            volume: 1,
            muted: false,
            fadeIn: 0,
            fadeOut: 0,
            timeDomain: 'result',
          },
        ],
      },
    },
  });

  const onConflict = vi.fn();
  const onInvalid = vi.fn();
  const root = createRoot(document.createElement('div'));
  let tools!: ReturnType<typeof useReviewEditingTools>;
  let advancedState!: ReturnType<typeof useReviewAdvanced>;
  function Harness() {
    const snapshot = useReviewSnapshot(session);
    advancedState = useReviewAdvanced(session, vi.fn());
    const commands = createReviewCommandFixture(() => ({
      duration: 6,
      time: 0,
      advanced: advancedState.readCurrent(),
      document: snapshot.document,
    }));
    tools = useReviewEditingTools({
      commands,
      advancedState,
      zoom: advancedState.advanced.zoom,
      timelineDuration: 6,
      timelineSelection: { kind: 'point', time: 0 },
      activeSelection: { kind: 'none' },
      setActiveSelection: vi.fn(),
      sourceDuration: 6,
      sourceTime: 0,
      file: new Blob(['video']),
      exporter: {
        index: {
          duration: 6,
          width: 1280,
          height: 720,
          boundaries: [0, 1, 2, 3, 4, 5, 6],
          videoCodec: 'vp8',
          audioCodec: null,
          container: 'webm',
          rotation: 0,
          processedVideoCodec: 'vp9',
        },
        phase: 'idle',
        result: null,
      } as unknown as Parameters<typeof useReviewEditingTools>[0]['exporter'],
      edits: snapshot.document.edits,
      pause: vi.fn(),
      seek: vi.fn(),
      seekResult: vi.fn(),
      setTimelineSelection: vi.fn(),
      onInvalid,
      onConflict,
      session,
      run: async (action) => action(),
      busy: false,
      canStart: () => true,
    });
    return null;
  }
  try {
    act(() => root.render(<Harness />));
    expect(advancedState.advanced.ui.mode).toBe('basic');

    const snapshot = () => session.getSnapshot();
    const historyBefore = snapshot().snapshot.workspace.history.length;
    const refusedAdd = await act(() =>
      tools.cuts.commitRange({ kind: 'range', start: 0, end: 2 }, null, 'cut')
    );
    expect(refusedAdd).toBe(false);
    expect(onConflict).toHaveBeenCalledExactlyOnceWith('hidden-freeze');
    expect(snapshot().snapshot.workspace.history).toHaveLength(historyBefore);
    expect(snapshot().document.edits).toEqual([holdEdit]);
    onConflict.mockClear();

    // Cuts that only hide part of a clip preserve the entire authored placement.
    const addCut = (start: number, end: number) =>
      act(() => tools.cuts.commitRange({ kind: 'range', start, end }, null, 'cut'));
    expect(await addCut(0, 1)).toBe(true);
    const music = snapshot().document.advancedContent.audio.music;
    expect(music).toEqual([
      expect.objectContaining({
        id: 'music-held',
        timelineStart: 2,
        duration: 5,
        timeDomain: 'result',
        freezePlacement: expect.arrayContaining([
          expect.objectContaining({ freezeId: holdEdit.id }),
        ]),
      }),
      expect.objectContaining({
        id: 'music-free',
        timelineStart: 2,
        duration: 1,
        sourceAnchor: [{ start: 2, end: 3, offset: 0, duration: 1 }],
      }),
    ]);
    expect(await addCut(5, 6)).toBe(true);
    const leadCut = snapshot().document.edits.find(
      (edit) => edit.kind === 'cut' && edit.start === 0
    )!;
    const tailCut = snapshot().document.edits.find(
      (edit) => edit.kind === 'cut' && edit.start === 5
    )!;
    expect(
      await act(() => tools.cuts.commitRange({ kind: 'range', start: 4, end: 6 }, tailCut))
    ).toBe(true);
    expect(snapshot().document.advancedContent.audio.music).toEqual(music);
    expect(onConflict).not.toHaveBeenCalled();

    const beforeMove = snapshot().snapshot.workspace;
    const coverHold = () =>
      act(() => tools.cuts.commitRange({ kind: 'range', start: 0, end: 2 }, leadCut));
    expect(await coverHold()).toBe(false);
    expect(onConflict).toHaveBeenCalledExactlyOnceWith('hidden-freeze');
    expect(snapshot().snapshot.workspace).toEqual(beforeMove);
    onConflict.mockClear();
    await act(async () => {
      advancedState.setMode('advanced');
      await advancedState.flush();
    });
    expect(await coverHold()).toBe(true);
    expect(onConflict).not.toHaveBeenCalled();
    expect(snapshot().document.advancedContent.audio.music).toEqual(music);
  } finally {
    await session.dispose();
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('commits valid cut transition duration changes once and rejects invalid or basic-mode writes', async () => {
  const cutWithTransition: ReviewEdit = {
    id: 'cut-1',
    kind: 'cut',
    start: 2,
    end: 4,
    requestedStart: 2,
    requestedEnd: 4,
    transition: { type: 'dissolve', before: 0.25, after: 0.5 },
  };
  const cutWithoutTransition: ReviewEdit = {
    id: 'cut-2',
    kind: 'cut',
    start: 6,
    end: 8,
    requestedStart: 6,
    requestedEnd: 8,
  };
  const probe = mount({
    mode: 'advanced',
    edits: [cutWithTransition, cutWithoutTransition],
    selectedEditId: 'cut-1',
  });

  // Unchanged transition is a no-op without writing history.
  expect(
    await act(() =>
      probe.get().changeCutTransition(cutWithTransition, {
        type: 'dissolve',
        before: 0.25,
        after: 0.5,
      })
    )
  ).toBe(true);
  expect(probe.commit).not.toHaveBeenCalled();

  // Valid independent update writes one edit operation preserving cut bounds.
  expect(
    await act(() =>
      probe.get().changeCutTransition(cutWithTransition, {
        type: 'dissolve',
        before: 1.25,
        after: 0.5,
      })
    )
  ).toBe(true);
  expect(probe.commit).toHaveBeenCalledExactlyOnceWith(
    cutWithTransition,
    {
      ...cutWithTransition,
      transition: { type: 'dissolve', before: 1.25, after: 0.5 },
    },
    undefined
  );

  // Invalid total (0 or > 60) or cut without transition is refused.
  probe.commit.mockClear();
  expect(
    await act(() =>
      probe.get().changeCutTransition(cutWithTransition, {
        type: 'dissolve',
        before: 0,
        after: 0,
      })
    )
  ).toBe(false);
  expect(probe.onInvalid).toHaveBeenCalledTimes(1);
  expect(
    await act(() =>
      probe.get().changeCutTransition(cutWithTransition, {
        type: 'dissolve',
        before: 35,
        after: 30,
      })
    )
  ).toBe(false);
  expect(probe.onInvalid).toHaveBeenCalledTimes(2);
  expect(
    await act(() =>
      probe.get().changeCutTransition(cutWithoutTransition, {
        type: 'dissolve',
        before: 0.5,
        after: 0.5,
      })
    )
  ).toBe(false);
  expect(probe.commit).not.toHaveBeenCalled();

  // Basic mode refuses cut transition writes.
  probe.rerender({ mode: 'basic' });
  expect(
    await act(() =>
      probe.get().changeCutTransition(cutWithTransition, {
        type: 'dissolve',
        before: 1,
        after: 0.5,
      })
    )
  ).toBe(false);
  expect(probe.commit).not.toHaveBeenCalled();
});

it('keeps legacy true on normalized no-op while firing onChanged only for committed edits', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  const firstCut: ReviewEdit = {
    id: 'cut-1',
    kind: 'cut',
    start: 2,
    end: 4,
    requestedStart: 2,
    requestedEnd: 4,
    transition: { type: 'dissolve', before: 0.25, after: 0.5 },
  };
  const secondCut: ReviewEdit = {
    id: 'cut-2',
    kind: 'cut',
    start: 6,
    end: 8,
    requestedStart: 6,
    requestedEnd: 8,
  };
  const commit = vi.fn(async () => true);
  let hook!: ReturnType<typeof useReviewEdits>;
  function Harness() {
    hook = useReviewEdits({
      mode: 'advanced',
      duration: 10,
      boundaries: [0, 2, 4, 6, 8, 10],
      snapToKeyframes: true,
      edits: [firstCut, secondCut],
      pause: vi.fn(),
      seek: vi.fn(),
      setSelection: vi.fn(),
      commit,
    });
    return null;
  }
  try {
    act(() => root.render(<Harness />));

    // Normalized range no-op (snaps back to [2, 4]): returns true for legacy callers, does not fire onChanged.
    const noopChanged = vi.fn();
    expect(
      await act(() =>
        hook.commitRange(
          { kind: 'range', start: 2, end: 4.2 },
          firstCut,
          undefined,
          undefined,
          undefined,
          noopChanged
        )
      )
    ).toBe(true);
    expect(noopChanged).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();

    // Overlap refusal (crossing secondCut [6, 8]): returns false and does not fire onChanged.
    const overlapChanged = vi.fn();
    expect(
      await act(() =>
        hook.commitRange(
          { kind: 'range', start: 2, end: 8 },
          firstCut,
          undefined,
          undefined,
          undefined,
          overlapChanged
        )
      )
    ).toBe(false);
    expect(overlapChanged).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();

    // Genuine committed range change: returns true and fires onChanged once.
    const rangeChanged = vi.fn();
    expect(
      await act(() =>
        hook.commitRange(
          { kind: 'range', start: 0, end: 4 },
          firstCut,
          undefined,
          undefined,
          undefined,
          rangeChanged
        )
      )
    ).toBe(true);
    expect(rangeChanged).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledTimes(1);

    // Normalized cut-transition no-op: returns true for legacy callers, does not fire onChanged.
    const transitionNoop = vi.fn();
    expect(
      await act(() =>
        hook.changeCutTransition(
          firstCut,
          { type: 'dissolve', before: 0.25, after: 0.5 },
          undefined,
          transitionNoop
        )
      )
    ).toBe(true);
    expect(transitionNoop).not.toHaveBeenCalled();

    // Genuine cut-transition change: returns true and fires onChanged once.
    const transitionChanged = vi.fn();
    expect(
      await act(() =>
        hook.changeCutTransition(
          firstCut,
          { type: 'dissolve', before: 0.75, after: 0.5 },
          undefined,
          transitionChanged
        )
      )
    ).toBe(true);
    expect(transitionChanged).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledTimes(2);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
