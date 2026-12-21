import { sameReviewValue } from '../../features/video/review/history-value';
import type { ReviewSequence, SequenceSource } from '../../features/video/review/montage/model';
import {
  isSequenceVideo,
  sameSequenceContainer,
} from '../../features/video/review/source-identity';
import { inspectReviewMedia } from './media-index';
import type { ReviewOriginal, ReviewMediaIndex } from './original-source';
import {
  readReviewSequenceMaterial,
  refreshVideoReviewRecordingHistory,
  VideoReviewLoadError,
} from './source';

type History = Awaited<ReturnType<typeof refreshVideoReviewRecordingHistory>>;
type ReadHistory = (signal: AbortSignal) => Promise<History>;

/** Only an admitted member's unavailable bytes may be omitted by live consumers. */
export function isUnavailableSequenceMedia(error: unknown): boolean {
  return error instanceof Error && error.name === 'ReviewSequenceMediaUnavailable';
}

class ReviewSequenceMediaUnavailable extends VideoReviewLoadError {
  override name = 'ReviewSequenceMediaUnavailable';
}

export interface ReviewSequenceOriginal {
  source: SequenceSource;
  file: ReviewOriginal;
  url?: string;
  index?: ReviewMediaIndex;
  history?: ReadHistory;
}

interface Options {
  signal: AbortSignal;
  initial?: ReviewSequenceOriginal;
  retained?: readonly SequenceSource[];
  /** A connected tab can only read through its owning session. */
  resolve?: (source: SequenceSource, signal: AbortSignal) => Promise<ReviewSequenceOriginal>;
  insert?: (mediaId: string, signal: AbortSignal) => Promise<ReviewSequenceOriginal>;
}

function connected(options: Options) {
  return !!options.resolve || (!!options.initial && 'url' in options.initial.file);
}

function trackWork() {
  const pending = new Set<Promise<unknown>>();
  function track<T>(operation: Promise<T>) {
    pending.add(operation);
    const done = () => pending.delete(operation);
    void operation.then(done, done);
    return operation;
  }
  return { track, drain: () => Promise.allSettled(pending) };
}

export interface ReviewSequenceMaterial {
  source: SequenceSource;
  file: ReviewOriginal;
  url: string;
  index(signal: AbortSignal): Promise<ReviewMediaIndex>;
  history: ReadHistory;
}

export interface ReviewSequenceMediaView {
  readonly generation: number;
  read(sourceId: string, signal: AbortSignal): Promise<ReviewSequenceMaterial>;
  release(): void;
}

export interface ReviewSequenceMedia {
  bind(sequence: Pick<ReviewSequence, 'sources'>, signal: AbortSignal): ReviewSequenceMediaView;
  prepareInsert(mediaId: string, signal: AbortSignal): Promise<SequenceSource>;
  dispose(): Promise<void>;
}

/** Pick the first visible clip when possible. A missing file never reassigns the clip itself. */
export async function firstSequenceVideo(
  sequence: ReviewSequence,
  view: ReviewSequenceMediaView,
  signal: AbortSignal
) {
  const first = sequence.tracks.flatMap((track) => track.clips).find((clip) => !clip.cut);
  const videos = sequence.sources.filter(isSequenceVideo);
  const preferred = first && videos.find((source) => source.id === first.sourceId);
  const candidates = preferred
    ? [preferred, ...videos.filter((source) => source !== preferred)]
    : videos;
  for (const source of candidates) {
    try {
      return await view.read(source.id, signal);
    } catch (error) {
      signal.throwIfAborted();
      if (!isUnavailableSequenceMedia(error)) throw error;
    }
  }
  return null;
}

/** An abandoned subscriber never cancels another view of the same immutable bytes. */
function interested<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const cancel = () => reject(signal.reason);
    if (signal.aborted) cancel();
    else signal.addEventListener('abort', cancel, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
  });
}

function sameBytes(a: SequenceSource, b: SequenceSource): boolean {
  return (
    a.assetId === b.assetId &&
    a.size === b.size &&
    a.duration === b.duration &&
    a.width === b.width &&
    a.height === b.height &&
    a.hasAudio === b.hasAudio &&
    sameSequenceContainer(a, b.mimeType)
  );
}

function checkSource(source: SequenceSource, original: ReviewSequenceOriginal): void {
  if (
    !source.mediaId ||
    !sameReviewValue({ ...source, id: original.source.id }, original.source) ||
    source.size !== original.file.size ||
    !sameSequenceContainer(source, original.file.type || source.mimeType)
  )
    throw new VideoReviewLoadError('source', 'changed-source');
}

/** One file, URL and packet index per physical asset. Recording events belong to the media owner. */
function createAsset(options: Options, source: SequenceSource, lifetime: AbortSignal) {
  const local = new AbortController();
  const signal = AbortSignal.any([lifetime, local.signal]);
  const { track, drain } = trackWork();
  const originals = new Map<string, Promise<ReviewSequenceOriginal>>();
  const histories = new Map<string, Promise<History>>();
  let file: ReviewOriginal | undefined;
  let url: string | undefined;
  let owned = false;
  let index: Promise<ReviewMediaIndex> | undefined;
  function accept(item: SequenceSource, original: ReviewSequenceOriginal) {
    signal.throwIfAborted();
    if (!sameBytes(source, item)) throw new VideoReviewLoadError('source', 'changed-source');
    checkSource(item, original);
    if (!file) {
      file = original.file;
      url = original.url ?? ('url' in file ? file.url : undefined);
      const ready = original.index ?? ('url' in file ? file.index : undefined);
      if (ready) index = Promise.resolve(ready);
    }
    return { ...original, file };
  }
  function seed(original: ReviewSequenceOriginal) {
    const admitted = accept(original.source, original);
    originals.set(original.source.mediaId!, Promise.resolve(admitted));
  }
  function open(item: SequenceSource) {
    const mediaId = item.mediaId;
    if (!mediaId) throw new VideoReviewLoadError('source', 'missing-media');
    let task = originals.get(mediaId);
    if (!task) {
      if (connected(options) && !options.resolve)
        throw new VideoReviewLoadError('source', 'unavailable');
      const loaded = options.resolve
        ? options.resolve(item, signal)
        : readReviewSequenceMaterial(mediaId, signal, item);
      task = track(
        loaded.then(
          (value) => accept(item, value),
          (error: unknown) => {
            signal.throwIfAborted();
            if (
              error instanceof VideoReviewLoadError &&
              ((error.reason === 'unavailable' &&
                (error.stage === 'source' || error.stage === 'library')) ||
                (error.stage === 'source' &&
                  (error.reason === 'missing-media' || error.reason === 'changed-source')) ||
                (error.stage === 'metadata' &&
                  (error.reason === 'invalid-metadata' || error.reason === 'missing-track')))
            )
              throw new ReviewSequenceMediaUnavailable(error.stage, error.reason);
            throw error;
          }
        )
      );
      originals.set(mediaId, task);
      void task.catch(() => {
        if (originals.get(mediaId) === task) originals.delete(mediaId);
      });
    }
    return task;
  }
  function readIndex(original: ReviewOriginal) {
    if (!index) {
      const task = track(
        'url' in original
          ? original.index
            ? Promise.resolve(original.index)
            : Promise.reject<ReviewMediaIndex>(
                new VideoReviewLoadError('metadata', 'missing-track')
              )
          : inspectReviewMedia(original, signal)
      );
      index = task;
      void task.catch(() => {
        if (index === task) index = undefined;
      });
    }
    return index;
  }
  function readHistory(original: ReviewSequenceOriginal) {
    const { source: item } = original;
    const id = item.mediaId!;
    let task = histories.get(id);
    if (!task) {
      task = track(
        original.history
          ? original.history(signal)
          : isSequenceVideo(item) &&
              !connected(options) &&
              !('url' in original.file) &&
              id.startsWith('recording:')
            ? refreshVideoReviewRecordingHistory(
                {
                  recordingId: id.slice('recording:'.length),
                  assetId: item.assetId,
                  filename: original.file.name,
                },
                item,
                signal
              )
            : Promise.resolve({ telemetry: null, historyProject: null })
      );
      histories.set(id, task);
      void task.catch(() => {
        if (histories.get(id) === task) histories.delete(id);
      });
    }
    return task;
  }
  async function read(
    item: SequenceSource,
    view: AbortSignal,
    request: AbortSignal
  ): Promise<ReviewSequenceMaterial> {
    const interest = AbortSignal.any([view, request]);
    interest.throwIfAborted();
    const original = await interested(open(item), interest);
    interest.throwIfAborted();
    checkSource(item, original);
    if (url === undefined) {
      if ('url' in original.file) throw new VideoReviewLoadError('source', 'unavailable');
      url = URL.createObjectURL(original.file);
      owned = true;
    }
    return {
      source: item,
      file: original.file,
      url,
      async index(request) {
        const interest = AbortSignal.any([view, request]);
        interest.throwIfAborted();
        if (!isSequenceVideo(item)) throw new VideoReviewLoadError('metadata', 'missing-track');
        return interested(readIndex(original.file), interest);
      },
      async history(request) {
        const interest = AbortSignal.any([view, request]);
        interest.throwIfAborted();
        return interested(readHistory(original), interest);
      },
    };
  }
  return {
    readers: 0,
    read,
    seed,
    async dispose() {
      local.abort();
      await drain();
      if (owned && url !== undefined) URL.revokeObjectURL(url);
    },
  };
}

/** A session or an export holds the outer asset-reader lease until dispose has drained. */
export function createReviewSequenceMedia(options: Options): ReviewSequenceMedia {
  const local = new AbortController();
  const signal = AbortSignal.any([options.signal, local.signal]);
  const assets = new Map<string, ReturnType<typeof createAsset>>();
  const known = new Map<string, SequenceSource>();
  for (const source of options.retained ?? [])
    if (source.mediaId) known.set(source.mediaId, source);
  const { track, drain } = trackWork();
  let generation = 0;
  let prepared: string | undefined;
  function assetFor(source: SequenceSource) {
    let asset = assets.get(source.assetId);
    if (!asset) {
      asset = createAsset(options, source, signal);
      assets.set(source.assetId, asset);
    }
    return asset;
  }
  function retire(id: string) {
    const asset = assets.get(id);
    if (!asset || asset.readers > 0 || id === options.initial?.source.assetId) return;
    assets.delete(id);
    void track(asset.dispose());
  }
  if (options.initial) {
    const original = options.initial;
    assetFor(original.source).seed(original);
    known.set(original.source.mediaId!, original.source);
  }
  const close = () => {
    for (const asset of assets.values()) void track(asset.dispose());
    assets.clear();
    known.clear();
  };
  if (signal.aborted) close();
  else signal.addEventListener('abort', close, { once: true });
  return {
    bind(sequence, caller) {
      const lease = new AbortController();
      const view = AbortSignal.any([signal, caller, lease.signal]);
      view.throwIfAborted();
      const sources = new Map(sequence.sources.map((item) => [item.id, item]));
      // Do not request remote recovery again for every frame of a missing recording.
      // The next view (including Retry) receives a fresh attempt. Transient errors are not cached.
      const missing = new Map<string, ReviewSequenceMediaUnavailable>();
      const ids = new Set<string>();
      for (const source of sources.values()) {
        if (source.mediaId) known.set(source.mediaId, source);
        if (!ids.has(source.assetId)) assetFor(source).readers++;
        ids.add(source.assetId);
      }
      view.addEventListener(
        'abort',
        () => {
          for (const id of ids) {
            const asset = assets.get(id);
            if (asset && --asset.readers === 0) retire(id);
          }
        },
        { once: true }
      );
      return {
        generation: ++generation,
        async read(id, request) {
          view.throwIfAborted();
          request.throwIfAborted();
          const item = sources.get(id);
          if (!item) throw new VideoReviewLoadError('source', 'missing-media');
          const absent = missing.get(id);
          if (absent) throw absent;
          try {
            return await assetFor(item).read(item, view, request);
          } catch (error) {
            if (error instanceof ReviewSequenceMediaUnavailable && error.reason === 'missing-media')
              missing.set(id, error);
            throw error;
          }
        },
        release: () => lease.abort(),
      };
    },
    async prepareInsert(mediaId, caller) {
      const interest = AbortSignal.any([signal, caller]);
      interest.throwIfAborted();
      if (connected(options) && !options.insert)
        throw new VideoReviewLoadError('source', 'unavailable');
      const read = options.insert ?? readReviewSequenceMaterial;
      const original = await interested(track(read(mediaId, interest)), interest);
      interest.throwIfAborted();
      const item = original.source;
      if (item.mediaId !== mediaId) throw new VideoReviewLoadError('source', 'changed-source');
      const previous = known.get(mediaId);
      const source = previous ?? item;
      checkSource(source, original);
      assetFor(source).seed(original);
      known.set(mediaId, source);
      if (prepared && prepared !== item.assetId) retire(prepared);
      prepared = item.assetId;
      return source;
    },
    async dispose() {
      local.abort();
      await drain();
    },
  };
}
