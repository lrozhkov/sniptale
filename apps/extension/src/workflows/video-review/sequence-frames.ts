import { sameReviewValue } from '../../features/video/review/history-equality';
import type { QuickEditUiState } from '../../features/video/review/advanced/types';
import { hasSourceImageFilters } from '../../features/image-filters/contract';
import type { ReviewAnnotationEffectSnapshot } from '../../features/video/review/annotation-effects/types';
import { retainValidJoins } from '../../features/video/review/montage/appearance';
import { applyTrim, changeSpeed, retainEmptyGaps } from '../../features/video/review/montage/clips';
import { clipEnd, previousInstant } from '../../features/video/review/montage/clock';
import { needsSequenceEventProjection } from '../../features/video/review/montage/events';
import { requiresLayerComposition } from '../../features/video/review/montage/materials';
import type { ReviewSequence, SequenceClip } from '../../features/video/review/montage/model';
import { createSequenceProjection } from '../../features/video/review/montage/projection';
import type { ReviewDocument } from '../../features/video/review/types';
import type {
  PreviewSourceAcquireOptions,
  PreviewSourceDemand,
  PreviewSourceLease,
  PreviewSourceProvider,
} from '../video/preview-source';
import { sequenceFocus } from './sequence-graphics';
import { isUnavailableSequenceMedia } from './sequence-media';
import type { createSequenceDrawing } from './sequence-draw';

import type { SequenceObservation, ReviewSequenceExecution } from './sequence-frame-types';
export type {
  ReviewSequenceExecution,
  SequenceFrame,
  SequenceLayerSample,
  SequenceLayerContext,
} from './sequence-frame-types';

export function prepareSequenceExecution(
  sequence: ReviewSequence,
  canvas: ReviewSequenceExecution['canvas'],
  media: ReviewSequenceExecution['media'],
  content?: ReviewDocument['advancedContent'],
  snapshots?: readonly ReviewAnnotationEffectSnapshot[],
  ui?: QuickEditUiState
): ReviewSequenceExecution {
  // Encoders and the preview provider accept integer microseconds. If a click or
  // a rate change leaves a sub-tick fraction, the incoming frame owns the shared tick.
  const boundaries = new Map<number, number>();
  for (const track of sequence.tracks)
    for (const clip of track.clips) {
      if (clip.cut?.mode === 'ripple') continue;
      for (const edge of [clip.start, clipEnd(clip)]) {
        const tick = Math.round(edge * 1e6);
        boundaries.set(tick, Math.max(boundaries.get(tick) ?? 0, edge));
      }
    }
  // Legacy projects compose at capture size, then crop the entire scene.
  const layout =
    sequence.canvasLayout && ui?.mode !== 'basic' && !content?.canvas?.crop
      ? content?.canvas
      : undefined;
  const visuals =
    requiresLayerComposition(sequence) ||
    !!(layout && (layout.width !== canvas.width || layout.height !== canvas.height));
  if (layout) canvas = layout;
  return {
    sequence,
    boundaries,
    projection: createSequenceProjection(sequence, content, canvas),
    canvas: { width: canvas.width, height: canvas.height },
    media,
    ...(visuals || needsSequenceEventProjection(sequence)
      ? { layerContext: { sequence, media, content, snapshots, ui, eventsOnly: !visuals } }
      : {}),
  };
}

export type ClipResizePreview = {
  partner?: SequenceClip;
  /** Sample inside a fade, independently of the timeline guide at its opaque end. */
  fadeSample?: number;
  trackId: string;
  clip: SequenceClip;
  edge: 'start' | 'end';
};

/** Stay one microsecond inside the exclusive end on the frame provider's clock. */
export function clipResizeTime({ clip, edge, fadeSample }: ClipResizePreview) {
  if (fadeSample !== undefined)
    return Math.max(clip.start, Math.min(clipEnd(clip) - 1e-6, fadeSample));
  return edge === 'start' ? clip.start : Math.max(clip.start, clipEnd(clip) - 1e-6);
}

/** Resolve only the requested advisory frame against the temporary trim or stretch. */
export function previewClipResize(base: ReviewSequenceExecution, draft: ClipResizePreview) {
  const { clip, trackId, edge } = draft;
  const sequence = {
    ...base.sequence,
    tracks: base.sequence.tracks.map((track) => {
      if (track.id !== trackId) return track;
      const original = track.clips.find((item) => item.id === clip.id);
      if (!original || original.sourceId !== clip.sourceId) throw new RangeError('missing-clip');
      // Only a stretch keeps both source boundaries. A trim can add a separate 1× piece.
      const stretched =
        clip.sourceStart === original.sourceStart &&
        clip.sourceEnd === original.sourceEnd &&
        (clip.rate !== original.rate || !sameReviewValue(clip.ramp, original.ramp));
      let updated;
      if (stretched) {
        updated = changeSpeed(
          track,
          { start: original.start, end: clipEnd(original) },
          clip.rate,
          // Stretching the whole clip cannot require a split.
          () => {
            throw new RangeError('unexpected-split');
          },
          undefined,
          edge === 'start',
          undefined,
          clip.ramp
        );
      } else {
        updated = applyTrim(track, clip, edge);
        const partner = draft.partner;
        if (
          partner &&
          track.clips.some((item) => item.id === partner.id && item.sourceId === partner.sourceId)
        ) {
          updated = applyTrim(updated, partner, edge === 'start' ? 'end' : 'start');
        }
      }
      return retainValidJoins(retainEmptyGaps(updated));
    }),
  };
  const layer = base.layerContext;
  const execution = prepareSequenceExecution(
    sequence,
    base.canvas,
    base.media,
    layer?.content,
    layer?.snapshots,
    layer?.ui
  );
  return { execution: { ...execution, live: true }, time: clipResizeTime(draft) };
}

// A side keeps its own decoder before, during and after a join. Ordinary
// splits still share their continuous occurrence clock.
type Sources = Pick<PreviewSourceProvider, 'acquire' | 'isOpaque' | 'prefetch'>;
type Entry = { time: number; clips: Set<string> };
type DecodePlan = { joined: Set<string>; entries: Entry[] };
const plans = new WeakMap<ReviewSequence, DecodePlan>();
function decodePlan(sequence: ReviewSequence) {
  const cached = plans.get(sequence);
  if (cached) return cached;
  const joined = new Set<string>();
  const starts = new Map<number, Set<string>>();
  for (const track of sequence.tracks) {
    const lead = new Map<string, number>();
    for (const { leftId, rightId, settings } of track.joins) {
      joined.add(leftId);
      joined.add(rightId);
      lead.set(rightId, settings.before);
    }
    for (const clip of track.clips) {
      if (clip.cut) continue;
      const time = clip.start - (lead.get(clip.id) ?? 0);
      if (time <= 0) continue;
      const ids = starts.get(time) ?? new Set<string>();
      ids.add(clip.id);
      starts.set(time, ids);
    }
  }
  const entries = Array.from(starts, ([time, clips]) => ({ time, clips })).sort(
    (a, b) => a.time - b.time
  );
  const plan = { joined, entries };
  plans.set(sequence, plan);
  return plan;
}

// Keep speculative reads independent of both the published frame and the decoder's current cursor.
const warming = new WeakMap<
  Sources,
  {
    plan: DecodePlan;
    scope: AbortController;
    index: number;
    time: number;
  }
>();
const decoderLeadSeconds = 0.5;
function warmIncoming(
  execution: ReviewSequenceExecution,
  provider: Sources,
  time: number,
  current: readonly PreviewSourceDemand[],
  playback: boolean,
  discontinuity: boolean
) {
  if (!provider.prefetch) return;
  let run = warming.get(provider);
  const plan = decodePlan(execution.sequence);
  if (
    run &&
    (!playback ||
      discontinuity ||
      run.plan !== plan ||
      time < run.time ||
      time > run.time + decoderLeadSeconds)
  ) {
    run.scope.abort();
    warming.delete(provider);
    run = undefined;
  }
  if (!playback) return;
  if (!run) {
    run = { plan, scope: new AbortController(), index: 0, time };
    warming.set(provider, run);
  }
  run.time = time;
  const { signal } = run.scope;
  while (run.index < plan.entries.length) {
    const entry = plan.entries[run.index]!;
    if (entry.time > time + decoderLeadSeconds) break;
    run.index++;
    if (entry.time <= time) continue;
    // Resolve the actual projected inputs, including held incoming pictures, outside the
    // current acquisition. Failure is retried by normal playback at the boundary.
    void planSequenceFrame(execution, entry.time, signal, provider, true)
      .then(({ demands }) => {
        if (signal.aborted || run.time >= entry.time) return;
        const next = demands.filter(
          (d) =>
            entry.clips.has(d.id) &&
            !current.some((other) => other.url === d.url && other.cursor === d.cursor)
        );
        if (next.length) return provider.prefetch?.(next, signal, entry.time);
      })
      .catch(() => undefined);
    break;
  }
}

/** File time is local to the insertion. Endpoint requests never choose the successor at a seam. */
export async function planSequenceFrame(
  execution: ReviewSequenceExecution,
  time: number,
  signal: AbortSignal,
  provider?: Pick<PreviewSourceProvider, 'isOpaque'>,
  playback = false
) {
  signal.throwIfAborted();
  const { projection, media } = execution;
  if (!projection.duration || time < 0 || time > projection.duration + 0.000002)
    throw new RangeError('invalid-frame-time');
  const tick = Math.round(time * 1e6);
  // Fragment starts can be fractional even when the clip boundary is exact.
  const instant = execution.boundaries.get(tick) ?? time;
  // An endpoint being edited belongs to the outgoing clip. Playback keeps the incoming tick.
  const endpoint = execution.live ? execution.layerContext?.focusPreview?.end : undefined;
  const at =
    endpoint && Math.round(endpoint * 1e6) === tick
      ? previousInstant(Math.min(endpoint, instant))
      : instant;
  const frameTime = at >= projection.duration ? previousInstant(projection.duration) : at;
  let frame = projection.frameAt(frameTime);
  // Only discard lower samples when the source and the finished rectangle are opaque.
  // Container names alone do not rule out an alpha channel.
  function covers(layer: (typeof frame.layers)[number], index: number, url?: string) {
    if (
      !index ||
      execution.sequence.tracks.some((track) => track.id === layer.trackId && track.layerStyle) ||
      layer.clip.framing ||
      layer.opacity !== 1 ||
      layer.join ||
      layer.transition ||
      layer.card ||
      (layer.decoration &&
        (layer.decoration.appearance.shape !== 'rounded' ||
          layer.decoration.appearance.roundness !== 0)) ||
      layer.appearance.background.enabled ||
      (layer.appearance.sourceFilters && hasSourceImageFilters(layer.appearance.sourceFilters)) ||
      layer.appearance.windowHeader ||
      layer.crop.zoom !== 1
    )
      return false;
    const { source, placement: box } = layer;
    if (
      box.clip ||
      box.x !== 0 ||
      box.y !== 0 ||
      box.width !== 1 ||
      box.height !== 1 ||
      (layer.element?.fit !== 'cover' &&
        source.width * execution.canvas.height !== source.height * execution.canvas.width)
    )
      return false;
    const opaque =
      (url && provider?.isOpaque?.(url)) ||
      (!layer.clip.still && source.recording?.role === 'display') ||
      /codecs\s*=\s*["']?(avc1|avc3|h264)\b/i.test(source.mimeType);
    if (!opaque) return false;
    const context = execution.layerContext;
    return !context || !!context.eventsOnly || !sequenceFocus(layer, frameTime, context).length;
  }
  const cover = frame.layers.findLastIndex((layer, index) => covers(layer, index));
  const missing = new Set<string>();
  const resolveDemands = (layers: typeof frame.layers) =>
    Promise.all(
      layers.flatMap((layer) => {
        const sides = layer.join ? [layer.join.left, layer.join.right] : [layer];
        return sides.map(async (side): Promise<PreviewSourceDemand | undefined> => {
          let url: string;
          try {
            ({ url } = await media.read(side.source.id, signal));
          } catch (error) {
            signal.throwIfAborted();
            if (!execution.live || !isUnavailableSequenceMedia(error)) throw error;
            missing.add(side.clip.id);
            return;
          }
          const { segment, clip, address } = side;
          // An ordinary timeline freeze has zero source length. A fragment holding its
          // last frame must sample strictly before its own out point, even inside a file.
          const fragmentEnd =
            segment.kind === 'freeze' &&
            segment.sourceEnd > segment.sourceStart &&
            address.sourceTime === previousInstant(segment.sourceEnd);
          const held = segment.kind === 'freeze' && !fragmentEnd;
          const endpoint =
            side.fragmentWindow?.retained ||
            fragmentEnd ||
            (!held && layer.join && !layer.join.blend.beforeSeam && side === layer.join.left);
          const offset = clip.syncOffset ?? 0;
          const rangeEnd = held
            ? side.source.duration
            : Math.min(
                side.source.duration,
                (side.fragmentWindow?.end ?? segment.sourceEnd) - offset
              );
          const rangeStart = held ? 0 : Math.max(0, segment.sourceStart - offset);
          return {
            id: clip.id,
            url,
            ...(playback && clip.rate > 1 && !held && !endpoint ? { readAhead: true } : {}),
            cursor: JSON.stringify([
              layer.trackId,
              clip.occurrenceId,
              layer.join || decodePlan(execution.sequence).joined.has(clip.id) ? clip.id : null,
            ]),
            time: endpoint ? rangeEnd : address.sourceTime,
            rangeStart,
            rangeEnd,
            ...(endpoint
              ? { endpoint: 'retained-end' }
              : held
                ? { holdEnd: true }
                : { sourceTimeGrid: { start: rangeStart, end: rangeEnd } }),
          };
        });
      })
    );
  const visible = cover > 0 ? frame.layers.slice(cover) : frame.layers;
  let demands = await resolveDemands(visible);
  if (cover > 0) {
    if (missing.has(visible[0]!.clip.id))
      demands = [...(await resolveDemands(frame.layers.slice(0, cover))), ...demands];
    else frame = { ...frame, layers: visible };
  }
  signal.throwIfAborted();
  if (frame.screen && frame.layers.some((layer) => layer.presenter && missing.has(layer.clip.id)))
    frame = projection.frameAt(frameTime, missing);
  // The decoder learns alpha support on open. Reuse its fact on subsequent
  // frames without opening a second demuxer or retaining a URL beyond its lease.
  if (!missing.size && provider?.isOpaque && frame.layers.length > 1) {
    let start = demands.length;
    for (let i = frame.layers.length - 1; i > 0; i--) {
      const layer = frame.layers[i]!;
      start -= layer.join ? 2 : 1;
      const demand = demands[start];
      if (demand && covers(layer, i, demand.url)) {
        frame = { ...frame, layers: frame.layers.slice(i) };
        demands = demands.slice(start);
        break;
      }
    }
  }
  if (!missing.size) return { frame, demands: demands as PreviewSourceDemand[] };
  // Keep the layer that owns this tick. A retained end from a disabled blend
  // must never substitute for a missing incoming clip.
  const allowed = new Set<string>();
  const layers = frame.layers
    .filter((layer) => !missing.has(layer.clip.id))
    .map((layer) => {
      allowed.add(layer.clip.id);
      if (!layer.join) return layer;
      const { left, right } = layer.join;
      if (missing.has(left.clip.id) || missing.has(right.clip.id)) return { ...layer, join: null };
      allowed.add(left.clip.id);
      allowed.add(right.clip.id);
      return layer;
    });
  return {
    frame: { ...frame, layers },
    demands: demands.filter((item): item is PreviewSourceDemand => !!item && allowed.has(item.id)),
  };
}

/** The caller owns its decoder positions. A returned lease outlives asynchronous GPU reads. */
export async function acquireSequenceFrame(
  execution: ReviewSequenceExecution,
  drawing: Pick<ReturnType<typeof createSequenceDrawing>, 'draw' | 'dispose'>,
  provider: Sources,
  time: number,
  signal: AbortSignal,
  options?: PreviewSourceAcquireOptions,
  fps = 30,
  playbackRaster?: ReviewSequenceExecution['canvas'],
  observation?: SequenceObservation,
  requiresFilteredRaster = false
): Promise<PreviewSourceLease> {
  const { frame, demands } = await planSequenceFrame(
    execution,
    time,
    signal,
    provider,
    !!playbackRaster
  );
  const canvas = execution.canvas;
  const scale = playbackRaster
    ? Math.min(
        1,
        Math.max(playbackRaster.width / canvas.width, playbackRaster.height / canvas.height)
      )
    : 1;
  const raster =
    scale > 0 && scale < 1
      ? { width: Math.ceil(canvas.width * scale), height: Math.ceil(canvas.height * scale) }
      : canvas;
  const decode = () =>
    provider.acquire(demands, signal, {
      ...options,
      ...(playbackRaster && fps > 30 ? { sampleIdentity: true } : {}),
      outputTime: frame.time,
    });
  const lease = demands.length
    ? await (observation ? observation.measure('sequenceDecode', decode) : decode())
    : null;
  try {
    signal.throwIfAborted();
    if (demands.some((item) => !lease?.bindings.has(item.id)))
      throw new Error('Missing sequence frame.');
    warmIncoming(execution, provider, time, demands, !!playbackRaster, !!options?.discontinuity);
    const draw = () =>
      drawing.draw(
        frame,
        raster,
        lease?.bindings ?? new Map(),
        signal,
        execution.layerContext,
        fps,
        playbackRaster ? canvas : undefined,
        observation,
        !!playbackRaster && requiresFilteredRaster
      );
    const { source, release, playback } = await (observation
      ? observation.measure('sequenceDraw', draw)
      : draw());
    if (signal.aborted) {
      release();
      signal.throwIfAborted();
    }
    // A composed surface can change at the same timestamp as its input, e.g. animated graphics.
    const direct =
      options?.sampleIdentity && demands.length === 1
        ? lease?.bindings.get(demands[0]!.id)
        : undefined;
    const binding = {
      source,
      ...(direct?.source === source && direct.sampleIdentity
        ? { sampleIdentity: direct.sampleIdentity }
        : {}),
      ...(playback ? { playback } : {}),
      timestamp: frame.time,
      nextTimestamp: frame.time + 0.000001,
      target: time,
      url: demands[0]?.url ?? '',
    };
    let active = true;
    return {
      bindings: new Map([['source', binding]]),
      release() {
        if (!active) return;
        active = false;
        try {
          release();
        } finally {
          lease?.release();
        }
      },
    };
  } catch (error) {
    lease?.release();
    throw error;
  }
}
