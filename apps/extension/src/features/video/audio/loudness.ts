import { ReviewPeakCollector, type ReviewPeakGroup } from './peak-reduction';

/** Levels before the master adjustment. Times use the output clock, channels are zero-based. */
interface ReviewMixReport {
  status: 'measured' | 'no-audio' | 'silent' | 'too-short';
  loudness: number | null;
  truePeak: number | null;
  peakTime: number | null;
  peakChannel: number | null;
  overloadTime: number | null;
  gainDb: number;
  limited: boolean;
  normalizedLoudness: number | null;
  normalizedTruePeak: number | null;
  peaks?: ReviewPeakGroup[];
  peakOverflow?: true;
}

/** Navigation bounds in seconds for the main recording within the measured output. */
export interface ReviewMixMeasurement extends ReviewMixReport {
  mainStart: number;
  mainDuration: number;
  /** Excerpts start at this point on the editor's result timeline, after any keyframe snap. */
  fragmentOffset?: number;
  /** The presentation renderer folds to stereo even when the source track is mono. */
  presentationStereo?: true;
}

const sampleRate = 48_000;
const stepFrames = sampleRate / 10;
const absoluteGate = 10 ** ((-70 + 0.691) / 10);
const target = -18;
// A 0.001 dB margin covers Float32 rounding and PCM16 quantization in the WAV output.
const ceiling = -1.001;

/** Apply both BS.1770 gates again at the proposed gain, including the absolute threshold. */
function integrated(blocks: readonly number[], gainDb: number) {
  const power = 10 ** (gainDb / 10);
  let total = 0;
  let count = 0;
  for (const energy of blocks) {
    if (energy * power <= absoluteGate) continue;
    total += energy * power;
    count++;
  }
  if (!count) return null;
  const threshold = Math.max(absoluteGate, total / count / 10);
  total = 0;
  count = 0;
  for (const energy of blocks) {
    if (energy * power <= threshold) continue;
    total += energy * power;
    count++;
  }
  return -0.691 + 10 * Math.log10(total / count);
}

// ITU-R BS.1770 Annex 2, four-phase symmetric interpolator. Coefficients in units of 1/8192.
const phase0 = [14, 90, -161, 272, -487, 1125, 7964, -838, 390, -218, 122, -68];
const phase1 = [-239, 240, -424, 730, -1364, 3810, 6388, -1641, 832, -477, 271, -155];

class Channel {
  private readonly history = new Float64Array(24);
  private cursor = 0;
  private shelf1 = 0;
  private shelf2 = 0;
  private high1 = 0;
  private high2 = 0;
  peak = 0;
  peakFrame = 0;
  firstOverload = Infinity;

  /** 48 kHz K weighting, transposed direct form II. Preserve both states across PCM chunks. */
  energy(sample: number) {
    const shelf = 1.53512485958697 * sample + this.shelf1;
    this.shelf1 = -2.69169618940638 * sample + 1.69065929318241 * shelf + this.shelf2;
    this.shelf2 = 1.19839281085285 * sample - 0.73248077421585 * shelf;
    const high = shelf + this.high1;
    this.high1 = -2 * shelf + 1.99004745483398 * high + this.high2;
    this.high2 = shelf - 0.99007225036621 * high;
    return high * high;
  }

  observe(sample: number, frame: number, phases?: Float64Array, peaks?: ReviewPeakCollector) {
    const amplitude = Math.abs(sample);
    if (amplitude > 1 && this.firstOverload === Infinity) this.firstOverload = frame;
    if (amplitude > this.peak) {
      this.peak = amplitude;
      this.peakFrame = frame;
    }
    // Mirroring the ring keeps each phase contiguous without per-tap modulus operations.
    const start = this.cursor;
    this.history[start] = sample;
    this.history[start + 12] = sample;
    this.cursor = start ? start - 1 : 11;
    let a = 0;
    let b = 0;
    let c = 0;
    let d = 0;
    for (let tap = 0; tap < 12; tap++) {
      const value = this.history[start + tap]!;
      a += value * phase0[tap]!;
      b += value * phase1[tap]!;
      c += value * phase1[11 - tap]!;
      d += value * phase0[11 - tap]!;
    }
    if (phases) {
      phases[0] = Math.abs(a) / 8192;
      phases[1] = Math.abs(b) / 8192;
      phases[2] = Math.abs(c) / 8192;
      phases[3] = Math.abs(d) / 8192;
    }
    const largest = Math.max(Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(d));
    if (!peaks && largest <= this.peak * 8192) return;
    const phase =
      largest === Math.abs(a) ? 0 : largest === Math.abs(b) ? 1 : largest === Math.abs(c) ? 2 : 3;
    const peakFrame = frame + phase / 4 - 47 / 8;
    if (peaks) {
      peaks.observe(amplitude, frame);
      peaks.observe(largest / 8192, peakFrame);
    }
    if (largest > this.peak * 8192) {
      this.peak = largest / 8192;
      this.peakFrame = peakFrame;
    }
  }
}

/** Compare equal-clock mixes when a previous overload can hide a new one. Keep only FIR history. */
export function createReviewPeakComparison() {
  const pairs: [Channel, Channel][] = [];
  const dry = new Float64Array(4);
  const wet = new Float64Array(4);
  let frames = 0;
  return (before: readonly Float32Array[], after: readonly Float32Array[], last = true) => {
    const length = after[0]?.length ?? 0;
    if (
      !length ||
      before.length !== after.length ||
      (pairs.length && pairs.length !== after.length) ||
      [...before, ...after].some((plane) => plane.length !== length)
    )
      throw new Error('Unaligned audio comparison.');
    let first = Infinity;
    for (let channel = 0; channel < after.length; channel++) {
      const [original, proposal] = (pairs[channel] ??= [new Channel(), new Channel()]);
      const left = before[channel]!;
      const right = after[channel]!;
      for (let i = 0; i < length + (last ? 11 : 0); i++) {
        const a = left[i] ?? 0;
        const b = right[i] ?? 0;
        const frame = frames + i;
        if (Math.abs(b) >= 1 && Math.abs(b) > Math.abs(a)) first = Math.min(first, frame);
        original.observe(a, frame, dry);
        proposal.observe(b, frame, wet);
        for (let phase = 0; phase < 4; phase++) {
          if (wet[phase]! >= 1 && wet[phase]! > dry[phase]!)
            first = Math.min(first, frame + phase / 4 - 47 / 8);
        }
        if (frame > first + 6) break;
      }
    }
    frames += length;
    return first < Infinity ? Math.max(0, Math.min(first, frames - 1)) / sampleRate : undefined;
  };
}

/** Web Audio channel order. LFE participates in peak protection only. */
function weight(channel: number, count: number) {
  if (count >= 6 && channel === 3) return 0;
  if (count >= 4 && channel >= (count === 4 ? 2 : 3)) return 1.41;
  return 1;
}

/**
 * Meter for the editor's 48 kHz output. Retain filter state, one energy per 100 ms and
 * optional bounded peak statistics. A 400 ms block requires four complete steps.
 */
export function createReviewMixMeter(options?: { collectPeaks?: boolean }) {
  const peaks = options?.collectPeaks ? new ReviewPeakCollector() : undefined;
  const channels: Channel[] = [];
  const steps = new Float64Array(4);
  const blocks: number[] = [];
  let frames = 0;
  let result: ReviewMixReport | undefined;

  function push(planes: readonly Float32Array[]) {
    if (result) throw new Error('Review mix measurement is closed.');
    const length = planes[0]?.length ?? 0;
    if (
      !planes.length ||
      planes.length > 8 ||
      (channels.length && planes.length !== channels.length) ||
      planes.some((plane) => plane.length !== length)
    )
      throw new Error('Invalid review mix channel layout.');
    while (channels.length < planes.length) channels.push(new Channel());
    for (let offset = 0; offset < length;) {
      const step = Math.floor(frames / stepFrames);
      const count = Math.min(
        stepFrames - (frames % stepFrames),
        length - offset,
        peaks ? peaks.end - frames : Infinity
      );
      let sum = 0;
      for (let i = 0; i < channels.length; i++) {
        const channel = channels[i]!;
        const plane = planes[i]!;
        let energy = 0;
        for (let j = 0; j < count; j++) {
          const sample = plane[offset + j]!;
          if (!Number.isFinite(sample)) throw new Error('Invalid review mix PCM.');
          channel.observe(sample, frames + j, undefined, peaks);
          energy += channel.energy(sample);
        }
        sum += weight(i, channels.length) * energy;
      }
      steps[step % 4] = steps[step % 4]! + sum;
      frames += count;
      offset += count;
      if (peaks?.end === frames) peaks.closeWindow();
      if (frames % stepFrames === 0) {
        if (step >= 3)
          blocks.push((steps[0]! + steps[1]! + steps[2]! + steps[3]!) / (4 * stepFrames));
        steps[(step + 1) % 4] = 0;
      }
    }
  }

  function finish(): ReviewMixReport {
    if (result) return result;
    let peak = 0;
    let peakTime: number | null = null;
    let peakChannel: number | null = null;
    let overload = Infinity;
    for (const [index, channel] of channels.entries()) {
      // Flush the interpolation tail only. Padding must not complete a partial loudness block.
      for (let i = 0; i < 11; i++) channel.observe(0, frames + i, undefined, peaks);
      overload = Math.min(overload, channel.firstOverload);
      if (channel.peak > peak) {
        peak = channel.peak;
        peakTime = Math.max(0, Math.min(frames - 1, channel.peakFrame)) / sampleRate;
        peakChannel = index;
      }
    }
    const loudness = integrated(blocks, 0);
    const truePeak = peak > 0 ? 20 * Math.log10(peak) : null;
    const headroom = truePeak === null ? Infinity : ceiling - truePeak;
    const requested = loudness === null ? 0 : target - loudness;
    const gainDb = Math.min(requested, headroom);
    result = {
      status: !frames
        ? 'no-audio'
        : loudness !== null
          ? 'measured'
          : !peak || blocks.length
            ? 'silent'
            : 'too-short',
      loudness,
      truePeak,
      peakTime,
      peakChannel,
      overloadTime: Number.isFinite(overload) ? overload / sampleRate : null,
      gainDb,
      limited: requested > headroom,
      normalizedLoudness: integrated(blocks, gainDb),
      normalizedTruePeak: truePeak === null ? null : truePeak + gainDb,
      ...peaks?.finish(frames, loudness === null ? null : requested, ceiling),
    };
    return result;
  }
  return { push, finish };
}
