import { editingTools } from '@sniptale/runtime-contracts/video/editing';
import {
  encodeReviewSpeechWav,
  extractReviewSpeechWav,
} from '../../workflows/video-review/speech-audio';
import { createTextTakeBatchFixture } from '../../workflows/video-review/text-take-batch.test-support';
import { createGalleryAgentSession } from './agent-session';
import { createAgentOutput, type OutputContext } from './agent-output';
import { afterEach, expect, it, vi } from 'vitest';

const io = vi.hoisted(() => ({ probe: vi.fn(), encode: vi.fn() }));
vi.mock('../../workflows/video-review/freeze-frame', () => ({ probeReviewVideo: io.probe }));
vi.mock('../../workflows/video-review/export-lifecycle', () => ({
  exportReviewedVideo: io.encode,
}));
vi.mock(import('../../workflows/video-review/speech-audio'), async (load) => ({
  ...(await load()),
  extractReviewSpeechWav: vi.fn(),
}));
afterEach(() => vi.resetAllMocks());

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
