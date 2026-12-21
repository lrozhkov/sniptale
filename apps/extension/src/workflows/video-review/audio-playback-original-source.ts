import { type ReviewOriginal } from './original-source';
import type { openReviewAudioClipSource, ReviewAudioClipSource } from './audio-clip-source';

type OpenSource = typeof openReviewAudioClipSource;

/** The mounted original and its active placements share the container. Every read keeps its command's cancellation. */
class PreparedOriginal {
  private readonly controller = new AbortController();
  private references = 1;
  private source: ReviewAudioClipSource | undefined;
  readonly ready: Promise<ReviewAudioClipSource | null>;

  constructor(
    readonly file: ReviewOriginal<Blob>,
    open: OpenSource
  ) {
    const signal = this.controller.signal;
    this.ready = Promise.resolve()
      .then(async () => {
        signal.throwIfAborted();
        const source = await open(file, signal);
        if (signal.aborted) {
          source.dispose();
          return null;
        }
        this.source = source;
        return source;
      })
      .catch(() => null);
  }

  release() {
    if (--this.references > 0) return;
    this.controller.abort();
    this.source?.dispose();
  }

  borrow(signal: AbortSignal): Promise<ReviewAudioClipSource | null> {
    signal.throwIfAborted();
    this.references++;
    return new Promise((resolve, reject) => {
      let active = true;
      const release = () => {
        if (!active) return;
        active = false;
        signal.removeEventListener('abort', abort);
        this.release();
      };
      const abort = () => {
        release();
        reject(signal.reason);
      };
      signal.addEventListener('abort', abort, { once: true });
      void this.ready.then((source) => {
        if (!active) return;
        if (!source) {
          release();
          resolve(null);
          return;
        }
        resolve({
          sampleRate: source.sampleRate,
          numberOfChannels: source.numberOfChannels,
          length: source.length,
          async read(start, end, readSignal) {
            if (!active) throw new Error('Original audio reader is closed.');
            return source.read(start, end, AbortSignal.any([signal, readSignal]));
          },
          dispose: release,
        });
      });
    });
  }
}

/** Retain one selected original during passive preparation. A failed warm open leaves foreground admission available. */
export function createReviewPlaybackOriginalSource(open: OpenSource) {
  let current: { source: PreparedOriginal; retire(): void } | undefined;
  return {
    async preload(file: ReviewOriginal<Blob>, signal: AbortSignal) {
      signal.throwIfAborted();
      current?.retire();
      const source = new PreparedOriginal(file, open);
      const retire = () => {
        if (current?.source !== source) return;
        current = undefined;
        signal.removeEventListener('abort', retire);
        source.release();
      };
      current = { source, retire };
      signal.addEventListener('abort', retire, { once: true });
      if (!(await source.ready)) retire();
    },
    async acquire(file: ReviewOriginal<Blob>, signal: AbortSignal) {
      signal.throwIfAborted();
      if (current?.source.file === file) {
        const reader = await current.source.borrow(signal);
        if (reader) return reader;
        signal.throwIfAborted();
      }
      return open(file, signal);
    },
  };
}
