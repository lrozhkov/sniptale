/** A constant attenuation in dB over [start, end) on the 48 kHz mix clock. */
export interface ReviewPeakDip {
  start: number;
  end: number;
  db: number;
}

/** One selectable sound. Its strongest peak locates the audition in output seconds. */
export interface ReviewPeakGroup {
  time: number;
  dips: ReviewPeakDip[];
}

/** Frame limits include a 5 ms attack and a 15 ms release outside each short plateau. */
export const reviewPeakLimits = {
  attack: 240,
  release: 720,
  duration: 2400,
  count: 512,
  db: 9,
} as const;

const rate = 48_000;
const groupFrames = 0.15 * rate;
const gap = reviewPeakLimits.attack + reviewPeakLimits.release;
const windowFrames = 240;
const padding = 96;
const windowBudget = reviewPeakLimits.count * 16;

interface PeakWindow {
  start: number;
  end: number;
  amplitude: number;
  frame: number;
}

function* excursions(windows: PeakWindow[]) {
  let current: PeakWindow | undefined;
  for (const window of windows) {
    if (!current || window.start - current.end >= gap) {
      if (current) yield current;
      current = window;
      continue;
    }
    current.end = window.end;
    if (window.amplitude > current.amplitude) {
      current.amplitude = window.amplitude;
      current.frame = window.frame;
    }
  }
  if (current) yield current;
}

/**
 * Collect simultaneous channel maxima in 5 ms windows. The final loudness gate can
 * change the required headroom, so defer selection and bound the retained statistics.
 */
export class ReviewPeakCollector {
  private readonly windows: PeakWindow[] = [];
  private discarded = 0;
  private amplitude = 0;
  private frame = 0;
  end = windowFrames;

  observe(amplitude: number, frame: number) {
    if (amplitude > this.amplitude || (amplitude === this.amplitude && frame < this.frame)) {
      this.amplitude = amplitude;
      this.frame = frame;
    }
  }

  closeWindow() {
    if (this.amplitude > this.discarded) {
      // Cover both sides of the transient, including the interpolator's six-frame delay.
      this.windows.push({
        start: Math.max(0, this.end - windowFrames - padding),
        end: this.end + padding,
        amplitude: this.amplitude,
        frame: this.frame,
      });
      if (this.windows.length === 2 * windowBudget) {
        this.windows.sort((a, b) => b.amplitude - a.amplitude);
        this.discarded = this.windows[windowBudget]!.amplitude;
        this.windows.length = windowBudget;
      }
    }
    this.amplitude = 0;
    this.end += windowFrames;
  }

  finish(
    frames: number,
    requested: number | null,
    ceiling: number
  ): { peaks: ReviewPeakGroup[]; peakOverflow?: true } {
    this.closeWindow();
    // An overload still matters when normalization is off or would turn the mix down.
    const threshold = requested === null ? 1 : Math.min(1, 10 ** ((ceiling - requested) / 20));
    const peaks: ReviewPeakGroup[] = [];
    if (!this.windows.some((window) => window.amplitude > threshold)) return { peaks };

    // Include the shoulders within 3 dB of the threshold to reject sustained signals.
    const shoulder = threshold * 10 ** (-3 / 20);
    if (this.discarded > shoulder) return { peaks, peakOverflow: true };
    const active = this.windows
      .filter((window) => window.amplitude > shoulder)
      .sort((a, b) => a.start - b.start);
    const target = ceiling - Math.max(0, requested ?? 0);
    let count = 0;
    let groupStart = 0;
    let strongest = 0;
    for (const window of excursions(active)) {
      const { start, amplitude } = window;
      const end = Math.min(window.end, frames);
      if (amplitude <= threshold || end - start > reviewPeakLimits.duration) continue;
      if (++count > reviewPeakLimits.count) return { peaks: [], peakOverflow: true };

      const frame = Math.max(0, Math.min(frames - 1, window.frame));
      const time = frame / rate;
      // Anchor the 150 ms group to the first peak so a train of clicks cannot chain.
      if (!peaks.length || frame - groupStart > groupFrames) {
        peaks.push({ time, dips: [] });
        groupStart = frame;
        strongest = 0;
      }
      const group = peaks.at(-1)!;
      if (amplitude > strongest) {
        group.time = time;
        strongest = amplitude;
      }
      // Allow 0.5 dB for the drop in loudness when the peaks themselves get quieter.
      const depth = 20 * Math.log10(amplitude) - target + 0.5;
      const db = Math.min(reviewPeakLimits.db, Math.round(depth * 100) / 100);
      group.dips.push({ start, end, db });
    }
    return { peaks };
  }
}

/** Linear amplitude knots for both Web Audio scheduling and rendered PCM. */
export function reviewPeakEnvelope(dips: readonly ReviewPeakDip[]) {
  const { attack, release } = reviewPeakLimits;
  const points: { frame: number; gain: number }[] = [];
  const sorted = [...dips].sort((a, b) => a.start - b.start);
  for (let i = 0; i < sorted.length;) {
    let { start, end, db } = sorted[i++]!;
    // Cuts can bring two ramps together. Use the deepest correction only once.
    while (i < sorted.length && sorted[i]!.start - end < gap) {
      const next = sorted[i++]!;
      end = Math.max(end, next.end);
      db = Math.max(db, next.db);
    }
    const gain = 10 ** (-db / 20);
    if (points.at(-1)?.frame !== start - attack) points.push({ frame: start - attack, gain: 1 });
    points.push({ frame: start, gain }, { frame: end, gain }, { frame: end + release, gain: 1 });
  }
  return points;
}

/** Apply a mix-clock envelope in place, including a seek or excerpt inside a ramp. */
export function applyReviewPeakEnvelope(
  plane: Float32Array,
  firstFrame: number,
  envelope: ReturnType<typeof reviewPeakEnvelope>
): void {
  for (let index = 1; index < envelope.length; index++) {
    const left = envelope[index - 1]!;
    const right = envelope[index]!;
    if (left.frame >= firstFrame + plane.length) break;
    if (right.frame <= firstFrame || (left.gain === 1 && right.gain === 1)) continue;
    const from = Math.max(0, Math.ceil(left.frame - firstFrame));
    const to = Math.min(plane.length, Math.ceil(right.frame - firstFrame));
    const slope = (right.gain - left.gain) / (right.frame - left.frame);
    for (let i = from; i < to; i++) {
      plane[i] = plane[i]! * (left.gain + slope * (firstFrame + i - left.frame));
    }
  }
}
