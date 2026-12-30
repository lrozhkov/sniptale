import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, it, vi } from 'vitest';
import { verifyServerDelivery } from './server-delivery';

it('does not confirm a changed WebM, a missing audio track or an unapproved frame rate', async () => {
  const blob = new Blob(['not a media file']);
  const receipt = {
    video: 'vp9',
    container: 'webm',
    audio: 'opus',
    audioReencoded: true,
    videoReencoded: true,
    bytes: blob.size,
    width: 160,
    height: 90,
    durationUs: 12000000,
    sha256: createHash('sha256').update('not a media file').digest('hex'),
  } as const;
  const { signal } = new AbortController();
  await expect(verifyServerDelivery(blob, receipt, 24, signal)).rejects.toThrow(
    'Invalid server delivery'
  );
  await expect(
    verifyServerDelivery(blob, { ...receipt, audio: 'none' }, 10, signal)
  ).rejects.toThrow('Invalid server delivery');
  await expect(
    verifyServerDelivery(blob, { ...receipt, sha256: '0'.repeat(64) }, 30, signal)
  ).rejects.toThrow('Invalid server delivery');
  await expect(verifyServerDelivery(blob, receipt, 10, signal)).rejects.toThrow();
});

const decoded = vi.hoisted(() => ({
  videoCount: 120,
  audioCount: 601,
  aac: false,
  videoOffset: 0,
  audioOffset: 0,
  closeVideo: vi.fn(),
  closeAudio: vi.fn(),
}));

vi.mock('./server-mp4', () => ({ verifyServerMp4Packets: vi.fn() }));

// Keep the real WebM parser and tracks. Supply only the WebCodecs samples missing in Node.
vi.mock('mediabunny', async (load) => ({
  ...(await load<typeof import('mediabunny')>()),
  VideoSampleSink: class {
    *samples() {
      for (let i = 0; i < decoded.videoCount; i++) {
        yield {
          timestamp: i / 10 + (i === 50 ? decoded.videoOffset : 0),
          displayWidth: 160,
          displayHeight: 90,
          close: decoded.closeVideo,
        };
      }
    }
  },
  AudioSampleSink: class {
    *samples() {
      for (let i = 0; i < decoded.audioCount; i++) {
        yield {
          timestamp:
            (decoded.aac ? ((i - 1) * 1024) / 48000 : i / 50) +
            (i === 300 ? decoded.audioOffset : 0),
          numberOfChannels: 1,
          numberOfFrames: decoded.aac ? 1024 : 960,
          sampleRate: 48_000,
          close: decoded.closeAudio,
        };
      }
    }
  },
}));

it('verifies complete VP9 and Opus output and rejects missing frames or shifted timestamps', async () => {
  const bytes = await readFile('tooling/test/e2e/fixtures/review-vp9-opus.webm');
  const file = new Blob([bytes], { type: 'video/webm' });
  const receipt = {
    video: 'vp9',
    container: 'webm',
    audio: 'opus',
    audioReencoded: true,
    videoReencoded: true,
    bytes: file.size,
    width: 160,
    height: 90,
    durationUs: 12_000_000,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  } as const;
  const verify = () => verifyServerDelivery(file, receipt, 10, new AbortController().signal);
  await verify();
  expect(decoded.closeVideo).toHaveBeenCalledTimes(120);
  expect(decoded.closeAudio).toHaveBeenCalledTimes(601);
  decoded.videoCount = 119;
  await expect(verify()).rejects.toThrow('Invalid server delivery');
  decoded.videoCount = 120;
  decoded.videoOffset = 0.02;
  await expect(verify()).rejects.toThrow('Invalid server delivery');
  decoded.videoOffset = 0;
  decoded.audioOffset = 0.02;
  await expect(verify()).rejects.toThrow('Invalid server delivery');
  decoded.audioOffset = 0;
  decoded.audioCount = 598;
  await expect(verify()).rejects.toThrow('Invalid server delivery');
});

it('requires the MP4 source and exact AAC priming, frame count and audio timing before publication', async () => {
  const data = await readFile('tooling/test/e2e/fixtures/review-avc-aac.mp4');
  const file = new Blob([data], { type: 'video/mp4' });
  const receipt = {
    container: 'mp4',
    video: 'avc',
    audio: 'aac',
    audioReencoded: false,
    videoReencoded: true,
    width: 160,
    height: 90,
    durationUs: 12000000,
    bytes: data.length,
    sha256: createHash('sha256').update(data).digest('hex'),
  } as const;
  const signal = new AbortController().signal;
  const check = () => verifyServerDelivery(file, receipt, 10, signal, file);
  Object.assign(decoded, {
    aac: true,
    audioCount: 564,
    audioOffset: 0,
    videoCount: 120,
    videoOffset: 0,
  });
  try {
    await check();
    await expect(verifyServerDelivery(file, receipt, 10, signal)).rejects.toThrow();
    await expect(verifyServerDelivery(file, receipt, 30, signal, file)).rejects.toThrow();
    await expect(
      verifyServerDelivery(file, { ...receipt, audioReencoded: true }, 10, signal, file)
    ).rejects.toThrow();
    decoded.audioCount = 563;
    await expect(check()).rejects.toThrow();
    decoded.audioCount++;
    decoded.audioOffset = 0.001;
    await expect(check()).rejects.toThrow();
    decoded.audioOffset = 0;
    decoded.videoOffset = 0.1;
    await expect(check()).rejects.toThrow();
  } finally {
    Object.assign(decoded, { aac: false, audioCount: 601, audioOffset: 0, videoOffset: 0 });
  }
});

it('refuses to publish a legacy MP4 with a size plan or a changed size before the first decode', async () => {
  const data = await readFile('tooling/test/e2e/fixtures/review-avc-aac.mp4');
  const file = new Blob([data], { type: 'video/mp4' });
  const plan = {
    profileId: 'webcodecs-avc-aac',
    width: 1920,
    height: 1080,
    durationUs: 30000000,
    fps: { numerator: 30, denominator: 1 },
    videoMode: 'render',
    audioMode: 'copy',
    preset: 'size',
    presetVersion: 1,
    targetBytes: 8874171,
  } as const;
  const receipt = {
    width: 1920,
    height: 1080,
    durationUs: 30000000,
    bytes: data.length,
    video: 'avc',
    audio: 'aac',
    container: 'mp4',
    audioReencoded: false,
    videoReencoded: true,
    sha256: createHash('sha256').update(data).digest('hex'),
  } as const;
  const { signal } = new AbortController();
  for (const delta of [{ durationUs: 12000000 }, { width: 160 }, { audioReencoded: true }, {}])
    await expect(
      verifyServerDelivery(file, { ...receipt, ...delta }, 30, signal, file, plan)
    ).rejects.toThrow();
  await expect(verifyServerDelivery(file, receipt, 10, signal, file, plan)).rejects.toThrow();
  await expect(verifyServerDelivery(file, receipt, 30, signal, file)).rejects.toThrow();
});
