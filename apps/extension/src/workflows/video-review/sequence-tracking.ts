import { compositionCrops } from '../../features/video/review/montage/composition';
import type { QuickEditAdvancedContent } from '../../features/video/review/advanced/types';
import { spanSegments } from '../../features/video/review/montage/clock';
import { projectSequenceVisuals } from '../../features/video/review/montage/materials';
import type { ReviewSequence, SequenceClip } from '../../features/video/review/montage/model';
import { createSequenceProjection } from '../../features/video/review/montage/projection';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import type { ReviewTimeSegment } from '../../features/video/review/time-segment';
import type { ReviewSequenceMedia } from './sequence-media';
import { checkSourceAccess } from './source-access';
import { trackRegion, trackingRestriction } from './track-region';

interface Plan {
  sequence: ReviewSequence;
  content: QuickEditAdvancedContent;
  original?: QuickEditAdvancedContent;
  id: string;
  at: number;
  end?: number | undefined;
}

function physicalSegment(clip: SequenceClip, segment: ReviewTimeSegment): ReviewTimeSegment {
  const offset = clip.syncOffset;
  if (!offset) return segment;
  return {
    ...segment,
    sourceStart: segment.sourceStart - offset,
    sourceEnd: segment.sourceEnd - offset,
    ...(segment.frameTime === undefined ? {} : { frameTime: segment.frameTime - offset }),
  };
}

/** A file may also be used under protection elsewhere, including a retained half of a split. */
function protectedUses(plan: Plan, assetId: string, segments: ReviewTimeSegment[]) {
  const { sequence, content, id, at } = plan;
  const ids = new Set(
    sequence.sources.filter((item) => item.assetId === assetId).map((item) => item.id)
  );
  const uses: ReviewTimeSegment[] = [];
  for (const track of sequence.tracks) {
    const clips = track.clips.filter((item) => ids.has(item.sourceId));
    if (!clips.length) continue;
    // A changing layer crop has no single safe raw-frame window. Project crops
    // are still handled by trackingWindow in the tracker.
    if (
      [
        ...compositionCrops(sequence, track.id),
        track.position.crop,
        track.decoration?.appearance,
        ...track.positions.map((key) => key.crop),
      ].some((crop) => crop && crop.zoom > 1)
    ) {
      throw Error('protected-source:crop:ms:' + Math.round(at * 1000));
    }
    const appearances = [
      track.appearance,
      ...track.styles.map((style) => style.appearance),
      ...clips.flatMap((clip) => [
        clip.appearance,
        ...(clip.cut?.saved?.styles.map((style) => style.appearance) ?? []),
      ]),
    ];
    for (const appearance of appearances) {
      if (appearance?.sourceFilters)
        checkSourceAccess(
          { ...content, sourceFilters: appearance.sourceFilters },
          segments,
          [],
          [],
          at,
          id
        );
    }
    for (const clip of clips) {
      if (!clip.cut)
        uses.push(...spanSegments(clip).map((segment) => physicalSegment(clip, segment)));
    }
  }
  return uses;
}

/** Resolve one visible layer for the whole forward pass. A seam always ends the pass. */
function prepare(plan: Plan) {
  const { sequence, at, id } = plan;
  const projection = createSequenceProjection(sequence, plan.content);
  const { layers } = projection.frameAt(at);
  const owner = (link: { kind: string; itemId: string }) =>
    link.kind === 'shape' && link.itemId === id;
  const matched = layers.filter((layer) => layer.bindings.some((item) => owner(item.binding)));
  const linked = sequence.tracks.some((track) =>
    [track, ...track.clips].some((item) =>
      item.bindings?.some((link) => link.position === 'layer' && owner(link))
    )
  );
  const candidates = matched.length || linked ? matched : layers;
  if (candidates.length > 1) throw Error('choose-source');
  const layer = candidates[0];
  if (!layer) throw Error('tracking-boundary');
  const { source, clip, trackId } = layer;
  const segment = physicalSegment(clip, layer.segment);
  const track = sequence.tracks.find((track) => track.id === trackId)!;
  const hideAt = track.hidden.find((range) => range.start > at)?.start;
  const availableUntil =
    segment.rate > 0
      ? segment.resultStart + (source.duration - segment.sourceStart) / segment.rate
      : segment.resultEnd;
  const segments = buildReviewTimeMap(projection.duration, []);
  return {
    id,
    at,
    source,
    segments,
    content: projectSequenceVisuals(sequence, plan.content),
    ...(plan.original ? { original: projectSequenceVisuals(sequence, plan.original) } : {}),
    end: Math.min(plan.end ?? Infinity, hideAt ?? Infinity, availableUntil),
    physical: {
      segment,
      uses: protectedUses(plan, source.assetId, segments),
      authored: plan.content,
    },
  };
}

export function sequenceTrackingRestriction(plan: Plan) {
  try {
    return trackingRestriction(prepare(plan));
  } catch (error) {
    return error instanceof Error ? error.message : 'tracking-unavailable';
  }
}

export async function trackSequenceRegion(
  request: Plan & {
    media: ReviewSequenceMedia | undefined;
    signal: AbortSignal;
    progress?: (value: number) => void;
  }
) {
  const { media, signal, progress } = request;
  signal.throwIfAborted();
  const plan = prepare(request);
  const refusal = trackingRestriction(plan);
  if (refusal) throw Error(refusal);
  if (!media) throw Error('tracking-unavailable');
  const view = media.bind(request.sequence, signal);
  try {
    const { file } = await view.read(plan.source.id, signal);
    signal.throwIfAborted();
    return await trackRegion({ ...plan, file, signal, ...(progress ? { progress } : {}) });
  } finally {
    view.release();
  }
}
