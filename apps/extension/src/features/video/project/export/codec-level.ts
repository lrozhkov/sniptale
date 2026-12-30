/** Codec levels constrain frame size and processing rate even when the hardware supports the family. */
export function resolveVideoCodecLevel(
  codec: string,
  settings: { width: number; height: number; fps: number }
): string {
  const pixels = settings.width * settings.height;
  if (codec.startsWith('avc1')) {
    const blocks = Math.ceil(settings.width / 16) * Math.ceil(settings.height / 16);
    const levels = [
      { level: 31, frame: 3600, rate: 108000 },
      { level: 40, frame: 8192, rate: 245760 },
      { level: 42, frame: 8704, rate: 522240 },
      { level: 50, frame: 22080, rate: 589824 },
      { level: 51, frame: 36864, rate: 983040 },
      { level: 52, frame: 36864, rate: 2073600 },
      { level: 60, frame: 139264, rate: 4177920 },
    ];
    const required = levels.find(
      (entry) => blocks <= entry.frame && blocks * settings.fps <= entry.rate
    );
    const level = Math.max(parseInt(codec.slice(-2), 16), required?.level ?? 62);
    return codec.slice(0, -2) + level.toString(16).padStart(2, '0');
  }
  if (codec.startsWith('hvc1')) {
    const levels = [
      { level: 123, frame: 2228224, rate: 133693440 },
      { level: 150, frame: 8912896, rate: 267386880 },
      { level: 153, frame: 8912896, rate: 534773760 },
      { level: 156, frame: 8912896, rate: 1069547520 },
      { level: 183, frame: 35651584, rate: 2139095040 },
    ];
    const required = levels.find(
      (entry) => pixels <= entry.frame && pixels * settings.fps <= entry.rate
    );
    return codec.replace(/\.L\d+\./, `.L${required?.level ?? 186}.`);
  }
  return codec;
}

// Columns: level code, samples/frame, max width, max height, samples/s, main-tier Mbit/s.
// https://aomediacodec.github.io/av1-spec/av1-spec.pdf#page=651 (Annex A, seq_level_idx).
const av1Levels = [
  [0, 147456, 2048, 1152, 4423680, 1.5],
  [1, 278784, 2816, 1584, 8363520, 3],
  [4, 665856, 4352, 2448, 19975680, 6],
  [5, 1065024, 5504, 3096, 31950720, 10],
  [8, 2359296, 6144, 3456, 70778880, 12],
  [9, 2359296, 6144, 3456, 141557760, 20],
  [12, 8912896, 8192, 4352, 267386880, 30],
  [13, 8912896, 8192, 4352, 534773760, 40],
  [14, 8912896, 8192, 4352, 1069547520, 60],
  [16, 35651584, 16384, 8704, 1069547520, 60],
  [17, 35651584, 16384, 8704, 2139095040, 100],
  [18, 35651584, 16384, 8704, 4278190080, 160],
] as const;

// https://www.webmproject.org/vp9/levels/
const vp9Levels = [
  [10, 36864, 512, 512, 829440, 0.2],
  [11, 73728, 768, 768, 2764800, 0.8],
  [20, 122880, 960, 960, 4608000, 1.8],
  [21, 245760, 1344, 1344, 9216000, 3.6],
  [30, 552960, 2048, 2048, 20736000, 7.2],
  [31, 983040, 2752, 2752, 36864000, 12],
  [40, 2228224, 4160, 4160, 83558400, 18],
  [41, 2228224, 4160, 4160, 160432128, 30],
  [50, 8912896, 8384, 8384, 311951360, 60],
  [51, 8912896, 8384, 8384, 588251136, 120],
  [52, 8912896, 8384, 8384, 1176502272, 180],
  [60, 35651584, 16832, 16832, 1176502272, 180],
  [61, 35651584, 16832, 16832, 2353004544, 240],
  [62, 35651584, 16832, 16832, 4706009088, 480],
] as const;

/** Select an 8-bit 4:2:0 configuration that also fits the fallback bitrate. */
export function reviewWebCodecString(
  codec: 'av1' | 'vp9',
  { width, height, fps, bitrate }: { width: number; height: number; fps: number; bitrate: number }
) {
  const size = width * height;
  const levels = codec === 'av1' ? av1Levels : vp9Levels;
  const level = levels.find(
    ([, maxSize, maxWidth, maxHeight, maxRate, maxMbps]) =>
      width <= maxWidth &&
      height <= maxHeight &&
      size <= maxSize &&
      size * fps <= maxRate &&
      bitrate <= maxMbps * 1e6
  );
  if (
    !level ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    !(fps > 0) ||
    !(bitrate > 0)
  )
    throw new RangeError('Unsupported export codec level.');
  const id = String(level[0]).padStart(2, '0');
  return codec === 'av1' ? 'av01.0.' + id + 'M.08' : 'vp09.00.' + id + '.08';
}
