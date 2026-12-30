import { editingTools } from '@sniptale/runtime-contracts/video/editing';
import { sequenceBackupWorkspace } from '../../composition/persistence/review-workspaces/backup-restore.test-support';
import { createReviewMixCache } from '../../workflows/video-review/mix-cache';
import { createReviewSequenceMedia } from '../../workflows/video-review/sequence-media';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import {
  encodeReviewSpeechWav,
  extractReviewSpeechWav,
} from '../../workflows/video-review/speech-audio';
import { createTextTakeBatchFixture } from '../../workflows/video-review/text-take-batch.test-support';
import { createGalleryAgentSession } from './agent-session';
import { createAgentOutput, type OutputContext } from './agent-output';
import { afterEach, expect, it, vi } from 'vitest';

const io = vi.hoisted(() => ({ probe: vi.fn(), encode: vi.fn(), measure: vi.fn(), open: vi.fn() }));
vi.mock('../../workflows/video-review/freeze-frame', () => ({ probeReviewVideo: io.probe }));
vi.mock('../../composition/video-review/insert-frame-step', () => ({ openInsertFrames: io.open }));
vi.mock('../../workflows/video-review/export-lifecycle', () => ({
  exportReviewedVideo: io.encode,
  measureReviewMix: io.measure,
}));
vi.mock(import('../../workflows/video-review/speech-audio'), async (load) => ({
  ...(await load()),
  extractReviewSpeechWav: vi.fn(),
}));
afterEach(() => vi.resetAllMocks());

function previewContext(session = createTextTakeBatchFixture().session): OutputContext {
  const { snapshot } = session.getSnapshot();
  snapshot.workspace.advanced.ui.mode = 'advanced';
  const { source } = snapshot.workspace;
  const physical: NonNullable<OutputContext['exporter']['index']> = {
    duration: source.duration,
    boundaries: [0, source.duration],
    rotation: 0,
    container: 'webm',
    videoCodec: 'vp9',
    audioCodec: 'opus',
    frameRate: 30,
  };
  return {
    resource: {
      session,
      snapshot,
      source,
      file: new File([new Uint8Array(source.size)], 'private.webm', { type: source.mimeType }),
      filename: 'private.webm',
      telemetry: null,
      url: 'blob:private',
    },
    exporter: {
      checkingCodecs: false,
      renderSettings: { frameRate: 24 },
      mixCache: createReviewMixCache(),
      index: { ...physical, physical },
    },
  };
}

it('measures the current project or exact result selection without encoding a preview', async () => {
  const context = previewContext();
  const { session } = context.resource;
  const agent = createGalleryAgentSession(
    session,
    () => true,
    () => context
  );
  const report = {
    status: 'measured',
    loudness: -22,
    truePeak: -5.5,
    peakTime: 9,
    peakChannel: 1,
    overloadTime: null,
    gainDb: 4,
    limited: false,
    normalizedLoudness: -18,
    normalizedTruePeak: -1.5,
    mainStart: 2,
    mainDuration: 40,
    presentationStereo: true,
  };
  try {
    const { version } = await agent.execute({ type: 'project.inspect' });
    await agent.execute({
      type: 'review.attach',
      client: 'codex',
      version,
      requestId: crypto.randomUUID(),
    });
    const request = { type: 'audio.measure', version };
    const range = { start: 5.125, end: 40 };
    await expect(agent.execute({ ...request, range: { ...range, end: 40.01 } })).rejects.toThrow(
      'invalid-range'
    );
    await expect(agent.execute({ ...request, range: { start: 1, end: 1 } })).rejects.toThrow(
      'invalid-request'
    );
    await expect(agent.execute({ ...request, sourceId: 'original-local' })).rejects.toThrow(
      'invalid-request'
    );
    expect(io.measure).not.toHaveBeenCalled();
    io.measure.mockResolvedValueOnce(report);
    await expect(agent.execute(request)).resolves.toEqual({ version, report });
    const full = io.measure.mock.calls[0]![0];
    expect(full.resource).toBe(context.resource);
    expect(full.document).toBe(session.getSnapshot().document);
    expect(full.index).toBe(context.exporter.index!.physical);
    expect(full.mixCache).toBe(context.exporter.mixCache);
    expect(full).not.toHaveProperty('selection');
    expect(full).not.toHaveProperty('audioOnly');
    const fragment = { ...report, mainStart: 0, mainDuration: 34.875, fragmentOffset: range.start };
    io.measure.mockResolvedValueOnce(fragment);
    const result = await agent.execute({ ...request, range });
    expect(
      editingTools.find((tool) => tool.name === 'audio.measure')!.output.parse(result)
    ).toEqual({ version, report: fragment });
    expect(io.measure).toHaveBeenLastCalledWith(
      expect.objectContaining({
        selection: { kind: 'range', ...range, result: range },
        audioOnly: true,
      })
    );
    expect(io.encode).not.toHaveBeenCalled();
    expect(extractReviewSpeechWav).not.toHaveBeenCalled();
    io.measure.mockRejectedValueOnce(Error('private.webm'));
    await expect(agent.execute(request)).rejects.toThrow('audio-measurement-failed');
    const pending = Promise.withResolvers<typeof report>();
    io.measure.mockReturnValueOnce(pending.promise);
    const stale = agent.execute(request);
    await session.setTrackControls([['zoom', true]], () => true);
    pending.resolve(report);
    await expect(stale).rejects.toThrow('stale');
  } finally {
    agent.close();
    await session.dispose();
  }
});

it('selects only measured peaks on the main clock, checks the trial and hides the mix binding', async () => {
  const context = previewContext();
  const { session } = context.resource;
  const agent = createGalleryAgentSession(
    session,
    () => true,
    () => context
  );
  const report = {
    status: 'measured',
    loudness: -22,
    truePeak: 1,
    peakTime: 9,
    peakChannel: 0,
    overloadTime: 9,
    gainDb: -2,
    limited: true,
    normalizedLoudness: -24,
    normalizedTruePeak: -1,
    mainStart: 2,
    mainDuration: 40,
    peaks: [1, 4, 9].map((time) => ({
      time,
      dips: [{ start: time * 48000, end: time * 48000 + 240, db: time }],
    })),
  };
  const measure = (version: string) => agent.execute({ type: 'audio.measure', version });
  const peaks = (version: string, indices?: number[], dryRun = false) =>
    agent.execute({
      type: 'audio.peaks',
      version,
      requestId: crypto.randomUUID(),
      dryRun,
      ...(indices ? { action: 'apply', indices } : { action: 'remove' }),
    });
  const current = () => session.getSnapshot().document.advancedContent.audio.peakReduction;
  try {
    const { version } = await agent.execute({ type: 'project.inspect' });
    io.measure.mockResolvedValue(report);
    const measured = await measure(version);
    expect(measured).toMatchObject({
      report: {
        choices: [
          { time: 4, db: 4, window: { start: 1, end: 3.4 } },
          { time: 9, db: 9, window: { start: 6, end: 8.4 } },
        ],
      },
    });
    expect(measured).not.toHaveProperty('report.peaks');
    await expect(peaks(version, [0, 0])).rejects.toThrow('invalid-request');
    await expect(peaks(version, [2])).rejects.toThrow('invalid-peak');
    io.measure.mockResolvedValueOnce({ ...report, peakOverflow: true });
    await expect(peaks(version, [1])).rejects.toThrow('peaks-unavailable');
    io.measure.mockResolvedValueOnce(report).mockResolvedValueOnce({ ...report, truePeak: 1.25 });
    await expect(peaks(version, [1])).rejects.toThrow('peak-regression');
    await expect(peaks(version, [1], true)).resolves.toMatchObject({ applied: false, version });
    expect(current()).toBeUndefined();
    const applied = await peaks(version, [1]);
    editingTools.find((t) => t.name === 'audio.peaks')!.output.parse(applied);
    expect(applied).toMatchObject({ applied: true });
    expect(current()).toMatchObject({
      count: 1,
      dips: [{ start: 7 * 48000, end: 7 * 48000 + 240, db: 9 }],
    });
    await expect(measure(applied.version)).resolves.toMatchObject({
      report: { peakCount: 1, peakActive: true },
    });
    await expect(peaks(applied.version, [0])).rejects.toThrow('peaks-unavailable');
    await expect(peaks(version)).rejects.toThrow('stale');
    const audio = await agent.execute({ type: 'tracks.read', path: ['audio'] });
    expect(audio).not.toHaveProperty('value.peakReduction');
    await expect(
      agent.execute({
        type: 'edit.batch',
        version: applied.version,
        requestId: crypto.randomUUID(),
        operations: [
          {
            type: 'track.patch',
            changes: [{ action: 'remove', path: ['audio', 'peakReduction'] }],
          },
        ],
      })
    ).rejects.toThrow('protected-peaks');
    const removed = await peaks(applied.version);
    expect(current()).toBeUndefined();
    await agent.execute({
      type: 'history.undo',
      requestId: crypto.randomUUID(),
      version: removed.version,
    });
    expect(current()?.count).toBe(1);
  } finally {
    agent.close();
    await session.dispose();
  }
});

it('finds adjacent variable-rate frames, stops at both ends and closes the metadata reader', async () => {
  const context = previewContext();
  const { session } = context.resource;
  const agent = createGalleryAgentSession(
    session,
    () => true,
    () => context
  );
  try {
    const { version } = await agent.execute({ type: 'project.inspect' });
    await agent.execute({
      type: 'review.attach',
      client: 'codex',
      version,
      requestId: crypto.randomUUID(),
    });
    const step = (time: number, direction: number) =>
      agent.execute({ type: 'frames.step', version, time, direction });
    const first = await step(0, -1);
    expect(editingTools.find((t) => t.name === 'frames.step')!.output.parse(first)).toEqual({
      version,
      time: 0,
    });
    await expect(step(40, 1)).resolves.toEqual({ version, time: 40 });
    await expect(step(40.001, -1)).rejects.toThrow('invalid-range');
    await expect(step(1, 0)).rejects.toThrow('invalid-request');
    expect(io.open).not.toHaveBeenCalled();
    io.open.mockResolvedValue(async (_time: number, direction: number) =>
      direction > 0 ? 1.113 : 0.946
    );
    await expect(step(1, 1)).resolves.toEqual({ version, time: 1.113 });
    await expect(step(1, -1)).resolves.toEqual({ version, time: 0.946 });
    io.open.mockRejectedValueOnce(Error('private.webm'));
    await expect(step(1, 1)).rejects.toThrow('frame-unavailable');
    expect(io.open).toHaveBeenCalledTimes(3);
    for (const [file, signal] of io.open.mock.calls) {
      expect(file).toBe(context.resource.file);
      expect(signal.aborted).toBe(true);
    }
    const pending = Promise.withResolvers<number>();
    io.open.mockResolvedValueOnce(() => pending.promise);
    const late = step(1, 1);
    const readerSignal = io.open.mock.calls.at(-1)![1];
    expect(readerSignal.aborted).toBe(false);
    agent.close();
    expect(readerSignal.aborted).toBe(true);
    pending.resolve(1.113);
    await expect(late).rejects.toMatchObject({ name: 'AbortError' });
  } finally {
    agent.close();
    await session.dispose();
  }
});

it('steps overlapping clips on the output grid and reads the sole visible source through its lease', async () => {
  const session = createVideoReviewSession({ workspace: sequenceBackupWorkspace(1), draft: null });
  const context = previewContext(session);
  const { sources } = session.getSnapshot().document.sequence!;
  context.resource.sequenceSource = sources.find((s) => s.id === 'A')!;
  const source = sources.find((s) => s.id === 'B')!;
  const file = new File([new Uint8Array(source.size)], 'second.webm');
  const read = vi.fn(async () => ({
    source,
    file,
    url: 'blob:second',
    history: vi.fn(),
    index: vi.fn(),
  }));
  const release = vi.fn();
  const agent = createGalleryAgentSession(
    session,
    () => true,
    () => context
  );
  try {
    const { version } = await agent.execute({ type: 'project.inspect' });
    const step = (time: number) =>
      agent.execute({ type: 'frames.step', version, time, direction: 1 });
    await expect(step(3)).rejects.toThrow('source-unavailable');
    context.resource.sequenceMedia = {
      bind: () => ({ generation: 1, read, release }),
      prepareInsert: vi.fn(),
      dispose: vi.fn(),
    };
    await expect(step(1)).resolves.toEqual({ version, time: 25 / 24 });
    expect(io.open).not.toHaveBeenCalled();
    io.open.mockResolvedValueOnce(async () => 3.125);
    await expect(step(3)).resolves.toEqual({ version, time: 3.125 });
    expect(read).toHaveBeenCalledWith('B', expect.any(AbortSignal));
    expect(io.open).toHaveBeenCalledWith(file, expect.any(AbortSignal));
    expect(release).toHaveBeenCalledTimes(2);
  } finally {
    agent.close();
    await session.dispose();
  }
});

it('bounds preview work, rejects stale bytes and releases cancelled or expired snapshots', async () => {
  const { session } = createTextTakeBatchFixture();
  const context = {
    resource: { session },
    exporter: { index: { duration: 40 } },
  } as unknown as OutputContext;
  const output = createAgentOutput(() => context);
  const start = (end = 3) =>
    output.preview.start({
      type: 'preview.range',
      mode: 'video',
      start: 0,
      end,
      version: 'v',
      requestId: crypto.randomUUID(),
    });
  expect(() => start(11)).toThrow('invalid-range');
  expect(() => start(0)).toThrow('invalid-range');
  expect(io.encode).not.toHaveBeenCalled();
  const release = vi.fn();
  const file = new Blob(['video']);
  const deferred = Promise.withResolvers<{ file: Blob; release: () => void }>();
  io.encode.mockReturnValueOnce(deferred.promise);
  const first = start();
  expect(() => start()).toThrow('busy');
  expect(io.encode).toHaveBeenCalledWith(
    expect.objectContaining({
      destination: 'preview',
      selection: { kind: 'range', start: 0, end: 3, result: { start: 0, end: 3 } },
    })
  );
  output.status(first.jobId, true);
  deferred.resolve({ file, release });
  await vi.waitFor(() => expect(output.busy()).toBe(false));
  expect(output.status(first.jobId, false).state).toBe('cancelled');
  expect(release).toHaveBeenCalledTimes(1);
  io.encode.mockResolvedValue({ file, release });
  io.probe.mockResolvedValue({ duration: 3, audio: false, samples: [0, 1.5, 2.96] });
  async function ready() {
    const job = start();
    await vi.waitFor(() => expect(output.busy()).toBe(false));
    const status = output.preview.status(job.jobId, false)!;
    expect(status.preview).toMatchObject({ bytes: 5, mix: 'absent' });
    expect(status).not.toHaveProperty('file');
    return status.preview!;
  }
  try {
    const preview = await ready();
    await expect(output.preview.read(preview.uri, () => {})).resolves.toMatchObject({
      blob: btoa('video'),
    });
    await expect(output.preview.read('sniptale://preview/other', () => {})).rejects.toThrow(
      'unknown-resource'
    );
    let reads = 0;
    await expect(
      output.preview.read(preview.uri, () => {
        if (++reads === 2) output.preview.validate('new');
      })
    ).rejects.toThrow('unknown-resource');
    const next = await ready();
    vi.spyOn(Date, 'now').mockReturnValue(next.expiresAt);
    await expect(output.preview.read(next.uri, () => output.preview.validate('v'))).rejects.toThrow(
      'unknown-resource'
    );
    expect(release).toHaveBeenCalledTimes(3);
  } finally {
    output.close();
    vi.restoreAllMocks();
    await session.dispose();
  }
});

it('allows a manual change to invalidate a running preview before publication', async () => {
  const { session } = createTextTakeBatchFixture();
  session.getSnapshot().snapshot.workspace.advanced.ui.mode = 'advanced';
  const context = {
    resource: { session },
    exporter: {
      index: {
        duration: 40,
        outputCodecs: { mp4: ['avc'], webm: ['vp9'] },
        outputAudioCodecs: { mp4: 'opus', webm: 'opus' },
      },
    },
  } as unknown as OutputContext;
  const agent = createGalleryAgentSession(
    session,
    () => true,
    () => context
  );
  const gate = Promise.withResolvers<{ file: Blob; release: () => void }>();
  io.encode.mockReturnValueOnce(gate.promise);
  const release = vi.fn();
  try {
    const { version } = await agent.execute({ type: 'project.inspect' });
    const jobId = crypto.randomUUID();
    await agent.execute({
      type: 'preview.range',
      version,
      requestId: jobId,
      start: 0,
      end: 3,
      mode: 'video',
    });
    const { signal, renderSettings } = io.encode.mock.calls[0]![0];
    expect(renderSettings.format).toBe('webm');
    expect(agent.canEdit(true)).toBe(true);
    expect(agent.canEdit()).toBe(false);
    const enabled = session.getSnapshot().snapshot.workspace.advanced.ui.tracks.zoom;
    await session.setTrackControls([['zoom', !enabled]], () => true);
    expect(signal.aborted).toBe(true);
    gate.resolve({ file: new Blob(['late']), release });
    await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());
    const status = await agent.execute({ type: 'export.status', jobId });
    expect(status).toMatchObject({ state: 'failed', error: 'stale' });
    expect(status).not.toHaveProperty('preview');
  } finally {
    gate.resolve({ file: new Blob(), release });
    agent.close();
    await session.dispose();
  }
});

it('measures a requested mix on the result clock with a partial last window and no extra decode', async () => {
  const { session } = createTextTakeBatchFixture();
  const context = {
    resource: { session },
    exporter: { index: { duration: 40 } },
  } as unknown as OutputContext;
  const output = createAgentOutput(() => context);
  const version = crypto.randomUUID();
  const release = vi.fn();
  io.encode.mockResolvedValue({ file: new Blob(['video']), release });
  io.probe.mockResolvedValue({ duration: 0.6, audio: true, samples: [0] });
  const samples = new Float32Array(9600);
  samples.fill(-0.5, 4000, 8000);
  samples.fill(-1, 8000);
  const decode = vi.mocked(extractReviewSpeechWav);
  const preview = async (levels: boolean, mode: 'audio' | 'video' = 'audio', duration = 0.6) => {
    const job = output.preview.start({
      type: 'preview.range',
      start: 5,
      end: 5 + duration,
      mode,
      version,
      levels,
      requestId: crypto.randomUUID(),
    });
    await vi.waitFor(() => expect(output.busy()).toBe(false));
    const status = output.preview.status(job.jobId, false)!;
    return editingTools.find((tool) => tool.name === 'export.status')!.output.parse(status);
  };
  try {
    decode.mockResolvedValue(encodeReviewSpeechWav(samples));
    const summary = { peak: 1, rms: Math.sqrt(2600 / 9600) };
    expect((await preview(false)).preview?.mix).toEqual(summary);
    expect((await preview(true)).preview?.mix).toEqual({
      ...summary,
      levels: {
        step: 0.25,
        peakAt: 5.5,
        windows: [
          { peak: 0, rms: 0 },
          { peak: 0.5, rms: 0.5 },
          { peak: 1, rms: 1 },
        ],
      },
    });
    expect(decode).toHaveBeenCalledTimes(2);
    decode.mockResolvedValue(encodeReviewSpeechWav(new Float32Array(160000)));
    const quiet = (await preview(true, 'video', 10)).preview?.mix;
    expect(quiet).toMatchObject({ peak: 0, rms: 0, levels: { peakAt: null } });
    if (!quiet || typeof quiet === 'string') throw Error('Missing mix');
    expect(quiet.levels?.windows).toHaveLength(40);
    decode.mockRejectedValue(Error('decode'));
    expect((await preview(true, 'video')).preview?.mix).toBe('unavailable');
    expect(await preview(true)).toMatchObject({ state: 'failed', error: 'audio-decode' });
    expect(release).toHaveBeenCalledTimes(5);
  } finally {
    output.close();
    await session.dispose();
  }
});

it('previews the selected original audio within its own bounds while the active source is silent', async () => {
  const session = createVideoReviewSession({ workspace: sequenceBackupWorkspace(1), draft: null });
  const { snapshot, document } = session.getSnapshot();
  const sources = document.sequence!.sources;
  const active = sources.find((s) => s.id === 'B')!;
  const source = sources.find((s) => s.id === 'A')!;
  const file = new File([new Uint8Array(source.size)], 'private.webm', { type: source.mimeType });
  const index: NonNullable<OutputContext['exporter']['index']> = {
    duration: source.duration,
    boundaries: [0, 2],
    rotation: 0,
    container: 'webm',
    videoCodec: 'vp9',
    audioCodec: 'opus',
  };
  const media = createReviewSequenceMedia({
    signal: new AbortController().signal,
    initial: { source, file, index, url: 'blob:private' },
  });
  const context: OutputContext = {
    resource: {
      session,
      snapshot,
      source: active,
      sequenceSource: active,
      file: new File([new Uint8Array(active.size)], 'B.webm'),
      filename: 'B',
      telemetry: null,
      url: 'blob:B',
      sequenceMedia: media,
    },
    exporter: {
      checkingCodecs: false,
      renderSettings: { frameRate: 0 },
      index: { ...index, duration: active.duration, boundaries: [0, 4], audioCodec: null },
    },
  };
  const output = createAgentOutput(() => context);
  const start = (sourceId?: string, end = 2) =>
    output.preview.start({
      type: 'preview.range',
      start: 1,
      end,
      mode: 'audio',
      timeDomain: 'source',
      version: 'v',
      requestId: crypto.randomUUID(),
      ...(sourceId && { sourceId }),
    });
  const decode = vi.mocked(extractReviewSpeechWav);
  decode.mockResolvedValueOnce(encodeReviewSpeechWav(new Float32Array(16000).fill(0.5)));
  try {
    expect(() => start()).toThrow('source-unavailable');
    expect(() => start(source.assetId)).toThrow('missing-source');
    expect(() => start(source.id, 3)).toThrow('invalid-range');
    expect(decode).not.toHaveBeenCalled();
    const job = start(source.id);
    await vi.waitFor(() => expect(output.busy()).toBe(false));
    const status = output.status(job.jobId, false);
    expect(status).toMatchObject({
      state: 'ready',
      preview: { start: 1, end: 2, timeDomain: 'source', mix: { peak: 0.5 } },
    });
    expect(JSON.stringify(status)).not.toMatch(/private|original-local|recording:one/);
    expect(decode).toHaveBeenCalledWith(file, 1, 2, expect.any(AbortSignal));
    expect(io.encode).not.toHaveBeenCalled();
  } finally {
    output.close();
    await media.dispose();
    await session.dispose();
  }
});

it('reads only a requested original audio window through the last source sample', async () => {
  const { session } = createTextTakeBatchFixture();
  const file = new Blob(['original']);
  const index: { audioCodec: string | null } = { audioCodec: 'aac' };
  const context = { resource: { session, file }, exporter: { index } } as unknown as OutputContext;
  const output = createAgentOutput(() => context);
  const end = session.getSnapshot().snapshot.workspace.source.duration;
  const input = {
    type: 'preview.range' as const,
    start: end - 1,
    end,
    timeDomain: 'source' as const,
    mode: 'audio' as const,
    version: crypto.randomUUID(),
    requestId: crypto.randomUUID(),
  };
  const decode = vi.mocked(extractReviewSpeechWav);
  const wav = encodeReviewSpeechWav(new Float32Array(16000).fill(0.5));
  decode.mockResolvedValueOnce(wav);
  try {
    expect(() => output.preview.start({ ...input, end: end + 0.01 })).toThrow('invalid-range');
    expect(() => output.preview.start({ ...input, mode: 'video' })).toThrow('invalid-request');
    const job = output.preview.start(input);
    await vi.waitFor(() => expect(output.busy()).toBe(false));
    expect(output.status(job.jobId, false)).toMatchObject({
      state: 'ready',
      preview: { timeDomain: 'source', mimeType: 'audio/wav', bytes: wav.size, mix: { peak: 0.5 } },
    });
    expect(decode).toHaveBeenCalledWith(file, end - 1, end, expect.any(AbortSignal));
    expect(io.encode).not.toHaveBeenCalled();
    index.audioCodec = null;
    const missing = output.preview.start({ ...input, requestId: crypto.randomUUID() });
    await vi.waitFor(() => expect(output.busy()).toBe(false));
    expect(output.status(missing.jobId, false)).toMatchObject({
      state: 'failed',
      error: 'missing-audio',
    });
    expect(decode).toHaveBeenCalledTimes(1);
  } finally {
    output.close();
    await session.dispose();
  }
});

it('refuses original sound without a current session and revokes the resource on close', async () => {
  const { session } = createTextTakeBatchFixture();
  let available = false;
  const file = new Blob(['original']);
  const context = {
    resource: { session, file },
    exporter: { index: { audioCodec: 'aac' } },
  } as unknown as OutputContext;
  const agent = createGalleryAgentSession(
    session,
    () => available,
    () => context
  );
  const decode = vi.mocked(extractReviewSpeechWav);
  const { version } = await agent.execute({ type: 'project.inspect' });
  const input = {
    type: 'preview.range',
    start: 0,
    end: 1,
    mode: 'audio',
    timeDomain: 'source',
    version,
    requestId: crypto.randomUUID(),
  };
  try {
    await expect(agent.execute(input)).rejects.toThrow('busy');
    available = true;
    await expect(agent.execute({ ...input, version: crypto.randomUUID() })).rejects.toThrow(
      'stale'
    );
    await expect(agent.execute({ ...input, file: 'private.wav' })).rejects.toThrow(
      'invalid-request'
    );
    expect(decode).not.toHaveBeenCalled();
    decode.mockResolvedValue(encodeReviewSpeechWav(new Float32Array(16000)));
    await agent.execute(input);
    const status = async () =>
      editingTools
        .find((t) => t.name === 'export.status')!
        .output.parse(await agent.execute({ type: 'export.status', jobId: input.requestId }));
    await vi.waitFor(async () =>
      expect(await status()).toMatchObject({ state: 'ready', preview: { mix: { peak: 0 } } })
    );
    const { preview } = await status();
    agent.close();
    await expect(agent.preview(preview!.uri)).rejects.toThrow('closed');
  } finally {
    agent.close();
    await session.dispose();
  }
});
