import {
  AUDIO_METER_PROCESSOR,
  parseAudioMeterWindow,
  type AudioMeterWindow,
} from '../../features/video/audio/effects/meter';
import { CANONICAL_AUDIO_RATE } from '../../features/video/audio/effects/source';
import { preloadAudioProcessingWorklet } from '../../features/video/audio/effects/worklet-node';
import {
  applyReviewPeakEnvelope,
  reviewPeakEnvelope,
  type ReviewPeakDip,
} from '../../features/video/audio/peak-reduction';
import { sameReviewValue } from '../../features/video/review/history-value';

/** Result time in seconds, zero-based output channel and absolute sample amplitude. */
export interface ReviewMasterPeak {
  readonly time: number;
  readonly channel: number;
  readonly value: number;
}

/** Display levels are linear amplitudes. Peak and first overload survive a transport stop. */
export interface ReviewMasterSnapshot {
  readonly levels: readonly number[];
  readonly holds: readonly number[];
  readonly peak: ReviewMasterPeak | null;
  readonly overload: ReviewMasterPeak | null;
  readonly audition: boolean;
  readonly unavailable: boolean;
}

/** The playback engine feeds the sum to input and monitors output after both gains. */
export interface ReviewMasterOutput {
  readonly input: GainNode;
  readonly output: GainNode;
  prepare(): Promise<void>;
  start(outputTime: number, audition: boolean): void;
  stop(): void;
  dispose(): void;
}

/** A mounted review owns one master. No meter traffic enters project history or React state. */
export interface ReviewMaster {
  subscribe(listener: () => void): () => void;
  getSnapshot(): ReviewMasterSnapshot;
  getGain(): number;
  setGain(linear: number): void;
  /** Accepted local corrections in 48 kHz frames on the editor's result timeline. */
  getPeakDips(): readonly ReviewPeakDip[] | undefined;
  setPeakDips(dips: readonly ReviewPeakDip[] | undefined): void;
  reset(): void;
  connect(context: AudioContext): ReviewMasterOutput;
  /** Tap the final signal of an independent comparison without changing its listening gain. */
  audition(context: AudioContext): Pick<ReviewMasterOutput, 'input' | 'prepare' | 'dispose'>;
}

function silence(snapshot: ReviewMasterSnapshot) {
  const zero = snapshot.levels.map(() => 0);
  return { ...snapshot, levels: zero, holds: zero };
}

/** The store survives clock rebases. The connected audio graph does not own the user's setting. */
export function createReviewMaster(): ReviewMaster {
  const listeners = new Set<() => void>();
  let project: ReviewMasterSnapshot = {
    levels: [0],
    holds: [0],
    peak: null,
    overload: null,
    audition: false,
    unavailable: false,
  };
  let snapshot = project;
  let gain = 1;
  let peakDips: readonly ReviewPeakDip[] | undefined;
  let attached: MasterOutput | null = null;
  let comparison: MasterOutput | null = null;
  let listening: ReviewMasterSnapshot | null = null;
  function publish() {
    const next = listening
      ? { ...listening, peak: project.peak, overload: project.overload }
      : project;
    if (
      snapshot.peak === next.peak &&
      snapshot.overload === next.overload &&
      snapshot.audition === next.audition &&
      snapshot.unavailable === next.unavailable &&
      snapshot.levels.length === next.levels.length &&
      snapshot.levels.every(
        (level, i) => level === next.levels[i] && snapshot.holds[i] === next.holds[i]
      )
    )
      return;
    snapshot = next;
    for (const listener of listeners) listener();
  }
  function updateProject(next: ReviewMasterSnapshot) {
    project = next;
    publish();
  }
  function reset() {
    attached?.reset();
    updateProject({ ...silence(project), peak: null, overload: null });
  }
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    getGain: () => gain,
    setGain(linear) {
      if (!Number.isFinite(linear) || linear < 0 || gain === linear) return;
      gain = linear;
      attached?.applyGain(linear);
      reset();
    },
    getPeakDips: () => peakDips,
    setPeakDips(dips) {
      if (sameReviewValue(peakDips, dips)) return;
      peakDips = dips;
      attached?.applyPeakDips(dips);
      reset();
    },
    reset,
    connect(context) {
      attached?.dispose();
      attached = new MasterOutput(
        context,
        gain,
        () => project,
        updateProject,
        () => {
          attached = null;
        }
      );
      if (peakDips) attached.applyPeakDips(peakDips);
      return attached;
    },
    audition(context) {
      comparison?.dispose();
      const tap = new MasterOutput(
        context,
        1,
        () => listening ?? project,
        (next) => {
          listening = next.audition ? next : null;
          publish();
        },
        () => {
          comparison = null;
        }
      );
      comparison = tap;
      return {
        input: tap.input,
        prepare() {
          tap.start(0, true);
          return tap.prepare();
        },
        dispose: () => tap.dispose(),
      };
    },
  };
}

class MasterOutput implements ReviewMasterOutput {
  readonly input: GainNode;
  readonly output: GainNode;
  private envelope: ReturnType<typeof reviewPeakEnvelope> = [];
  private node: AudioWorkletNode | null = null;
  private loading: Promise<void> | null = null;
  private disposed = false;
  private generation = 0;
  private running = false;
  private audition = false;
  private resultOffset = 0;
  private end = 0;
  private holdUntil: number[] = [];

  constructor(
    private context: AudioContext,
    gain: number,
    private read: () => ReviewMasterSnapshot,
    private publish: (snapshot: ReviewMasterSnapshot) => void,
    private release: () => void
  ) {
    this.input = context.createGain();
    this.output = context.createGain();
    this.output.gain.value = gain;
    this.input.connect(this.output);
  }

  applyGain(linear: number) {
    const parameter = this.output.gain;
    const now = this.context.currentTime;
    if (!this.running || this.context.state !== 'running') {
      parameter.cancelScheduledValues(now);
      parameter.setValueAtTime(linear, now);
      return;
    }
    const current = parameter.value;
    parameter.cancelScheduledValues(now);
    parameter.setValueAtTime(current, now);
    parameter.linearRampToValueAtTime(linear, now + 0.01);
  }

  applyPeakDips(dips: readonly ReviewPeakDip[] | undefined) {
    this.envelope = reviewPeakEnvelope(dips ?? []);
    this.schedulePeaks(this.context.currentTime, this.running && !this.audition);
  }

  private schedulePeaks(now: number, active: boolean) {
    const parameter = this.input.gain;
    parameter.cancelScheduledValues(now);
    if (!active || !this.envelope.length) {
      parameter.setValueAtTime(1, now);
      return;
    }
    // A seek can land partway through either ramp. Sample its exact phase before scheduling.
    const frame = Math.round((now + this.resultOffset) * CANONICAL_AUDIO_RATE);
    const initial = Float32Array.of(1);
    applyReviewPeakEnvelope(initial, frame, this.envelope);
    parameter.setValueAtTime(initial[0]!, now);
    for (const point of this.envelope) {
      if (point.frame <= frame) continue;
      const time = now + (point.frame - frame) / CANONICAL_AUDIO_RATE;
      parameter.linearRampToValueAtTime(point.gain, time);
    }
  }

  prepare() {
    if (this.disposed || this.node) return Promise.resolve();
    if (this.loading) return this.loading;
    this.loading = this.attach().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  private async attach() {
    try {
      await preloadAudioProcessingWorklet(this.context);
      if (this.disposed) return;
      const node = new AudioWorkletNode(this.context, AUDIO_METER_PROCESSOR, {
        numberOfInputs: 1,
        numberOfOutputs: 0,
        channelCount: 2,
        channelCountMode: 'clamped-max',
      });
      try {
        this.output.connect(node);
      } catch {
        node.port.close();
        this.failed();
        return;
      }
      this.node = node;
      node.onprocessorerror = () => {
        if (this.node === node) this.failed();
      };
      node.port.onmessage = ({ data }: MessageEvent<unknown>) => {
        if (node !== this.node) return;
        const block = parseAudioMeterWindow(data);
        if (block) this.receive(block);
        else this.failed();
      };
      if (this.running) node.port.postMessage(this.generation);
      this.publish({ ...this.read(), unavailable: false });
    } catch {
      this.failed();
    }
  }

  private detach() {
    const node = this.node;
    if (!node) return;
    this.node = null;
    node.onprocessorerror = null;
    node.port.onmessage = null;
    node.port.close();
    this.output.disconnect(node);
  }

  private failed() {
    if (this.disposed) return;
    this.detach();
    this.publish({ ...silence(this.read()), unavailable: true });
  }

  reset() {
    this.generation++;
    this.end = 0;
    this.holdUntil = [];
    if (this.running) this.node?.port.postMessage(this.generation);
  }

  start(outputTime: number, audition: boolean) {
    if (this.disposed) return;
    const now = this.context.currentTime;
    this.resultOffset = outputTime - now;
    if (this.envelope.length) this.schedulePeaks(now, !audition);
    if (this.running && this.audition === audition) return;
    this.audition = audition;
    this.running = true;
    this.reset();
    this.publish({ ...silence(this.read()), audition });
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    // Let the clips fade under their current correction. The next start replaces the schedule.
    // The final partial window may still set a project peak, but cannot relight the levels.
    this.node?.port.postMessage(0);
    this.publish({ ...silence(this.read()), audition: false });
  }

  private mark(frame: number, channel: number, value: number): ReviewMasterPeak {
    const time = Math.max(0, this.resultOffset + frame / this.context.sampleRate);
    return { time, channel, value };
  }

  private receive(block: AudioMeterWindow) {
    if (block.generation !== this.generation || block.start < this.end) return;
    const elapsed = block.end - (this.end || block.start);
    this.end = block.end;
    const snapshot = this.read();
    const next = { ...snapshot };
    if (!this.audition) {
      const first = block.overload;
      if (!next.overload && first)
        next.overload = this.mark(first.frame, first.channel, first.value);
      block.channels.forEach(({ frame, value }, channel) => {
        if (value > (next.peak?.value ?? 0)) next.peak = this.mark(frame, channel, value);
      });
    }
    if (this.running) {
      const rate = this.context.sampleRate;
      const release = 10 ** (-elapsed / (rate * 0.35));
      next.levels = block.channels.map(({ value }, i) => {
        const previous = (snapshot.levels[i] ?? 0) * release;
        return Math.max(value, previous < 0.0001 ? 0 : previous);
      });
      next.holds = block.channels.map(({ value }, i) => {
        const previous = snapshot.holds[i] ?? 0;
        if (block.end < (this.holdUntil[i] ?? 0) && previous > value) return previous;
        this.holdUntil[i] = block.end + rate * 0.6;
        return value;
      });
    }
    this.publish(next);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.stop();
    this.detach();
    this.input.disconnect();
    this.output.disconnect();
    this.release();
  }
}
