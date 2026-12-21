import { afterEach, expect, it, vi } from 'vitest';
import { sequenceBackupWorkspace } from '../../composition/persistence/review-workspaces/backup-restore.test-support';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { createReviewSequenceMedia } from '../../workflows/video-review/sequence-media';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { planSequenceSteps, sequenceEditTarget } from './agent-sequence-edit';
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
      sourceId: 'local-second',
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

it('retries by clip ID, uses its selected original for holds and undoes the batch together', async () => {
  const { agent, session, context, inspect, command, close, edit } = open(1);
  const first = session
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
