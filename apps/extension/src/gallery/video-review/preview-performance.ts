import type {
  PreviewRendererStatus,
  VideoPreviewRenderer,
} from '../../features/video/preview/preferences';
import type {
  PreviewPerformanceObserver,
  PreviewPerformanceOutcome,
  PreviewPerformancePhase,
} from '../../workflows/video/preview-performance-observation';

const phases = [
  'request',
  'prepare',
  'capture',
  'sourceReadWait',
  'sourceAcquire',
  'inputs',
  'admission',
  'render',
  'ready',
  'publish',
  'gpuSetup',
  'gpuCompletion',
  'gpuEncode',
  'gpuFence',
  'gpuValidation',
  'gpuSharedInputs',
  'gpuHandoff',
  'annotationFrame',
  'annotationModel',
] as const satisfies readonly PreviewPerformancePhase[];

const samplingIntervalMs = 1000;
const gpuWorkIntervalMs = 250;
const recordingLimits = { durationMs: 2 * 60 * 60 * 1000, samples: 7200, events: 4096 };

/** Fixed metrics only. Project identities and authored content do not enter this receiver. */
type PreviewPerformanceContext = {
  requestedRenderer?: VideoPreviewRenderer;
  backend?: PreviewRendererStatus['backend'];
  fallback?: PreviewRendererStatus['fallback'] | null;
  route?: 'decoded' | 'compatibility' | 'retained-range' | 'native';
  sourceKind?: 'video' | 'freeze';
  sourceReady?: boolean;
  targetFPS?: number;
  width?: number;
  height?: number;
  targetWidth?: number;
  targetHeight?: number;
  resultTime?: number;
  sourceTime?: number;
  acceptedResultTime?: number;
  acceptedSourceTime?: number;
  readyFrames?: number;
  phase?: 'inactive' | 'pending' | 'ready' | 'failed';
  longTaskSupported?: boolean;
  seekRevision?: number;
  timelineRangeStart?: number;
  timelineRangeEnd?: number;
};

type Counts = {
  completed: number;
  discarded: number;
  aborted: number;
  failed: number;
  totalMs: number;
  maxMs: number;
};
type PhaseSample = Counts & { inFlight: number; inFlightMaxMs: number };
type PhaseSamples = Record<PreviewPerformancePhase, PhaseSample>;
type Measurement = { count: number; totalMs: number; maxMs: number };
type GpuWorkSample = Measurement & { requested: number; unavailable: number };

interface PreviewPerformanceSample {
  atMs: number;
  elapsedMs: number;
  startResultTime: number | null;
  fps: number;
  publications: number;
  publicationGapMs: number;
  schedulerTicks: number;
  schedulerGapMs: number;
  readyEmptyTicks: number;
  peakReadyFrames: number;
  longTasks: Measurement;
  gpuWork: GpuWorkSample;
  peakGpuAllocatedBytes?: number;
  phases: PhaseSamples;
  context: PreviewPerformanceContext;
}

type PreviewDiagnosticEvent =
  | { kind: 'start' | 'configuration'; atMs: number; context: PreviewPerformanceContext }
  | { kind: 'playback'; atMs: number; playing: boolean; visible: boolean }
  | { kind: 'timeline'; atMs: number; start: number; end: number }
  | { kind: 'stop'; atMs: number; reason: 'user' | 'limit' };

export interface PreviewDiagnosticReport {
  format: 'sniptale-gallery-preview-diagnostics';
  version: 2;
  durationMs: number;
  stopReason: 'user' | 'limit';
  limits: typeof recordingLimits;
  droppedEvents: number;
  samples: readonly PreviewPerformanceSample[];
  events: readonly PreviewDiagnosticEvent[];
}

export type PreviewDiagnosticStatus = 'idle' | 'recording' | 'limit' | 'saving' | 'failed';
type DownloadState = 'complete' | 'interrupted' | 'unconfirmed';
type SaveReport = (
  report: PreviewDiagnosticReport,
  onState: (state: DownloadState) => void
) => Promise<void>;

const emptyGpuWork = (): GpuWorkSample => ({
  requested: 0,
  unavailable: 0,
  count: 0,
  totalMs: 0,
  maxMs: 0,
});
const emptyCounts = (): Counts => ({
  completed: 0,
  discarded: 0,
  aborted: 0,
  failed: 0,
  totalMs: 0,
  maxMs: 0,
});
const phaseRecord = <T>(create: () => T): Record<PreviewPerformancePhase, T> =>
  Object.fromEntries(phases.map((phase) => [phase, create()])) as Record<
    PreviewPerformancePhase,
    T
  >;

/** One explicit recording owns the bounded session log, optional sampler and retryable export. */
export function createReviewPreviewPerformance(options: {
  save: SaveReport;
  now?: () => number;
  autoSample?: boolean;
  limits?: typeof recordingLimits;
}) {
  const now = options.now ?? (() => performance.now());
  const limits = options.limits ?? recordingLimits;
  const listeners = new Set<() => void>();
  let status: PreviewDiagnosticStatus = 'idle';
  let disposed = false;
  let visible = false;
  let playing = false;
  let run = 0;
  let currentObserver: PreviewPerformanceObserver | undefined;
  let saveVersion = 0;
  let pendingReport: PreviewDiagnosticReport | null = null;
  let recordingStart = 0;
  let samples: PreviewPerformanceSample[] = [];
  let events: PreviewDiagnosticEvent[] = [];
  let droppedEvents = 0;
  let lastConfiguration: PreviewPerformanceContext = {};
  let timelineRange: { start: number; end: number } | undefined;
  let context: PreviewPerformanceContext = {};
  let interval: ReturnType<typeof setInterval> | undefined;
  let longTaskObserver: PerformanceObserver | undefined;
  let started = 0;
  let startResultTime: number | null = null;
  let lastPublication = 0;
  let lastTick = 0;
  let publications = 0;
  let publicationGapMs = 0;
  let schedulerTicks = 0;
  let schedulerGapMs = 0;
  let readyEmptyTicks = 0;
  let peakReadyFrames = 0;
  let longTasks: Measurement = { count: 0, totalMs: 0, maxMs: 0 };
  let counts = phaseRecord(emptyCounts);
  let gpuWork = emptyGpuWork();
  let nextGpuWorkAt = 0;
  let peakGpuAllocatedBytes: number | undefined;
  const inFlight = new Map<object, { phase: PreviewPerformancePhase; at: number }>();
  const active = () => status === 'recording' && visible && playing && !disposed;
  const setStatus = (value: PreviewDiagnosticStatus) => {
    if (disposed || value === status) return;
    status = value;
    for (const listener of listeners) listener();
  };
  const atMs = () => Math.max(0, now() - recordingStart);
  const event = (value: PreviewDiagnosticEvent) => {
    if (events.length < limits.events) events.push(value);
    else droppedEvents++;
  };
  const resetInterval = (at: number) => {
    started = at;
    startResultTime = context.resultTime ?? null;
    publications = publicationGapMs = schedulerTicks = schedulerGapMs = readyEmptyTicks = 0;
    peakReadyFrames = context.readyFrames ?? 0;
    longTasks = { count: 0, totalMs: 0, maxMs: 0 };
    counts = phaseRecord(emptyCounts);
    gpuWork = emptyGpuWork();
    peakGpuAllocatedBytes = undefined;
  };
  const resetRun = () => {
    run++;
    currentObserver = undefined;
    inFlight.clear();
    const at = now();
    lastPublication = lastTick = at;
    resetInterval(at);
    startResultTime = null;
    peakReadyFrames = 0;
  };
  const observe = (value: PreviewPerformanceContext) => {
    if (!active()) return;
    if (startResultTime === null && value.resultTime !== undefined)
      startResultTime = value.resultTime;
    Object.assign(context, value);
  };
  const begin: PreviewPerformanceObserver = (phase) => {
    if (!active()) return;
    const version = run;
    const at = now();
    const token = {};
    inFlight.set(token, { phase, at });
    return (outcome: PreviewPerformanceOutcome) => {
      if (run !== version || !inFlight.delete(token) || !active()) return;
      const duration = Math.max(0, now() - at);
      const value = counts[phase];
      value[outcome]++;
      value.totalMs += duration;
      value.maxMs = Math.max(value.maxMs, duration);
    };
  };
  const observer = (): PreviewPerformanceObserver | undefined => {
    if (!active()) return;
    if (currentObserver) return currentObserver;
    const version = run;
    currentObserver = Object.assign(
      (phase: PreviewPerformancePhase) => (run === version ? begin(phase) : undefined),
      {
        sampleGpuWork() {
          if (run !== version || !active()) return;
          const at = now();
          if (at < nextGpuWorkAt) return;
          nextGpuWorkAt = at + gpuWorkIntervalMs;
          gpuWork.requested++;
          let settled = false;
          return (duration: number | undefined) => {
            if (settled || run !== version || !active()) return;
            settled = true;
            if (duration === undefined || !Number.isFinite(duration) || duration < 0) {
              gpuWork.unavailable++;
              return;
            }
            gpuWork.count++;
            gpuWork.totalMs += duration;
            gpuWork.maxMs = Math.max(gpuWork.maxMs, duration);
          };
        },
        recordGpuAllocation(bytes: number) {
          if (run !== version || !active() || !Number.isSafeInteger(bytes) || bytes < 0) return;
          peakGpuAllocatedBytes = Math.max(peakGpuAllocatedBytes ?? 0, bytes);
        },
      }
    );
    return currentObserver;
  };
  const longTask = (duration: number) => {
    if (!active() || !Number.isFinite(duration) || duration < 0) return;
    longTasks.count++;
    longTasks.totalMs += duration;
    longTasks.maxMs = Math.max(longTasks.maxMs, duration);
  };
  const recordSample = (partial = false) => {
    if (!active() || samples.length >= limits.samples) return;
    const at = now();
    const elapsedMs = at - started;
    if (elapsedMs < (partial ? 100 : samplingIntervalMs * 0.9)) return;
    const observed = phaseRecord<PhaseSample>(() => ({
      ...emptyCounts(),
      inFlight: 0,
      inFlightMaxMs: 0,
    }));
    for (const phase of phases) Object.assign(observed[phase], counts[phase]);
    for (const { phase, at: since } of inFlight.values()) {
      observed[phase].inFlight++;
      observed[phase].inFlightMaxMs = Math.max(observed[phase].inFlightMaxMs, at - since);
    }
    samples.push({
      atMs: Math.max(0, at - recordingStart),
      elapsedMs,
      startResultTime,
      fps: (publications * 1000) / elapsedMs,
      publications,
      publicationGapMs: Math.max(publicationGapMs, at - Math.max(lastPublication, started)),
      schedulerTicks,
      schedulerGapMs: Math.max(schedulerGapMs, at - Math.max(lastTick, started)),
      readyEmptyTicks,
      peakReadyFrames,
      longTasks: { ...longTasks },
      gpuWork,
      ...(peakGpuAllocatedBytes === undefined ? {} : { peakGpuAllocatedBytes }),
      phases: observed,
      context: { ...context },
    });
    resetInterval(at);
  };
  const stopSampling = () => {
    if (interval !== undefined) clearInterval(interval);
    interval = undefined;
    longTaskObserver?.disconnect();
    longTaskObserver = undefined;
  };
  const finishRecording = (reason: 'user' | 'limit') => {
    recordSample(true);
    stopSampling();
    event({ kind: 'stop', atMs: atMs(), reason });
    pendingReport = {
      format: 'sniptale-gallery-preview-diagnostics',
      version: 2,
      durationMs: atMs(),
      stopReason: reason,
      limits,
      droppedEvents,
      samples,
      events,
    };
    samples = [];
    events = [];
    resetRun();
    if (reason === 'limit') setStatus('limit');
  };
  const sample = () => {
    if (status !== 'recording') return;
    if (atMs() >= limits.durationMs) {
      finishRecording('limit');
      return;
    }
    recordSample();
    if (samples.length >= limits.samples) finishRecording('limit');
  };
  const startSampling = () => {
    if (options.autoSample === false) return;
    interval = setInterval(sample, samplingIntervalMs);
    try {
      if (globalThis.PerformanceObserver?.supportedEntryTypes?.includes('longtask')) {
        longTaskObserver = new PerformanceObserver((entries) => {
          for (const entry of entries.getEntries()) longTask(entry.duration);
        });
        longTaskObserver.observe({ type: 'longtask' });
      }
    } catch {
      longTaskObserver?.disconnect();
      longTaskObserver = undefined;
    }
    context.longTaskSupported = longTaskObserver !== undefined;
  };
  const save = async () => {
    const report = pendingReport;
    if (!report || disposed) return;
    const ticket = ++saveVersion;
    setStatus('saving');
    try {
      await options.save(report, (state) => {
        if (disposed || ticket !== saveVersion || status !== 'saving') return;
        if (state === 'complete') {
          pendingReport = null;
          setStatus('idle');
        } else setStatus('failed');
      });
    } catch {
      if (ticket === saveVersion && status === 'saving') setStatus('failed');
    }
  };
  return {
    readStatus: () => status,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    active,
    activate() {
      disposed = false;
    },
    start(position?: Pick<PreviewPerformanceContext, 'resultTime' | 'sourceTime' | 'sourceKind'>) {
      if (disposed || status !== 'idle') return;
      saveVersion++;
      pendingReport = null;
      recordingStart = now();
      nextGpuWorkAt = recordingStart;
      samples = [];
      events = [];
      droppedEvents = 0;
      const {
        resultTime: _oldResultTime,
        sourceTime: _oldSourceTime,
        sourceKind: _oldSourceKind,
        ...configuration
      } = lastConfiguration;
      context = {
        ...configuration,
        ...position,
        ...(timelineRange
          ? { timelineRangeStart: timelineRange.start, timelineRangeEnd: timelineRange.end }
          : {}),
      };
      resetRun();
      startResultTime = position?.resultTime ?? null;
      event({ kind: 'start', atMs: 0, context: { ...context } });
      event({ kind: 'playback', atMs: 0, playing, visible });
      setStatus('recording');
      startSampling();
    },
    stop() {
      if (status === 'recording') finishRecording('user');
      else if (status !== 'limit') return Promise.resolve();
      return save();
    },
    retry() {
      return status === 'failed' ? save() : Promise.resolve();
    },
    dispose() {
      disposed = true;
      saveVersion++;
      status = 'idle';
      visible = false;
      playing = false;
      stopSampling();
      run++;
      currentObserver = undefined;
      inFlight.clear();
      samples = [];
      events = [];
      pendingReport = null;
      listeners.clear();
    },
    setPlayback(nextVisible: boolean, nextPlaying: boolean) {
      if (visible === nextVisible && playing === nextPlaying) return;
      recordSample(true);
      if (status === 'recording' && samples.length >= limits.samples) finishRecording('limit');
      visible = nextVisible;
      playing = nextPlaying;
      if (status === 'recording') {
        event({ kind: 'playback', atMs: atMs(), playing, visible });
        resetRun();
      }
    },
    configuration(value: PreviewPerformanceContext) {
      // Configuration updates are discrete; retain only the latest fixed context outside recording.
      if (JSON.stringify(value) === JSON.stringify(lastConfiguration)) return;
      lastConfiguration = { ...value };
      if (status !== 'recording') return;
      Object.assign(context, value);
      event({ kind: 'configuration', atMs: atMs(), context: { ...value } });
    },
    timelineRange(range: { start: number; end: number }) {
      if (timelineRange?.start === range.start && timelineRange.end === range.end) return;
      timelineRange = { start: range.start, end: range.end };
      if (status !== 'recording') return;
      context.timelineRangeStart = range.start;
      context.timelineRangeEnd = range.end;
      event({ kind: 'timeline', atMs: atMs(), ...timelineRange });
    },
    observe,
    begin,
    observer,
    tick(value: PreviewPerformanceContext) {
      if (!active()) return;
      observe(value);
      const at = now();
      schedulerGapMs = Math.max(schedulerGapMs, at - Math.max(lastTick, started));
      lastTick = at;
      schedulerTicks++;
      if (value.readyFrames === 0) readyEmptyTicks++;
      if (value.readyFrames !== undefined)
        peakReadyFrames = Math.max(peakReadyFrames, value.readyFrames);
    },
    publish(value: PreviewPerformanceContext, count = 1) {
      if (!active()) return;
      observe(value);
      const at = now();
      publicationGapMs = Math.max(publicationGapMs, at - Math.max(lastPublication, started));
      lastPublication = at;
      publications += count;
    },
    longTask,
    sample,
  };
}

export type ReviewPreviewPerformance = ReturnType<typeof createReviewPreviewPerformance>;
