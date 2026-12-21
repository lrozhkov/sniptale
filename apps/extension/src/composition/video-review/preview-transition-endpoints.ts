import { originalSource, type ReviewOriginal } from '../../workflows/video-review/original-source';
import { ALL_FORMATS, EncodedPacketSink, Input, VideoSampleSink } from 'mediabunny';
import type { ReviewCutTransitionPlan } from '../../features/video/review/cuts';
import { EFFECT_RUNTIME_RESOURCE_LIMITS } from '../../features/video/composition/effect-runtime/runtime/resource-limits';
import { createReviewDecodedSampleSink } from '../../workflows/video-review/decoded-video-sample';
import {
  createReviewTransitionFrames,
  reviewTransitionFrameKey,
  type ReviewTransitionFrames,
} from '../../workflows/video-review/cut-transition-frames';

type EndpointAdmission = (bytes: readonly [number, number]) => { release(): void };
type EndpointReservation = ReturnType<EndpointAdmission>;
type PairAdmission = (bytes: readonly [number, number]) => EndpointReservation | undefined;
type EndpointLease = {
  active: boolean;
  retain(): (() => void) | undefined;
};

type EndpointResult = {
  readonly file: ReviewOriginal;
  readonly key: string;
  readonly frames: ReviewTransitionFrames | null;
  readonly allocationBytes: readonly [number, number] | null;
  readonly failed: boolean;
  readonly lease: EndpointLease;
};

type EndpointEntry = {
  readonly key: string;
  readonly attempt: number;
  readonly settled: Promise<void>;
  readonly result: EndpointResult | undefined;
  readonly reclaimable: boolean;
  retire(): void;
};

type EndpointDecoder = {
  readonly ready: Promise<{
    sink: VideoSampleSink;
    config: VideoDecoderConfig | null;
    timeResolution: number;
    packets: EncodedPacketSink | undefined;
  }>;
  dispose(): void;
};

type EndpointDecoderLease = Pick<EndpointDecoder, 'ready'> & {
  release(): void;
  invalidate(): void;
};

/** Ready endpoint storage is bounded and belongs to the physical decoder and admission owner. */
export function createReviewTransitionEndpointOwner(
  file: ReviewOriginal | undefined,
  managed: boolean,
  admit: EndpointAdmission | undefined
) {
  const pairs = new Map<string, EndpointEntry>();
  const interests = new Map<
    EndpointEntry,
    { firstUse: number; signal: AbortSignal; cancel(): void }
  >();
  let selected: EndpointEntry | undefined;
  let reusableDecoder: EndpointDecoder | undefined;
  let residentBytes = 0;
  let residentPairs = 0;
  let estimatedPairBytes = 0;

  const limits = EFFECT_RUNTIME_RESOURCE_LIMITS;
  function usage(foreground: boolean) {
    // A foreground selection can retire cached pixels while a GPU borrower still
    // owns them. The physical reservation is not released until that borrower returns.
    let usedBytes = residentBytes;
    let usedPairs = residentPairs;
    if (foreground) {
      usedBytes = 0;
      usedPairs = 0;
      for (const entry of pairs.values()) {
        const allocation = entry.result?.allocationBytes;
        if (!allocation) continue;
        usedBytes += allocation[0] + allocation[1];
        usedPairs++;
      }
    }
    return { bytes: usedBytes, pairs: usedPairs };
  }

  function makeRoom(bytes: number, firstUse: number, foreground: boolean) {
    const used = usage(foreground);
    const fits = () =>
      used.bytes + bytes <= limits.maxDecodedRasterBytes &&
      2 * (used.pairs + 1) <= limits.maxDecodedRasterEntries;
    if (fits()) return true;
    const victims = [...pairs.values()]
      .filter(
        (entry) =>
          entry !== selected &&
          !!entry.result?.allocationBytes &&
          (foreground || entry.reclaimable) &&
          (foreground || (interests.get(entry)?.firstUse ?? Infinity) > firstUse)
      )
      .sort(
        (a, b) =>
          (interests.get(b)?.firstUse ?? Infinity) - (interests.get(a)?.firstUse ?? Infinity)
      );
    const retire: EndpointEntry[] = [];
    for (const entry of victims) {
      const allocation = entry.result!.allocationBytes!;
      used.bytes -= allocation[0] + allocation[1];
      used.pairs--;
      retire.push(entry);
      if (fits()) break;
    }
    // Do not evict ready advisory work if borrowed or earlier resources would
    // prevent admission even after every eligible eviction.
    if (!fits() && !foreground) return false;
    for (const entry of retire) remove(entry);
    return fits();
  }

  function reservePair(key: string, bytes: readonly [number, number]) {
    const size = bytes[0] + bytes[1];
    estimatedPairBytes = size;
    const entry = pairs.get(key);
    const foreground = !!entry && entry === selected;
    const firstUse = entry ? (interests.get(entry)?.firstUse ?? Infinity) : Infinity;
    if (!makeRoom(size, firstUse, foreground) && !foreground) return;
    const reservation = admit?.(bytes);
    residentBytes += size;
    residentPairs++;
    let released = false;
    return {
      release() {
        if (released) return;
        released = true;
        residentBytes -= size;
        residentPairs--;
        reservation?.release();
      },
    };
  }

  function acquireDecoder(source: ReviewOriginal): EndpointDecoderLease {
    const decoder = reusableDecoder ?? openEndpointDecoder(source, managed);
    if (managed) reusableDecoder = decoder;
    return {
      ready: decoder.ready,
      release() {
        if (!managed) decoder.dispose();
      },
      invalidate() {
        if (reusableDecoder === decoder) reusableDecoder = undefined;
        decoder.dispose();
      },
    };
  }

  function releaseInterest(entry: EndpointEntry) {
    const interest = interests.get(entry);
    if (!interest) return;
    interest.signal.removeEventListener('abort', interest.cancel);
    interests.delete(entry);
  }

  function remove(entry: EndpointEntry) {
    if (pairs.get(entry.key) !== entry) return;
    pairs.delete(entry.key);
    releaseInterest(entry);
    if (selected === entry) selected = undefined;
    entry.retire();
  }

  function retainInterest(
    entry: EndpointEntry,
    plan: ReviewCutTransitionPlan,
    signal: AbortSignal
  ) {
    if (entry === selected) return;
    const firstUse = plan.seam - plan.before;
    const current = interests.get(entry);
    if (current?.signal === signal && current.firstUse <= firstUse) return;
    releaseInterest(entry);
    const cancel = () => {
      releaseInterest(entry);
      if (entry !== selected && !entry.result?.frames) remove(entry);
    };
    interests.set(entry, { firstUse, signal, cancel });
    signal.addEventListener('abort', cancel, { once: true });
  }

  return {
    read(key: string) {
      const result = pairs.get(key)?.result;
      return result?.lease.active ? result : null;
    },
    select(plan: ReviewCutTransitionPlan, attempt: number) {
      if (!file) return;
      const key = reviewTransitionFrameKey(plan);
      // A foreground selection supersedes incomplete speculative decoding of another key.
      for (const entry of pairs.values()) {
        if (entry.key !== key && !entry.result) remove(entry);
      }
      const existing = pairs.get(key);
      if (
        existing?.attempt === attempt &&
        (!existing.result || existing.result.frames || existing.result.failed)
      ) {
        // Only selection changes residency order. Speculative reads do not evict the active pair.
        pairs.delete(key);
        pairs.set(key, existing);
        releaseInterest(existing);
        selected = existing;
        return existing;
      }
      if (existing) remove(existing);
      if (!managed) {
        const oldest = pairs.values().next().value;
        if (oldest) remove(oldest);
      }
      const entry = openEndpointPair(
        file,
        plan,
        key,
        attempt,
        managed,
        managed ? (bytes) => reservePair(key, bytes) : undefined,
        acquireDecoder(file)
      );
      pairs.set(key, entry);
      selected = entry;
      return entry;
    },
    retainReady(plan: ReviewCutTransitionPlan, attempt: number, signal: AbortSignal) {
      const entry = pairs.get(reviewTransitionFrameKey(plan));
      if (!managed || signal.aborted || entry?.attempt !== attempt || !entry.result?.frames)
        return false;
      retainInterest(entry, plan, signal);
      return true;
    },
    prepare(
      plan: ReviewCutTransitionPlan,
      attempt: number,
      signal: AbortSignal
    ): Promise<void> | false | undefined {
      if (!managed || !file || signal.aborted) return false;
      const key = reviewTransitionFrameKey(plan);
      const existing = pairs.get(key);
      if (
        existing?.attempt === attempt &&
        (!existing.result || existing.result.frames || existing.result.failed)
      ) {
        if (!existing.result || existing.result.frames) retainInterest(existing, plan, signal);
        return existing.result ? false : existing.settled;
      }
      if ([...pairs.values()].some((entry) => !entry.result)) return;
      if (existing) remove(existing);
      if (!makeRoom(estimatedPairBytes, plan.seam - plan.before, false)) return;
      const entry = openEndpointPair(
        file,
        plan,
        key,
        attempt,
        managed,
        (bytes) => reservePair(key, bytes),
        acquireDecoder(file)
      );
      pairs.set(key, entry);
      retainInterest(entry, plan, signal);
      return entry.settled.then(() => {
        if (!entry.result?.frames) {
          releaseInterest(entry);
          if (entry.result && !entry.result.failed) remove(entry);
        }
      });
    },
    releaseSelection(entry: EndpointEntry) {
      if (selected === entry) selected = undefined;
      if (!managed || !entry.result?.frames) remove(entry);
    },
    prune(keys: ReadonlySet<string>) {
      for (const entry of pairs.values()) {
        if (!keys.has(entry.key)) remove(entry);
      }
      if (!keys.size) {
        reusableDecoder?.dispose();
        reusableDecoder = undefined;
      }
    },
    dispose() {
      for (const entry of pairs.values()) remove(entry);
      reusableDecoder?.dispose();
      reusableDecoder = undefined;
    },
  };
}

/** The input can outlive a pair of independently owned decoded samples. */
function openEndpointDecoder(file: ReviewOriginal, managed: boolean): EndpointDecoder {
  const input = new Input({ source: originalSource(file), formats: ALL_FORMATS });
  const controller = new AbortController();
  const ready = (async () => {
    const track = await input.getPrimaryVideoTrack();
    controller.signal.throwIfAborted();
    if (!track) throw new Error('Video track unavailable.');
    const timeResolution = await track.getTimeResolution();
    controller.signal.throwIfAborted();
    const config = await track.getDecoderConfig();
    controller.signal.throwIfAborted();
    const sink = new VideoSampleSink(track);
    const packets =
      managed && typeof sink.samplesAtTimestamps === 'function'
        ? new EncodedPacketSink(track)
        : undefined;
    return { sink, config, timeResolution, packets };
  })();
  return {
    ready,
    dispose() {
      if (controller.signal.aborted) return;
      controller.abort();
      input.dispose();
    },
  };
}

function openEndpointPair(
  file: ReviewOriginal,
  plan: ReviewCutTransitionPlan,
  key: string,
  attempt: number,
  managed: boolean,
  admit: PairAdmission | undefined,
  decoder: EndpointDecoderLease
): EndpointEntry {
  const controller = new AbortController();
  let owner: ReturnType<typeof createReviewTransitionFrames> | null = null;
  let reservation: { release(): void } | undefined;
  let result: EndpointResult | undefined;
  let borrowers = 0;
  let disposed = false;
  const disposeRetired = () => {
    if (lease.active || borrowers || disposed) return;
    disposed = true;
    owner?.dispose();
    reservation?.release();
    decoder.release();
  };
  const lease: EndpointLease = {
    active: true,
    retain() {
      if (!lease.active) return;
      borrowers++;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        borrowers--;
        disposeRetired();
      };
    },
  };
  const settled = (async () => {
    try {
      const { sink, config, timeResolution, packets } = await decoder.ready;
      controller.signal.throwIfAborted();
      const decoded = createReviewDecodedSampleSink(sink, controller.signal, config);
      owner = createReviewTransitionFrames(
        packets
          ? {
              ...decoded,
              packetAt: (time) =>
                packets.getPacket(time, { metadataOnly: true, skipLiveWait: true }),
            }
          : decoded,
        controller.signal,
        timeResolution,
        { batch: managed && typeof sink.samplesAtTimestamps === 'function' }
      );
      const frames = await owner.load(plan);
      controller.signal.throwIfAborted();
      const allocationBytes = managed && frames ? transitionAllocation(frames) : null;
      if (allocationBytes) reservation = admit?.(allocationBytes);
      if (allocationBytes && !reservation) {
        owner.dispose();
        owner = null;
        result = { file, key, frames: null, allocationBytes: null, failed: false, lease };
        return;
      }
      result = { file, key, frames, allocationBytes, failed: !frames, lease };
      if (managed && !frames) decoder.invalidate();
    } catch {
      owner?.dispose();
      owner = null;
      reservation?.release();
      reservation = undefined;
      if (managed) decoder.invalidate();
      if (!controller.signal.aborted)
        result = { file, key, frames: null, allocationBytes: null, failed: true, lease };
    }
  })();
  return {
    key,
    attempt,
    settled,
    get result() {
      return result;
    },
    get reclaimable() {
      return borrowers === 0;
    },
    retire() {
      if (!lease.active) return;
      lease.active = false;
      controller.abort();
      // An in-flight read owns the physical decoder until it settles. A new selection
      // must not wait for that read or share its cancelled input.
      if (managed && !result) decoder.invalidate();
      disposeRetired();
    },
  };
}

function transitionAllocation(frames: ReviewTransitionFrames): readonly [number, number] {
  const left = frames.left.allocationSize?.();
  const right = frames.right.allocationSize?.();
  if (
    left === undefined ||
    right === undefined ||
    ![left, right, left + right].every((bytes) => Number.isSafeInteger(bytes) && bytes > 0)
  )
    throw new Error('Transition allocation unavailable');
  return [left, right];
}
