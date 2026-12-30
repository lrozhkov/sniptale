import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { InputAudioTrack, InputVideoTrack, VideoSample } from 'mediabunny';
import { afterEach, expect, it, vi } from 'vitest';
import {
  isolatedPreparationSchema,
  isolatedRenderProfile as profile,
  type IsolatedRenderExchange,
} from '@sniptale/runtime-contracts/video/render-jobs';
import { probeReviewVideo } from '../../workflows/video-review/freeze-frame';
import { writeReviewFrames } from '../../workflows/video-review/render-export';
import * as admission from '../../workflows/video-review/desktop-source';
import * as mp4 from '../../workflows/video-review/server-mp4';
import { renderServerJob } from './server-render';

vi.mock('../../workflows/video-review/freeze-frame', () => ({ probeReviewVideo: vi.fn() }));
vi.mock('../../workflows/video-review/render-export', () => ({ writeReviewFrames: vi.fn() }));

const root = 'packages/runtime-contracts/src/video/render-jobs/fixtures/';
const expected = {
  videoPackets: 360,
  audioPackets: 601,
  resultDuration: 12.02,
  videoReencoded: true,
  audioReencoded: true,
  outputAudioCodec: 'opus',
  audioRanges: [],
} as const;

const verified = { duration: 12.02, audio: true, samples: [0, 6, 11.86] };
function host(avc?: Uint8Array) {
  vi.mocked(probeReviewVideo).mockResolvedValue(verified);
  const { request } = JSON.parse(readFileSync(root + 'prepare.json', 'utf8'));
  request.plan.profileId = profile.id;
  const job = isolatedPreparationSchema.parse(request);
  const bytes = {
    recipe: new Uint8Array(readFileSync(root + 'recipe.json')),
    source: new Uint8Array(readFileSync('tooling/test/e2e/fixtures/review-avc-aac.mp4')),
  };
  vi.stubGlobal('location', { href: 'https://sniptale-render.invalid/index.html' });
  vi.stubGlobal('self', globalThis);
  vi.stubGlobal('top', globalThis);
  vi.spyOn(InputVideoTrack.prototype, 'canDecode').mockResolvedValue(true);
  const messages: IsolatedRenderExchange[] = [];
  const lifetime = new AbortController();
  const exchange = vi.fn(async (message: IsolatedRenderExchange): Promise<unknown> => {
    messages.push(message);
    if (message.op === 'open') return job;
    if (message.op === 'read')
      return bytes[message.role].slice(message.offset, message.offset + profile.maxBlock);
    if (message.op === 'frame' && avc)
      return message.index === 119 ? avc.length : message.index + 1;
    if (message.op === 'avc' && avc)
      return avc.slice(message.offset, message.offset + profile.maxBlock);
    if (message.op === 'progress') return message.frames;
    if (message.op === 'write') return message.offset + message.data.length;
    return null;
  });
  const run = () => renderServerJob(lifetime.signal, exchange);
  return { job, bytes, messages, lifetime, exchange, run };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.mocked(writeReviewFrames).mockReset();
});

it('passes the verified recipe and audio to the shared compositor and sends only the final seekable file', async () => {
  const { messages, run } = host();
  const result = new Uint8Array(profile.maxBlock + 3).fill(17);
  result.set([2, 4], 0);
  vi.mocked(writeReviewFrames).mockImplementationOnce(async (input) => {
    expect(input.advanced.background).toEqual({
      enabled: true,
      type: 'solid',
      color: '#203040',
      layout: { padding: 8, cornerRadius: 4 },
    });
    expect(input.montage).toBeUndefined();
    expect(input.index.audioCodec).toBe('aac');
    expect(input.renderSettings).toEqual({ format: 'webm', codec: 'vp9', frameRate: 30 });
    await expect(input.readProjectAsset('another')).rejects.toThrow();
    await input.writer.writeAt(0, new Blob([new Uint8Array(result.length).fill(17)]));
    await input.writer.writeAt(0, new Blob([result.slice(0, 2)]));
    return { ...expected, audioRanges: [] };
  });
  await run();
  expect(messages.map((m) => m.op)).toEqual([
    'open',
    'read',
    'read',
    'read',
    'write',
    'write',
    'complete',
  ]);
  const writes = messages.filter((message) => message.op === 'write');
  expect(writes.map((m) => m.offset)).toEqual([0, profile.maxBlock]);
  expect(Buffer.concat(writes.map((m) => m.data))).toEqual(Buffer.from(result));
  expect(messages.at(-1)).toMatchObject({
    verification: verified,
    receipt: {
      bytes: result.length,
      video: 'vp9',
      audio: 'opus',
      sha256: createHash('sha256').update(result).digest('hex'),
    },
  });
});

it('does not use the binding in a nested or substituted page', async () => {
  const { messages, run } = host();
  vi.stubGlobal('top', {});
  await expect(run()).rejects.toThrow();
  vi.stubGlobal('top', globalThis);
  vi.stubGlobal('location', { href: 'https://sniptale-render.invalid/other' });
  await expect(run()).rejects.toThrow();
  expect(messages).toEqual([]);
});

it('refuses another profile before reading bytes and stops at the first incorrect digest', async () => {
  const other = host();
  other.job.plan.profileId = 'avc-mf';
  await other.run();
  expect(other.messages.map((m) => m.op)).toEqual(['open', 'failed']);
  const bad = host();
  bad.bytes.recipe[30] = 0;
  await bad.run();
  expect(bad.messages.map((m) => m.op)).toEqual(['open', 'read', 'failed']);
  expect(writeReviewFrames).not.toHaveBeenCalled();
});

it('does not transfer a muted result or leak a rendering failure', async () => {
  const muted = host();
  vi.mocked(writeReviewFrames).mockImplementationOnce(async ({ writer }) => {
    await writer.writeAt(0, new Blob(['partial']));
    return { ...expected, audioPackets: 0, audioRanges: [] };
  });
  await muted.run();
  expect(muted.messages.slice(4)).toEqual([{ op: 'failed' }]);
  const denied = host();
  vi.mocked(writeReviewFrames).mockRejectedValueOnce(new Error('private'));
  await denied.run();
  expect(denied.messages.slice(4)).toEqual([{ op: 'failed' }]);
});

it('stops after a failed acknowledgement or cancellation before completion', async () => {
  async function attempt(abort: boolean) {
    const { run, lifetime, exchange, messages } = host();
    vi.mocked(writeReviewFrames).mockImplementationOnce(async ({ writer }) => {
      await writer.writeAt(0, new Blob(['output']));
      exchange.mockImplementationOnce(async (message) => {
        messages.push(message);
        if (abort) lifetime.abort();
        return abort ? 6 : 1;
      });
      return { ...expected, audioRanges: [] };
    });
    if (abort) await expect(run()).rejects.toThrow();
    else await run();
    return messages.slice(4).map((m) => m.op);
  }
  expect(await attempt(false)).toEqual(['write', 'failed']);
  expect(await attempt(true)).toEqual(['write']);
});

it('keeps the original rate and rejects missing audio after a complete mux', async () => {
  for (const audio of [true, false]) {
    const { messages, job, run } = host();
    job.plan.fps.numerator = 10;
    vi.mocked(probeReviewVideo).mockResolvedValueOnce({ ...verified, audio });
    vi.mocked(writeReviewFrames).mockImplementationOnce(async (input) => {
      expect(input.renderSettings?.frameRate).toBe(0);
      await input.writer.writeAt(0, new Blob(['verified']));
      return { ...expected, videoPackets: 120, audioRanges: [] };
    });
    await run();
    expect(messages.at(-1)?.op).toBe(audio ? 'complete' : 'failed');
    if (!audio) expect(messages.some((m) => m.op === 'write')).toBe(false);
  }
});

it('keeps MP4 admission closed when the audio decoder or the frame sequence is missing', async () => {
  const { run, job, messages } = host();
  Object.assign(job.plan, {
    profileId: 'ffmpeg-avc-aac',
    audioMode: 'copy',
    fps: { numerator: 10, denominator: 1 },
  });
  const decode = vi.spyOn(InputAudioTrack.prototype, 'canDecode').mockResolvedValue(false);
  const calls = vi.mocked(writeReviewFrames);
  calls.mockClear();
  await run();
  expect(calls).not.toHaveBeenCalled();
  expect(messages.at(-1)).toEqual({ op: 'failed' });
  decode.mockResolvedValue(true);
  calls.mockResolvedValueOnce({ ...expected, videoPackets: 120, audioRanges: [] });
  await run();
  expect(calls).toHaveBeenCalledOnce();
  expect(calls.mock.calls.at(-1)?.[0].frameProbe?.windows).toEqual([{ start: 0, end: 12 }]);
  expect(messages.at(-1)).toEqual({ op: 'failed' });
  expect(messages.some((m) => m.op === 'write')).toBe(false);
});

it('streams ordered RGBA frames and reads the returned AVC in bounded blocks', async () => {
  const avc = new Uint8Array(2 * profile.maxBlock + 19).fill(5);
  avc.set([26, 47], profile.maxBlock);
  const { run, job, messages } = host(avc);
  Object.assign(job.plan, {
    profileId: 'ffmpeg-avc-aac',
    audioMode: 'copy',
    fps: { numerator: 10, denominator: 1 },
  });
  vi.spyOn(InputAudioTrack.prototype, 'canDecode').mockResolvedValue(true);
  vi.mocked(probeReviewVideo).mockResolvedValueOnce({ ...verified, duration: 12 });
  const result = new Uint8Array([0, 0, 0, 16]);
  const mux = vi.spyOn(mp4, 'packageServerMp4').mockResolvedValueOnce(result);
  vi.mocked(writeReviewFrames).mockImplementationOnce(async (input) => {
    const probe = input.frameProbe!;
    for (let index = 0; index < 120; index++) {
      const data = new Uint8Array(57600).fill(255);
      data[0] = index;
      const frame = new VideoSample(data, {
        format: 'RGBA',
        codedWidth: 160,
        codedHeight: 90,
        timestamp: index / 10,
        duration: 0.1,
      });
      try {
        await probe.add(frame);
      } finally {
        frame.close();
      }
    }
    return { ...expected, videoPackets: 120, audioRanges: [] };
  });
  await run();
  const frames = messages.filter((message) => message.op === 'frame');
  expect(frames).toHaveLength(120);
  for (const [index, frame] of frames.entries()) {
    expect(frame.index).toBe(index);
    expect(frame.data.byteLength).toBe(57600);
    expect(frame.data[0]).toBe(index);
    expect(frame.data[3]).toBe(255);
  }
  expect(messages.filter((message) => message.op === 'avc').map((block) => block.offset)).toEqual([
    0,
    profile.maxBlock,
    profile.maxBlock * 2,
  ]);
  expect(mux).toHaveBeenCalledOnce();
  expect(Buffer.from(mux.mock.calls[0]![1]).equals(avc)).toBe(true);
  expect(messages.at(-2)).toEqual({ op: 'write', offset: 0, data: result });
  expect(messages.at(-1)).toMatchObject({
    op: 'complete',
    receipt: { container: 'mp4', video: 'avc', audio: 'aac', audioReencoded: false },
  });
});

const sizedPlan = {
  profileId: 'webcodecs-avc-aac',
  targetBytes: 8874171,
  preset: 'size',
  audioMode: 'copy',
  videoMode: 'render',
  fps: { numerator: 30, denominator: 1 },
  presetVersion: 1,
  width: 1920,
  height: 1080,
  durationUs: 30000000,
} as const;

it('requires a real synthetic key packet with decoder metadata and releases the encoder without media', async () => {
  const { exchange, messages, run } = host();
  const configure = vi.fn();
  const close = vi.fn();
  const dispose = vi.fn();
  const fillRect = vi.fn();
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      getContext() {
        return { fillRect };
      }
    }
  );
  vi.stubGlobal(
    'VideoFrame',
    class {
      close = dispose;
    }
  );
  let valid = true;
  vi.stubGlobal(
    'VideoEncoder',
    class {
      static async isConfigSupported(config: VideoEncoderConfig) {
        return { supported: true, config };
      }
      constructor(readonly options: VideoEncoderInit) {}
      configure = configure;
      encode() {
        this.options.output(
          { type: 'key', byteLength: 4 } as EncodedVideoChunk,
          valid
            ? {
                decoderConfig: {
                  codec: 'avc1.640c28',
                  codedWidth: 1920,
                  codedHeight: 1080,
                  description: new ArrayBuffer(16),
                },
              }
            : {}
        );
      }
      async flush() {}
      close = close;
    }
  );
  const opening = { op: 'probe-size', plan: sizedPlan, bitrate: 2190973 };
  exchange.mockResolvedValueOnce(opening);
  await run();
  expect(configure).toHaveBeenCalledWith(
    expect.objectContaining({
      width: 1920,
      height: 1080,
      framerate: 30,
      bitrate: 2190973,
      bitrateMode: 'variable',
    })
  );
  expect(messages).toEqual([{ op: 'checked-size' }]);
  valid = false;
  exchange.mockResolvedValueOnce(opening);
  await run();
  expect(messages.at(-1)).toEqual({ op: 'failed' });
  expect(close).toHaveBeenCalledTimes(2);
  expect(dispose).toHaveBeenCalledTimes(2);
  expect(writeReviewFrames).not.toHaveBeenCalled();
});

it('binds the private size job to its probe and packages original AAC without sending raw frames', async () => {
  const { job, bytes, exchange, messages, run } = host();
  const recipe = JSON.parse(new TextDecoder().decode(bytes.recipe));
  Object.assign(recipe.source, { width: 1920, height: 1080, durationUs: 30000000 });
  recipe.range.endUs = 30000000;
  recipe.review.background.layout = { padding: 0, cornerRadius: 0 };
  recipe.review.position = {
    layout: { kind: 'window' },
    placement: { x: 0.05, y: 0.05, width: 0.9, height: 0.9 },
  };
  bytes.recipe = new TextEncoder().encode(JSON.stringify(recipe));
  const prepare = {
    ...job,
    plan: sizedPlan,
    snapshot: {
      ...job.snapshot,
      features: ['background', 'window'],
      recipe: {
        bytes: bytes.recipe.byteLength,
        sha256: createHash('sha256').update(bytes.recipe).digest('hex'),
      },
    },
  };
  vi.spyOn(admission, 'inspectSizeSource').mockResolvedValue(undefined);
  vi.spyOn(mp4, 'inspectManagedAudio').mockResolvedValue(54001);
  const staged = new Uint8Array([5, 4, 3]);
  const result = new Uint8Array([0, 2, 4, 6]);
  const pack = vi.spyOn(mp4, 'packageServerMp4').mockResolvedValue(result);
  const accepted = { duration: 30, audio: true, samples: [0, 15, 29.7] };
  vi.mocked(probeReviewVideo).mockResolvedValue(accepted);
  const request = { prepare, bitrate: 2190973 };
  exchange.mockResolvedValueOnce({ ...request, bitrate: 4 });
  await run();
  expect(messages.at(-1)?.op).toBe('failed');
  expect(writeReviewFrames).not.toHaveBeenCalled();
  messages.length = 0;
  vi.mocked(writeReviewFrames).mockImplementation(async (input) => {
    expect(input.advanced.background).toEqual(recipe.review.background);
    const montage = input.montage!;
    expect(montage.sequence.tracks[0]?.position).toEqual(recipe.review.position);
    expect(montage.projection.frameAt(0).layers[0]?.placement).toMatchObject(
      recipe.review.position.placement
    );
    expect(montage.isolatedSource?.file).toBe(input.file);
    const media = await montage.media.read('video', input.signal);
    expect(media.file).toBe(input.file);
    expect(media.url).toBe(montage.isolatedSource!.key);
    expect(await media.index(input.signal)).toBe(input.index);
    expect(await media.history(input.signal)).toEqual({ telemetry: null, historyProject: null });
    await expect(montage.media.read('other', input.signal)).rejects.toThrow(
      'Invalid isolated render'
    );
    await expect(montage.media.read('video', AbortSignal.abort())).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(input.renderSettings).toMatchObject({
      codec: 'avc',
      format: 'mp4',
      videoBitrate: 2190973,
      frameRate: 0,
    });
    expect(input.frameProbe).toBeUndefined();
    input.onProgress!(0.1);
    input.onProgress!(0.2);
    await input.writer.writeAt(0, new Blob([staged]));
    return {
      ...expected,
      videoPackets: 900,
      audioReencoded: false,
      outputAudioCodec: 'aac',
      resultDuration: 30,
      audioRanges: [],
    };
  });
  exchange.mockResolvedValueOnce(request);
  await run();
  expect(messages.filter((m) => m.op === 'progress')).toEqual([{ op: 'progress', frames: 90 }]);
  expect(pack).toHaveBeenCalledWith(expect.anything(), staged, expect.any(Function), sizedPlan);
  expect(messages.filter((m) => m.op !== 'read' && m.op !== 'progress')).toEqual([
    { op: 'write', offset: 0, data: result },
    {
      op: 'complete-size',
      verification: accepted,
      receipt: expect.objectContaining({
        container: 'mp4',
        video: 'avc',
        audio: 'aac',
        videoReencoded: true,
        audioReencoded: false,
        bytes: 4,
        durationUs: 30000000,
      }),
    },
  ]);
  messages.length = 0;
  vi.mocked(probeReviewVideo).mockResolvedValue(verified);
  exchange.mockResolvedValueOnce(request);
  await run();
  expect(messages.at(-1)?.op).toBe('failed');
  expect(messages.some((m) => m.op === 'write')).toBe(false);
});
