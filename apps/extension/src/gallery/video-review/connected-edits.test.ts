import { expect, it, vi } from 'vitest';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { audioSnapshot } from '../../features/video/review/templates/audio';
import { listBuiltInAudioPresets } from '../../features/video/audio/effects/presets';
import { planTemplate } from '../../features/video/review/templates/plan';
import type { TemplateSnapshot } from '../../features/video/review/templates/contract';
import { commitTemplate } from '../../composition/video-review/tool-template-commit';
import {
  resolveTemplateSelection,
  type TemplateSelection,
} from '../../composition/video-review/tool-template-selection';
import { connectedEdits } from './connected-edits';
import { projectCommands, type EditorReceipt } from './project-commands';
import { projectEvents } from './project-events';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import {
  createReviewPrivacy,
  createReviewRectangle,
} from '../../features/video/review/annotation-effects/shape';
import { sequenceBackupWorkspace } from '../../composition/persistence/review-workspaces/backup-restore.test-support';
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
    await expect(
      edits.commitSequence({ kind: 'binding', trackId: 'screen', before: null, after: null })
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

function openConnectedSequence(workspace = sequenceBackupWorkspace(1)) {
  workspace.advanced.ui.mode = 'advanced';
  const session = createVideoReviewSession({ workspace, draft: null });
  session.setAutosaveEnabled(false);
  const events = projectEvents(session, vi.fn());
  const apply = projectCommands(session, events, (owner) => owner === 'editor');
  const edits = connectedEdits(session, events.capture, (version, change) =>
    apply(version, change, 'editor')
  );
  return {
    edits,
    session,
    apply,
    events,
    document: () => session.getSnapshot().document,
    close: async () => {
      await edits.dispose();
      events.unsubscribe();
      await session.dispose();
    },
  };
}

it('applies inspector audio and multiple clip styles through the connected host as separate undo steps', async () => {
  const workspace = sequenceBackupWorkspace(1);
  const automation = {
    ranges: [{ id: 'range', start: 0, end: 0.75, volume: 0.5 }],
    mutes: [{ kind: 'range' as const, id: 'mute', start: 1, end: 1.5, volume: 0 }],
  };
  Object.assign(workspace.baseline!.sequence!.tracks[0]!.audio, automation);
  const { edits, session, apply, events, document, close } = openConnectedSequence(workspace);
  const submit = (selection: TemplateSelection, snapshot: TemplateSnapshot) => {
    const basis = document();
    const ui = session.getSnapshot().snapshot.workspace.advanced.ui;
    const { content, selected } = resolveTemplateSelection(selection, basis);
    const excluded = new Set<string>();
    const forecast = planTemplate(content, ui, selected, snapshot, excluded);
    return commitTemplate(
      {
        session: { ...edits, getSnapshot: () => session.getSnapshot() },
        flush: async () => {},
        canStart: () => true,
        run: (action) => action(),
      },
      { basis, ui, selection, snapshot, forecast, excluded, others: false },
      () => true
    );
  };
  try {
    const before = document().sequence!;
    const previous = events.version();
    const original = document().advancedContent.audio.original;
    const active = { kind: 'none' } as const;
    const preset = audioSnapshot(listBuiltInAudioPresets()[0]!.preset);
    const audio = { active, trackTool: 'audio' as const, audioTrack: 'screen' };
    await expect(submit(audio, preset)).resolves.toBe('changed');
    const withSound = document().sequence!;
    expect(withSound.tracks[0]!.audio).toMatchObject(automation);
    expect(resolveTemplateSelection(audio, document()).single?.snapshot).toEqual(preset);
    expect(document().advancedContent.audio.original).toEqual(original);
    const { kind, theme, style } = DEFAULT_WINDOW_HEADER;
    const windowHeader = { kind, theme, style };
    const clips = before.tracks.map((track) => track.clips[0]!.id);
    const styles = { tool: 'source-style', version: 1, groups: { windowHeader } } as const;
    await expect(submit({ active, clips }, styles)).resolves.toBe('changed');
    const after = document().sequence!;
    for (const track of after.tracks)
      expect(track.clips[0]!.appearance?.windowHeader).toMatchObject(windowHeader);
    await edits.history('undo');
    expect(document().sequence).toEqual(withSound);
    await edits.history('undo');
    expect(document().sequence).toEqual(before);
    await edits.history('redo');
    await edits.history('redo');
    expect(document().sequence).toEqual(after);

    const change = session.getSnapshot().snapshot.workspace.history.at(-1)!;
    await expect(edits.commit(change)).rejects.toThrow('invalid');
    const first = { kind: 'appearance', trackId: 'screen', clipId: clips[0], value: {} };
    const send = (second: unknown, version = events.version()) =>
      apply(version, { kind: 'sequence-styles', commands: [first, second] }, 'editor');
    await expect(send({ kind: 'delete-track', trackId: 'other' })).rejects.toThrow();
    await expect(send(first)).rejects.toThrow();
    const second = { ...first, trackId: 'other', clipId: clips[1] };
    await expect(send(second, previous)).rejects.toThrow('stale');
    await edits.commitSequence({ kind: 'lock', trackId: 'other', locked: true });
    const locked = document().sequence;
    await expect(send(second)).rejects.toThrow();
    expect(document().sequence).toEqual(locked);
  } finally {
    await close();
  }
});

it('round-trips marked scenes and preserves the copied clip link through undo and redo', async () => {
  const { edits, document, close } = openConnectedSequence();
  const scene = { id: 'scene', title: 'Start', start: 0, end: 1, chapter: true, excluded: false };
  const marker = {
    id: 'mark',
    time: 0.25,
    clipId: 'first',
    title: 'Step',
    color: 'teal',
    chapter: true,
  } as const;
  const value = { scenes: [scene], markers: [marker] };
  try {
    await edits.commitSequence({ kind: 'structure', value });
    expect(document().sequence?.structure).toEqual(value);
    await edits.commitSequence({
      kind: 'structure',
      operation: { mode: 'duplicate', start: 0, end: 1, at: 1, music: false, graphics: true },
    });
    const copied = document().sequence!;
    expect(copied.structure?.scenes).toMatchObject([scene, { start: 1, end: 2, title: 'Start' }]);
    const clipId = copied.tracks[0]!.clips[1]!.id;
    expect(clipId).not.toBe(marker.clipId);
    expect(copied.structure?.markers).toMatchObject([marker, { time: 1.25, clipId }]);
    await edits.history('undo');
    expect(document().sequence?.structure).toEqual(value);
    await edits.history('redo');
    expect(document().sequence).toEqual(copied);
  } finally {
    await close();
  }
});

it('keeps layer style, style output and lane visibility separate from whole-track output', async () => {
  const { edits, document, close } = openConnectedSequence();
  const trackId = 'other';
  const track = () => document().sequence!.tracks[1]!;
  try {
    await edits.commitSequence({ kind: 'layer-style', trackId, value: { blend: 'overlay' } });
    await edits.commitSequence({ kind: 'style-visibility', trackId, visible: false });
    const lane = { kind: 'visibility', lane: 'zoom', trackId } as const;
    await edits.commitSequence({ ...lane, visible: false });
    expect(track()).toMatchObject({
      visible: true,
      layerStyle: { blend: 'overlay' },
      styleHidden: true,
      hiddenLanes: ['zoom'],
    });
    expect(document().sequence!.tracks[0]?.hiddenLanes).toBeUndefined();
    await edits.commitSequence({ ...lane, visible: true });
    await edits.commitSequence({ kind: 'style-visibility', trackId, visible: true });
    await edits.commitSequence({ kind: 'layer-style', trackId, value: {} });
    expect(track().hiddenLanes).toBeUndefined();
    expect(track().styleHidden).toBeUndefined();
    expect(track().layerStyle).toBeUndefined();
  } finally {
    await close();
  }
});

it('keeps the selected video track when connected autosave creates a graphic', async () => {
  const { edits, document, close } = openConnectedSequence();
  const shape = createReviewRectangle(0.25, 0.75, 0);
  const cover = createReviewPrivacy(0.25, 0.75, 1, 'cover');
  const before = document().advancedContent;
  const content = {
    ...before,
    audio: { ...before.audio, original: { ...before.audio.original, volume: 0.85 } },
    annotationEffects: { enabled: true, instances: [], shapeClips: [shape, cover] },
  };
  const acknowledge = vi.fn();
  const fail = vi.fn();
  try {
    edits.stageAutosave(
      'content',
      () => ({ change: { kind: 'content', videoTrackId: 'other', content }, acknowledge, fail }),
      { delay: 5000 }
    );
    await edits.drainAutosave();
    expect(acknowledge).toHaveBeenCalledOnce();
    expect(fail).not.toHaveBeenCalled();
    const after = document();
    expect(after.advancedContent.audio.original.volume).toBe(0.85);
    expect(after.sequence?.tracks[0]?.clips[0]?.bindings).toBeUndefined();
    expect(after.sequence?.tracks[1]?.clips[0]?.bindings).toMatchObject([
      { kind: 'shape', itemId: shape.id, position: 'layer' },
      { kind: 'shape', itemId: cover.id, position: 'layer' },
    ]);
    expect(after.advancedContent.annotationEffects?.shapeClips?.[1]).toEqual(cover);
    await edits.history('undo');
    expect(document().advancedContent).toEqual(before);
    await edits.history('redo');
    expect(document()).toEqual(after);
  } finally {
    await close();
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
