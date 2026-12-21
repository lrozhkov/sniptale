import type { RenderResources } from '../../features/video/composition/canvas/render-resources';
import {
  reviewGraphicsAt,
  reviewRegionMasked,
} from '../../features/video/composition/draw/annotation-graphics';
import type { QuickEditZoomRegion } from '../../features/video/review/advanced/types';
import type {
  ReviewAnnotationEffect,
  ReviewAnnotationEffects,
  ReviewAnnotationTextClip,
  ReviewShapeClip,
} from '../../features/video/review/annotation-effects/types';
import { indexSequenceOwners, projectBinding } from '../../features/video/review/montage/anchors';
import {
  previousInstant,
  sequenceDuration,
  spanSegments,
} from '../../features/video/review/montage/clock';
import { excludeLayerVisuals } from '../../features/video/review/montage/layer-content';
import { projectSequenceVisuals } from '../../features/video/review/montage/materials';
import type { SequenceClip } from '../../features/video/review/montage/model';
import { reviewFocusTrack } from '../../features/video/review/advanced/focus-layout';
import { projectReviewFocus } from '../../features/video/review/focus-edits';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { createReviewAnnotationRenderer } from './annotation-renderer';
import type { SequenceLayerContext, SequenceLayerSample } from './sequence-frame-types';

type Link = SequenceLayerSample['bindings'][number];
type Projected = ReturnType<typeof projectBinding>;
type Focus = Pick<Projected, 'owner' | 'binding' | 'duration'> & {
  slice: Link['slice'];
  occurrenceId?: string | undefined;
};
type Size = { width: number; height: number };

function focusRegion(
  { owner, slice, duration, binding }: Focus,
  shift: number,
  preview?: QuickEditZoomRegion
): QuickEditZoomRegion {
  // The sequence index resolves each kind only against its admitted authoring lane.
  const {
    visualAnchor: _visual,
    sourceAnchor: _source,
    ...region
  } = preview?.id === owner.id ? preview : (owner as QuickEditZoomRegion);
  const phaseClock = {
    duration,
    offset: slice.offset,
    rate: slice.rate,
    enter: region.enter,
    exit: region.exit,
  };
  const delta = binding.time === 'project' || binding.positionTrackId ? 0 : shift;
  return {
    ...region,
    start: slice.start + delta,
    end: slice.end + delta,
    timeDomain: 'result',
    phaseClock,
    ...(region.effect === '3d' ? { spatialClock: phaseClock } : {}),
    ...(region.border ? { borderClock: phaseClock } : {}),
  };
}

type Neighbours = { before: Focus; after: Focus };
const linked = new WeakMap<SequenceLayerContext, Map<string, Neighbours[]>>();

/** Between two connected zooms there is no active item, but the camera is still moving. */
function focusLinks(context: SequenceLayerContext) {
  const links = new Map<string, Neighbours[]>();
  linked.set(context, links);
  if (!context.content?.zoom.regions.some((region) => region.linkTo && !region.dormant))
    return links;
  const find = indexSequenceOwners(context.content);
  const targets = new Map<string, Map<string, Focus[]>>();
  for (const track of context.sequence.tracks) {
    function add(owner: SequenceClip | typeof track) {
      const clip = 'sourceId' in owner ? owner : undefined;
      if (clip?.cut) return;
      let segments: ReturnType<typeof spanSegments> | undefined;
      for (const binding of owner.bindings ?? []) {
        if (binding.kind !== 'focus' || binding.position !== 'layer') continue;
        const item = find(binding);
        if (!item || item.dormant) continue;
        if (clip) segments ??= spanSegments(clip);
        const { duration, slices } = projectBinding(binding, item, clip, segments);
        const target = binding.positionTrackId ?? track.id;
        const groups = targets.get(target) ?? new Map<string, Focus[]>();
        targets.set(target, groups);
        const group = groups.get(item.id) ?? [];
        groups.set(item.id, group);
        for (const slice of slices)
          group.push({
            owner: item,
            slice,
            duration,
            binding,
            occurrenceId: binding.positionTrackId ? undefined : clip?.occurrenceId,
          });
      }
    }
    add(track);
    for (const clip of track.clips) add(clip);
  }
  for (const track of context.sequence.tracks) {
    const groups = targets.get(track.id);
    if (!groups) continue;
    const pairs: Neighbours[] = [];
    for (const group of groups.values()) {
      const before = group.at(-1);
      const target = (before?.owner as QuickEditZoomRegion | undefined)?.linkTo;
      const after = target && groups.get(target)?.[0];
      if (before && after && before.slice.end < after.slice.start) pairs.push({ before, after });
    }
    if (pairs.length) for (const clip of track.clips) links.set(clip.id, pairs);
  }
  return links;
}

export function sequenceFocus(
  sample: SequenceLayerSample,
  time: number,
  context: SequenceLayerContext
) {
  const lane = sample.laneSample ?? sample;
  const shift = time - lane.time;
  const regions = sample.bindings
    .filter((item) => item.binding.kind === 'focus')
    .map((item) => {
      const region = focusRegion(item, shift, context.focusPreview);
      // Shifting a retained endpoint onto the incoming clock can round its exclusive
      // bound back to the requested instant. Membership was settled by the projection.
      if (region.end <= time) region.end = time + Math.max(Number.MIN_VALUE, time * Number.EPSILON);
      if (region.start > time) region.start = time;
      return region;
    });
  const links = linked.get(context) ?? focusLinks(context);
  for (const { before, after } of links.get(lane.clip.id) ?? []) {
    if (
      before.occurrenceId &&
      after.occurrenceId &&
      lane.clip.occurrenceId !== before.occurrenceId &&
      lane.clip.occurrenceId !== after.occurrenceId
    )
      continue;
    const source = focusRegion(before, shift, context.focusPreview);
    const target = focusRegion(after, shift, context.focusPreview);
    if (time < source.start || time >= target.end) continue;
    if (!regions.some((r) => r.id === source.id)) regions.push(source);
    if (!regions.some((r) => r.id === target.id)) regions.push(target);
  }
  return sample.hiddenLanes
    ? regions.filter((region) => !sample.hiddenLanes?.includes(reviewFocusTrack(region)))
    : regions;
}

/** Lay active graphic slices around zero. Even the retained end of a seam stays half-open. */
export function sequenceGraphics(sample: SequenceLayerSample, viewport: Size = sample.source) {
  const textClips: ReviewAnnotationTextClip[] = [];
  const shapeClips: ReviewShapeClip[] = [];
  const instances: ReviewAnnotationEffect[] = [];
  const bindings = sample.hiddenLanes?.includes('annotationEffects') ? [] : sample.bindings;
  for (const { binding, owner, duration, elapsed } of bindings) {
    if (binding.kind !== 'label' && binding.kind !== 'shape' && binding.kind !== 'effect') continue;
    const { visualAnchor: _visual, ...original } = owner;
    const phase = elapsed < duration ? elapsed : previousInstant(duration);
    const active = { ...original, start: -phase, end: duration - phase };
    if (binding.kind === 'label') textClips.push(active as ReviewAnnotationTextClip);
    else if (binding.kind === 'shape') shapeClips.push(active as ReviewShapeClip);
    else instances.push({ ...active, timeDomain: 'result' } as ReviewAnnotationEffect);
  }
  const lane: ReviewAnnotationEffects = { enabled: true, instances, textClips, shapeClips };
  return { lane, clips: reviewGraphicsAt(lane, 0, undefined, viewport) };
}

function canvasMask(context: SequenceLayerContext) {
  const { sequence, content } = context;
  if (!content) return () => false;
  const projected = projectSequenceVisuals(sequence, content);
  const scene = excludeLayerVisuals(
    {
      zoomRegions: projected.zoom.regions,
      annotationEffects: projected.annotationEffects
        ? { lane: projected.annotationEffects }
        : undefined,
    },
    sequence
  );
  const lane = scene.annotationEffects?.lane;
  const segments = buildReviewTimeMap(sequenceDuration(sequence, content.audio), []);
  const regions = projectReviewFocus(scene.zoomRegions, segments);
  return (time: number) =>
    reviewRegionMasked(
      lane ? reviewGraphicsAt(lane, time, segments) : [],
      regions,
      time,
      lane,
      segments
    );
}

const canvasMasks = new WeakMap<SequenceLayerContext, ReturnType<typeof canvasMask>>();

/** Never lift pixels past a project-wide mask, even when the lift lives on a lower layer. */
export function sequenceCanvasMasked(context: SequenceLayerContext, time: number) {
  let blocked = canvasMasks.get(context);
  if (!blocked) {
    blocked = canvasMask(context);
    canvasMasks.set(context, blocked);
  }
  return blocked(time);
}

type Renderer = Awaited<ReturnType<typeof createReviewAnnotationRenderer>>;
type Prepared = { key: string; renderer: Renderer; snapshots: SequenceLayerContext['snapshots'] };
type Batch = Awaited<ReturnType<Renderer['render']>>;
const unit = { width: 1, height: 1 };

/** A bitmap batch is exclusive until painted. Never block a current frame behind a future frame. */
export function createSequenceAnnotations(
  resources: RenderResources,
  readAsset: (id: string, signal: AbortSignal) => Promise<Blob | null>
) {
  const idle: Prepared[] = [];
  let disposed = false;
  return {
    async acquire(
      instances: ReviewAnnotationEffect[],
      snapshots: SequenceLayerContext['snapshots'],
      viewport: Size,
      content: Size,
      target: Size,
      signal: AbortSignal,
      fps = 30
    ) {
      signal.throwIfAborted();
      if (disposed) throw new Error('Layer renderer is disposed.');
      const planes = { viewport, content: { width: content.width, height: content.height } };
      const key = JSON.stringify([
        planes,
        [...new Set(instances.map((item) => item.snapshotId))].sort(),
      ]);
      const index = idle.findIndex((item) => item.key === key && item.snapshots === snapshots);
      const prepared =
        index >= 0
          ? idle.splice(index, 1)[0]!
          : {
              key,
              snapshots,
              renderer: await createReviewAnnotationRenderer(
                {
                  lane: { enabled: true, instances },
                  snapshots: snapshots ?? [],
                  segments: [],
                  planes,
                },
                { resources, readAsset, signal }
              ),
            };
      let batch: Batch | undefined;
      try {
        signal.throwIfAborted();
        const density = {
          width: target.width / content.width,
          height: target.height / content.height,
        };
        batch = await prepared.renderer.render(
          0,
          { viewport: unit, content: density },
          fps,
          signal,
          instances
        );
        signal.throwIfAborted();
        return {
          entries: batch.entries,
          release() {
            if (!batch) return;
            batch.release();
            batch = undefined;
            // Keep at most the two sides of a join warm. Extra concurrent renderers are transient.
            if (disposed || idle.some((item) => item.key === key && item.snapshots === snapshots)) {
              prepared.renderer.dispose();
            } else {
              if (idle.length >= 2) idle.shift()!.renderer.dispose();
              idle.push(prepared);
            }
          },
        };
      } catch (error) {
        batch?.release();
        prepared.renderer.dispose();
        throw error;
      }
    },
    dispose() {
      disposed = true;
      for (const item of idle.splice(0)) item.renderer.dispose();
    },
  };
}
