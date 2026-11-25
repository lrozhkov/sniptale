// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { ReviewEdit } from '../../features/video/review/types';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import { createReviewCommandFixture } from './editor-fixture.test-support';
import { useReviewEdits } from './use-edits';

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
    expect(onSelectedEditIdChange).toHaveBeenCalledWith(expect.any(String), undefined);
    expect(seek).toHaveBeenCalledWith(2);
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
      expect(select).toHaveBeenCalledWith(expect.any(String), undefined);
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
  const commands = createReviewCommandFixture(() => ({
    duration: 10,
    time: 4,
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
