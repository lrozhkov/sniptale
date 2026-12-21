import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  EncodedPacketSink,
  Input,
  Mp4OutputFormat,
  Output,
  WebMOutputFormat,
  type EncodedPacket,
  type EncodedVideoPacketSource,
  type VideoSample,
} from 'mediabunny';
import { createSha256BytesDigest, createSha256Digest } from '@sniptale/platform/security/digest';
import {
  beginVideoPreviewCacheJob,
  commitVideoPreviewCacheRecord,
  loadVideoPreviewCacheRecord,
  deleteVideoPreviewCacheRecord,
  VIDEO_PREVIEW_CACHE_MAX_AGE_MS,
  VIDEO_PREVIEW_CACHE_MAX_BYTES,
  VIDEO_PREVIEW_CACHE_SCHEMA_VERSION,
  type VideoPreviewCacheJobToken,
  type VideoPreviewCacheRecord,
  type VideoPreviewCacheSegment,
} from '../../composition/persistence/video-preview-cache';
import {
  runWithDurableAssetLifecycleLock,
  runWithPersistenceMutationTransition,
} from '../../composition/persistence/infrastructure/mutation-barrier';
import { createReviewVideoSampleSource, type ReviewSampleVideoSettings } from './media-output';
import { cleanupReviewExportFailure } from './export-diagnostics';

export interface ReviewExportCheckpointIdentity {
  projectId: string;
  storageKey: string;
  mediaDependencies?: readonly string[];
  token: VideoPreviewCacheJobToken;
}

interface ReviewExportCheckpointFrame {
  timestamp: number;
  duration: number;
}

export interface ReviewExportCheckpointRange {
  index: number;
  startFrame: number;
  frames: readonly ReviewExportCheckpointFrame[];
}

type EncodedChunk = {
  packets: EncodedPacket[];
  config: VideoDecoderConfig;
};

const CHUNK_SECONDS = 5;
const CHECKPOINT_FORMAT_VERSION = 1;

/** A segmented encoder may not be able to share one final decoder configuration. */
export class ReviewExportCheckpointIncompatible extends Error {}

/** A fresh direct writer is safe only after the checkpoint writer has been fully aborted. */
export async function withReviewCheckpointFallback<T>(
  identity: ReviewExportCheckpointIdentity | undefined,
  signal: AbortSignal,
  run: (identity: ReviewExportCheckpointIdentity | undefined) => Promise<T>,
  resetProgress: () => void
): Promise<T> {
  try {
    return await run(identity);
  } catch (error) {
    // An aggregate cleanup failure must never be hidden by a second writer.
    let cause = error;
    for (
      let depth = 0;
      depth < 8 && cause instanceof Error && !(cause instanceof AggregateError);
      depth++
    ) {
      if (identity && cause instanceof ReviewExportCheckpointIncompatible) {
        signal.throwIfAborted();
        resetProgress();
        return run(undefined);
      }
      cause = cause.cause;
    }
    throw error;
  }
}

export function reviewCheckpointFrameCount(fps: number) {
  return Math.max(1, Math.round(fps * CHUNK_SECONDS));
}

/** The accepted content, source incarnation and selected output config identify an immutable render. */
export async function reviewExportCheckpointKey(basis: unknown) {
  return createSha256Digest(
    JSON.stringify(['gallery-export-checkpoint', CHECKPOINT_FORMAT_VERSION, basis])
  );
}

/** Begin before source admission, so deletion and erasure invalidate every existing attempt. */
export async function beginReviewExportCheckpoint() {
  try {
    return await runWithPersistenceMutationTransition(() =>
      runWithDurableAssetLifecycleLock(() => beginVideoPreviewCacheJob())
    );
  } catch {
    return undefined;
  }
}

/** Two tabs must not mix independently selected encoder configurations for one result. */
export async function withReviewExportCheckpoint<T>(
  identity: ReviewExportCheckpointIdentity | undefined,
  operation: (identity: ReviewExportCheckpointIdentity | undefined) => Promise<T>
): Promise<T> {
  if (!identity || typeof navigator === 'undefined' || !navigator.locks)
    return operation(undefined);
  let entered = false;
  try {
    return await navigator.locks.request(
      `sniptale:review-export:${identity.storageKey}`,
      { mode: 'exclusive', ifAvailable: true },
      (lock) => {
        entered = true;
        return operation(lock ? identity : undefined);
      }
    );
  } catch (error) {
    if (entered) throw error;
    return operation(undefined);
  }
}

function chunkEnd(range: ReviewExportCheckpointRange) {
  const last = range.frames.at(-1)!;
  return last.timestamp + last.duration;
}

/** Exact result-time work already retained; coalesce adjacent encoded chunks. */
export function reviewRetainedTimeRanges(
  ranges: Iterable<ReviewExportCheckpointRange>,
  retained: ReadonlySet<number>
) {
  const result: Array<{ start: number; end: number }> = [];
  if (!retained.size) return result;
  for (const range of ranges) {
    if (!retained.has(range.index)) continue;
    const start = range.frames[0]!.timestamp;
    const end = chunkEnd(range);
    const previous = result.at(-1);
    if (previous && start <= previous.end + 1e-6) previous.end = Math.max(previous.end, end);
    else result.push({ start, end });
  }
  return result;
}

function codecDescription(config: VideoDecoderConfig) {
  const description = config.description;
  if (!description) return null;
  const bytes = ArrayBuffer.isView(description)
    ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength)
    : new Uint8Array(description);
  return Array.from(bytes);
}

function sameDecoderConfig(left: VideoDecoderConfig, right: VideoDecoderConfig) {
  return (
    left.codec === right.codec &&
    left.codedWidth === right.codedWidth &&
    left.codedHeight === right.codedHeight &&
    JSON.stringify(codecDescription(left)) === JSON.stringify(codecDescription(right))
  );
}

/** Check the physical encoded chunk against the exact scheduled clocks in decode order. */
async function readChunk(args: {
  blob: Blob;
  range: ReviewExportCheckpointRange;
  settings: ReviewSampleVideoSettings;
  width: number;
  height: number;
  signal: AbortSignal;
}): Promise<EncodedChunk> {
  const input = new Input({ source: new BlobSource(args.blob), formats: ALL_FORMATS });
  const dispose = () => input.dispose();
  args.signal.addEventListener('abort', dispose, { once: true });
  try {
    const track = await input.getPrimaryVideoTrack();
    args.signal.throwIfAborted();
    if (
      !track ||
      track.codec !== args.settings.codec ||
      (await track.getDisplayWidth()) !== args.width ||
      (await track.getDisplayHeight()) !== args.height ||
      (await input.getAudioTracks()).length !== 0
    )
      throw new Error('Invalid export checkpoint track.');
    const config = await track.getDecoderConfig();
    if (!config) throw new Error('Invalid export checkpoint codec configuration.');
    const resolution = await track.getTimeResolution();
    const tolerance = Math.max(2 / 1e6, 1 / resolution);
    const startTime = args.range.frames[0]!.timestamp;
    const packets: EncodedPacket[] = [];
    const seen = new Set<number>();
    const sink = new EncodedPacketSink(track);
    for await (const packet of sink.packets()) {
      args.signal.throwIfAborted();
      if (!packets.length && packet.type !== 'key')
        throw new Error('Export checkpoint must start with a key frame.');
      const timestamp = packet.timestamp + startTime;
      // The demuxer rounds hardware encoder timestamps to the container's grid.
      // Decode order can differ from presentation order, so identify each scheduled frame.
      const index = args.range.frames.findIndex(
        (frame) => Math.abs(frame.timestamp - timestamp) <= tolerance
      );
      if (index < 0 || seen.has(index)) throw new Error('Export checkpoint frame clock changed.');
      const frame = args.range.frames[index]!;
      seen.add(index);
      packets.push(packet.clone({ timestamp: frame.timestamp, duration: frame.duration }));
    }
    if (seen.size !== args.range.frames.length)
      throw new Error('Export checkpoint frame coverage is incomplete.');
    return { config, packets };
  } finally {
    args.signal.removeEventListener('abort', dispose);
    input.dispose();
  }
}

async function encodeChunk(args: {
  settings: ReviewSampleVideoSettings;
  container: 'mp4' | 'webm';
  range: ReviewExportCheckpointRange;
  signal: AbortSignal;
  render(output: { add(sample: VideoSample): Promise<void> }): Promise<number>;
}) {
  const target = new BufferTarget();
  const output = new Output({
    target,
    format:
      args.container === 'mp4'
        ? new Mp4OutputFormat({ fastStart: 'in-memory' })
        : new WebMOutputFormat(),
  });
  const video = createReviewVideoSampleSource(args.settings);
  output.addVideoTrack(video);
  let count = 0;
  const startTime = args.range.frames[0]!.timestamp;
  const abort = () => {
    void output.cancel().catch(() => undefined);
  };
  args.signal.addEventListener('abort', abort, { once: true });
  try {
    args.signal.throwIfAborted();
    await output.start();
    const rendered = await args.render({
      async add(sample) {
        args.signal.throwIfAborted();
        const expected = args.range.frames[count++];
        if (
          !expected ||
          Math.abs(sample.timestamp - expected.timestamp) > 2e-6 ||
          Math.abs(sample.duration - expected.duration) > 2e-6
        )
          throw new ReviewExportCheckpointIncompatible(
            'Export checkpoint renderer changed the frozen frame schedule.'
          );
        const local = sample.clone();
        try {
          local.setTimestamp(expected.timestamp - startTime);
          local.setDuration(expected.duration);
          await video.add(local, count === 1 ? { keyFrame: true } : undefined);
        } finally {
          local.close();
        }
      },
    });
    if (count !== args.range.frames.length || rendered !== count)
      throw new ReviewExportCheckpointIncompatible(
        'Export checkpoint rendered incomplete frame coverage.'
      );
    video.close();
    await output.finalize();
    args.signal.throwIfAborted();
    if (!target.buffer) throw new Error('Export checkpoint output is missing.');
    return new Blob([target.buffer], { type: `video/${args.container}` });
  } catch (error) {
    return cleanupReviewExportFailure(error, () => output.cancel());
  } finally {
    args.signal.removeEventListener('abort', abort);
  }
}

/** Completed chunks own encoded pixels only. The final mux and continuous audio are freshly produced. */
export async function openReviewExportCheckpoint(args: {
  identity: ReviewExportCheckpointIdentity;
  settings: ReviewSampleVideoSettings;
  container: 'mp4' | 'webm';
  width: number;
  height: number;
  frameCount: number;
  signal: AbortSignal;
}) {
  const { identity, settings, signal } = args;
  if (
    args.width > 4096 ||
    args.height > 4096 ||
    args.width * args.height > 3840 * 2160 ||
    args.width % 2 !== 0 ||
    args.height % 2 !== 0 ||
    !Number.isSafeInteger(args.frameCount) ||
    args.frameCount <= 0
  )
    return null;
  const now = Date.now();
  const record: VideoPreviewCacheRecord = {
    purpose: 'export',
    ...(identity.mediaDependencies ? { mediaDependencies: [...identity.mediaDependencies] } : {}),
    schemaVersion: VIDEO_PREVIEW_CACHE_SCHEMA_VERSION,
    projectId: identity.projectId,
    storageKey: identity.storageKey,
    contentRevision: identity.storageKey,
    mimeType: args.container === 'mp4' ? 'video/mp4' : 'video/webm',
    codec: settings.fullCodecString,
    width: args.width,
    height: args.height,
    fps: settings.frameRate,
    range: { startFrame: 0, endFrame: args.frameCount },
    createdAt: now,
    lastAccessedAt: now,
    byteLength: 0,
    segments: [],
  };
  let previous: VideoPreviewCacheRecord | null;
  try {
    previous = await loadVideoPreviewCacheRecord(identity.storageKey);
  } catch {
    return null;
  }
  signal.throwIfAborted();
  const reusable =
    previous?.purpose === 'export' &&
    JSON.stringify(previous.mediaDependencies) === JSON.stringify(record.mediaDependencies) &&
    previous.projectId === record.projectId &&
    previous.contentRevision === record.contentRevision &&
    previous.mimeType === record.mimeType &&
    previous.codec === record.codec &&
    previous.width === record.width &&
    previous.height === record.height &&
    previous.fps === record.fps &&
    previous.range.startFrame === 0 &&
    previous.range.endFrame === record.range.endFrame &&
    now >= previous.lastAccessedAt &&
    now - previous.lastAccessedAt < VIDEO_PREVIEW_CACHE_MAX_AGE_MS;
  if (previous && !reusable) {
    try {
      await deleteVideoPreviewCacheRecord(identity.token, identity.storageKey);
    } catch {
      return null;
    }
  }
  const cached = new Map(
    (reusable ? previous!.segments : []).map((segment) => [segment.index, segment])
  );
  let cacheWritable = true;
  let config: VideoDecoderConfig | undefined;
  const checked = async (range: ReviewExportCheckpointRange): Promise<EncodedChunk | null> => {
    const stored = cached.get(range.index);
    if (
      !stored ||
      stored.startFrame !== range.startFrame ||
      stored.endFrame !== range.startFrame + range.frames.length
    )
      return null;
    try {
      if (
        (await createSha256BytesDigest(new Uint8Array(await stored.blob.arrayBuffer()))) !==
        stored.fingerprint
      )
        return null;
      return await readChunk({ ...args, blob: stored.blob, range });
    } catch {
      signal.throwIfAborted();
      return null;
    }
  };
  return {
    /** Determine all independently valid, compatible chunks before opening the source decoder. */
    async retainedRanges(ranges: Iterable<ReviewExportCheckpointRange>) {
      const retained = new Set<number>();
      for (const range of ranges) {
        const chunk = await checked(range);
        if (!chunk || (config && !sameDecoderConfig(config, chunk.config))) continue;
        config ??= chunk.config;
        retained.add(range.index);
      }
      config = undefined;
      return retained;
    },
    async write(argsForChunk: {
      range: ReviewExportCheckpointRange;
      render(output: { add(sample: VideoSample): Promise<void> }): Promise<number>;
      source: EncodedVideoPacketSource;
      beforePacket?(until: number): Promise<void>;
      allowCached: boolean;
      onReused?(end: number): void;
    }) {
      const { range } = argsForChunk;
      signal.throwIfAborted();
      let chunk = argsForChunk.allowCached ? await checked(range) : null;
      const reused = !!chunk;
      if (argsForChunk.allowCached && !chunk)
        throw new ReviewExportCheckpointIncompatible(
          'Verified checkpoint chunk is no longer readable.'
        );
      if (!chunk) {
        const blob = await encodeChunk({ ...args, range, render: argsForChunk.render });
        try {
          chunk = await readChunk({ ...args, blob, range });
        } catch (error) {
          signal.throwIfAborted();
          await deleteVideoPreviewCacheRecord(identity.token, identity.storageKey).catch(
            () => undefined
          );
          throw new ReviewExportCheckpointIncompatible(
            'Independent export chunk is incompatible.',
            { cause: error }
          );
        }
        if (cacheWritable && blob.size <= VIDEO_PREVIEW_CACHE_MAX_BYTES) {
          // A finalized, verified chunk is durable before it can enter the final mux.
          const segment: VideoPreviewCacheSegment = {
            blob,
            index: range.index,
            startFrame: range.startFrame,
            endFrame: range.startFrame + range.frames.length,
            fingerprint: await createSha256BytesDigest(new Uint8Array(await blob.arrayBuffer())),
          };
          try {
            await commitVideoPreviewCacheRecord(identity.token, {
              ...record,
              segments: [segment],
              byteLength: blob.size,
            });
          } catch {
            cacheWritable = false;
            signal.throwIfAborted();
          }
        }
      }
      if (config && !sameDecoderConfig(config, chunk.config)) {
        // The final container cannot silently mix incompatible decoder configurations.
        await deleteVideoPreviewCacheRecord(identity.token, identity.storageKey).catch(
          () => undefined
        );
        throw new ReviewExportCheckpointIncompatible(
          'Export checkpoint encoder configuration changed.'
        );
      }
      config ??= chunk.config;
      for (const packet of chunk.packets) {
        signal.throwIfAborted();
        await argsForChunk.beforePacket?.(packet.timestamp + packet.duration);
        await argsForChunk.source.add(packet, { decoderConfig: config });
      }
      if (reused) argsForChunk.onReused?.(chunkEnd(range));
      return chunk.packets.length;
    },
  };
}
