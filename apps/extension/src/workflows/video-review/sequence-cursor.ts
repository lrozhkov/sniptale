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

function settings(context: SequenceLayerContext) {
  const { content, ui } = context;
  if (!content || !ui || ui.mode !== 'advanced') return;
  const cursor = content.cursorMotionEnabled !== false && ui.tracks.cursorMotion !== false;
  const appearance = cursor ? content.cursorAppearance : undefined;
  const styles = reviewEffectiveActionVisibility({ ...content, ui }).mouse
    ? content.clickAnimations?.filter((style) => style.effect !== 'off')
    : undefined;
  return { cursor, appearance, styles };
}

export function hasSequenceCursorOverlays(
  sample: SequenceLayerSample,
  context: SequenceLayerContext
) {
  const active = settings(context);
  return (
    !!active &&
    !!(
      (active.appearance && active.appearance.mode !== 'inherit') ||
      active.styles?.length ||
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

/** The layer owns the transform, so points stay in the coordinate space of this source. */
export async function sequenceCursorOverlays(
  sample: SequenceLayerSample,
  time: number,
  context: SequenceLayerContext,
  signal: AbortSignal,
  events: SequenceEvents
) {
  const active = settings(context);
  const { content } = context;
  const { source, address } = sample;
  const cursorMotions = active?.cursor
    ? sample.bindings.flatMap(({ binding, elapsed, duration }) => {
        if (binding.kind !== 'cursor') return [];
        const motion = content?.cursorMotions?.find((item) => item.id === binding.itemId);
        if (!motion) return [];
        const start = time - elapsed;
        return [{ ...motion, start, end: start + duration, timeDomain: 'result' as const }];
      })
    : undefined;
  const styles = active?.styles ?? [];
  const cursorAppearance = active?.appearance;
  const cursor = Boolean(
    (cursorAppearance && cursorAppearance.mode !== 'inherit') ||
    cursorMotions?.some((motion) => motion.inherit?.path || motion.inherit?.appearance)
  );
  const run = styles.length
    ? sequenceEventClock(context.sequence).byClip.get(sample.clip.id)
    : undefined;
  const reach =
    1 +
    Math.max(
      0,
      ...styles.map((style) => Math.max(style.before, style.after) + Math.abs(style.offset))
    ) *
      Math.max(1, ...(run?.segments.map((part) => part.rate) ?? []));
  const recordedCursor =
    cursor || run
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
    const projectPresses =
      timeline?.presses.filter((press) => press.family === 'mouse' && local.has(press.id)) ?? [];
    const materialPresses = sample.bindings.flatMap(({ binding, elapsed, duration }) => {
      if (binding.kind !== 'press' || local.has(binding.itemId)) return [];
      const press = timeline?.presses.find((item) => item.id === binding.itemId);
      if (!press || press.family !== 'mouse') return [];
      const start = sample.time - elapsed;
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
    for (const cue of scheduleReviewClicks(presented, styles, run.segments)) {
      if (cue.start <= sample.time && sample.time < cue.end)
        clicks.push(atEndpoint(cue, time - sample.time));
    }
  }
  return {
    cursorMotions,
    cursorAppearance,
    recordedCursor: cursor ? recordedCursor : undefined,
    clicks,
  };
}
