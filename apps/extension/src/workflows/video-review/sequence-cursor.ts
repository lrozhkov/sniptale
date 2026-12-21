import { activeReviewKeys } from './render-key-animation';
import { scheduleReviewKeys, type ReviewKeyCue } from '../../features/video/review/key-animation';
import { reviewEffectiveActionVisibility } from '../../features/video/review/advanced/track-controls';
import {
  scheduleReviewClicks,
  type ReviewClickCue,
} from '../../features/video/review/click-animation';
import { resolveReviewInteractions } from '../../features/video/review/interaction-timeline';
import { eventInRun } from '../../features/video/review/montage/events';
import { capturedEvents, sequenceEventClock, type SequenceEvents } from './sequence-events';
import type { SequenceLayerContext, SequenceLayerSample } from './sequence-frame-types';

export { createSequenceEvents } from './sequence-events';

function settings(context: SequenceLayerContext, sample: SequenceLayerSample) {
  const { content, ui } = context;
  if (!content || !ui || ui.mode !== 'advanced') return;
  const hidden = sample.hiddenLanes;
  const cursor =
    !hidden?.includes('cursorMotion') &&
    content.cursorMotionEnabled !== false &&
    ui.tracks.cursorMotion !== false;
  const appearance = cursor ? content.cursorAppearance : undefined;
  const visibility = reviewEffectiveActionVisibility({ ...content, ui });
  const styles =
    visibility.mouse && !hidden?.includes('mouse')
      ? content.clickAnimations?.filter((style) => style.effect !== 'off')
      : undefined;
  const keys =
    visibility.keyboard && !hidden?.includes('keyboard')
      ? content.keyAnimations?.filter((item) => item.enabled)
      : undefined;
  return { cursor, appearance, styles, keys };
}

export function hasSequenceCursorOverlays(
  sample: SequenceLayerSample,
  context: SequenceLayerContext
) {
  const active = settings(context, sample);
  return (
    !!active &&
    !!(
      (active.appearance && active.appearance.mode !== 'inherit') ||
      active.styles?.length ||
      active.keys?.length ||
      (active.cursor && sample.bindings.some(({ binding }) => binding.kind === 'cursor'))
    )
  );
}

/** Join partners can sample a retained endpoint while the output playhead advances. */
function atEndpoint(cue: ReviewClickCue, delta: number): ReviewClickCue {
  if (!delta) return cue;
  return {
    ...cue,
    start: cue.start + delta,
    end: cue.end + delta,
    anchor: cue.anchor + delta,
    ...(cue.gesture
      ? {
          gesture: {
            path: cue.gesture.path.map((point) => ({ ...point, time: point.time + delta })),
            ...(cue.gesture.gaps
              ? {
                  gaps: cue.gesture.gaps.map((gap) => ({
                    start: gap.start + delta,
                    end: gap.end + delta,
                  })),
                }
              : {}),
          },
        }
      : {}),
  };
}

/** Rendering and editing must agree on the active interval after cuts and rate changes. */
export function sequenceCursorMotions(
  sample: SequenceLayerSample,
  time: number,
  context: SequenceLayerContext
) {
  return sample.bindings.flatMap(({ binding, elapsed, duration }) => {
    if (binding.kind !== 'cursor') return [];
    const motion = context.content?.cursorMotions?.find((item) => item.id === binding.itemId);
    if (!motion) return [];
    const start = time - elapsed;
    return [{ ...motion, start, end: start + duration, timeDomain: 'result' as const }];
  });
}

/** The layer owns the transform, so points stay in the coordinate space of this source. */
export async function sequenceCursorOverlays(
  sample: SequenceLayerSample,
  time: number,
  context: SequenceLayerContext,
  signal: AbortSignal,
  events: SequenceEvents
) {
  const active = settings(context, sample);
  const { content } = context;
  const lane = sample.laneSample ?? sample;
  const { source, address } = lane;
  const cursorMotions = active?.cursor ? sequenceCursorMotions(sample, time, context) : undefined;
  const styles = active?.styles ?? [];
  const cursorAppearance = active?.appearance;
  const cursor = Boolean(
    (cursorAppearance && cursorAppearance.mode !== 'inherit') ||
    cursorMotions?.some((motion) => motion.inherit?.path || motion.inherit?.appearance)
  );
  const keyStyles = active?.keys ?? [];
  const run =
    styles.length || keyStyles.length
      ? sequenceEventClock(context.sequence).byClip.get(lane.clip.id)
      : undefined;
  const reach =
    1 +
    Math.max(
      0,
      ...[...styles, ...keyStyles].map(
        (style) => Math.max(style.before, style.after) + Math.abs(style.offset)
      )
    ) *
      Math.max(1, ...(run?.segments.map((part) => part.rate) ?? []));
  const recordedCursor =
    (cursor || run) && sample.laneSample !== null
      ? await events.read(
          context,
          source.id,
          address.sourceTime,
          {
            start: Math.max(0, address.sourceTime - reach),
            end: Math.min(source.duration, address.sourceTime + reach),
          },
          cursor,
          signal
        )
      : undefined;
  const clicks: ReviewClickCue[] = [];
  const keys: ReviewKeyCue[] = [];
  if (run) {
    const markers = capturedEvents(recordedCursor ?? null, source.duration).flatMap((marker) => {
      const owned = eventInRun(run, marker);
      return owned ? [owned] : [];
    });
    const timeline = content?.interactionTimeline;
    // A project press can be retimed. Its animation may also outlast the pressed interval.
    const track = context.sequence.tracks.find((track) => track.id === run.trackId);
    const local = new Set(
      track?.bindings
        ?.filter(
          (binding) =>
            binding.kind === 'press' && binding.position === 'layer' && binding.time === 'project'
        )
        .map((binding) => binding.itemId)
    );
    const projectPresses = timeline?.presses.filter((press) => local.has(press.id)) ?? [];
    const materialPresses = sample.bindings.flatMap(({ binding, elapsed, duration }) => {
      if (binding.kind !== 'press' || local.has(binding.itemId)) return [];
      const press = timeline?.presses.find((item) => item.id === binding.itemId);
      if (!press) return [];
      const start = lane.time - elapsed;
      const { visualAnchor: _anchor, ...raw } = press;
      return [{ ...raw, start, end: start + duration, timeDomain: 'result' as const }];
    });
    const presses = [...projectPresses, ...materialPresses];
    const ids = new Set([
      ...markers.map((marker) => marker.ref.id),
      ...presses.map((press) => press.id),
    ]);
    const presented = resolveReviewInteractions(markers, {
      presses,
      overrides: timeline?.overrides.filter((change) => ids.has(change.ref.id)) ?? [],
    });
    const scheduledKeys = scheduleReviewKeys(presented, keyStyles, run.segments);
    for (const cue of activeReviewKeys(scheduledKeys, lane.time)) {
      const shift = time - lane.time;
      keys.push({ ...cue, start: cue.start + shift, end: cue.end + shift });
    }
    for (const cue of scheduleReviewClicks(presented, styles, run.segments)) {
      if (cue.start <= lane.time && lane.time < cue.end)
        clicks.push(atEndpoint(cue, time - lane.time));
    }
  }
  return {
    cursorMotions,
    cursorAppearance,
    recordedCursor: cursor ? recordedCursor : undefined,
    clicks,
    keys,
  };
}
