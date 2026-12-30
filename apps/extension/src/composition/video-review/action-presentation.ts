import {
  patchReviewKeys,
  type ReviewKeyPatch,
} from '../../features/video/project/action-feedback/key-animation';
import {
  patchReviewClicks,
  type ReviewClickStyle,
} from '../../features/video/review/advanced/click-animation';
import { translate } from '../../platform/i18n';
import {
  patchReviewActionAudio,
  type ReviewActionAudioTarget,
  type ReviewActionAudioPatch,
  type ReviewActionAudioStyle,
} from '../../features/video/review/advanced/action-audio';
import { buildReviewActionAudioPlan } from '../../features/video/review/action-audio';
import type { QuickEditAdvancedState } from '../../features/video/review/advanced/types';
import type { ReviewSelection } from '../../features/video/review/types';
import type { ReviewTelemetryMarker } from '../../features/video/review/telemetry';
import type { useReviewAdvanced } from './use-advanced';
type PresentationState = Pick<
  ReturnType<typeof useReviewAdvanced>,
  'setClickAnimations' | 'setKeyAnimations'
> & {
  busy: boolean;
  editing: { exporter: { phase: 'idle' | 'exporting' | 'publishing' } };
  canStart(): boolean;
  advanced: QuickEditAdvancedState;
  setMode(mode: 'basic' | 'advanced'): void;
  setActiveSelection(selection: ReviewSelection): void;
  activeSelection: ReviewSelection;
  setMessage(value: string, tone?: 'error'): void;
};

/** One guarded continuation flushes preceding content, then submits a patch-only history batch. */
export async function changeRecordedActionAudio(
  state: PresentationState &
    Pick<ReturnType<typeof useReviewAdvanced>, 'setActionAudio'> & {
      drainAdvanced?: (() => Promise<void>) | undefined;
      flushAdvanced(): Promise<void>;
      performAction(action: () => Promise<boolean>): Promise<boolean | undefined>;
    },
  targets: readonly ReviewActionAudioTarget[],
  patch: ReviewActionAudioPatch | null
) {
  if (state.busy || state.editing.exporter.phase !== 'idle' || !state.canStart()) return;
  try {
    patchReviewActionAudio(state.advanced.actionAudio ?? [], targets, patch);
  } catch {
    state.setMessage(translate('gallery.videoReview.actionAudioSettingsLimit'));
    return;
  }
  try {
    await state.performAction(async () => {
      await (state.drainAdvanced ? state.drainAdvanced() : state.flushAdvanced());
      if (state.busy || state.editing.exporter.phase !== 'idle' || !state.canStart()) return false;
      state.setActionAudio((current) => patchReviewActionAudio(current, targets, patch));
      if ((patch?.enabled === true || patch?.presetId) && state.advanced.ui.mode !== 'advanced') {
        state.setMode('advanced');
        state.setActiveSelection(state.activeSelection);
      }
      return true;
    });
  } catch {
    state.setMessage(translate('gallery.videoReview.saveFailed'), 'error');
  }
}

/** Audition borrows the same graph and normalized fact; it never stages document content. */
export function auditionRecordedActionAudio(
  state: {
    busy: boolean;
    editing: PresentationState['editing'];
    canStart(): boolean;
    projected: { markers: readonly ReviewTelemetryMarker[] };
    timeline: {
      timeMap: { getSegments(): Parameters<typeof buildReviewActionAudioPlan>[0]['segments'] };
    };
    actionSoundPreview: { audition(plan: ReturnType<typeof buildReviewActionAudioPlan>): void };
  },
  target: ReviewActionAudioTarget,
  style: ReviewActionAudioStyle
) {
  if (state.busy || state.editing.exporter.phase !== 'idle' || !state.canStart()) return;
  const marker = state.projected.markers.find(
    (marker) => marker.ref.kind === target.ref.kind && marker.ref.id === target.ref.id
  );
  if (!marker) return;
  state.actionSoundPreview.audition(
    buildReviewActionAudioPlan({
      markers: [marker],
      settings: [{ ...style, enabled: true, ref: target.ref }],
      segments: state.timeline.timeMap.getSegments(),
      applied: true,
    })
  );
}

/** Keyboard settings share the advanced-content transaction; source events remain untouched. */
export function changeRecordedKeys(
  state: PresentationState,
  ids: readonly string[],
  patch: ReviewKeyPatch | null
) {
  if (state.busy || state.editing.exporter.phase !== 'idle' || !state.canStart()) return;
  try {
    patchReviewKeys(state.advanced.keyAnimations ?? [], ids, patch);
    state.setKeyAnimations((current) => patchReviewKeys(current, ids, patch));
    if (patch?.enabled && state.advanced.ui.mode !== 'advanced') {
      state.setMode('advanced');
      state.setActiveSelection(state.activeSelection);
    }
  } catch {
    state.setMessage(translate('gallery.videoReview.clickLimit'));
  }
}

/** Both single and bulk edits use the existing advanced-content transaction and admission. */
export function changeRecordedClicks(
  state: PresentationState & { projected: { markers: readonly ReviewTelemetryMarker[] } },
  ids: readonly string[],
  patch: Partial<ReviewClickStyle> | null
) {
  if (state.busy || state.editing.exporter.phase !== 'idle' || !state.canStart()) return;
  try {
    patchReviewClicks(state.advanced.clickAnimations ?? [], ids, patch, state.projected.markers);
    state.setClickAnimations((current) =>
      patchReviewClicks(current, ids, patch, state.projected.markers)
    );
    if (patch?.effect && patch.effect !== 'off' && state.advanced.ui.mode !== 'advanced') {
      state.setMode('advanced');
      state.setActiveSelection(state.activeSelection);
    }
  } catch {
    state.setMessage(translate('gallery.videoReview.clickLimit'));
  }
}

/** Reposition an authored or recorded point click in video coordinates without altering timing. */
export function moveReviewClickPosition(
  state: PresentationState & {
    projected: { markers: readonly ReviewTelemetryMarker[] };
    setInteractionTimeline: ReturnType<typeof useReviewAdvanced>['setInteractionTimeline'];
  },
  id: string,
  point: { x: number; y: number }
): boolean {
  if (
    state.busy ||
    state.editing.exporter.phase !== 'idle' ||
    !state.canStart() ||
    state.advanced.ui.lockedTracks?.mouse ||
    !Number.isFinite(point.x) ||
    !Number.isFinite(point.y)
  )
    return false;
  const targetX = Math.max(0, Math.min(1, point.x));
  const targetY = Math.max(0, Math.min(1, point.y));
  const press = state.advanced.interactionTimeline?.presses.find(
    (item) => item.id === id && item.family === 'mouse'
  );
  if (press) {
    const style = state.advanced.clickAnimations?.find((item) => item.id === id);
    const hasOffset = Boolean(style && (style.x !== 0 || style.y !== 0));
    if (press.x === targetX && press.y === targetY && !hasOffset) return false;
    // Stage press position and any offset reset synchronously in one batch for a single Undo step.
    state.setInteractionTimeline((current) => ({
      ...current,
      presses: current.presses.map((item) =>
        item.id === id ? { ...item, x: targetX, y: targetY } : item
      ),
    }));
    if (hasOffset) {
      try {
        patchReviewClicks(
          state.advanced.clickAnimations ?? [],
          [id],
          { x: 0, y: 0 },
          state.projected.markers
        );
        state.setClickAnimations((current) =>
          patchReviewClicks(current, [id], { x: 0, y: 0 }, state.projected.markers)
        );
      } catch {
        state.setMessage(translate('gallery.videoReview.clickLimit'));
      }
    }
    return true;
  }
  const marker = state.projected.markers.find(
    (item) => item.ref.kind === 'action' && item.ref.id === id
  );
  if (
    !marker ||
    !marker.focusPoint ||
    (marker.eventType !== 'CLICK' && marker.eventType !== 'DOUBLE_CLICK') ||
    (marker.gesture &&
      (marker.gesture.type !== 'click' || marker.gesture.completion !== 'released'))
  )
    return false;
  const offsetX = Math.max(-1, Math.min(1, targetX - marker.focusPoint.x));
  const offsetY = Math.max(-1, Math.min(1, targetY - marker.focusPoint.y));
  const style = state.advanced.clickAnimations?.find((item) => item.id === id);
  if (style && style.x === offsetX && style.y === offsetY) return false;
  changeRecordedClicks(state, [id], { x: offsetX, y: offsetY });
  return true;
}
