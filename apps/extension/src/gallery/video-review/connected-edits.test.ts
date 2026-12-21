import { expect, it, vi } from 'vitest';
import { connectedEdits } from './connected-edits';
import { projectCommands, type EditorReceipt } from './project-commands';
import { projectEvents } from './project-events';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { createVideoReviewSession } from '../../workflows/video-review/session';

it('queues the library identity and split on the accepted version, dropping stale activations', async () => {
  const cursor = { sequence: 0, version: 'v' };
  const submit = vi.fn().mockResolvedValue({ ...cursor, checkpoint: null });
  const edits = connectedEdits(
    { subscribe: () => () => {}, getSnapshot: vi.fn().mockReturnValue({ snapshot: {} }) },
    () => cursor,
    submit
  );
  const insert = {
    kind: 'insert',
    trackId: 'screen',
    mediaId: 'B',
    time: 2,
    newTrack: false,
    ripple: true,
    mute: false,
    expected: { id: 'media', duration: 4 },
  } as const;
  const split = { kind: 'split', trackId: 'screen', clipId: 'a', time: 1 } as const;
  try {
    submit.mockResolvedValueOnce({
      ...cursor,
      preview: { id: 'media', duration: 4, hasAudio: true, width: 640, height: 360 },
    });
    const preview = await edits.previewSequenceInsert('B', {});
    await edits.commitSequence(insert, { version: preview.version });
    const replace = {
      kind: 'replace-source',
      sourceId: 'A',
      mediaId: 'B',
      expected: insert.expected,
    } as const;
    await edits.commitSequence(replace, { version: preview.version });
    await edits.commitSequence(split);
    expect(submit.mock.calls).toEqual([
      ['v', { kind: 'sequence-preview', mediaId: 'B' }],
      ['v', { kind: 'sequence', command: insert }],
      ['v', { kind: 'sequence', command: replace }],
      ['v', { kind: 'sequence', command: split }],
    ]);
    const delayed = edits.commitSequence(insert);
    cursor.version = 'changed';
    await expect(delayed).rejects.toThrow('stale');
    await expect(edits.commitSequence(split, { available: () => false })).rejects.toThrow('stale');
    await expect(
      edits.commitSequence({ kind: 'background', range: { start: 1, end: 2 } })
    ).rejects.toThrow('invalid');
    await expect(edits.commitSequence(insert, { version: preview.version })).rejects.toThrow(
      'stale'
    );
    expect(submit).toHaveBeenCalledTimes(4);
    const remove = { kind: 'delete-track', trackId: 'screen' } as const;
    await edits.commitSequence(remove);
    expect(submit).toHaveBeenLastCalledWith('changed', { kind: 'sequence', command: remove });
  } finally {
    await edits.dispose();
  }
});

it('sends independent levels and transfer commands without adopting a stale sequence version', async () => {
  const cursor = { sequence: 0, version: 'v' };
  const submit = vi.fn().mockResolvedValue({ ...cursor, checkpoint: null });
  const edits = connectedEdits(
    { subscribe: () => () => {}, getSnapshot: vi.fn().mockReturnValue({ snapshot: {} }) },
    () => cursor,
    submit
  );
  const trackId = 'screen';
  const clipId = 'a1';
  const gain = { id: 'reduce', start: 0.1, end: 1, volume: 0.25, fadeIn: 0, fadeOut: 0 };
  const commands = [
    { kind: 'track-audio', trackId, audio: { volume: 0.8, muted: false } },
    { kind: 'clip-audio', trackId, clipId, patch: { offset: 1 } },
    { kind: 'gain', trackId, gain },
    { kind: 'remove-gain', trackId, gainId: gain.id },
    { kind: 'detach', trackId, clipId, lane: 'music' },
    { kind: 'sound', soundId: 'taken', edit: { kind: 'move', time: 0 } },
  ] as const;
  try {
    for (const command of commands) await edits.commitSequence(command);
    await expect(edits.commitSequence(commands[5], { version: 'old' })).rejects.toThrow('stale');
    expect(submit.mock.calls).toEqual(
      commands.map((command) => ['v', { kind: 'sequence', command }])
    );
  } finally {
    await edits.dispose();
  }
});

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

it('round-trips track outputVisible, inclusion, and lock and recovers after refusal', async () => {
  const session = createVideoReviewSession({
    workspace: {
      aggregateId: 'recording:r',
      sourceAssetId: 'source',
      formatVersion: 1,
      source: { duration: 2, width: 640, height: 360, mimeType: 'video/webm', size: 5 },
      revision: 1,
      cursor: 0,
      history: [],
      advanced: createQuickEditAdvancedState(),
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  });
  session.setAutosaveEnabled(false);
  const events = projectEvents(session, vi.fn());
  let active = true;
  let owner = 'editor';
  const apply = projectCommands(session, events, (caller) => active && caller === 'editor');
  const edits = connectedEdits(
    session,
    () => events.capture(),
    (version, change) => apply(version, change, owner)
  );
  try {
    await edits.setTrackControl('zoom', { outputVisible: true });
    expect(session.getSnapshot().document.advancedContent.zoom.enabled).toBe(true);
    expect(session.getSnapshot().snapshot.workspace.advanced.ui.tracks.zoom).toBe(false);

    await edits.setTrackControl('mouse', { outputVisible: false });
    expect(session.getSnapshot().snapshot.workspace.advanced.ui.outputVisibility).toEqual({
      mouse: false,
    });

    await edits.setTrackControl('zoom', { enabled: true });
    await edits.setTrackControl('zoom', { locked: true });
    expect(session.getSnapshot().snapshot.workspace.advanced.ui.tracks.zoom).toBe(true);
    expect(session.getSnapshot().snapshot.workspace.advanced.ui.lockedTracks).toEqual({
      zoom: true,
    });

    owner = 'foreign';
    await expect(edits.setTrackControl('zoom', { outputVisible: false })).rejects.toThrow('stale');
    expect(session.getSnapshot().document.advancedContent.zoom.enabled).toBe(true);

    owner = 'editor';
    await expect(
      edits.setTrackControls([['audio', { outputVisible: false }]], () => true)
    ).rejects.toThrow('invalid-track');
    expect(session.getSnapshot().error).toBeNull();

    await edits.setTrackControl('zoom', { outputVisible: false });
    await edits.setTrackControl('mouse', { outputVisible: true });
    expect(session.getSnapshot().document.advancedContent.zoom.enabled).toBe(false);
    expect(session.getSnapshot().snapshot.workspace.advanced.ui.outputVisibility).toBeUndefined();
    expect(session.getSnapshot().snapshot.workspace.advanced.ui.tracks.zoom).toBe(true);
    expect(session.getSnapshot().snapshot.workspace.advanced.ui.lockedTracks).toEqual({
      zoom: true,
    });
  } finally {
    active = false;
    await edits.dispose();
    events.unsubscribe();
    await session.dispose();
  }
});

it('round-trips legacy Graphics output visibility over connected commands including locked rows', async () => {
  const { createReviewRectangle } =
    await import('../../features/video/review/annotation-effects/shape');
  const { usesPreviousGraphicsSwitch } =
    await import('../../features/video/review/advanced/track-controls');
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks = { ...advanced.ui.tracks, zoom: true, annotationEffects: true };
  advanced.zoom.enabled = false;
  delete advanced.ui.independentGraphics;
  advanced.annotationEffects = {
    enabled: true,
    instances: [],
    shapeClips: [createReviewRectangle(0, 2, 0, true)],
  };
  const session = createVideoReviewSession({
    workspace: {
      aggregateId: 'recording:legacy-graphics',
      sourceAssetId: 'source',
      formatVersion: 1,
      source: { duration: 2, width: 640, height: 360, mimeType: 'video/webm', size: 5 },
      revision: 1,
      cursor: 0,
      history: [],
      advanced,
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  });
  session.setAutosaveEnabled(false);
  const events = projectEvents(session, vi.fn());
  let active = true;
  const apply = projectCommands(session, events, (caller) => active && caller === 'editor');
  const edits = connectedEdits(
    session,
    () => events.capture(),
    (version, change) => apply(version, change, 'editor')
  );
  const readAdvanced = () => {
    const current = session.getSnapshot();
    return { ...current.snapshot.workspace.advanced, ...current.document.advancedContent };
  };
  try {
    expect(usesPreviousGraphicsSwitch(readAdvanced())).toBe(true);
    await edits.setTrackControl('annotationEffects', { locked: true });
    await edits.setTrackControl('annotationEffects', { outputVisible: false });
    await edits.setTrackControl('zoom', { outputVisible: true });
    expect(readAdvanced().ui.independentGraphics).toBe(true);
    expect(readAdvanced().annotationEffects?.enabled).toBe(false);
    expect(usesPreviousGraphicsSwitch(readAdvanced())).toBe(false);

    await edits.setTrackControl('annotationEffects', { outputVisible: true });
    await edits.setTrackControl('zoom', { outputVisible: false });
    expect(readAdvanced().ui.independentGraphics).toBe(true);
    expect(readAdvanced().annotationEffects?.enabled).toBe(true);
    expect(usesPreviousGraphicsSwitch(readAdvanced())).toBe(false);
  } finally {
    active = false;
    await edits.dispose();
    events.unsubscribe();
    await session.dispose();
  }
});
