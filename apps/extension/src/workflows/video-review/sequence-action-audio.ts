import type { ReviewActionAudioSetting } from '../../features/video/review/advanced/action-audio';
import {
  buildReviewActionAudioPlan,
  type ReviewActionAudioPlan,
} from '../../features/video/review/action-audio';
import { resolveReviewInteractions } from '../../features/video/review/interaction-timeline';
import type { ReviewInteractionTimeline } from '../../features/video/review/interaction-types';
import { videoItemOwner } from '../../features/video/review/montage/links';
import { eventInRun } from '../../features/video/review/montage/events';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import {
  createSequenceEvents,
  scanSequenceEvents,
  type SequenceEventContext,
} from './sequence-events';
import { createWindowedActionAudioSource, SAMPLE_TAIL_SECONDS } from './recording-action-audio';

/** Resolve physical onsets only on the owning run. Dissolve endpoints never add audio. */
export function createSequenceActionAudioSource(args: {
  context: SequenceEventContext;
  live?: boolean;
  duration: number;
  applied: boolean;
  settings: readonly ReviewActionAudioSetting[];
  interactionTimeline?: ReviewInteractionTimeline | undefined;
  interactionEnabled?: { keyboard?: boolean; mouse?: boolean } | undefined;
}) {
  const { context, duration, interactionEnabled, interactionTimeline } = args;
  const settings = args.settings.filter((item) => item.enabled && item.presetId && item.volume > 0);
  if (!args.applied || !settings.length) return null;
  const reach =
    1 + SAMPLE_TAIL_SECONDS + Math.max(...settings.map((item) => Math.abs(item.offset)));
  const hidden = new Map(context.sequence.tracks.map((track) => [track.id, track.hiddenLanes]));
  const presses =
    interactionTimeline?.presses.filter((press) => {
      const owner = videoItemOwner(context.sequence, 'press', press.id);
      return !owner || !hidden.get(owner)?.includes(press.family);
    }) ?? [];
  const manualIds = new Set(presses.map((press) => press.id));
  const overrides =
    interactionTimeline?.overrides.filter(
      ({ ref }) => ref.kind === 'action' && manualIds.has(ref.id)
    ) ?? [];
  const manual = buildReviewActionAudioPlan({
    markers: resolveReviewInteractions([], { presses, overrides }, interactionEnabled),
    settings,
    segments: buildReviewTimeMap(duration, []),
    applied: true,
  });
  return createWindowedActionAudioSource(
    duration,
    () => {
      const events = createSequenceEvents(args.live ? 'live' : 'strict');
      return { events, clear: events.dispose };
    },
    async ({ events }, range, signal) => {
      const descriptors: ReviewActionAudioPlan['descriptors'][number][] = [...manual.descriptors];
      await scanSequenceEvents(
        context,
        {
          start: Math.max(0, range.start - reach),
          end: Math.min(duration, range.end + reach),
        },
        events,
        signal,
        (run, items) => {
          const captured = items.flatMap((item) => {
            const marker = eventInRun(run, item);
            return marker ? [marker] : [];
          });
          const ids = new Set(captured.map((item) => JSON.stringify(item.ref)));
          const markers = resolveReviewInteractions(
            captured,
            {
              presses: [],
              overrides:
                interactionTimeline?.overrides.filter((o) => ids.has(JSON.stringify(o.ref))) ?? [],
            },
            {
              ...interactionEnabled,
              ...(hidden.get(run.trackId)?.includes('mouse') ? { mouse: false } : {}),
              ...(hidden.get(run.trackId)?.includes('keyboard') ? { keyboard: false } : {}),
            }
          );
          const plan = buildReviewActionAudioPlan({
            markers,
            settings,
            segments: run.segments,
            applied: true,
          });
          for (const descriptor of plan.descriptors) descriptors.push(descriptor);
        }
      );
      return { duration, descriptors };
    }
  );
}
