import { originalSource, type ReviewOriginal } from './original-source';
import { ALL_FORMATS, Input, VideoSampleSink } from 'mediabunny';

/** Reads only original decoded frame timing. No preview pixels or encoded copy become project data. */
export async function readReviewFreezeFrame(
  file: ReviewOriginal<Blob>,
  time: number,
  duration: number,
  signal: AbortSignal,
  draw?: (sample: import('mediabunny').VideoSample) => void
) {
  signal.throwIfAborted();
  if (!Number.isFinite(time) || time < 0 || time > duration)
    throw new Error('Invalid freeze position.');
  const input = new Input({ source: originalSource(file), formats: ALL_FORMATS });
  const dispose = () => input.dispose();
  signal.addEventListener('abort', dispose, { once: true });
  try {
    const track = await input.getPrimaryVideoTrack();
    signal.throwIfAborted();
    if (!track || !(await track.canDecode())) throw new Error('Freeze source cannot be decoded.');
    const first = await track.getFirstTimestamp();
    signal.throwIfAborted();
    const sample = await new VideoSampleSink(track).getSample(Math.max(time, first));
    if (!sample) throw new Error('Freeze source frame is unavailable.');
    try {
      signal.throwIfAborted();
      if (
        !Number.isFinite(sample.timestamp) ||
        sample.timestamp < 0 ||
        sample.timestamp >= duration ||
        !Number.isFinite(sample.duration) ||
        sample.duration <= 0 ||
        (time !== 0 && sample.timestamp > time) ||
        sample.timestamp + sample.duration < time - 1e-6
      )
        throw new Error('Freeze source frame has no valid interval.');
      draw?.(sample);
      return { frameTime: sample.timestamp, frameDuration: sample.duration };
    } finally {
      sample.close();
    }
  } finally {
    signal.removeEventListener('abort', dispose);
    input.dispose();
  }
}

/** Inspect the encoded bytes before the temporary export file is released. */
export async function probeReviewVideo(file: ReviewOriginal<Blob>, signal: AbortSignal) {
  signal.throwIfAborted();
  const input = new Input({ source: originalSource(file), formats: ALL_FORMATS });
  const dispose = () => input.dispose();
  signal.addEventListener('abort', dispose, { once: true });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('missing-video');
    const duration = await input.computeDuration();
    const audio = Boolean(await input.getPrimaryAudioTrack());
    const sink = new VideoSampleSink(track);
    const first = await track.getFirstTimestamp();
    const end = await track.computeDuration();
    const samples: number[] = [];
    for (const fraction of [0, 0.5, 0.99]) {
      signal.throwIfAborted();
      const sample = await sink.getSample(first + (end - first) * fraction);
      if (!sample) throw new Error('missing-frame');
      samples.push(sample.timestamp);
      sample.close();
    }
    return { duration, audio, samples };
  } finally {
    signal.removeEventListener('abort', dispose);
    input.dispose();
  }
}
