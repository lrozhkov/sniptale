export interface VideoExportSampleWindow {
  start: number;
  end: number;
}

interface VideoExportSampleFrame {
  readonly displayWidth: number;
  readonly displayHeight: number;
  readonly timestamp: number;
}

interface VideoExportSampleFrameSelection {
  index: number;
  time: number;
  window: VideoExportSampleWindow;
}

const SAMPLE_WINDOW_START_TOLERANCE_SECONDS = 1e-6;

export function findVideoExportSampleWindowIndex(
  windows: readonly VideoExportSampleWindow[],
  timeSeconds: number
): number {
  return windows.findIndex(
    (window) =>
      timeSeconds >= window.start - SAMPLE_WINDOW_START_TOLERANCE_SECONDS &&
      timeSeconds < window.end
  );
}

export function selectVideoExportSampleFrame(
  frame: VideoExportSampleFrame,
  dimensions: { readonly width: number; readonly height: number },
  windows: readonly VideoExportSampleWindow[]
): VideoExportSampleFrameSelection {
  if (frame.displayWidth !== dimensions.width || frame.displayHeight !== dimensions.height)
    throw new Error('Sample dimensions changed');
  const time = frame.timestamp / 1e6;
  const index = findVideoExportSampleWindowIndex(windows, time);
  if (index < 0) throw new Error('Sample outside export window');
  return { index, time, window: windows[index]! };
}

export interface VideoExportSizeEstimate {
  bytes: number;
  lowerBytes: number;
  upperBytes: number;
  sampledSeconds: number;
}

/** Interior strata avoid overweighting opening/closing effects; at most 135 frame intervals are sampled. */
export function videoExportSampleWindows(
  duration: number,
  fps = 30,
  { count, framesPerWindow }: { count: number; framesPerWindow: number } = {
    count: 9,
    framesPerWindow: 15,
  }
): VideoExportSampleWindow[] {
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(fps) || fps <= 0)
    throw new Error('Invalid export duration or frame rate');
  const length = Math.min(0.75, framesPerWindow / fps);
  if (duration <= length * count) return [{ start: 0, end: duration }];
  return Array.from({ length: count }, (_, index) => {
    const start = (duration * (index + 0.5)) / count - length / 2;
    return { start, end: start + length };
  });
}

/** Normalize extra probe keyframes to the export cadence; otherwise short windows overestimate size. */
export function normalizeVideoExportSample(
  sample: {
    bytes: number;
    keyBytes: number;
    frames: number;
    keyFrames: number;
    seconds: number;
    /** Only probe-imposed keyframes are normalized; keep additional encoder-selected keyframes. */
    forcedKeyFrames?: number;
  },
  fps: number,
  duration: number,
  keyframeRate = Math.ceil(duration / 2) / duration
) {
  const extraKeyRate =
    sample.forcedKeyFrames === undefined
      ? 0
      : Math.max(0, sample.keyFrames - sample.forcedKeyFrames) / sample.seconds;
  const keyRate = Math.min(fps, keyframeRate + extraKeyRate);
  const keyBytes = sample.keyFrames
    ? sample.keyBytes / sample.keyFrames
    : sample.bytes / Math.max(1, sample.frames);
  const deltaFrames = sample.frames - sample.keyFrames;
  const deltaBytes = deltaFrames ? (sample.bytes - sample.keyBytes) / deltaFrames : keyBytes;
  return {
    seconds: sample.seconds,
    bytes: (keyBytes * keyRate + deltaBytes * (fps - keyRate)) * sample.seconds,
  };
}

const muxRatio = 1.02;
const muxHeaderBytes = 4096;

/** Inverse of the container allowance below. A VBR target cannot guarantee a byte ceiling. */
export function videoBitrateBudget(targetBytes: number, duration: number, audioBitrate: number) {
  if (
    !Number.isSafeInteger(targetBytes) ||
    targetBytes <= muxHeaderBytes ||
    !Number.isFinite(duration) ||
    duration <= 0 ||
    !Number.isFinite(audioBitrate) ||
    audioBitrate < 0
  )
    return null;
  const available = Math.floor(
    ((targetBytes - muxHeaderBytes) * 8) / muxRatio / duration - audioBitrate
  );
  return Number.isSafeInteger(available) && available > 0 ? available : null;
}

/** A content-dependent range, not a statistical guarantee; audio and mux overhead are allowances. */
export function projectVideoExportSize(
  samples: readonly { bytes: number; seconds: number }[],
  duration: number,
  audioBitrate: number
): VideoExportSizeEstimate {
  if (
    !samples.length ||
    samples.some(
      (sample) =>
        !Number.isFinite(sample.bytes) ||
        sample.bytes <= 0 ||
        !Number.isFinite(sample.seconds) ||
        sample.seconds <= 0
    ) ||
    !Number.isFinite(duration) ||
    duration <= 0 ||
    !Number.isFinite(audioBitrate) ||
    audioBitrate < 0
  )
    throw new Error('Invalid export size samples');
  const sampledSeconds = samples.reduce((sum, sample) => sum + sample.seconds, 0);
  const rate = samples.reduce((sum, sample) => sum + sample.bytes, 0) / sampledSeconds;
  const rates = samples.map((sample) => sample.bytes / sample.seconds);
  const audio = (audioBitrate * duration) / 8;
  const total = (videoRate: number) =>
    Math.ceil((videoRate * duration + audio) * muxRatio + muxHeaderBytes);
  return {
    bytes: total(rate),
    lowerBytes: total(Math.min(...rates) * 0.75),
    upperBytes: total(Math.max(...rates) * 1.35),
    sampledSeconds,
  };
}
