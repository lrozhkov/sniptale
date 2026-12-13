import { expect, it, vi } from 'vitest';
import { connectedEdits } from './connected-edits';
import type { EditorReceipt } from './project-commands';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';

it('preserves typing on a delayed acknowledgement without adopting a foreign branch', async () => {
  const ready = Promise.withResolvers<EditorReceipt>();
  const started = Promise.withResolvers<void>();
  let cursor = { sequence: 0, version: 'initial' };
  const versions: string[] = [];
  const edits = connectedEdits(
    {
      getSnapshot: () => {
        throw new Error('unexpected read');
      },
      subscribe: () => () => {},
    },
    () => cursor,
    async (version) => {
      versions.push(version);
      if (versions.length > 1) throw new Error('stale');
      started.resolve();
      return ready.promise;
    }
  );
  const acknowledge = vi.fn();
  const fail = vi.fn();
  const stage = () =>
    edits.stageAutosave(
      'content',
      () => ({
        change: { kind: 'content', content: createQuickEditAdvancedState() },
        acknowledge,
        fail,
      }),
      { delay: 1000 }
    );
  try {
    stage();
    const first = edits.drainAutosave();
    await started.promise;
    cursor = { sequence: 3, version: 'foreign' };
    stage();
    const receipt = { sequence: 1, version: 'accepted', checkpoint: 'first' };
    ready.resolve(receipt);
    await first;
    expect(acknowledge).toHaveBeenCalledWith(receipt);
    await expect(edits.drainAutosave()).rejects.toThrow('stale');
    expect(fail).toHaveBeenCalledOnce();
    expect(versions).toEqual(['initial', 'accepted']);
    expect(acknowledge).toHaveBeenCalledOnce();
  } finally {
    await edits.dispose();
  }
});

it('protects the in-progress gesture before blur and releases it after submission', async () => {
  let cursor = { sequence: 0, version: 'start' };
  const mark = vi.fn();
  const submit = vi.fn(async (version: string) => ({ version, sequence: 1, checkpoint: null }));
  const edits = connectedEdits(
    {
      getSnapshot: () => {
        throw new Error('unexpected read');
      },
      subscribe: () => () => {},
    },
    () => cursor,
    submit,
    mark
  );
  try {
    edits.interaction(true);
    expect(mark).toHaveBeenCalledWith(true);
    cursor = { sequence: 1, version: 'foreign' };
    edits.stageAutosave(
      'content',
      () => ({
        change: { kind: 'content', content: createQuickEditAdvancedState() },
        acknowledge: vi.fn(),
        fail: vi.fn(),
      }),
      { delay: 1000 }
    );
    edits.interaction(false);
    expect(mark).toHaveBeenCalledTimes(1);
    await edits.drainAutosave();
    expect(submit.mock.calls[0]?.[0]).toBe('start');
    expect(mark).toHaveBeenLastCalledWith(false);
  } finally {
    await edits.dispose();
  }
});

it('pins the gesture basis across an external preview replacement until pointer release', async () => {
  let cursor = { sequence: 0, version: 'start' };
  const submit = vi.fn(async (version: string) => ({ version, sequence: 1, checkpoint: null }));
  const edits = connectedEdits(
    {
      getSnapshot: () => {
        throw Error('unexpected');
      },
      subscribe: () => () => {},
    },
    () => cursor,
    submit
  );
  try {
    edits.pointer(true);
    edits.interaction(true);
    cursor = { sequence: 1, version: 'remote' };
    edits.interaction(false);
    edits.interaction(true);
    edits.interaction(false);
    edits.stageAutosave(
      'content',
      () => ({
        change: { kind: 'content', content: createQuickEditAdvancedState() },
        acknowledge: vi.fn(),
        fail: vi.fn(),
      }),
      { delay: 1000 }
    );
    edits.pointer(false);
    await edits.drainAutosave();
    expect(submit.mock.calls[0]?.[0]).toBe('start');
  } finally {
    await edits.dispose();
  }
});
it('orders changes behind the published event and times out a missing update', async () => {
  vi.useFakeTimers();
  let sequence = 0;
  const subscribed = Promise.withResolvers<() => void>();
  const stop = vi.fn();
  const submit = vi.fn().mockResolvedValue({ version: 'v', sequence: 1, checkpoint: null });
  const edits = connectedEdits(
    {
      subscribe: (fn) => {
        subscribed.resolve(fn);
        return stop;
      },
      getSnapshot: vi.fn().mockReturnValue({ snapshot: {} }),
    },
    () => ({ version: 'v', sequence }),
    submit
  );
  try {
    const first = edits.history('undo');
    const publish = await subscribed.promise;
    const second = edits.rename('new');
    publish();
    expect(submit).toHaveBeenCalledOnce();
    sequence = 1;
    publish();
    await Promise.all([first, second]);
    expect(stop).toHaveBeenCalledOnce();
    await edits.setTrackControls([['zoom', true]], () => true);
    await expect(edits.setTrackControls([], () => false)).rejects.toThrow('stale');
    await edits.saveAdvanced(createQuickEditAdvancedState());
    await edits.saveDraft(null, null);
    await edits.reset();
    await edits.saveBuffered();
    edits.setAutosaveEnabled(false);
    await edits.flush();
    expect(submit.mock.calls.map(([, change]) => Reflect.get(change as object, 'kind'))).toEqual([
      'history',
      'rename',
      'tracks',
      'advanced',
      'draft',
      'reset',
      'save',
      'autosave',
      'flush',
    ]);
    sequence = 0;
    const failed = expect(edits.flush()).rejects.toThrow('missing-update');
    await vi.advanceTimersByTimeAsync(10000);
    await failed;
    expect(stop).toHaveBeenCalledTimes(2);
  } finally {
    await edits.dispose();
    vi.useRealTimers();
  }
});
it('retains the editing lease on a rejected local field until explicit discard', async () => {
  const mark = vi.fn();
  const edits = connectedEdits(
    { subscribe: vi.fn(), getSnapshot: vi.fn() },
    () => ({ version: 'base', sequence: 1 }),
    async () => {
      throw Error('conflict');
    },
    mark
  );
  try {
    edits.stageAutosave(
      'content',
      () => ({
        change: { kind: 'content', content: createQuickEditAdvancedState() },
        acknowledge: vi.fn(),
        fail: vi.fn(),
      }),
      { delay: 5000 }
    );
    await expect(edits.drainAutosave()).rejects.toThrow('conflict');
    expect(mark).toHaveBeenLastCalledWith(true);
    edits.cancelAutosave('content');
    expect(mark).toHaveBeenLastCalledWith(false);
  } finally {
    await edits.dispose();
  }
});
