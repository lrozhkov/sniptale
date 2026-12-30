import type { InputVideoTrack, VideoSample } from 'mediabunny';
import type { GpuPreviewLayer } from '../../features/video/composition/canvas/gpu-preview-types';
import type { VideoCompositionFrameSource } from '../../features/video/composition/draw/media-source';
import {
  EFFECT_RUNTIME_RESOURCE_LIMITS,
  EffectRuntimeResourceError,
} from '../../features/video/composition/effect-runtime/runtime/resource-limits';
import {
  createReviewDecodedSampleSink,
  reviewPlaybackDecoderTrack,
} from '../video-review/decoded-video-sample';

/** A mapped source request. Logical identities do not identify physical decoders. */
export interface PreviewSourceDemand {
  readonly id: string;
  readonly url: string;
  /** Stable read position for an independently advancing placement of this physical asset. */
  readonly cursor?: string;
  /** Accelerated playback may prepare one more sample during composition. */
  readonly readAhead?: boolean;
  readonly time: number;
  readonly rangeStart?: number;
  readonly rangeEnd?: number;
  /** Choose a container timestamp within these accepted half-open source bounds. */
  readonly sourceTimeGrid?: Readonly<{ start: number; end: number }>;
  /** Explicit terminal hold requires a finite retained media endpoint. */
  readonly holdEnd?: boolean;
  /** Explicit left-hand limit of the retained interval, including an interior cut endpoint. */
  readonly endpoint?: 'retained-end';
  /** Admit the nominal PTS only inside the authored range, otherwise use its ordered endpoint. */
  readonly rangeFallback?: 'first' | 'last';
  /** Whole-source preview holds only after its verified physical end, without an authored range. */
  readonly holdSourceEnd?: true;
}

/** An immutable drawable and its actual presentation interval, in seconds. */
export interface PreviewSourceBinding {
  readonly source: VideoCompositionFrameSource;
  /** A finished playback raster or a stack of native frames held by this lease. */
  readonly playback?:
    | 'raster'
    | {
        size: { width: number; height: number };
        mask?: { key: string; paint(ctx: CanvasRenderingContext2D): void };
        planes: readonly {
          source: VideoCompositionFrameSource;
          rect: { x: number; y: number; width: number; height: number };
          opacity: number;
          blend: 'over' | 'add';
          /** Process the decoded source before placement, alpha and independent planes. */
          imageFilters?: NonNullable<GpuPreviewLayer['imageFilters']>;
          inverse?: import('../../features/video/composition/motion/spatial-geometry').QuickEditHomography;
          clip?: { rect: { x: number; y: number; width: number; height: number }; radius: number };

          orientation?: { rotation: 0; flip: boolean };
        }[];
      };
  readonly timestamp: number;
  readonly nextTimestamp: number;
  readonly target: number;
  /** Present only when bounded leading-gap admission selects a later first sample. */
  readonly sampleTime?: number;
  /** Present only when explicit terminal intent holds the last retained video sample. */
  readonly heldAtEnd?: true;
  /** The source interval covers the strict left-hand limit of the requested retained end. */
  readonly heldAtRetainedEnd?: true;
  /** Opaque identity shared only by clones borrowed from the same retained decoded sample. */
  readonly sampleIdentity?: object;
  readonly url: string;
}

/** The consumer retains this lease until all its GPU reads have settled. */
export interface PreviewSourceLease {
  readonly bindings: ReadonlyMap<string, PreviewSourceBinding>;
  release(): void;
}

/** A presentation-ordered stream with a verified terminal timestamp. */
export interface PreviewSourceStream {
  readonly opaque?: boolean;
  readonly end: number;
  /** Verified container timestamp grid; absent only in injected presentation streams. */
  readonly timeResolution?: number;
  /** Verified first PTS admitted within one estimated frame plus one container tick. */
  readonly leadingSampleTime?: number;
  /** Latest independently decodable sample at or before the request. */
  keyframeAtOrBefore?(time: number): Promise<number | null>;
  samples(start: number, end: number): AsyncIterableIterator<VideoSample>;
  dispose(): void;
}

/** Explicit paused or seek intent; ordinary live frames keep their sequential decoder. */
export interface PreviewSourceAcquireOptions {
  readonly discontinuity?: boolean;
  /** A pointer request can continue a nearby cursor or skip to a verified keyframe. */
  readonly interactiveSeek?: boolean;
  /** Marks the complete set of physical inputs for this output time in seconds. */
  readonly outputTime?: number;
  /** Opts in to an opaque retained-sample identity token for held-frame consumers. */
  readonly sampleIdentity?: boolean;
  /** Retain the selected samples in the decoder cache for a following monotonic playback pass. */
  readonly retainSelectedSamples?: boolean;
}

/** Source storage outlives individual requests and retires only removed physical URLs. */
export interface PreviewSourceProvider {
  /** Only a pending interactive source read may be retargeted before composition. */
  readonly readingInteractiveSample?: boolean;
  /** Only report confirmed opacity for the currently open physical stream. */
  isOpaque?(url: string): boolean;
  /** Fill independent upcoming read positions without queuing an ordinary frame behind them. */
  prefetch?(
    demands: readonly PreviewSourceDemand[],
    signal: AbortSignal,
    firstUse?: number
  ): Promise<void>;
  acquire(
    demands: readonly PreviewSourceDemand[],
    signal: AbortSignal,
    options?: PreviewSourceAcquireOptions
  ): Promise<PreviewSourceLease | null>;
  retainSources(urls: ReadonlySet<string>): void;
  dispose(): void;
}

type OpenSource = (url: string, signal: AbortSignal) => Promise<PreviewSourceStream | null>;
type SampleEntry = {
  identity?: object;
  sample: VideoSample;
  nextTimestamp: number | null;
  bytes: number;
  borrowers: number;
  retained: boolean;
  stream: SourceState;
};
type SourceAsset = {
  url: string;
  positions: Map<string | undefined, SourceState>;
  controller: AbortController;
  opening: Promise<PreviewSourceStream | null>;
  stream?: PreviewSourceStream;
  retired: boolean;
};
type SourceState = {
  asset: SourceAsset;
  cursor: string | undefined;
  iterator?: AsyncIterableIterator<VideoSample>;
  ahead?: Promise<void>;
  ring: SampleEntry[];
  eof: boolean;
  retired: boolean;
  preparing?: { demand: PreviewSourceDemand; ready: Promise<void> };
  interest?: { firstUse: number | undefined; detach(): void };
};
type Acquisition = {
  demands: readonly PreviewSourceDemand[];
  outputTime: number | undefined;
  discontinuity: boolean;
  interactiveSeek: boolean;
  sampleIdentity: boolean;
  retainedSamples?: Set<SampleEntry>;
  signal: AbortSignal;
  settled: boolean;
  abort: () => void;
  resolve: (lease: PreviewSourceLease | null) => void;
  reject: (error: unknown) => void;
};
type SourceRead = Pick<
  Acquisition,
  'signal' | 'sampleIdentity' | 'retainedSamples' | 'interactiveSeek'
>;

/** Identifies replacement of queued interest, separately from caller cancellation. */
export class PreviewSourceSupersededError extends DOMException {
  constructor() {
    super('Preview source request was cancelled.', 'AbortError');
  }
}

const ROUNDING_SECONDS = 0.000002;
// Keep a bounded recently decoded interval for independent bidirectional sample demand.
const BIDIRECTIONAL_LOOKBEHIND_SECONDS = 0.5;
// Native decoder surfaces are scarce independently of the application byte budget.
// Reserve room for the selected sample, its successor and decoder progress.
const MAX_LOOKBEHIND_SAMPLES = 4;
// Avoid restarting the decoder to save a short run of already queued packets.
const MIN_FORWARD_KEYFRAME_SKIP_SECONDS = 0.75;
// Hover is not clocked playback. Keep nearby packets but skip a quarter second
// of decode when an independent picture is available beyond that run.
const MIN_HOVER_KEYFRAME_SKIP_SECONDS = 0.25;
const unavailable = (cause?: unknown) =>
  new Error('Preview source frame is unavailable.', cause === undefined ? undefined : { cause });
const aborted = () => new DOMException('Preview source request was cancelled.', 'AbortError');

/** Resolves ordinary source lookup without changing the authored target or endpoint intent. */
export function resolvePreviewSourceOrdinaryTime(
  target: number,
  end: number,
  leadingSampleTime?: number
) {
  if (!Number.isFinite(target) || target < 0 || !Number.isFinite(end) || end <= 0 || target >= end)
    throw unavailable();
  const effectiveTime =
    leadingSampleTime !== undefined &&
    Number.isFinite(leadingSampleTime) &&
    leadingSampleTime > 0 &&
    target < leadingSampleTime
      ? leadingSampleTime
      : target;
  if (effectiveTime >= end) throw unavailable();
  const rounded = effectiveTime + ROUNDING_SECONDS;
  return {
    target,
    effectiveTime,
    lookupTime: rounded < end ? rounded : beforeEndpoint(end),
  };
}

/** Returns the verified bounded first PTS. Callers retain the original requested time separately. */
export async function readPreviewSourceLeadingSampleTime(
  track: InputVideoTrack,
  end: number,
  signal: AbortSignal,
  knownTimeResolution?: number
): Promise<number | undefined> {
  const first = await track.getFirstTimestamp();
  signal.throwIfAborted();
  if (!Number.isFinite(first)) throw unavailable();
  if (first <= 0) return undefined;
  const resolution = knownTimeResolution ?? (await track.getTimeResolution());
  signal.throwIfAborted();
  // The SDK target permits additional metadata reads to finish packet reordering.
  const stats = await track.computePacketStats(256, { metadataOnly: true });
  signal.throwIfAborted();
  const rate = stats.averagePacketRate;
  if (!Number.isFinite(resolution) || resolution <= 0 || !Number.isFinite(rate) || rate <= 0)
    return undefined;
  const fps = Math.min(120, Math.max(1, rate));
  return first <= 1 / fps + 1 / resolution && first < end ? first : undefined;
}

/** An isolated export can only decode the material that its job already verified. */
export function isolatedSourceOpener({
  key,
  file,
}: {
  readonly key: string;
  readonly file: Blob;
}): OpenSource {
  return async (requested, signal) => {
    signal.throwIfAborted();
    if (!key || requested !== key || !(file instanceof Blob)) throw unavailable();
    return openPreviewSource(file, signal, true);
  };
}

async function openPreviewSource(
  original: string | Blob,
  signal: AbortSignal,
  preparedPlayback: boolean
): Promise<PreviewSourceStream | null> {
  const sdk = await import('mediabunny');
  signal.throwIfAborted();
  const source =
    typeof original === 'string' ? new sdk.UrlSource(original) : new sdk.BlobSource(original);
  const input = new sdk.Input({ source, formats: sdk.ALL_FORMATS });
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener('abort', dispose);
    input.dispose();
  };
  signal.addEventListener('abort', dispose, { once: true });
  try {
    const track = await input.getPrimaryVideoTrack();
    signal.throwIfAborted();
    if (!track || !(await track.canDecode())) {
      dispose();
      return null;
    }
    const config = await track.getDecoderConfig();
    signal.throwIfAborted();
    if (!config) {
      dispose();
      return null;
    }
    const [end, transparent] = await Promise.all([
      track.computeDuration(),
      track.canBeTransparent?.().catch(() => undefined),
    ]);
    const timeResolution = await track.getTimeResolution();
    signal.throwIfAborted();
    if (!Number.isFinite(timeResolution) || timeResolution <= 0) throw unavailable();
    const leadingSampleTime = await readPreviewSourceLeadingSampleTime(
      track,
      end,
      signal,
      timeResolution
    );
    const playbackTrack = preparedPlayback ? reviewPlaybackDecoderTrack(track, config) : track;
    const packets = preparedPlayback ? new sdk.EncodedPacketSink(track) : null;
    const sink = createReviewDecodedSampleSink(
      new sdk.VideoSampleSink(playbackTrack),
      signal,
      config,
      playbackTrack === track ? 'native' : 'configured-native'
    );
    return {
      opaque: transparent === false,
      end,
      timeResolution,
      ...(leadingSampleTime === undefined ? {} : { leadingSampleTime }),
      ...(packets
        ? {
            async keyframeAtOrBefore(time: number) {
              const packet = await packets.getKeyPacket(time, {
                verifyKeyPackets: true,
                skipLiveWait: true,
              });
              return packet?.timestamp ?? null;
            },
          }
        : {}),
      samples: (start, stop) => sink.samples(start, stop),
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

/** Compare exact physical sampling intent independently of consumer and read-position identities. */
export function samePreviewSourceSample(a: PreviewSourceDemand, b: PreviewSourceDemand) {
  return (
    a.url === b.url &&
    a.time === b.time &&
    a.rangeStart === b.rangeStart &&
    a.rangeEnd === b.rangeEnd &&
    Boolean(a.holdEnd) === Boolean(b.holdEnd) &&
    Boolean(a.holdSourceEnd) === Boolean(b.holdSourceEnd) &&
    a.endpoint === b.endpoint &&
    a.rangeFallback === b.rangeFallback &&
    a.sourceTimeGrid?.start === b.sourceTimeGrid?.start &&
    a.sourceTimeGrid?.end === b.sourceTimeGrid?.end
  );
}

/** Group equal sampling intents in URL/time order. Every logical id still receives a binding. */
export function planPreviewSourceSamples(demands: readonly PreviewSourceDemand[]) {
  const sorted = [...demands].sort(sourceTimeOrder);
  const readers = new Map<PreviewSourceDemand, string[]>();
  const peers: PreviewSourceDemand[] = [];
  for (const demand of sorted) {
    if (peers[0]?.url !== demand.url || peers[0]?.time !== demand.time) peers.length = 0;
    const shared = peers.find((peer) => samePreviewSourceSample(peer, demand));
    if (shared) {
      readers.get(shared)!.push(demand.id);
    } else {
      peers.push(demand);
      readers.set(demand, [demand.id]);
    }
  }
  return { sorted, readers };
}

function sourceTimeOrder(a: PreviewSourceDemand, b: PreviewSourceDemand) {
  return a.url.localeCompare(b.url) || a.time - b.time;
}

/** Rejects conflicting or invalid source intent before decoder acquisition. */
export function validatePreviewSourceDemands(demands: readonly PreviewSourceDemand[]): void {
  const ids = new Set<string>();
  for (const demand of demands) {
    if (
      !demand.id ||
      !demand.url ||
      (demand.cursor !== undefined && (typeof demand.cursor !== 'string' || !demand.cursor)) ||
      ids.has(demand.id) ||
      !Number.isFinite(demand.time) ||
      demand.time < 0 ||
      (demand.rangeStart !== undefined &&
        (!Number.isFinite(demand.rangeStart) ||
          demand.time < demand.rangeStart - ROUNDING_SECONDS)) ||
      (demand.sourceTimeGrid !== undefined &&
        (!Number.isFinite(demand.sourceTimeGrid.start) ||
          !Number.isFinite(demand.sourceTimeGrid.end) ||
          demand.sourceTimeGrid.start < 0 ||
          demand.time < demand.sourceTimeGrid.start ||
          demand.time >= demand.sourceTimeGrid.end)) ||
      (demand.rangeFallback !== undefined &&
        (demand.rangeStart === undefined ||
          demand.rangeEnd === undefined ||
          demand.holdEnd === true ||
          demand.endpoint !== undefined ||
          demand.sourceTimeGrid !== undefined ||
          demand.holdSourceEnd === true)) ||
      (demand.holdSourceEnd === true &&
        (demand.holdEnd === true ||
          demand.endpoint !== undefined ||
          demand.rangeEnd !== undefined)) ||
      (demand.endpoint === 'retained-end' &&
        (demand.holdEnd === true ||
          demand.rangeEnd === undefined ||
          !Number.isFinite(demand.rangeEnd) ||
          demand.rangeEnd <= 0 ||
          demand.time !== demand.rangeEnd)) ||
      (demand.holdEnd === true &&
        (demand.rangeEnd === undefined || !Number.isFinite(demand.rangeEnd))) ||
      (demand.rangeEnd !== undefined &&
        (!Number.isFinite(demand.rangeEnd) ||
          (demand.holdEnd === true ||
          demand.endpoint === 'retained-end' ||
          demand.rangeFallback !== undefined
            ? demand.time > demand.rangeEnd
            : demand.time >= demand.rangeEnd))) ||
      (demand.rangeStart !== undefined &&
        demand.rangeEnd !== undefined &&
        demand.rangeStart >= demand.rangeEnd)
    )
      throw unavailable();
    ids.add(demand.id);
  }
}

/** Terminal intent is separate from ordinary half-open sample coverage. */
function terminalSourceTime(demand: PreviewSourceDemand, end: number): number | undefined {
  if (demand.holdSourceEnd === true) return demand.time >= end ? beforeEndpoint(end) : undefined;
  if (demand.holdEnd !== true) return undefined;
  const bound = demand.rangeEnd;
  if (bound === undefined || !Number.isFinite(bound)) throw unavailable();
  if (demand.time < end && (demand.time !== bound || bound + ROUNDING_SECONDS < end)) {
    if (demand.time === bound) throw unavailable();
    return undefined;
  }
  const endpoint = Math.min(end, bound);
  if (endpoint <= 0) throw unavailable();
  return beforeEndpoint(endpoint);
}

function beforeEndpoint(endpoint: number) {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, endpoint);
  view.setBigUint64(0, view.getBigUint64(0) - 1n);
  return view.getFloat64(0);
}

/** Match the nearest representable container tick without entering the next montage segment. */
export function reviewSourceTimeOnGrid(
  time: number,
  start: number,
  end: number,
  resolution: number
): number | null {
  const first = Math.ceil(start * resolution);
  const last = Math.ceil(end * resolution) - 1;
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first > last) return null;
  return Math.min(last, Math.max(first, Math.round(time * resolution))) / resolution;
}

/** Keep strict endpoint lookups outside SDK near-integer timestamp rounding. */
function strictSourceLookup(endpoint: number, resolution?: number): number {
  if (resolution === undefined) return beforeEndpoint(endpoint);
  if (!Number.isFinite(resolution) || resolution <= 0) throw unavailable();
  let tick = Math.floor(endpoint * resolution);
  if (!Number.isSafeInteger(tick)) throw unavailable();
  if (tick / resolution >= endpoint) tick--;
  else if ((tick + 1) / resolution < endpoint) tick++;
  const time = tick / resolution;
  if (!Number.isFinite(time) || time >= endpoint || (tick + 1) / resolution < endpoint)
    throw unavailable();
  return time;
}

/** Both source adapters admit only actual presentation timestamps inside these bounds. */
export function resolvePreviewRetainedRange(
  demand: PreviewSourceDemand,
  physicalEnd: number,
  resolution?: number
) {
  if (demand.rangeFallback === undefined) return undefined;
  validatePreviewSourceDemands([demand]);
  const start = demand.rangeStart!;
  const end = Math.min(demand.rangeEnd!, physicalEnd);
  if (!Number.isFinite(end) || end <= 0 || end <= start) throw unavailable();
  const lastLookup = strictSourceLookup(end, resolution);
  // The cut reader asks for the container floor, including its last picture in an audio tail.
  // MediaBunny snaps floating-point noise around an integer tick before its packet-floor search.
  const ticks = resolution === undefined ? 0 : demand.time * resolution;
  const nearest = Math.round(ticks);
  const nominalTime =
    resolution !== undefined && nearest > 0 && Math.abs(ticks / nearest - 1) < 10 * Number.EPSILON
      ? nearest / resolution
      : demand.time;
  const nominalLookup = nominalTime >= physicalEnd ? lastLookup : nominalTime;
  return { start, end, lastLookup, nominalLookup };
}

export function isPreviewSourceTimestampRetained(
  timestamp: number,
  range: { start: number; end: number }
) {
  return Number.isFinite(timestamp) && timestamp >= range.start && timestamp < range.end;
}

/** Shared explicit source intent; adapters retain their independent membership evidence. */
export function resolvePreviewSourceRequest(
  demand: PreviewSourceDemand,
  end: number,
  leadingSampleTime?: number,
  timeResolution?: number
) {
  validatePreviewSourceDemands([demand]);
  if (!Number.isFinite(end) || end <= 0) throw unavailable();
  const retainedEnd =
    demand.endpoint === 'retained-end' ? Math.min(end, demand.rangeEnd!) : undefined;
  if (
    retainedEnd !== undefined &&
    (retainedEnd <= 0 || (demand.rangeStart !== undefined && retainedEnd <= demand.rangeStart))
  )
    throw unavailable();
  const terminalTime = terminalSourceTime(demand, end);
  const strictEnd =
    retainedEnd ?? (terminalTime === undefined ? undefined : Math.min(end, demand.rangeEnd ?? end));
  const grid = demand.sourceTimeGrid;
  const target =
    grid && timeResolution !== undefined && strictEnd === undefined
      ? reviewSourceTimeOnGrid(
          demand.time,
          Math.max(grid.start, demand.rangeStart ?? 0),
          Math.min(grid.end, demand.rangeEnd ?? end, end),
          timeResolution
        )
      : demand.time;
  if (target === null) throw unavailable();
  const ordinary =
    target < end ? resolvePreviewSourceOrdinaryTime(target, end, leadingSampleTime) : undefined;
  const sampleTime =
    ordinary && ordinary.effectiveTime !== target ? ordinary.effectiveTime : undefined;
  if (
    sampleTime !== undefined &&
    (sampleTime >= end ||
      (demand.rangeStart !== undefined && sampleTime < demand.rangeStart) ||
      (demand.rangeEnd !== undefined && sampleTime >= demand.rangeEnd) ||
      (grid && sampleTime >= grid.end))
  )
    throw unavailable();
  const strictLookup =
    strictEnd === undefined ? undefined : strictSourceLookup(strictEnd, timeResolution);
  const decodeTime = strictLookup ?? sampleTime ?? target;
  const lookupTime = strictLookup ?? ordinary?.lookupTime;
  if (lookupTime === undefined) throw unavailable();
  return { retainedEnd, terminalTime, strictEnd, sampleTime, decodeTime, lookupTime };
}

class PreviewSourceOwner implements PreviewSourceProvider {
  private readonly sources = new Map<string, SourceAsset>();
  private readonly placements = new Set<SourceState>();
  private readonly entries = new Set<SampleEntry>();
  private readonly reading = new Set<SourceState>();
  private bytes = 0;
  private disposed = false;
  private active: Acquisition | null = null;
  private pending: Acquisition | null = null;
  private retainedURLs: ReadonlySet<string> | null = null;

  constructor(
    private readonly open: OpenSource,
    private readonly lookbehind = 0
  ) {}

  async prefetch(
    demands: readonly PreviewSourceDemand[],
    signal: AbortSignal,
    firstUse?: number
  ): Promise<void> {
    validatePreviewSourceDemands(demands);
    const independent = demands.filter((demand) => demand.cursor !== undefined);
    for (const demand of planPreviewSourceSamples(independent).readers.keys()) {
      signal.throwIfAborted();
      if (this.disposed) return;
      const inUse = (other: PreviewSourceDemand) =>
        other.url === demand.url && other.cursor === demand.cursor;
      if (this.active?.demands.some(inUse) || this.pending?.demands.some(inUse)) continue;
      const existing = this.sources.get(demand.url)?.positions.get(demand.cursor);
      if (
        existing?.ahead ||
        existing?.preparing ||
        (!existing &&
          this.placements.size >= EFFECT_RUNTIME_RESOURCE_LIMITS.maxDecodedRasterEntries)
      )
        continue;
      const state = this.source(demand);
      this.forgetInterest(state);
      const done = Promise.withResolvers<void>();
      state.preparing = { demand, ready: done.promise };
      const cancel = () => this.discard(state, true);
      state.interest = {
        firstUse,
        detach() {
          signal.removeEventListener('abort', cancel);
          done.resolve();
        },
      };
      signal.addEventListener('abort', cancel, { once: true });
      try {
        const warmed = await this.readDemand(
          state,
          demand,
          { signal, sampleIdentity: false, interactiveSeek: false },
          true
        );
        if (warmed) warmed.release();
        else cancel();
      } catch (error) {
        cancel();
        throw error;
      } finally {
        delete state.preparing;
        done.resolve();
      }
    }
  }

  async acquire(
    demands: readonly PreviewSourceDemand[],
    signal: AbortSignal,
    options: PreviewSourceAcquireOptions = {}
  ): Promise<PreviewSourceLease | null> {
    signal.throwIfAborted();
    if (this.disposed) throw aborted();
    validatePreviewSourceDemands(demands);
    return new Promise((resolve, reject) => {
      const request: Acquisition = {
        demands: demands.map((demand) => ({
          ...demand,
          ...(demand.sourceTimeGrid ? { sourceTimeGrid: { ...demand.sourceTimeGrid } } : {}),
        })),
        outputTime: options.outputTime,
        discontinuity: options.discontinuity === true,
        interactiveSeek: options.interactiveSeek === true,
        sampleIdentity: options.sampleIdentity === true,
        ...(options.retainSelectedSamples ? { retainedSamples: new Set<SampleEntry>() } : {}),
        signal,
        resolve,
        reject,
        settled: false,
        abort: () => this.reject(request, aborted()),
      };
      signal.addEventListener('abort', request.abort, { once: true });
      if (this.active) {
        if (this.pending) this.reject(this.pending, new PreviewSourceSupersededError());
        this.pending = request;
      } else this.start(request);
    });
  }

  get readingInteractiveSample() {
    const request = this.pending ?? this.active;
    return !!request?.interactiveSeek && !request.settled;
  }

  isOpaque(url: string) {
    return this.sources.get(url)?.stream?.opaque === true;
  }

  retainSources(urls: ReadonlySet<string>): void {
    this.retainedURLs = new Set(urls);
    this.pruneSources();
  }

  private pruneSources(): void {
    if (!this.retainedURLs) return;
    for (const [url, asset] of this.sources) {
      if (this.retainedURLs.has(url) || this.active?.demands.some((demand) => demand.url === url))
        continue;
      this.retireAsset(asset);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.active) this.reject(this.active, aborted());
    if (this.pending) this.reject(this.pending, aborted());
    this.pending = null;
    for (const asset of this.sources.values()) this.retireAsset(asset);
    this.sources.clear();
  }

  private reject(request: Acquisition, error: unknown): void {
    if (request.settled) return;
    request.settled = true;
    request.signal.removeEventListener('abort', request.abort);
    request.reject(error);
  }

  private start(request: Acquisition): void {
    this.active = request;
    void this.execute(request)
      .then(
        (lease) => {
          if (request.settled) lease?.release();
          else {
            request.settled = true;
            request.signal.removeEventListener('abort', request.abort);
            request.resolve(lease);
          }
        },
        (error: unknown) => this.reject(request, error)
      )
      .finally(() => {
        this.active = null;
        this.pruneSources();
        const pending = this.pending;
        this.pending = null;
        if (pending && !pending.settled) this.start(pending);
      });
  }

  private check(request: SourceRead, state?: SourceState): void {
    request.signal.throwIfAborted();
    if (this.disposed || state?.retired) throw aborted();
  }

  private asset(url: string): SourceAsset {
    const existing = this.sources.get(url);
    if (existing) return existing;
    const controller = new AbortController();
    const asset: SourceAsset = {
      url,
      controller,
      positions: new Map(),
      retired: false,
      opening: Promise.resolve(null),
    };
    asset.opening = this.open(url, controller.signal)
      .then((stream) => {
        if (asset.retired) {
          stream?.dispose();
          throw aborted();
        }
        if (stream) {
          asset.stream = stream;
          if (!Number.isFinite(stream.end) || stream.end <= 0) throw unavailable();
        }
        return stream;
      })
      .catch((error: unknown) => {
        this.retireAsset(asset);
        throw error;
      });
    this.sources.set(url, asset);
    return asset;
  }

  private source(demand: PreviewSourceDemand, replace?: SourceState): SourceState {
    const previous = this.sources.get(demand.url)?.positions.get(demand.cursor);
    if (previous && previous !== replace) {
      if (previous.cursor !== undefined) {
        this.placements.delete(previous);
        this.placements.add(previous);
      }
      return previous;
    }
    if (
      !replace &&
      demand.cursor !== undefined &&
      this.placements.size >= EFFECT_RUNTIME_RESOURCE_LIMITS.maxDecodedRasterEntries &&
      !this.reclaimIdlePosition()
    )
      throw new EffectRuntimeResourceError();
    const asset = this.asset(demand.url);
    const position: SourceState = {
      asset,
      cursor: demand.cursor,
      ring: [],
      eof: false,
      retired: false,
    };
    asset.positions.set(demand.cursor, position);
    if (position.cursor !== undefined) this.placements.add(position);
    if (replace) this.discard(replace);
    return position;
  }

  private async requiredPosition(
    demand: PreviewSourceDemand,
    signal: AbortSignal,
    discontinuity: boolean
  ) {
    const state = this.source(demand);
    if (state.ahead) {
      // A seek must never wait for speculation on the old clock.
      if (
        discontinuity ||
        (!demand.readAhead && demand.endpoint !== 'retained-end') ||
        demand.time < (state.ring[0]?.sample.timestamp ?? 0) ||
        demand.time > (state.ring.at(-1)?.sample.timestamp ?? 0) + 0.25
      )
        return this.source(demand, state);
      await state.ahead;
      signal.throwIfAborted();
      if (this.disposed) throw aborted();
      if (state.retired) return this.source(demand);
    }
    const warm = state.preparing;
    if (!warm) {
      this.forgetInterest(state);
      return state;
    }
    // A seek can start its own iterator immediately. Only the exact upcoming input is a dependency.
    if (!samePreviewSourceSample(warm.demand, demand)) return this.source(demand, state);
    await new Promise<void>((resolve) => {
      const done = () => {
        signal.removeEventListener('abort', done);
        resolve();
      };
      if (signal.aborted) return done();
      signal.addEventListener('abort', done, { once: true });
      void warm.ready.then(done);
    });
    signal.throwIfAborted();
    if (this.disposed) throw aborted();
    const required = this.source(demand);
    this.forgetInterest(required);
    return required;
  }

  private forgetInterest(state: SourceState): void {
    state.interest?.detach();
    delete state.interest;
  }

  private discard(state: SourceState, keepRetainedAsset = false): void {
    if (state.retired) return;
    state.retired = true;
    this.forgetInterest(state);
    const asset = state.asset;
    if (asset.positions.get(state.cursor) === state) asset.positions.delete(state.cursor);
    this.placements.delete(state);
    if (state.iterator) void state.iterator.return?.().catch(() => undefined);
    for (const entry of [...state.ring]) this.remove(entry);
    if (!asset.positions.size && !(keepRetainedAsset && this.retainedURLs?.has(asset.url)))
      this.retireAsset(asset);
  }

  private retireAsset(asset: SourceAsset): void {
    if (asset.retired) return;
    asset.retired = true;
    this.sources.delete(asset.url);
    asset.controller.abort();
    asset.stream?.dispose();
    for (const position of asset.positions.values()) this.discard(position);
  }

  private requiresPosition(request: Acquisition | null, position: SourceState): boolean {
    return Boolean(
      request &&
      !request.settled &&
      request.demands.some(
        (demand) => demand.url === position.asset.url && demand.cursor === position.cursor
      )
    );
  }

  private retireDeparted(outputTime: number, used: ReadonlySet<SourceState>): void {
    for (const position of this.placements) {
      if (used.has(position) || this.requiresPosition(this.pending, position)) continue;
      const future = position.interest;
      if (future && (future.firstUse === undefined || future.firstUse > outputTime)) continue;
      this.discard(position, true);
    }
  }

  private reclaimIdlePosition(): boolean {
    for (const position of this.placements) {
      if (
        this.requiresPosition(this.active, position) ||
        this.requiresPosition(this.pending, position)
      )
        continue;
      this.discard(position, true);
      return true;
    }
    return false;
  }

  private remove(entry: SampleEntry): void {
    if (!entry.retained) return;
    entry.retained = false;
    entry.stream.ring = entry.stream.ring.filter((item) => item !== entry);
    entry.sample.close();
    this.releaseStorage(entry);
  }

  private releaseStorage(entry: SampleEntry): void {
    if (!entry.retained && entry.borrowers === 0 && this.entries.delete(entry))
      this.bytes -= entry.bytes;
  }

  private reserve(bytes: number, position: SourceState): void {
    const limits = EFFECT_RUNTIME_RESOURCE_LIMITS;
    if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > limits.maxDecodedRasterBytes)
      throw new EffectRuntimeResourceError();
    while (
      this.bytes + bytes > limits.maxDecodedRasterBytes ||
      this.entries.size >= limits.maxDecodedRasterEntries
    ) {
      if (position.preparing || position.ahead) throw new EffectRuntimeResourceError();
      const unused = [...this.entries].find(
        (entry) =>
          entry.retained &&
          entry.borrowers === 0 &&
          entry !== entry.stream.ring.at(-1) &&
          (entry.stream === position || !this.reading.has(entry.stream))
      );
      if (unused) this.remove(unused);
      else if (!this.reclaimIdlePosition()) throw new EffectRuntimeResourceError();
    }
  }

  private pruneConsumed(
    state: SourceState,
    target: number,
    selected?: SampleEntry,
    retained?: ReadonlySet<SampleEntry>
  ): void {
    const consumed = state.ring.filter(
      (entry) =>
        entry !== selected &&
        entry.nextTimestamp !== null &&
        entry.nextTimestamp <= target &&
        !retained?.has(entry)
    );
    for (const [index, entry] of consumed.entries())
      if (
        index < consumed.length - MAX_LOOKBEHIND_SAMPLES ||
        entry.nextTimestamp! <= target - this.lookbehind
      )
        this.remove(entry);
  }

  private covering(
    state: SourceState,
    lookupTime: number,
    minimumNext: number,
    retainedEnd?: number
  ): SampleEntry | undefined {
    if (retainedEnd !== undefined)
      return state.ring.findLast(
        (item) =>
          item.sample.timestamp < retainedEnd &&
          item.nextTimestamp !== null &&
          item.nextTimestamp >= retainedEnd
      );
    const entry = state.ring.findLast((item) => item.sample.timestamp <= lookupTime);
    return entry?.nextTimestamp !== null &&
      entry?.nextTimestamp !== undefined &&
      minimumNext < entry.nextTimestamp
      ? entry
      : undefined;
  }

  private async restart(state: SourceState, target: number, request: SourceRead): Promise<void> {
    const iterator = state.iterator;
    delete state.iterator;
    // Decoder retirement can need surfaces that these originals still retain.
    for (const entry of [...state.ring]) this.remove(entry);
    try {
      await iterator?.return?.();
    } catch (error) {
      this.discard(state);
      throw error;
    }
    this.check(request, state);
    if (!state.asset.stream) throw aborted();
    state.eof = false;
    state.iterator = state.asset.stream.samples(target, state.asset.stream.end);
  }

  private advanceDuringPaint(state: SourceState, demand: PreviewSourceDemand) {
    const last = state.ring.at(-1);
    const previous = state.ring.at(-2);
    if (
      !demand.readAhead ||
      state.retired ||
      state.ahead ||
      !state.iterator ||
      state.eof ||
      !last ||
      !previous ||
      last.sample.timestamp >= (demand.rangeEnd ?? Infinity) ||
      previous.sample.timestamp > demand.time + ROUNDING_SECONDS
    )
      return;
    const limits = EFFECT_RUNTIME_RESOURCE_LIMITS;
    if (
      this.bytes + last.bytes * 2 > limits.maxDecodedRasterBytes ||
      this.entries.size + 2 > limits.maxDecodedRasterEntries
    )
      return;
    // Use the ordinary bounded ring and iterator. The current lease already owns its samples.
    state.ahead = this.advance(state)
      .catch(() => this.discard(state, true))
      .finally(() => {
        delete state.ahead;
      });
  }

  private async advance(state: SourceState): Promise<void> {
    if (!state.iterator || !state.asset.stream) throw unavailable();
    let result: IteratorResult<VideoSample>;
    try {
      result = await state.iterator.next();
    } catch (error) {
      this.discard(state);
      throw error;
    }
    if (state.retired || this.disposed) {
      if (!result.done) result.value.close();
      throw aborted();
    }
    const last = state.ring.at(-1);
    if (result.done) {
      state.eof = true;
      if (last && state.asset.stream.end > last.sample.timestamp)
        last.nextTimestamp = state.asset.stream.end;
      return;
    }
    const sample = result.value;
    try {
      if (
        !Number.isFinite(sample.timestamp) ||
        sample.timestamp >= state.asset.stream.end ||
        (last && sample.timestamp < last.sample.timestamp)
      )
        throw unavailable();
      const bytes = sample.allocationSize();
      if (last?.sample.timestamp === sample.timestamp) this.remove(last);
      this.reserve(bytes, state);
      const previous = state.ring.at(-1);
      // Replacing a duplicate PTS can expose an older frame across an evicted
      // interval. Its original successor still defines the end of that frame.
      if (previous?.nextTimestamp === null) previous.nextTimestamp = sample.timestamp;
      const entry: SampleEntry = {
        sample,
        nextTimestamp: null,
        bytes,
        borrowers: 0,
        retained: true,
        stream: state,
      };
      state.ring.push(entry);
      this.entries.add(entry);
      this.bytes += bytes;
    } catch (error) {
      sample.close();
      this.discard(state);
      throw error;
    }
  }

  private async select(
    state: SourceState,
    target: number,
    request: SourceRead,
    discontinuity: boolean,
    retainedEnd?: number,
    exactFloor = false
  ): Promise<SampleEntry | undefined> {
    if (!state.asset.stream || target >= state.asset.stream.end) throw unavailable();
    const ordinary = !exactFloor && retainedEnd === undefined;
    const lookupTime = ordinary
      ? resolvePreviewSourceOrdinaryTime(target, state.asset.stream.end).lookupTime
      : target;
    // A borrowed sample can survive eviction of its successor. At the successor
    // timestamp, hover must reconstruct that interval instead of accepting its predecessor.
    const minimumNext =
      ordinary && !request.interactiveSeek ? target - ROUNDING_SECONDS : lookupTime;
    const covered = () => this.covering(state, lookupTime, minimumNext, retainedEnd);
    const cached = covered();
    if (cached) {
      this.pruneConsumed(state, target, cached, request.retainedSamples);
      return cached;
    }
    const decodedThrough = state.ring.at(-1)?.sample.timestamp;
    const hover = ordinary && request.interactiveSeek;
    const skip = hover ? MIN_HOVER_KEYFRAME_SKIP_SECONDS : MIN_FORWARD_KEYFRAME_SKIP_SECONDS;
    // At a join the outgoing cursor can jump to an exclusive end. Use its
    // strict lookup directly, never the independent picture at the boundary.
    const distantEnd =
      request.interactiveSeek &&
      retainedEnd !== undefined &&
      decodedThrough !== undefined &&
      target - decodedThrough >= MIN_HOVER_KEYFRAME_SKIP_SECONDS;
    // Under shared memory pressure the retained samples need not be contiguous.
    const beforeCursor =
      request.interactiveSeek && decodedThrough !== undefined && lookupTime < decodedThrough;
    if (
      !state.iterator ||
      discontinuity ||
      distantEnd ||
      beforeCursor ||
      (state.ring.length > 0 && lookupTime < state.ring[0]!.sample.timestamp)
    ) {
      const reverse = decodedThrough !== undefined && target < decodedThrough;
      const previous = state.ring.at(-2)?.sample.timestamp;
      const interval =
        decodedThrough === undefined || previous === undefined ? 0 : decodedThrough - previous;
      // A reverse seek must not decode a larger aperture than the retained surface capacity.
      const aperture =
        interval > 0
          ? Math.min(this.lookbehind, interval * MAX_LOOKBEHIND_SAMPLES)
          : this.lookbehind;
      let start = reverse ? Math.max(0, target - aperture) : target;
      if (hover && state.asset.stream.keyframeAtOrBefore) {
        const keyframe = await state.asset.stream.keyframeAtOrBefore(target).catch(() => null);
        this.check(request, state);
        if (keyframe !== null && keyframe >= 0 && keyframe <= target) {
          // A sink hides all packets before its start inside the first next().
          // Yield from the key on a cold cursor so cancellation is checked per sample.
          // On reversal, only trim the cache aperture to avoid the previous GOP.
          start = reverse ? Math.max(start, keyframe) : keyframe;
        }
      }
      await this.restart(state, start, request);
    } else if (
      retainedEnd === undefined &&
      !request.retainedSamples &&
      !state.eof &&
      state.asset.stream.keyframeAtOrBefore &&
      decodedThrough !== undefined &&
      target - decodedThrough >= skip
    ) {
      const keyframe = await state.asset.stream.keyframeAtOrBefore(target).catch(() => null);
      this.check(request, state);
      if (keyframe !== null && keyframe <= target && keyframe - decodedThrough >= skip)
        await this.restart(state, keyframe, request);
    }
    while (true) {
      this.check(request, state);
      const entry = covered();
      this.pruneConsumed(state, target, entry, request.retainedSamples);
      if (entry) return entry;
      if (state.eof || (state.ring.length > 0 && lookupTime < state.ring[0]!.sample.timestamp))
        return undefined;
      await this.advance(state);
    }
  }

  /** A preceding sample proves the next PTS is the first admissible one, not an estimate. */
  private async selectRangeFirst(
    state: SourceState,
    range: { start: number; end: number },
    request: SourceRead
  ): Promise<SampleEntry | undefined> {
    const find = () =>
      state.ring.find(
        (entry, index) =>
          isPreviewSourceTimestampRetained(entry.sample.timestamp, range) &&
          (entry.sample.timestamp === range.start ||
            (index > 0 &&
              state.ring[index - 1]!.sample.timestamp < range.start &&
              state.ring[index - 1]!.nextTimestamp === entry.sample.timestamp))
      );
    let first = find();
    if (first) {
      if (first.nextTimestamp === null && !state.eof) {
        await this.advance(state);
        first = find();
      }
      if (first && first.nextTimestamp !== null) return first;
    }
    await this.restart(state, range.start, request);
    while (true) {
      this.check(request, state);
      first = state.ring.find((entry) => entry.sample.timestamp >= range.start);
      if (first && !isPreviewSourceTimestampRetained(first.sample.timestamp, range))
        return undefined;
      if (first && first.nextTimestamp !== null) return first;
      if (state.eof) return undefined;
      this.pruneConsumed(state, range.start, first, request.retainedSamples);
      await this.advance(state);
    }
  }

  private async selectRetainedRange(
    state: SourceState,
    demand: PreviewSourceDemand,
    range: NonNullable<ReturnType<typeof resolvePreviewRetainedRange>>,
    request: SourceRead,
    discontinuity: boolean
  ) {
    // A container tick can round up to the exclusive edit boundary. Looking beyond it would
    // evict the last admissible frame every time a stationary exposure is requested.
    const capped = demand.rangeFallback === 'last' && range.nominalLookup >= range.end;
    const nominal = await this.select(
      state,
      capped ? range.lastLookup : range.nominalLookup,
      request,
      discontinuity,
      capped ? range.end : undefined,
      true
    );
    if (nominal && isPreviewSourceTimestampRetained(nominal.sample.timestamp, range))
      return nominal;
    if (capped) throw unavailable();
    const entry =
      demand.rangeFallback === 'first'
        ? await this.selectRangeFirst(state, range, request)
        : await this.select(state, range.lastLookup, request, false, range.end);
    if (!entry || !isPreviewSourceTimestampRetained(entry.sample.timestamp, range))
      throw unavailable();
    return entry;
  }

  private borrow(entry: SampleEntry): { source: VideoCompositionFrameSource; release(): void } {
    const sample = entry.sample.clone();
    entry.borrowers++;
    let released = false;
    const source = Object.freeze<VideoCompositionFrameSource>({
      sourceWidth: sample.displayWidth,
      sourceHeight: sample.displayHeight,
      orientation: Object.freeze({ rotation: sample.rotation, flip: sample.flip }),
      toVideoFrame: () => sample.toVideoFrame(),
      draw: (context, x, y, width, height) => sample.draw(context, x, y, width, height),
    });
    return {
      source,
      release: () => {
        if (released) return;
        released = true;
        sample.close();
        entry.borrowers--;
        this.releaseStorage(entry);
      },
    };
  }

  private async readDemand(
    state: SourceState,
    demand: PreviewSourceDemand,
    request: SourceRead,
    discontinuity: boolean
  ): Promise<{ binding: PreviewSourceBinding; release(): void } | null> {
    this.reading.add(state);
    try {
      const stream = await state.asset.opening;
      this.check(request, state);
      if (!stream) return null;
      const range = resolvePreviewRetainedRange(demand, stream.end, stream.timeResolution);
      const selection = range
        ? undefined
        : resolvePreviewSourceRequest(
            demand,
            stream.end,
            stream.leadingSampleTime,
            stream.timeResolution
          );
      const { retainedEnd, terminalTime, sampleTime } = selection ?? {};
      const entry = range
        ? await this.selectRetainedRange(state, demand, range, request, discontinuity)
        : await this.select(
            state,
            selection!.decodeTime,
            request,
            discontinuity,
            selection!.strictEnd
          );
      if (!entry) throw unavailable();
      request.retainedSamples?.add(entry);
      if (
        retainedEnd !== undefined &&
        (entry.sample.timestamp >= retainedEnd ||
          entry.nextTimestamp === null ||
          entry.nextTimestamp < retainedEnd ||
          (demand.rangeStart !== undefined && entry.sample.timestamp < demand.rangeStart))
      )
        throw unavailable();
      if (
        terminalTime !== undefined &&
        (entry.nextTimestamp !== stream.end ||
          (demand.rangeStart !== undefined && entry.sample.timestamp < demand.rangeStart) ||
          (demand.rangeEnd !== undefined && entry.sample.timestamp >= demand.rangeEnd))
      )
        throw unavailable();
      if (
        sampleTime !== undefined &&
        Math.abs(entry.sample.timestamp - sampleTime) > ROUNDING_SECONDS
      )
        throw unavailable();
      this.check(request, state);
      const borrower = this.borrow(entry);

      let sampleIdentity: object | undefined;
      if (request.sampleIdentity) {
        entry.identity ??= Object.freeze({});
        sampleIdentity = entry.identity;
      }
      return {
        release: borrower.release,
        binding: Object.freeze({
          source: borrower.source,
          timestamp: entry.sample.timestamp,
          nextTimestamp: entry.nextTimestamp!,
          target: demand.time,
          ...(sampleTime === undefined ? {} : { sampleTime }),
          ...(terminalTime === undefined ? {} : { heldAtEnd: true as const }),
          ...(retainedEnd === undefined ? {} : { heldAtRetainedEnd: true as const }),
          ...(sampleIdentity ? { sampleIdentity } : {}),
          url: demand.url,
        }),
      };
    } finally {
      this.reading.delete(state);
    }
  }

  private async execute(request: Acquisition): Promise<PreviewSourceLease | null> {
    const bindings = new Map<string, PreviewSourceBinding>();
    const borrowers: { release(): void }[] = [];
    const release = () => {
      for (const borrower of borrowers.splice(0)) borrower.release();
    };
    try {
      this.check(request);
      const { sorted, readers } = planPreviewSourceSamples(request.demands);
      const used = new Set<SourceState>();
      // Each position owns its iterator. Unnamed requests keep their sequential read order.
      const positions = new Map<string, PreviewSourceDemand[]>();
      for (const demand of readers.keys()) {
        const key = demand.cursor === undefined ? '' : JSON.stringify([demand.url, demand.cursor]);
        let group = positions.get(key);
        if (!group) {
          group = [];
          positions.set(key, group);
        }
        group.push(demand);
      }
      const readPosition = async (group: readonly PreviewSourceDemand[]) => {
        for (const demand of group) {
          const state = await this.requiredPosition(demand, request.signal, request.discontinuity);
          const entry = await this.readDemand(
            state,
            demand,
            request,
            request.discontinuity && !used.has(state)
          );
          if (!entry) return false;
          used.add(state);
          borrowers.push(entry);
          for (const id of readers.get(demand)!) bindings.set(id, entry.binding);
        }
        return true;
      };
      const unstarted = positions.values();
      let available = true;
      const read = async () => {
        for (const group of unstarted) {
          if (!available) return;
          try {
            if (!(await readPosition(group))) {
              available = false;
              return;
            }
          } catch (error) {
            available = false;
            throw error;
          }
        }
      };
      // Two independent readers can overlap demux/decode. All original and borrowed frames
      // still count against one budget until every reader in this acquisition has drained.
      if (positions.size <= 1) await read();
      else {
        const settled = await Promise.allSettled([read(), read()]);
        for (const reader of settled) if (reader.status === 'rejected') throw reader.reason;
      }
      this.check(request);
      if (!available) {
        // The fallback draws this output, but its complete input list still ends departed reads.
        // Preserve heads named by the request for a later supported output.
        if (request.outputTime !== undefined) {
          for (const demand of request.demands) {
            const state = this.sources.get(demand.url)?.positions.get(demand.cursor);
            if (state) used.add(state);
          }
          this.retireDeparted(request.outputTime, used);
        }
        release();
        return null;
      }
      if (request.outputTime !== undefined) this.retireDeparted(request.outputTime, used);
      for (const demand of readers.keys()) {
        if (!demand.readAhead) continue;
        const state = this.sources.get(demand.url)?.positions.get(demand.cursor);
        if (state && used.has(state)) this.advanceDuringPaint(state, demand);
      }
      const ordered = new Map(sorted.map(({ id }) => [id, bindings.get(id)!]));
      return Object.freeze({ bindings: ordered, release });
    } catch (error) {
      release();
      if (
        error instanceof EffectRuntimeResourceError ||
        (error instanceof DOMException && error.name === 'AbortError')
      )
        throw error;
      throw unavailable(error);
    }
  }
}

/** Construct a bounded sequential source owner, independently of rendering and playback clocks. */
export function createPreviewSourceProvider(
  options: {
    open?: OpenSource;
    preparedPlayback?: boolean | undefined;
    /** Retain a bounded recent decode interval for independent forward and reverse requests. */
    bidirectional?: boolean;
  } = {}
): PreviewSourceProvider {
  const preparedPlayback =
    options.preparedPlayback ?? import.meta.env['VITE_SNIPTALE_PREPARED_PREVIEW'] === '1';
  return new PreviewSourceOwner(
    options.open ?? ((url, signal) => openPreviewSource(url, signal, preparedPlayback)),
    options.bidirectional ? BIDIRECTIONAL_LOOKBEHIND_SECONDS : 0
  );
}
