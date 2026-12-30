import { SpeedRamp } from '../../features/video/review/speed-ramp';
import { updateQuickEditBackground } from '../../features/video/review/advanced/background';
import { expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { createPngHeader } from '../../features/video/composition/effect-runtime/media/raster-header.test-support';
import { createReviewRectangle } from '../../features/video/review/annotation-effects/shape';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { applyProjectControl, editingLease, projectCommands } from './project-commands';
import { projectEvents } from './project-events';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';
import type { SequenceSource } from '../../features/video/review/montage/model';

function open(allow?: (owner?: string) => boolean, prepareInsert?: () => Promise<SequenceSource>) {
  const media = prepareInsert ? { prepareInsert } : undefined;
  const advanced = createQuickEditAdvancedState();
  const session = createVideoReviewSession({
    workspace: {
      aggregateId: 'recording:r',
      sourceAssetId: 'source',
      formatVersion: media ? 5 : 1,
      ...(media
        ? {
            project: {
              name: 'Editing',
              lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 1 },
            },
            baseline: {
              annotations: [],
              edits: [],
              canvasComments: [],
              sequence: sequenceFixture(2),
              advancedContent: reviewAdvancedContentBaseline(advanced),
            },
          }
        : {}),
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
  const apply = projectCommands(
    session,
    events,
    (owner) => active && (allow ? allow(owner) : true),
    undefined,
    () => media
  );
  const close = async () => {
    active = false;
    events.unsubscribe();
    await session.dispose();
  };
  return {
    session,
    apply,
    events,
    close,
    detach: () => {
      active = false;
    },
  };
}
function comment(text: string) {
  return {
    kind: 'commit',
    consumeDraft: false,
    operation: {
      id: crypto.randomUUID(),
      at: 1,
      target: 'annotation',
      before: null,
      after: { id: crypto.randomUUID(), text, anchor: { kind: 'point', time: 1 } },
    },
  };
}

const second = {
  ...sequenceFixture(5).sources[0]!,
  id: 'B',
  mediaId: 'media-B',
  assetId: 'bytes-B',
};
const insertion = {
  kind: 'sequence',
  command: {
    kind: 'insert',
    trackId: 'screen',
    mediaId: second.mediaId,
    time: 1,
    newTrack: false,
    ripple: true,
    mute: false,
    expected: { id: second.id, duration: second.duration },
  },
};

it('rejects malformed or mixed scene changes and stale or locked scene operations', async () => {
  const { session, apply, events, close } = open(
    (owner) => owner === 'editor',
    async () => second
  );
  const edit = (command: unknown, owner = 'editor') =>
    apply(events.version(), { kind: 'sequence', command }, owner);
  const marker = { id: 'm', time: 0.5, title: 'A', color: 'blue', chapter: true, clipId: 'a1' };
  const scene = { id: 's', start: 0, end: 1, title: 'A', excluded: false, chapter: true };
  const value = { scenes: [scene], markers: [marker] };
  const operation = { start: 0, end: 1, mode: 'move', at: 2, graphics: true, music: false };
  try {
    const version = events.version();
    for (const fields of [
      {},
      { value, operation },
      { value: { ...value, extra: true } },
      { value: { ...value, scenes: [scene, { ...scene, id: 'overlap' }] } },
      { value: { ...value, markers: [marker, marker] } },
      { value: { ...value, markers: [{ ...marker, color: 'black' }] } },
      { value: { ...value, markers: [{ ...marker, clipId: 'missing' }] } },
      { operation: { ...operation, mode: 'cut' } },
      { operation: { ...operation, graphics: 1 } },
      { operation: { ...operation, start: 1 } },
      { operation: { ...operation, source: second } },
    ])
      await expect(edit({ kind: 'structure', ...fields })).rejects.toThrow();
    await expect(edit({ kind: 'structure', value }, 'other')).rejects.toThrow('stale');
    expect(events.version()).toBe(version);
    await edit({ kind: 'structure', value });
    const command = { kind: 'structure', operation };
    await expect(apply(version, { kind: 'sequence', command }, 'editor')).rejects.toThrow('stale');
    await edit({ kind: 'lock', trackId: 'screen', locked: true });
    await expect(edit(command)).rejects.toThrow('track-locked');
    expect(session.getSnapshot().document.sequence?.structure).toEqual(value);
    await edit({ kind: 'lock', trackId: 'screen', locked: false });
    await edit(command);
    expect(session.getSnapshot().document.sequence?.structure?.markers[0]?.time).toBe(1.5);
    await edit({ kind: 'structure', operation: { ...operation, mode: 'delete' } });
    expect(session.getSnapshot().document.sequence?.structure?.markers[0]?.time).toBe(0.5);
  } finally {
    await close();
  }
});

it('admits only project mattes, video lanes and valid content targets', async () => {
  const { session, apply, events, close } = open(
    (owner) => owner === 'editor',
    async () => second
  );
  const edit = (command: unknown, owner = 'editor') =>
    apply(events.version(), { kind: 'sequence', command }, owner);
  const trackId = 'screen';
  const shape = { ...createReviewRectangle(0, 1, 0), graphicTrack: null };
  const change = {
    kind: 'content',
    content: {
      ...session.getSnapshot().document.advancedContent,
      annotationEffects: { enabled: true, instances: [], shapeClips: [shape] },
    },
  };
  const mask = { sourceId: shape.id, inverted: false, feather: 8 };
  const style = { kind: 'layer-style', trackId, value: { mask } };
  const visibility = { kind: 'visibility', lane: 'zoom', trackId, visible: false };
  try {
    const version = events.version();
    for (const videoTrackId of ['', 123, 'missing', 'x'.repeat(513)])
      await expect(apply(version, { ...change, videoTrackId }, 'editor')).rejects.toThrow();
    await expect(apply(version, { ...change, videoTrackId: trackId }, 'other')).rejects.toThrow(
      'stale'
    );
    await expect(edit(style)).rejects.toThrow('invalid');
    expect(events.version()).toBe(version);
    await apply(version, { ...change, videoTrackId: trackId }, 'editor');
    for (const command of [
      { ...style, value: { combine: { sourceId: shape.id, operation: 'union' } } },
      { ...style, value: { mask: { ...mask, feather: 65 } } },
      { ...style, value: { mask: { ...mask, assetId: 'foreign' } } },
      { ...visibility, lane: 'music' },
      { ...visibility, lane: '__proto__' },
      { ...visibility, kind: 'style-visibility' },
      { kind: 'style-visibility', trackId, visible: 1 },
    ])
      await expect(edit(command)).rejects.toThrow();
    await expect(edit(visibility, 'other')).rejects.toThrow('stale');
    await edit({ kind: 'lock', trackId, locked: true });
    await expect(edit(style)).rejects.toThrow('track-locked');
    await expect(edit(visibility)).rejects.toThrow('track-locked');
    await edit({ kind: 'lock', trackId, locked: false });
    await edit(style);
    await edit(visibility);
    expect(session.getSnapshot().document.sequence?.tracks[0]).toMatchObject({
      layerStyle: { mask },
      hiddenLanes: ['zoom'],
      visible: true,
    });
  } finally {
    await close();
  }
});

it('rejects a video insert if its owner changes during preparation', async () => {
  const ready = Promise.withResolvers<SequenceSource>();
  const old = open(undefined, () => ready.promise);
  const next = open(undefined, async () => second);
  try {
    const version = old.events.version();
    const write = old.apply(version, insertion);
    old.detach();
    ready.resolve(second);
    await expect(write).rejects.toThrow('stale');
    await expect(next.apply(version, insertion)).rejects.toThrow('stale');
    expect(old.session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
    expect(next.session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
  } finally {
    await old.close();
    await next.close();
  }
});

it('applies only the host facts and result duration, never client-supplied media or differences', async () => {
  const resolve = vi.fn(async () => second);
  const { session, apply, events, close } = open((owner) => owner === 'editor', resolve);
  try {
    const version = events.version();
    await expect(apply(version, insertion, 'other')).rejects.toThrow('stale');
    await expect(
      apply(
        version,
        {
          ...insertion,
          command: { ...insertion.command, source: second },
        },
        'editor'
      )
    ).rejects.toThrow();
    expect(resolve).not.toHaveBeenCalled();
    const preview = await apply(
      version,
      { kind: 'sequence-preview', mediaId: second.mediaId },
      'editor'
    );
    expect(preview.preview).toEqual({
      id: second.id,
      duration: second.duration,
      hasAudio: true,
      width: second.width,
      height: second.height,
    });
    const replace = {
      kind: 'replace-source',
      sourceId: 'A',
      mediaId: second.mediaId,
      expected: insertion.command.expected,
    };
    await expect(
      apply(version, { kind: 'sequence', command: { ...replace, source: second } }, 'editor')
    ).rejects.toThrow();
    expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
    const receipt = await apply(version, insertion, 'editor');
    expect(
      session.getSnapshot().document.sequence?.tracks[0]?.clips.map((clip) => clip.start)
    ).toEqual([0, 1, 6]);
    const operation = session.getSnapshot().snapshot.workspace.history[0];
    expect(operation).toMatchObject({ target: 'sequence', action: 'insert' });
    await expect(
      apply(
        receipt.version,
        {
          kind: 'commit',
          consumeDraft: false,
          operation,
        },
        'editor'
      )
    ).rejects.toThrow('invalid');
    const note = comment('later');
    note.operation.after.anchor.time = 6;
    await apply(receipt.version, note, 'editor');
    expect(session.getSnapshot().document.annotations).toMatchObject([{ anchor: { time: 6 } }]);
    await apply(
      events.version(),
      {
        kind: 'sequence',
        command: { kind: 'split', trackId: 'screen', clipId: 'a1', time: 0.5 },
      },
      'editor'
    );
    expect(session.getSnapshot().document.sequence?.tracks[0]?.clips).toHaveLength(4);
  } finally {
    await close();
  }
});

it('accepts only one writer on a shared base', async () => {
  const { session, events, apply, close } = open();
  try {
    const version = events.version();
    const first = apply(version, comment('one'));
    await expect(apply(version, comment('two'))).rejects.toThrow('busy');
    const receipt = await first;
    expect(receipt.checkpoint).toBe(session.getSnapshot().snapshot.workspace.history[0]?.id);
    await expect(apply(version, comment('two'))).rejects.toThrow('stale');
    expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
    await apply(receipt.version, { kind: 'history', direction: 'undo' });
    expect(session.getSnapshot().snapshot.workspace.cursor).toBe(0);
    await apply(events.version(), { kind: 'history', direction: 'redo' });
    expect(session.getSnapshot().snapshot.workspace.cursor).toBe(1);
  } finally {
    await close();
  }
});

it('refuses stale clip commands and preserves locked material', async () => {
  const { session, apply, events, close } = open(undefined, async () => second);
  const edit = (command: unknown, version = events.version()) =>
    apply(version, { kind: 'sequence', command });
  const selected = { trackId: 'screen', clipId: 'a1' };
  const trim = { kind: 'trim', ...selected, edge: 'start', sourceTime: 0.1 };
  try {
    const initial = events.version();
    await edit({ kind: 'lock', trackId: 'screen', locked: true });
    await expect(edit(trim, initial)).rejects.toThrow('stale');
    await expect(edit(trim)).rejects.toThrow('track-locked');
    expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
    await edit({ kind: 'lock', trackId: 'screen', locked: false });
    await edit(trim);
    await edit({ kind: 'duplicate', ...selected, toTrackId: 'screen', time: 2, ripple: true });
    await edit({ kind: 'remove', ...selected, ripple: false });
    expect(session.getSnapshot().document.sequence?.tracks[0]?.clips).toMatchObject([
      { start: 2, sourceStart: 0.1 },
    ]);
  } finally {
    await close();
  }
});

it('admits a whole group against one revision and refuses stale or forged members', async () => {
  const { session, apply, events, close } = open(undefined, async () => second);
  const edit = (command: unknown, version = events.version()) =>
    apply(version, { kind: 'sequence', command });
  const target = { trackId: 'screen', clipId: 'a1' };
  try {
    await edit({ kind: 'split', ...target, time: 1 });
    const clips = () => session.getSnapshot().document.sequence!.tracks[0]!.clips;
    const group = clips().map((item) => item.id);
    const remove = { kind: 'remove', ...target, group, ripple: false };
    await expect(edit({ ...remove, group: [target.clipId, 'missing'] })).rejects.toThrow();
    await expect(edit({ ...remove, group: [target.clipId, { id: group[1] }] })).rejects.toThrow();
    const before = events.version();
    await edit({
      kind: 'duplicate',
      ...target,
      group,
      ripple: true,
      time: 2,
      toTrackId: target.trackId,
    });
    expect(clips()).toHaveLength(4);
    await expect(edit(remove, before)).rejects.toThrow('stale');
    await edit(remove);
    expect(clips().map((item) => item.start)).toEqual([2, 3]);
    expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(3);
  } finally {
    await close();
  }
});

it('allows typed sequence audio commands only, including detached edits', async () => {
  const { session, apply, events, close } = open(undefined, async () => second);
  const edit = (command: unknown) => apply(events.version(), { kind: 'sequence', command });
  const trackId = 'screen';
  const clipId = 'a1';
  const gain = { id: 'reduce', start: 0.1, end: 1, volume: 0.25, fadeIn: 0, fadeOut: 0 };
  const audio = { muted: false, volume: 0.8 };
  try {
    await expect(
      edit({ kind: 'track-audio', trackId, audio: { ...audio, ranges: [] } })
    ).rejects.toThrow();
    await expect(edit({ kind: 'gain', trackId, gain: { ...gain, extra: true } })).rejects.toThrow();
    await expect(
      edit({ kind: 'clip-audio', trackId, clipId, patch: { detached: true } })
    ).rejects.toThrow();
    await edit({ kind: 'clip-audio', trackId, clipId, patch: { offset: -0.5, volume: 0.3 } });
    await edit({ kind: 'track-audio', trackId, audio });
    await edit({ kind: 'gain', trackId, gain });
    await edit({ kind: 'remove-gain', trackId, gainId: gain.id });
    await edit({ kind: 'detach', trackId, clipId, lane: 'music' });
    const soundId = session.getSnapshot().document.sequence!.sounds[0]!.id;
    await edit({ kind: 'sound', soundId, edit: { kind: 'split', time: 1 } });
    expect(session.getSnapshot().document.sequence!.sounds).toHaveLength(2);
    expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(6);
  } finally {
    await close();
  }
});

it('validates cut, speed and local hold commands through the same controlled session', async () => {
  const { session, apply, events, close } = open(undefined, async () => second);
  const edit = (command: unknown) => apply(events.version(), { kind: 'sequence', command });
  const selected = { trackId: 'screen', clipId: 'a1' };
  const range = { start: 0.2, end: 0.5 };
  try {
    await edit({
      kind: 'hold',
      ...selected,
      hold: {
        id: 'local',
        at: 1,
        duration: 1,
        frameTime: 1,
        frameDuration: 0.1,
        shiftCamera: false,
        shiftAudio: false,
      },
    });
    await edit({ kind: 'update-hold', ...selected, holdId: 'local', patch: { duration: 2 } });
    await edit({ kind: 'update-hold', ...selected, holdId: 'local', patch: null });
    await edit({ kind: 'speed', trackIds: ['screen'], range, rate: 2, audio: 'speed' });
    await edit({ kind: 'cut', trackId: 'screen', range, mode: 'background', requested: range });
    const clip = session.getSnapshot().document.sequence?.tracks[0]?.clips.find((item) => item.cut);
    await edit({ kind: 'restore', trackId: 'screen', cutId: clip?.cut?.id });
    await expect(edit({ kind: 'speed', trackIds: ['screen'], range, rate: 100 })).rejects.toThrow();
    expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(6);
  } finally {
    await close();
  }
});

it('refuses delayed edits after the same ID reopens', async () => {
  const old = open();
  const next = open();
  try {
    const version = old.events.version();
    const queued = old.apply(version, comment('late'));
    old.detach();
    await expect(queued).rejects.toThrow('stale');
    await expect(next.apply(version, comment('late'))).rejects.toThrow('stale');
    expect(old.session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
    expect(next.session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
  } finally {
    await old.close();
    await next.close();
  }
});

it('refuses an invalid operation without suspending the owner', async () => {
  const { session, events, apply, close } = open();
  try {
    const version = events.version();
    await expect(
      apply(version, { kind: 'tracks', changes: [['__proto__', true]] })
    ).rejects.toThrow();
    await expect(
      apply(version, { kind: 'commit', operation: null, consumeDraft: false })
    ).rejects.toThrow();
    await expect(apply(version, { kind: 'draft', annotation: {}, before: null })).rejects.toThrow();
    await expect(apply(version, { kind: 'content', content: {} })).rejects.toThrow();
    await expect(apply(version, { kind: 'advanced', advanced: {} })).rejects.toThrow();
    await apply(version, comment('valid'));
    expect(session.getSnapshot().error).toBeNull();
  } finally {
    await close();
  }
});

it('releases the editing lease on disconnect or expiry without blocking the next owner', () => {
  let time = 0;
  const lease = editingLease(() => time);
  expect(lease.mark('a', true)).toBe(true);
  expect(lease.blocked('a')).toBe(false);
  expect(lease.blocked()).toBe(true);
  expect(lease.mark('b', false)).toBe(false);
  expect(lease.mark('a', false)).toBe(true);
  expect(lease.blocked()).toBe(false);
  lease.mark('b', true);
  time = 4001;
  expect(lease.blocked('a')).toBe(false);
  expect(lease.mark('a', true)).toBe(true);
  expect(lease.mark('b', false)).toBe(false);
});

it('preserves concurrent content and refuses conflicting updates without discarding history', async () => {
  const { session, events, apply, close } = open();
  try {
    const base = events.capture().version;
    const value = session.getSnapshot().document.advancedContent;
    const volume = (n: number) => ({
      kind: 'content',
      content: {
        ...value,
        audio: { ...value.audio, original: { ...value.audio.original, volume: n } },
      },
    });
    const zoom = { kind: 'content', content: { ...value, zoom: { ...value.zoom, enabled: true } } };
    await Promise.all([apply(base, volume(0.7), 'first'), apply(base, zoom, 'second')]);
    expect(session.getSnapshot().document.advancedContent).toMatchObject({
      audio: { original: { volume: 0.7 } },
      zoom: { enabled: true },
    });
    await expect(apply(base, volume(0.3), 'late')).rejects.toThrow('conflict');
    expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(2);
    const latest = events.capture().version;
    await apply(latest, { kind: 'history', direction: 'undo' });
    expect(session.getSnapshot().document.advancedContent).toMatchObject({
      audio: { original: { volume: 0.7 } },
      zoom: { enabled: false },
    });
    await expect(apply(latest, volume(0.5), 'late')).rejects.toThrow('conflict');
  } finally {
    await close();
  }
});

it('refuses stale reset and invalid project names', async () => {
  const { session, apply, events, close } = open();
  try {
    const version = events.version();
    await expect(apply(version, { kind: 'rename', name: '   ' })).rejects.toThrow();
    await expect(apply(version, { kind: 'rename', name: 'a'.repeat(257) })).rejects.toThrow();
    await apply(version, comment('keep'));
    await expect(apply(version, { kind: 'reset' })).rejects.toThrow('stale');
    expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
    await apply(events.version(), { kind: 'reset' });
    expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
  } finally {
    await close();
  }
});

it('uses the editor owner for project controls and checks the version inside history admission', async () => {
  const { session, apply, events, close } = open();
  const manage = (edit: Parameters<typeof applyProjectControl>[1], version = events.version()) =>
    applyProjectControl(session, edit, () => events.version() === version);
  const rename = vi
    .spyOn(session, 'rename')
    .mockImplementation(async () => session.getSnapshot().snapshot);
  try {
    await expect(manage({ kind: 'rename', name: '   ' })).rejects.toThrow();
    expect(rename).not.toHaveBeenCalled();
    await manage({ kind: 'rename', name: '  My project  ' });
    expect(rename).toHaveBeenCalledWith('My project');
    const old = events.version();
    await manage({ kind: 'autosave', enabled: true });
    expect(session.getSnapshot().autosaveEnabled).toBe(true);
    await apply(events.version(), { kind: 'autosave', enabled: false });
    const first = await apply(events.version(), comment('first'));
    await apply(first.version, comment('second'));
    await expect(manage({ kind: 'reset' }, old)).rejects.toThrow('stale');
    const queued = manage({ kind: 'history', direction: 'start' });
    session.setAutosaveEnabled(true);
    session.setAutosaveEnabled(false);
    await expect(queued).rejects.toThrow('stale');
    expect(session.getSnapshot().document.annotations).toHaveLength(2);
    await manage({ kind: 'history', direction: 'start' });
    expect(session.getSnapshot().document.annotations).toHaveLength(0);
    await manage({ kind: 'history', direction: { entryId: first.checkpoint! } });
    expect(session.getSnapshot().document.annotations.map((item) => item.text)).toEqual(['first']);
    await apply(events.version(), { kind: 'history', direction: 'redo' });
    expect(session.getSnapshot().document.annotations).toHaveLength(2);
    await manage({ kind: 'reset' });
    expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
  } finally {
    await close();
  }
});

it('admits only matching PNG or WebP covers and releases the bitmap on stale or invalid results', async () => {
  const { session, apply, events, close } = open();
  const save = vi
    .spyOn(session, 'setProjectCover')
    .mockImplementation(async () => session.getSnapshot().snapshot);
  const bitmap = { width: 320, height: 180, close: vi.fn() };
  const decode = vi.fn(async () => bitmap);
  vi.stubGlobal('createImageBitmap', decode);
  const png = (width = 320) =>
    'data:image/png;base64,' + btoa(String.fromCharCode(...createPngHeader(width, 180)));
  const webp = new Uint8Array(30);
  webp.set(new TextEncoder().encode('RIFF'));
  webp[4] = 22;
  webp.set(new TextEncoder().encode('WEBPVP8X'), 8);
  webp.set([63, 1, 0, 179], 24);
  const edit = (url: string) => ({ kind: 'project-cover' as const, url });
  const manage = (url: string) => {
    const version = events.version();
    return applyProjectControl(session, edit(url), () => events.version() === version);
  };
  try {
    for (const url of [
      'https://example.invalid/cover.png',
      'data:image/svg+xml;base64,AAAA',
      'data:image/png;base64,' + 'A'.repeat(512 * 1024),
      png().replace('png', 'webp'),
      png(321),
    ]) {
      await expect(manage(url)).rejects.toThrow();
      await expect(apply(events.version(), edit(url))).rejects.toThrow();
    }
    expect(decode).not.toHaveBeenCalled();
    decode.mockResolvedValueOnce({ ...bitmap, height: 181 });
    await expect(manage(png())).rejects.toThrow('invalid');
    decode.mockImplementationOnce(async () => {
      session.setAutosaveEnabled(true);
      return bitmap;
    });
    await expect(apply(events.version(), edit(png()))).rejects.toThrow('stale');
    expect(bitmap.close).toHaveBeenCalledTimes(2);
    expect(save).not.toHaveBeenCalled();
    await manage(png());
    await apply(
      events.version(),
      edit('data:image/webp;base64,' + btoa(String.fromCharCode(...webp)))
    );
    expect(save.mock.calls.map(([cover]) => cover.type)).toEqual(['image/png', 'image/webp']);
    expect(bitmap.close).toHaveBeenCalledTimes(4);
  } finally {
    vi.unstubAllGlobals();
    await close();
  }
});

const assets = vi.hoisted(() => ({ get: vi.fn(), apply: vi.fn() }));
vi.mock('../../composition/persistence/effect-bundles', () => ({ getEffectBundle: assets.get }));
vi.mock('../../workflows/video-review/annotation-acquisition', () => ({
  applyReviewAnnotationCatalogDocument: assets.apply,
}));
it('validates resources and uses the selected annotation revision', async () => {
  const { apply, events, close } = open();
  const run = (change: unknown) => apply(events.version(), change);
  try {
    await expect(
      run({ kind: 'image', target: 'background', upload: crypto.randomUUID() })
    ).rejects.toThrow('invalid');
    const annotation = {
      kind: 'annotation',
      packId: 'pack',
      sourceSha256: 'digest',
      instanceId: crypto.randomUUID(),
      documentId: 'arrow',
      start: 0,
      end: 1,
      endMax: 2,
      timeDomain: 'result',
      locale: 'en',
      attachment: 'content',
      presetId: 'left',
      plane: { width: 640, height: 360 },
    };
    await expect(run(annotation)).rejects.toThrow('stale');
    assets.get.mockResolvedValue({ sourceSha256: 'digest' });
    await run(annotation);
    expect(assets.apply).toHaveBeenCalledWith(
      expect.objectContaining({ documentId: 'arrow', start: 0, end: 1, presetId: 'left' })
    );
    await expect(
      run({ kind: 'review', presence: crypto.randomUUID(), input: { type: 'detach' } })
    ).rejects.toThrow('review-closed');
    await run({ kind: 'autosave', enabled: false });
    await run({ kind: 'flush' });
    await run({ kind: 'draft', annotation: null, before: null });
    await run({ kind: 'advanced', advanced: createQuickEditAdvancedState() });
    await run({ kind: 'tracks', changes: [['zoom', false]] });
  } finally {
    await close();
  }
});

it('rejects mixed, missing and stale presentation inputs before admission', async () => {
  const { session, events, apply, close } = open();
  try {
    const version = events.version();
    const change = { kind: 'presentation', slot: 'intro', muted: false };
    const upload = crypto.randomUUID();
    const file = new File(['x'], 'a.png', { type: 'image/png' });
    for (const input of [{}, { upload }, { libraryId: 'v', upload }]) {
      await expect(apply(version, { ...change, ...input }, undefined, file)).rejects.toThrow(
        'invalid'
      );
    }
    await expect(apply(version, { ...change, upload })).rejects.toThrow('invalid');
    await expect(apply(crypto.randomUUID(), { ...change, libraryId: 'v' })).rejects.toThrow(
      'stale'
    );
    expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
  } finally {
    await close();
  }
});

it('admits track outputVisible, inclusion, and lock with validation and ownership', async () => {
  const { session, events, apply, close, detach } = open((owner) => owner === 'editor');
  try {
    const base = events.version();
    await expect(
      apply(base, { kind: 'tracks', changes: [['zoom', { outputVisible: 'no' }]] }, 'editor')
    ).rejects.toThrow();
    await expect(
      apply(
        base,
        { kind: 'tracks', changes: [['zoom', { outputVisible: false, locked: true }]] },
        'editor'
      )
    ).rejects.toThrow();
    await expect(
      apply(
        base,
        { kind: 'tracks', changes: [['zoom', { outputVisible: false, extra: true }]] },
        'editor'
      )
    ).rejects.toThrow();
    await expect(
      apply(base, { kind: 'tracks', changes: [['zoom', { outputVisible: true }]] }, 'other')
    ).rejects.toThrow('stale');
    await expect(
      apply(base, { kind: 'tracks', changes: [['audio', { outputVisible: false }]] }, 'editor')
    ).rejects.toThrow('invalid-track');
    expect(session.getSnapshot().error).toBeNull();
    expect(session.getSnapshot().document.advancedContent.zoom.enabled).toBe(false);

    const first = await apply(
      events.version(),
      {
        kind: 'tracks',
        changes: [
          ['zoom', true],
          ['zoom', { locked: true }],
          ['zoom', { outputVisible: true }],
          ['mouse', { outputVisible: false }],
        ],
      },
      'editor'
    );
    expect(first.checkpoint).toBe(session.getSnapshot().snapshot.workspace.history[0]?.id);
    expect(session.getSnapshot().snapshot.workspace.advanced.ui.tracks.zoom).toBe(true);
    expect(session.getSnapshot().snapshot.workspace.advanced.ui.lockedTracks).toEqual({
      zoom: true,
    });
    expect(session.getSnapshot().document.advancedContent.zoom.enabled).toBe(true);
    expect(session.getSnapshot().snapshot.workspace.advanced.ui.outputVisibility).toEqual({
      mouse: false,
    });

    await expect(
      apply(base, { kind: 'tracks', changes: [['mouse', { outputVisible: true }]] }, 'editor')
    ).rejects.toThrow('stale');

    await apply(
      first.version,
      {
        kind: 'tracks',
        changes: [
          ['zoom', { outputVisible: false }],
          ['mouse', { outputVisible: true }],
        ],
      },
      'editor'
    );
    expect(session.getSnapshot().document.advancedContent.zoom.enabled).toBe(false);
    expect(session.getSnapshot().snapshot.workspace.advanced.ui.outputVisibility).toBeUndefined();
    expect(session.getSnapshot().snapshot.workspace.advanced.ui.tracks.zoom).toBe(true);
    expect(session.getSnapshot().snapshot.workspace.advanced.ui.lockedTracks).toEqual({
      zoom: true,
    });

    const latest = events.version();
    detach();
    await expect(
      apply(latest, { kind: 'tracks', changes: [['mouse', { outputVisible: false }]] }, 'editor')
    ).rejects.toThrow('stale');
    expect(session.getSnapshot().snapshot.workspace.advanced.ui.outputVisibility).toBeUndefined();
  } finally {
    await close();
  }
});

it('refuses stale position updates and locked partners', async () => {
  const { session, apply, events, close } = open(undefined, async () => second);
  const edit = (command: unknown, version = events.version()) =>
    apply(version, { kind: 'sequence', command });
  const trackId = 'camera';
  const position = {
    kind: 'position',
    trackId,
    value: {
      placement: { x: 0.5, y: 0, width: 0.5, height: 1 },
      layout: { kind: 'pair', partnerId: 'screen' },
      split: 'right',
    },
  };
  const tracks = () => session.getSnapshot().document.sequence!.tracks;
  try {
    await edit({
      ...insertion.command,
      camera: true,
      newTrack: true,
      trackId,
      time: 0,
      mute: true,
      ripple: false,
    });
    const webcam = tracks()[1]!.webcam!;
    expect(webcam).toMatchObject({
      enabled: true,
      decoration: { mirrored: false },
      position: { layout: { kind: 'window' } },
    });
    await edit({ kind: 'webcam-layout', trackId, value: { ...webcam, enabled: false } });
    await edit({ kind: 'position', trackId, value: webcam.position });
    await edit({ kind: 'decoration', trackId, value: webcam.decoration });
    const first = events.version();
    await edit({ kind: 'lock', trackId: 'screen', locked: true });
    await expect(edit(position, first)).rejects.toThrow('stale');
    await expect(edit(position)).rejects.toThrow('track-locked');
    expect(tracks()[1]?.position.layout.kind).toBe('window');
    await edit({ kind: 'lock', trackId: 'screen', locked: false });
    await expect(
      edit({ ...position, value: { ...position.value, extra: true } })
    ).rejects.toThrow();
    await edit(position);
    expect(tracks()[1]?.position.layout).toEqual(position.value.layout);
    await edit({ kind: 'sync', trackId, clipId: tracks()[1]!.clips[0]!.id, seconds: 0.125 });
    expect(tracks()[1]?.clips[0]?.syncOffset).toBe(0.125);
    await edit({ kind: 'hidden', trackId, before: null, after: { start: 1, end: 2 } });
    await edit({
      kind: 'decoration',
      trackId,
      value: { ...tracks()[1]!.decoration, mirrored: true },
    });
    expect(tracks()[1]).toMatchObject({
      hidden: [{ start: 1, end: 2 }],
      decoration: { mirrored: true },
    });
    await edit({ kind: 'delete-track', trackId: 'screen' });
    expect(tracks()[0]?.position.layout).toEqual({ kind: 'window' });
  } finally {
    await close();
  }
});

it('admits scene edits and refuses unbound images in default, key and appearance commands', async () => {
  const { session, apply, events, close } = open(undefined, async () => second);
  const edit = (command: unknown) => apply(events.version(), { kind: 'sequence', command });
  const background = updateQuickEditBackground(
    { enabled: false },
    { enabled: true, type: 'image', assetId: 'foreign' }
  );
  const initial = { items: [], padding: 0.05 };
  const point = { id: 'key', time: 1, transition: { type: 'none', duration: 0 }, items: [] };
  const value = { initial, points: [point] };
  try {
    await edit({ kind: 'composition', value });
    await edit({ kind: 'composition', value: { ...value, initial: { ...initial, padding: 0.1 } } });
    const snapshot = session.getSnapshot().document.sequence;
    await expect(
      edit({ kind: 'composition', value: { ...value, initial: { ...initial, background } } })
    ).rejects.toThrow('invalid');
    await expect(
      edit({ kind: 'composition', value: { ...value, points: [{ ...point, background }] } })
    ).rejects.toThrow('invalid');
    await expect(
      edit({ kind: 'appearance', trackId: 'screen', value: { background } })
    ).rejects.toThrow('invalid');
    expect(session.getSnapshot().document.sequence).toEqual(snapshot);
  } finally {
    await close();
  }
});

it('refuses invalid track names and retries against the current sequence', async () => {
  const { session, apply, events, close } = open(undefined, async () => second);
  const edit = (command: unknown) => apply(events.version(), { kind: 'sequence', command });
  const trackId = 'extra';
  try {
    await edit({ kind: 'add-track', trackId });
    const snapshot = session.getSnapshot().document.sequence;
    await expect(edit({ kind: 'rename-track', trackId, name: 'x'.repeat(257) })).rejects.toThrow(
      'Invalid input'
    );
    expect(session.getSnapshot().document.sequence).toEqual(snapshot);
    await edit({ kind: 'rename-track', trackId, name: 'Side' });
    expect(session.getSnapshot().document.sequence?.tracks.at(-1)?.name).toBe('Side');
  } finally {
    await close();
  }
});

vi.mock('../../composition/video-review/sequence-image', () => ({
  importSequenceImage: vi.fn(async () => 'recording:still'),
}));
vi.mock('../../composition/video-review/sequence-import', () => ({
  importSequenceVideo: vi.fn(async () => 'recording:import'),
}));

it('admits a single source per import without changing the sequence before confirmation', async () => {
  const { apply, events, session, close } = open(
    undefined,
    async () => sequenceFixture().sources[0]!
  );
  const file = new File(['video'], 'movie.webm');
  const upload = crypto.randomUUID();
  const command = (fields: object, bytes?: File) =>
    apply(
      events.version(),
      {
        kind: 'sequence-video',
        copy: false,
        ...fields,
      },
      undefined,
      bytes
    );
  try {
    const sequence = session.getSnapshot().document.sequence;
    await expect(command({ upload }, file)).resolves.toMatchObject({
      importedVideo: 'recording:import',
    });
    await expect(command({ libraryId: 'image', still: true })).resolves.toMatchObject({
      importedVideo: 'recording:still',
    });
    await expect(command({ upload, still: true }, file)).resolves.toMatchObject({
      importedVideo: 'recording:still',
    });
    await expect(command({ upload })).rejects.toThrow('invalid');
    await expect(command({ upload, libraryId: 'image' }, file)).rejects.toThrow('invalid');
    await expect(command({ libraryId: 'image', still: true, copy: true })).rejects.toThrow(
      'invalid'
    );
    await expect(command({ libraryId: 'movie' })).rejects.toThrow('invalid');
    expect(session.getSnapshot().document.sequence).toEqual(sequence);
  } finally {
    await close();
  }
});

it('checks the connected speed window against the revision and the full physical source', async () => {
  const { session, apply, events, close } = open(undefined, async () => second);
  const edit = (command: unknown) =>
    apply(events.version(), { kind: 'sequence', command }, 'editor');
  const input = { kind: 'speed', trackIds: ['screen'], rate: 2, range: { start: 0, end: 2 } };
  const motion = (sourceEnd: number) =>
    SpeedRamp.create(
      {
        sourceStart: 0,
        sourceEnd,
        inSeconds: 0.5,
        outSeconds: 0.5,
        curve: 'smooth',
      },
      { mode: 'speed', rate: 2 }
    ).store(0, 2);
  try {
    await expect(edit({ ...input, ramp: motion(3) })).rejects.toThrow('invalid-speed-ramp');
    await expect(edit({ ...input, ramp: { ...motion(2), windowStart: 0.2 } })).rejects.toThrow(
      'invalid-speed-ramp'
    );
    await expect(edit({ ...input, ramp: motion(2), microphoneSourceIds: ['A'] })).rejects.toThrow();
    expect(session.getSnapshot().snapshot.workspace.cursor).toBe(0);
    await edit({ ...input, ramp: motion(2) });
    expect(session.getSnapshot().document.sequence!.tracks[0]!.clips[0]!.ramp).toEqual(motion(2));
    expect(session.getSnapshot().snapshot.workspace.cursor).toBe(1);
  } finally {
    await close();
  }
});
