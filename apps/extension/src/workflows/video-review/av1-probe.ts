import { MAX_CANVAS_EDGE, MAX_CANVAS_PIXELS } from '../../features/video/review/advanced/canvas';
import type { VideoQuality } from '@sniptale/runtime-contracts/video/types/types';
import {
  BlobSource,
  BufferTarget,
  Input,
  Output,
  VideoSample,
  VideoSampleSink,
  WEBM,
  WebMOutputFormat,
} from 'mediabunny';
import { createReviewVideoSampleSource } from './media-output';

interface Av1Profile {
  codec: string;
  width: number;
  height: number;
  fps: number;
  quality: VideoQuality;
  bitrate: number;
  variableOnly?: boolean;
}

async function roundTrip(profile: Av1Profile, signal: AbortSignal) {
  const { codec, width, height, fps, quality, bitrate } = profile;
  const output = new Output({ format: new WebMOutputFormat(), target: new BufferTarget() });
  const track = createReviewVideoSampleSource({
    codec: 'av1',
    fullCodecString: codec,
    frameRate: fps,
    bitrate,
    quality,
    ...(profile.variableOnly ? { variableOnly: true } : {}),
  });
  output.addVideoTrack(track);
  let input: Input | undefined;
  const stop = async () => {
    input?.dispose();
    if (output.state === 'started') await output.cancel();
  };
  const abort = () => void stop().catch(() => undefined);
  signal.addEventListener('abort', abort, { once: true });
  try {
    await output.start();
    signal.throwIfAborted();
    const pixels = new Uint8Array((width * height * 3) / 2);
    pixels.fill(128);
    for (let i = 0; i < 2; i++) {
      pixels.fill(i === 0 ? 32 : 184, 0, width * height);
      const frame = new VideoFrame(pixels, {
        codedWidth: width,
        codedHeight: height,
        format: 'I420',
        timestamp: Math.round((i * 1e6) / fps),
        duration: Math.round(((i + 1) * 1e6) / fps) - Math.round((i * 1e6) / fps),
      });
      try {
        const sample = new VideoSample(frame);
        try {
          await track.add(sample);
        } finally {
          sample.close();
        }
      } finally {
        frame.close();
      }
      signal.throwIfAborted();
    }
    await output.finalize();
    signal.throwIfAborted();
    const data = output.target.buffer;
    if (!data?.byteLength) return false;
    input = new Input({ source: new BlobSource(new Blob([data])), formats: [WEBM] });
    const video = await input.getPrimaryVideoTrack();
    if (!video || video.codec !== 'av1' || !(await video.canDecode())) return false;
    let count = 0;
    for await (const sample of new VideoSampleSink(video).samples()) {
      try {
        signal.throwIfAborted();
        if (
          sample.displayWidth !== width ||
          sample.displayHeight !== height ||
          !Number.isFinite(sample.timestamp) ||
          Math.abs(sample.timestamp - count / fps) > 0.00101
        )
          return false;
        count++;
      } finally {
        sample.close();
      }
    }
    return count === 2 && !signal.aborted;
  } finally {
    signal.removeEventListener('abort', abort);
    await stop();
  }
}

// One generated job per exact request. Never retain projects, encoded data or transient refusals.
class Av1ProbeCache {
  readonly #recent = new Map<string, Promise<boolean>>();
  #serial = Promise.resolve();

  run(key: string, profile: Av1Profile): Promise<boolean> {
    const existing = this.#recent.get(key);
    if (existing) return existing;
    if (this.#recent.size >= 8) this.#recent.delete(this.#recent.keys().next().value!);
    const signal = AbortSignal.timeout(8000);
    const job: Promise<boolean> = this.#serial
      .then(async () => {
        if (signal.aborted || this.#recent.get(key) !== job) return false;
        const timeout = new Promise<false>((resolve) => {
          signal.addEventListener('abort', () => resolve(false), { once: true });
        });
        return Promise.race([roundTrip(profile, signal), timeout]);
      })
      .catch(() => false);
    this.#recent.set(key, job);
    this.#serial = job.then((ok) => {
      if (!ok && this.#recent.get(key) === job) this.#recent.delete(key);
    });
    return job;
  }
}

const probes = new Av1ProbeCache();

export function probeReviewAv1(profile: Av1Profile): Promise<boolean> {
  const { width, height, fps, quality, bitrate, codec } = profile;
  if (
    typeof VideoFrame === 'undefined' ||
    typeof VideoDecoder === 'undefined' ||
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 2 ||
    height < 2 ||
    width % 2 !== 0 ||
    height % 2 !== 0 ||
    width > MAX_CANVAS_EDGE ||
    height > MAX_CANVAS_EDGE ||
    width * height > MAX_CANVAS_PIXELS ||
    !(fps >= 1 && fps <= 120)
  )
    return Promise.resolve(false);
  const key = JSON.stringify([codec, width, height, fps, bitrate, quality, !!profile.variableOnly]);
  return probes.run(key, profile);
}
