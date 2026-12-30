import { afterEach, expect, it, vi } from 'vitest';
import { isPlainRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { sequenceBackupWorkspace } from '../../composition/persistence/review-workspaces/backup-restore.test-support';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { createReviewSequenceMedia } from '../../workflows/video-review/sequence-media';
import { recordingSetSequence } from '../../features/video/review/montage/recording-set';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { SpeedRamp } from '../../features/video/review/speed-ramp';
import { captureTrackRange } from '../../features/video/review/montage/composition-media';
import { parseSequenceCommand } from './project-commands';
import {
  agentSequenceView,
  restoreSequenceFields,
  planSequenceSteps,
  sequenceEditTarget,
} from './agent-sequence-edit';
import { createGalleryAgentSession } from './agent-session';
import { createAgentOutput, type OutputContext } from './agent-output';

const decode = vi.hoisted(() =>
  vi.fn(async (_file: unknown, at: number) => ({
    frameTime: at,
    frameDuration: 1 / 24,
  }))
);
vi.mock('../../workflows/video-review/freeze-frame', () => ({ readReviewFreezeFrame: decode }));
afterEach(() => vi.unstubAllGlobals());

function open(cursor: 1 | 2 = 2) {
  const workspace = sequenceBackupWorkspace(cursor);
  workspace.advanced.ui.mode = 'advanced';
  const session = createVideoReviewSession({ workspace, draft: null });
  session.setAutosaveEnabled(false);
  const { snapshot, document } = session.getSnapshot();
  const source = document.sequence!.sources.find((s) => s.id === 'B')!;
  const context: OutputContext = {
    resource: {
      session,
      snapshot,
      source,
      sequenceSource: source,
      filename: 'B',
      telemetry: null,
      file: new File([new Uint8Array(source.size)], 'B.webm'),
      url: 'blob:B',
    },
    exporter: {
      checkingCodecs: false,
      renderSettings: { frameRate: 0 },
      index: {
        duration: source.duration,
        boundaries: [0, 1, 2, 3, 4],
        rotation: 0,
        container: 'webm',
        videoCodec: 'vp9',
        audioCodec: null,
      },
    },
  };
  const agent = createGalleryAgentSession(
    session,
    () => true,
    () => context
  );
  const inspect = () => agent.execute({ type: 'project.inspect', rhythm: true });
  const command = async (type: string, args: object = {}) =>
    agent.execute({
      type,
      version: (await inspect()).version,
      requestId: crypto.randomUUID(),
      ...args,
    });
  const edit = (edit: unknown) => command('timeline.edit', { edit });
  const read = () => agent.execute({ type: 'tracks.read', path: ['edits'] });
  return {
    agent,
    session,
    context,
    inspect,
    command,
    edit,
    read,
    close: async () => {
      agent.close();
      await session.dispose();
    },
  };
}

function record(value: unknown) {
  if (!isPlainRecord(value)) throw Error('missing-object');
  return value;
}

it('addresses one saved set layer from tracks.read and refuses a stale montage.edit', async () => {
  const workspace = sequenceBackupWorkspace(0);
  workspace.advanced.ui.mode = 'advanced';
  workspace.history = [];
  const first = workspace.baseline!.sequence!.sources[0]!;
  const camera = {
    ...first,
    id: 'camera',
    assetId: 'original-camera',
    mediaId: 'recording:camera',
    hasAudio: false,
    recording: { id: 'camera', role: 'camera' as const, groupId: 'capture-one' },
  };
  const full = [[0, 1_000_000, 0, 1_000_000]] as const;
  workspace.baseline!.sequence = recordingSetSequence(
    [
      { source: first, runs: full, audioRuns: full },
      { source: camera, runs: [[250_000, 1_000_000, 0, 750_000]], audioRuns: [] },
    ],
    1_000_000,
    () => crypto.randomUUID()
  );
  const session = createVideoReviewSession({ workspace, draft: null });
  session.setAutosaveEnabled(false);
  const agent = createGalleryAgentSession(session, () => true);
  try {
    const read = await agent.execute({ type: 'tracks.read', path: ['sequence', 'tracks'] });
    if (!('value' in read) || !Array.isArray(read.value)) throw Error('missing-tracks');
    const trackId = record(read.value[1])['id'];
    expect(read.value).toMatchObject([{ visible: true }, { visible: false }]);
    const edit = () =>
      agent.execute({
        type: 'montage.edit',
        version: read.version,
        requestId: crypto.randomUUID(),
        edit: { kind: 'visibility', trackId, visible: true },
      });
    await edit();
    expect(session.getSnapshot().document.sequence?.tracks.map((track) => track.visible)).toEqual([
      true,
      true,
    ]);
    await expect(edit()).rejects.toThrow('stale');
  } finally {
    agent.close();
    await session.dispose();
  }
});

function openDecoratedSequence() {
  const workspace = sequenceBackupWorkspace(0);
  workspace.advanced.ui.mode = 'advanced';
  workspace.history = [];
  const original = workspace.baseline!.sequence!;
  const track = original.tracks[0]!;
  const header = (name: string) => ({
    ...DEFAULT_WINDOW_HEADER,
    url: 'https://private.example/' + name,
    faviconEnabled: true,
    faviconSource: 'file' as const,
    faviconDataUrl:
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9WlH0H8AAAAASUVORK5CYII=',
  });
  const image = (assetId: string) =>
    ({
      enabled: true,
      type: 'image',
      assetId,
      imageFit: 'cover',
      layout: { padding: 8, cornerRadius: 4 },
    }) as const;
  const appearance = {
    background: {
      enabled: false,
      rememberedImage: { assetId: 'private-track', imageFit: 'contain' },
    },
    windowHeader: header('track'),
  } as const;
  const clip = { background: image('private-clip'), windowHeader: header('clip') };
  const style = { background: image('private-style'), windowHeader: header('style') };
  const point = (id: string, time: number) => ({
    id,
    time,
    items: [],
    transition: { type: 'none' as const, duration: 0 },
    background: image('private-' + id),
  });
  workspace.baseline!.sequence = {
    ...original,
    tracks: [
      {
        ...track,
        appearance,
        clips: [{ ...track.clips[0]!, appearance: clip }],
        styles: [{ id: 'style', start: 0, end: 1, appearance: style }],
      },
    ],
    composition: {
      initial: { items: [], background: image('private-initial') },
      points: [point('early', 0.5), point('late', 1.5)],
    },
  };
  const session = createVideoReviewSession({ workspace, draft: null });
  session.setAutosaveEnabled(false);
  const agent = createGalleryAgentSession(session, () => true);
  const read = async (...path: string[]) => {
    const result = await agent.execute({ type: 'tracks.read', path: ['sequence', ...path] });
    if (!('value' in result)) throw Error('missing-value');
    expect(JSON.stringify(result.value)).not.toMatch(/"url"|"faviconDataUrl"|"assetId"|private/);
    return { version: result.version, value: record(result.value) };
  };
  const edit = (version: string, edit: unknown, dryRun = false) =>
    agent.execute({ type: 'montage.edit', version, requestId: crypto.randomUUID(), edit, dryRun });
  return {
    read,
    edit,
    frame: (at: number) => agent.execute({ type: 'project.inspect', at }),
    sequence: () => session.getSnapshot().document.sequence!,
    close: async () => {
      agent.close();
      await session.dispose();
    },
  };
}

it.each(['track', 'clip', 'style'])(
  'round-trips the public %s theme with its own image and header',
  async (target) => {
    const { read, edit, sequence, close } = openDecoratedSequence();
    const path = ['tracks', '@screen'];
    if (target === 'style') path.push('styles', '@style');
    else {
      if (target === 'clip') path.push('clips', '@first');
      path.push('appearance');
    }
    const current = () => {
      const track = sequence().tracks[0]!;
      if (target === 'style') return track.styles[0]!.appearance;
      if (target === 'clip') return track.clips[0]!.appearance!;
      return track.appearance;
    };
    try {
      const before = current();
      const { version, value } = await read(...path);
      const appearance = target === 'style' ? record(value['appearance']) : value;
      const revised = {
        ...appearance,
        windowHeader: { ...record(appearance['windowHeader']), theme: 'dark' },
      };
      const command =
        target === 'style'
          ? {
              kind: 'style',
              trackId: 'screen',
              replace: false,
              style: { ...value, appearance: revised },
            }
          : {
              kind: 'appearance',
              trackId: 'screen',
              ...(target === 'clip' && { clipId: 'first' }),
              value: revised,
            };
      await edit(version, command, true);
      expect(await read(...path)).toEqual({ version, value });
      await edit(version, command);
      expect((await read(...path)).value).toEqual(
        target === 'style' ? { ...value, appearance: revised } : revised
      );
      expect(current()).toEqual({
        ...before,
        windowHeader: { ...before.windowHeader, theme: 'dark' },
      });
      await expect(edit(version, command)).rejects.toThrow('stale');
    } finally {
      await close();
    }
  }
);

it('keeps composition images on the initial scene and surviving point by ID after a removal', async () => {
  const { read, edit, sequence, close } = openDecoratedSequence();
  try {
    const { version, value } = await read('composition');
    const initial = record(value['initial']);
    const background = record(initial['background']);
    const layout = { ...record(background['layout']), padding: 16 };
    const late = (await read('composition', 'points', '@late')).value;
    const revised = {
      ...value,
      initial: { ...initial, background: { ...background, layout } },
      points: [{ ...late, time: 1 }],
    };
    await expect(
      edit(version, {
        kind: 'composition',
        value: { ...revised, points: [{ ...late, id: 'new' }] },
      })
    ).rejects.toThrow();
    await edit(version, { kind: 'composition', value: revised });
    expect((await read('composition')).value).toEqual(revised);
    expect(sequence().composition).toMatchObject({
      initial: { background: { assetId: 'private-initial', layout } },
      points: [{ id: 'late', time: 1, background: { assetId: 'private-late' } }],
    });
  } finally {
    await close();
  }
});

it('rejects supplied private fields, incomplete headers and copying a header to a new style', async () => {
  const { read, edit, close } = openDecoratedSequence();
  try {
    const before = await read();
    const { version, value } = await read('tracks', '@screen', 'appearance');
    const header = record(value['windowHeader']);
    const background = record(value['background']);
    const remembered = record(background['rememberedImage']);
    const appearance = (changes: object) => ({
      kind: 'appearance',
      trackId: 'screen',
      value: { ...value, ...changes },
    });
    const composition = (await read('composition')).value;
    const initial = record(composition['initial']);
    const forged = { ...record(initial['background']), assetId: 'private-late' };
    for (const command of [
      appearance({ windowHeader: { ...header, url: 'https://other.example/' } }),
      appearance({ windowHeader: { ...header, faviconDataUrl: 'data:image/png;base64,abc' } }),
      appearance({
        background: { ...background, rememberedImage: { ...remembered, assetId: 'private-clip' } },
      }),
      {
        kind: 'composition',
        value: { ...composition, initial: { ...initial, background: forged } },
      },
    ]) {
      await expect(edit(version, command, true)).rejects.toThrow('invalid-request');
      await expect(edit(version, command)).rejects.toThrow('invalid-request');
    }
    await expect(edit(version, appearance({ windowHeader: { theme: 'dark' } }))).rejects.toThrow();
    const style = { id: 'new', start: 1, end: 2, appearance: { windowHeader: header } };
    await expect(
      edit(version, { kind: 'style', trackId: 'screen', style, replace: false })
    ).rejects.toThrow();
    expect(await read()).toEqual(before);
  } finally {
    await close();
  }
});

it('plans against live B, retries a rejected batch, then undoes cut, hold and title together', async () => {
  const { command, inspect, session, close, context } = open();
  const batch = {
    timeline: [
      { kind: 'cut', start: 1, end: 2 },
      { kind: 'freeze', at: 3, duration: 1 },
    ],
    operations: [{ type: 'title.create', text: 'Hold', start: 2, end: 3, timeDomain: 'result' }],
  };
  try {
    const initial = await inspect();
    const invalid = { ...batch, operations: [{ ...batch.operations[0], end: 100 }] };
    await expect(command('edit.batch', invalid)).rejects.toThrow();
    await expect(command('edit.batch', { ...batch, dryRun: true })).resolves.toMatchObject({
      applied: false,
      resultDuration: 4,
      rhythm: { holdSeconds: 1 },
      version: initial.version,
    });
    expect(await inspect()).toEqual(initial);
    await command('edit.batch', batch);
    const changed = await inspect();
    expect(changed).toMatchObject({
      resultDuration: 4,
      undo: 3,
      edits: [{ kind: 'cut' }, { kind: 'freeze' }],
      titles: [{ text: 'Hold' }],
    });
    expect(session.getSnapshot().snapshot.workspace.history.at(-1)).toMatchObject({
      target: 'sequence',
      content: { before: expect.anything(), after: expect.anything() },
    });
    const output = createAgentOutput(() => context);
    vi.stubGlobal('document', {
      createElement: () => ({
        getContext: () => ({ fillRect: vi.fn(), fillText: vi.fn() }),
        toDataURL: () => 'data:image/png;base64,abc',
      }),
    });
    await expect(output.frames([1.5], true, 'source')).resolves.toMatchObject({
      sourceId: 'B',
      frames: [{ mapping: [{ resultSlices: [] }] }],
    });
    await expect(output.frames([3], false, 'source')).rejects.toThrow(
      'protected-source:overlay:ms:3000'
    );
    output.close();
    await command('history.undo');
    expect(await inspect()).toMatchObject({ undo: 2, redo: 1, edits: [], titles: [] });
    await command('history.redo');
    expect(await inspect()).toMatchObject({
      undo: 3,
      titles: [{ text: 'Hold' }],
      rhythm: { holdSeconds: 1 },
    });
  } finally {
    await close();
  }
});

it('creates a transition at a split, moves the seam by object ID and deletes only the effect', async () => {
  const { edit, read, inspect, close } = open();
  try {
    const created = await edit({
      kind: 'transition',
      start: 2,
      end: 3,
      effect: { type: 'dissolve' },
    });
    if (!('id' in created)) throw Error('missing-transition');
    await edit({
      kind: 'update',
      id: created.id,
      changes: [{ action: 'set', path: ['split'], value: 2.3 }],
    });
    expect(await read()).toMatchObject({ value: [{ id: created.id, split: 2.3 }] });
    await edit({ kind: 'delete', id: created.id });
    expect(await inspect()).toMatchObject({ edits: [], resultDuration: 4 });
  } finally {
    await close();
  }
});

function attachFirstSource(context: OutputContext) {
  const first = context.resource.session
    .getSnapshot()
    .document.sequence!.sources.find((source) => source.id === 'A')!;
  const file = new File([new Uint8Array(first.size)], 'A.webm');
  const media = createReviewSequenceMedia({
    signal: new AbortController().signal,
    initial: {
      source: first,
      file,
      url: 'blob:first',
      index: {
        ...context.exporter.index!,
        duration: first.duration,
        boundaries: [0, 1, 2],
        audioCodec: 'opus',
      },
    },
  });
  context.resource.sequenceMedia = media;
  return { media, file, first };
}

it('finds a split transition by clip, revises it from either side and preserves adjacent footage', async () => {
  const { agent, session, context, command, close, edit } = open(1);
  const { media } = attachFirstSource(context);
  const clips = () => agent.execute({ type: 'tracks.read', path: ['clips'] });
  const track = (id: string) =>
    session.getSnapshot().document.sequence!.tracks.find((item) => item.id === id)!;
  try {
    const other = track('other');
    const created = await edit({
      kind: 'transition',
      clipId: 'first',
      start: 0.8,
      split: 1,
      end: 1.2,
      effect: { type: 'dissolve' },
    });
    if (!('id' in created) || typeof created.id !== 'string') throw Error('missing-transition');
    const id = created.id;
    const right = id.slice('join:'.length);
    expect(await clips()).toMatchObject({
      value: expect.arrayContaining([
        expect.objectContaining({
          id: right,
          edits: [expect.objectContaining({ id, kind: 'transition', split: 1 })],
        }),
      ]),
    });
    const listing = await agent.execute({ type: 'tracks.read', path: ['sequence'] });
    expect(listing).toMatchObject({
      value: {
        tracks: expect.arrayContaining([
          expect.objectContaining({
            id: 'screen',
            joins: [
              expect.objectContaining({
                leftId: 'first',
                rightId: right,
                settings: expect.objectContaining({ type: 'dissolve' }),
              }),
            ],
          }),
        ]),
      },
    });
    const remove = { kind: 'delete', clipId: right, id };
    await expect(edit({ ...remove, clipId: other.clips[0]!.id })).rejects.toThrow('missing-item');
    await command('timeline.edit', { edit: remove, dryRun: true });
    expect(await agent.execute({ type: 'tracks.read', path: ['sequence'] })).toEqual(listing);
    await edit({
      kind: 'update',
      clipId: 'first',
      id,
      changes: [{ action: 'set', path: ['split'], value: 1.1 }],
    });
    const moved = track('screen');
    expect(moved.clips).toMatchObject([
      { id: 'first', sourceStart: 0, sourceEnd: 1.1 },
      { id: right, sourceStart: 1.1, sourceEnd: 2 },
    ]);
    expect(moved.joins).toHaveLength(1);
    await edit(remove);
    expect(track('screen')).toEqual({ ...moved, joins: [] });
    expect(track('other')).toEqual(other);
    await command('history.undo');
    expect(track('screen')).toEqual(moved);
    await command('history.redo');
    expect(track('screen')).toEqual({ ...moved, joins: [] });
  } finally {
    await close();
    await media.dispose();
  }
});

it('reads, revises and removes an authored canvas comment through its public ID', async () => {
  const { agent, edit, command, close } = open();
  const comments = (...path: string[]) =>
    agent.execute({ type: 'tracks.read', path: ['canvasComments', ...path] });
  try {
    const overlay = { kind: 'overlay', lane: 'canvasComment' };
    const value = {
      text: 'Check',
      visible: true,
      renderToVideo: false,
      start: 2,
      end: 4,
      attachment: 'viewport',
      position: { x: 0.5, y: 0.6 },
      style: { fillPaint: { kind: 'solid', color: '#ffffffff' }, textColor: '#111827', radius: 14 },
    };
    const created = await edit({ ...overlay, value });
    if (!('id' in created) || typeof created.id !== 'string') throw Error('missing-comment');
    const id = created.id;
    expect(await comments()).toMatchObject({ value: [{ id, ...value }] });
    await expect(edit({ ...overlay, id, value: { ...value, end: 5 } })).rejects.toThrow(
      'invalid-item'
    );
    expect(await comments()).toMatchObject({ value: [{ id, ...value }] });
    await edit({ ...overlay, id, value: { ...value, renderToVideo: true } });
    expect(await comments('@' + id, 'renderToVideo')).toMatchObject({ value: true });
    await edit({ ...overlay, id, value: null });
    expect(await comments()).toMatchObject({ value: [] });
    await command('history.undo');
    expect(await comments()).toMatchObject({ value: [{ id, renderToVideo: true }] });
    await command('history.redo');
    expect(await comments()).toMatchObject({ value: [] });
  } finally {
    await close();
  }
});

it('retries by clip ID, uses its selected original for holds and undoes the batch together', async () => {
  const { agent, session, context, inspect, command, close, edit } = open(1);
  const { media, file, first } = attachFirstSource(context);
  const targets = () => agent.execute({ type: 'tracks.read', path: ['clips'] });
  try {
    const listing = await targets();
    expect(listing).toMatchObject({
      value: expect.arrayContaining([
        expect.objectContaining({
          id: 'first',
          sourceId: 'A',
          trackId: 'screen',
          sourceStart: 0,
          sourceEnd: 2,
        }),
        expect.objectContaining({ sourceId: 'B', trackId: 'other', sourceStart: 0, sourceEnd: 4 }),
      ]),
    });
    expect(JSON.stringify(listing)).not.toContain('original-local');
    expect(JSON.stringify(listing)).not.toContain('recording:one');
    const hold = { kind: 'freeze', at: 1, duration: 1 };
    const input = { ...hold, clipId: 'first' };
    await expect(edit(hold)).rejects.toThrow('choose-source');
    await expect(edit({ ...hold, clipId: 'unknown' })).rejects.toThrow('missing-item');
    await expect(edit({ ...input, at: 3 })).rejects.toThrow('invalid-range');
    await expect(
      command('edit.batch', { timeline: [hold, input], operations: [] })
    ).rejects.toThrow('choose-source');
    expect(await targets()).toEqual(listing);
    await edit(input);
    expect(decode).toHaveBeenLastCalledWith(file, 1, first.duration, expect.any(AbortSignal));
    const one = session.getSnapshot().document.sequence!.tracks.find((t) => t.id === 'screen')!
      .clips[0]!;
    expect(one.holds).toHaveLength(1);
    const id = one.holds[0]!.id;
    await edit({ clipId: 'first', kind: 'delete', id });
    const before = await inspect();
    const previous = session.getSnapshot().document.sequence!;
    const batch = {
      timeline: [{ kind: 'cut', start: 0.25, end: 0.5, clipId: 'first' }, input],
      operations: [],
    };
    await command('edit.batch', { ...batch, dryRun: true });
    expect(await inspect()).toEqual(before);
    await command('edit.batch', batch);
    const changed = session.getSnapshot().document.sequence!;
    expect(changed.tracks.find((track) => track.id === 'other')).toEqual(
      previous.tracks.find((track) => track.id === 'other')
    );
    const screen = changed.tracks.find((track) => track.id === 'screen')!;
    expect(screen.clips.filter((clip) => clip.cut)).toHaveLength(1);
    expect(screen.clips.flatMap((clip) => clip.holds)).toHaveLength(1);
    await command('history.undo');
    expect(session.getSnapshot().document.sequence).toEqual(previous);
  } finally {
    await close();
    await media.dispose();
  }
});

it('selects one split part when the same occurrence covers the same original seconds twice', () => {
  const source = sequenceFixture(4);
  const track = source.tracks[0]!;
  const a = track.clips[0]!;
  const b = { ...a, id: 'repeat', start: 4 };
  const sequence = { ...source, tracks: [{ ...track, clips: [a, b] }] };
  expect(() => sequenceEditTarget(sequence)).toThrow('choose-source');
  const result = planSequenceSteps(
    sequence,
    [
      {
        id: 'speed',
        kind: 'speed',
        rate: 2,
        audio: 'speed',
        start: 1,
        end: 3,
        requestedStart: 1,
        requestedEnd: 3,
      },
    ],
    sequenceEditTarget(sequence, 'repeat')
  );
  const clips = result.sequence.tracks[0]!.clips;
  expect(clips[0]).toEqual(a);
  expect(clips).toHaveLength(4);
  expect(clips[2]).toMatchObject({
    sourceStart: 1,
    sourceEnd: 3,
    start: 5,
    rate: 2,
    occurrenceId: a.occurrenceId,
  });
  expect(result.steps[0]).toMatchObject({ id: clips[2]!.id });
});

it('keeps a translated split on its own occurrence when the same seconds appear twice', () => {
  const source = sequenceFixture(2);
  const track = source.tracks[0]!;
  const clip = track.clips[0]!;
  const repeated = { ...clip, id: 'repeat', start: 2 };
  const sequence = { ...source, tracks: [{ ...track, clips: [clip, repeated] }] };
  const transition = {
    id: 'new',
    kind: 'transition',
    start: 1,
    requestedStart: 1,
    end: 1.4,
    requestedEnd: 1.4,
    split: 1.2,
    effect: { type: 'dissolve' },
  } as const;
  const first = planSequenceSteps(sequence, [transition], sequenceEditTarget(sequence, clip.id));
  const second = planSequenceSteps(
    first.sequence,
    [transition],
    sequenceEditTarget(first.sequence, repeated.id)
  );
  const before = second.steps[0];
  if (before?.kind !== 'transition') throw Error('missing-transition');
  const revision = { kind: 'replace', before, after: { ...before, split: 1.1 } } as const;
  expect(() =>
    planSequenceSteps(second.sequence, [revision], sequenceEditTarget(second.sequence, clip.id))
  ).toThrow('missing-item');
  const changed = planSequenceSteps(
    second.sequence,
    [revision],
    sequenceEditTarget(second.sequence, repeated.id)
  ).sequence.tracks[0]!;
  expect(changed.clips.slice(0, 2)).toEqual(first.sequence.tracks[0]!.clips.slice(0, 2));
  expect(changed.clips.slice(2)).toMatchObject([{ sourceEnd: 1.1 }, { sourceStart: 1.1 }]);
  expect(changed.joins).toEqual(expect.arrayContaining(first.sequence.tracks[0]!.joins.slice()));
});

it('keeps the physical clock for changes after a speed edit and refuses ambiguous originals', async () => {
  const { edit, inspect, close, command } = open();
  try {
    const fast = await edit({ kind: 'speed', start: 0, end: 2, rate: 2, audio: 'speed' });
    if (!('id' in fast)) throw Error('missing-speed');
    await edit({ kind: 'cut', start: 3, end: 4 });
    expect(await inspect()).toMatchObject({
      resultDuration: 2,
      edits: [
        { kind: 'speed', id: fast.id, start: 0, end: 2 },
        { kind: 'cut', start: 3, end: 4 },
      ],
    });
    await expect(
      command('text.create', { timeDomain: 'source', start: 2, end: 3, text: 'After speed' })
    ).resolves.toMatchObject({ start: 1, end: 2 });
    await expect(
      command('text.create', { timeDomain: 'source', start: 3, end: 4, text: 'Hidden' })
    ).rejects.toThrow('removed-range');
    await edit({ kind: 'delete', id: fast.id });
    expect(await inspect()).toMatchObject({ resultDuration: 3 });
  } finally {
    await close();
  }
  const both = open(1);
  try {
    const before = await both.inspect();
    await expect(both.edit({ kind: 'cut', start: 1, end: 2 })).rejects.toThrow('choose-source');
    expect(await both.inspect()).toEqual(before);
  } finally {
    await both.close();
  }
});

it('reads, previews, commits and inspects a clip mask without changing the insertion rule', async () => {
  const { edit, read, frame, close } = openDecoratedSequence();
  try {
    const { version } = await read();
    const crop = { x: 0, y: 0, width: 1, height: 0.25 };
    const placement = {
      kind: 'clip-framing',
      changes: [{ clipId: 'first', value: { crop, fit: 'contain' } }],
    };
    await expect(edit(version, placement, true)).resolves.toMatchObject({
      version,
      applied: false,
    });
    expect((await read('tracks', '@screen', 'clips', '@first')).value).not.toHaveProperty(
      'framing'
    );
    await edit(version, placement);
    await expect(edit(version, { kind: 'framing-default', fit: 'cover' })).rejects.toThrow('stale');
    expect((await read()).value).toMatchObject({ defaultFit: 'auto' });
    expect((await read('tracks', '@screen', 'clips', '@first')).value).toMatchObject({
      framing: { crop },
    });
    const inspect = async () => {
      const scene = record(record(await frame(0.1))['scene']);
      const videos = scene['videos'];
      if (!Array.isArray(videos)) throw Error('missing-videos');
      return record(videos.find((video) => record(video)['clipId'] === 'first'));
    };
    const video = await inspect();
    const window = record(video['window']);
    expect(video).toMatchObject({
      fit: 'contain',
      visibleSource: { height: expect.closeTo(0.25) },
    });
    await edit((await read()).version, {
      kind: 'clip-framing',
      changes: [{ clipId: 'first', value: { crop, fit: 'contain', scale: 0.5 } }],
    });
    expect(await inspect()).toMatchObject({
      window: {
        width: expect.closeTo(Number(window['width']) / 2, 6),
        height: expect.closeTo(Number(window['height']) / 2, 6),
      },
      visibleSource: { height: expect.closeTo(0.25) },
    });
  } finally {
    await close();
  }
});

it('binds overwrite confirmation to the exact ramp, public intervals and accepted version', async () => {
  const { command, inspect, session, agent, close } = open();
  const edit = {
    kind: 'speed',
    trackIds: ['other'],
    range: { start: 0, end: 2 },
    spacing: 'overwrite',
    rate: 0.5,
    ramp: { mode: 'speed', inSeconds: 0.2, outSeconds: 0.4, curve: 'smooth' },
  };
  try {
    const original = session.getSnapshot().document;
    const owner = original.sequence!.tracks[0]!.clips[0]!;
    const before = await inspect();
    const preview = await command('montage.edit', { edit, dryRun: true });
    const speed = record(record(preview)['speed']);
    expect(speed).toMatchObject({
      profiles: [
        {
          source: { start: 0, end: 2 },
          result: { start: 0, end: expect.closeTo(3.7, 10) },
          rate: 0.5,
          ramp: edit.ramp,
        },
      ],
      removed: [{ trackId: 'other', id: owner.id, start: 2, end: expect.closeTo(3.7, 10) }],
      resultDuration: 4,
      confirmation: expect.any(String),
    });
    const confirmSpeed = speed['confirmation'];
    await expect(command('montage.edit', { edit })).rejects.toThrow('speed-confirmation-required');
    await expect(
      command('montage.edit', {
        edit: { ...edit, ramp: { ...edit.ramp, curve: 'linear' } },
        confirmSpeed,
      })
    ).rejects.toThrow('speed-confirmation-required');
    expect(session.getSnapshot().document).toBe(original);
    const accepted = await command('montage.edit', { edit, confirmSpeed });
    expect(accepted).toMatchObject({ applied: true, speed: { removed: speed['removed'] } });
    const { editingTools } = await import('@sniptale/runtime-contracts/video/editing');
    const tool = editingTools.find((t) => t.name === 'montage.edit')!;
    expect(tool.output.parse(preview)).toEqual(preview);
    expect(tool.output.parse(accepted)).toEqual(accepted);
    const view = await agent.execute({
      type: 'tracks.read',
      path: ['sequence', 'tracks', '@other', 'clips', '@' + owner.id, 'ramp'],
    });
    expect(record(view)['value']).toEqual(edit.ramp);
    await expect(
      command('montage.edit', { version: before.version, edit, confirmSpeed })
    ).rejects.toThrow('stale');
    await command('history.undo');
    expect(session.getSnapshot().document).toEqual(original);
    await expect(command('montage.edit', { edit, confirmSpeed })).rejects.toThrow(
      'speed-confirmation-required'
    );
    await command('history.redo');
    expect(session.getSnapshot().document.sequence!.tracks[0]!.clips[0]!.ramp).toMatchObject(
      edit.ramp
    );
  } finally {
    await close();
  }
});

it('rejoins a captured ramp only to the same public scene fragment and refuses a forged parent', () => {
  const sequence = sequenceFixture();
  const track = sequence.tracks[0]!;
  const ramp = SpeedRamp.create(
    { sourceStart: 2, sourceEnd: 10, curve: 'smooth', inSeconds: 0.4, outSeconds: 0.8 },
    { mode: 'speed', rate: 4 }
  ).store();
  const clip = { ...track.clips[0]!, sourceStart: 2, sourceEnd: 10, rate: 4, ramp };
  const fragment = captureTrackRange({ ...track, clips: [clip] }, { start: 0, end: 0.2 })!;
  sequence.composition = { initial: { items: [{ id: track.id, fragment }] }, points: [] };
  const view = agentSequenceView(sequence).composition!;
  const submit = (value: unknown) =>
    parseSequenceCommand(restoreSequenceFields(sequence, { kind: 'composition', value }), sequence);
  expect(JSON.stringify(view)).not.toMatch(/windowStart|windowEnd|"version"|"coverage"/);
  expect(submit(view)).toMatchObject({ kind: 'composition', value: sequence.composition });
  expect(() => submit(sequence.composition)).toThrow('invalid-speed-ramp');
  const tampered = structuredClone(view);
  tampered.initial.items[0]!.fragment!.montage!.clips[0]!.rate = 2;
  expect(() => submit(tampered)).toThrow('invalid-speed-ramp');
  expect(fragment.montage!.clips[0]!.ramp).toEqual(ramp);
});
