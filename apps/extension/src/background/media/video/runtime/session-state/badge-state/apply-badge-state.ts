import { createLazyDefaultOwner } from '@sniptale/foundation/default-owner';
import {
  VideoRecordingStatus as Status,
  type VideoRecordingRuntimeState,
} from '@sniptale/runtime-contracts/video/types/types';
import { actionIndicator, type ActionCaption } from '../../../../../application/action-indicator';
import { translate } from '../../../../../../platform/i18n';
import { idleCaption } from './clear';
import { countdownCaption } from './countdown';
import { durationCaption } from './duration';
import { pendingCaption } from './pending';
import { createRecordingMotion } from './motion';

type Display = ReturnType<typeof createRecordingMotion>;
type Recovered = { phase: 'recording' | 'paused'; caption: ActionCaption };

export function createRecordingBadge(display: Display) {
  let restoring: { initial: boolean } | null = null;
  let restored = false;
  function apply(state: VideoRecordingRuntimeState) {
    if (restoring?.initial && state.status === Status.IDLE) {
      // The startup reset precedes the existing capture surface recovery.
      restoring.initial = false;
      return;
    }
    // A lease can publish zero before or after recovery. It carries no pause flag or clock.
    if ((restoring || restored) && state.status === Status.RECORDING && state.duration === 0)
      return;
    restoring = null;
    restored = false;
    switch (state.status) {
      case Status.PREPARING:
        return display(
          'preparing',
          pendingCaption(translate('background.runtime.actionPreparingRecording'))
        );
      case Status.COUNTDOWN:
        return display('preparing', countdownCaption(state.countdownEndsAt));
      case Status.RECORDING:
        return display(
          'recording',
          durationCaption(state.duration, 'recording', state.microphoneActivity?.warning)
        );
      case Status.PAUSED:
        return display('paused', durationCaption(state.duration, 'paused'));
      case Status.STOPPING:
        return display(
          'saving',
          pendingCaption(translate('background.runtime.actionSavingRecording'))
        );
      case Status.IDLE:
      default:
        return display('idle', idleCaption());
    }
  }

  return {
    apply,
    beginRecovery() {
      const session = { initial: true };
      restoring = session;
      return (saved: Recovered | null) => {
        if (restoring !== session) return;
        restoring = null;
        restored = !!saved;
        if (saved) display(saved.phase, saved.caption);
        else display('idle', idleCaption());
      };
    },
  };
}

export const recordingBadge = createLazyDefaultOwner(() =>
  createRecordingBadge(
    createRecordingMotion((value) => {
      void actionIndicator.getOwner().showRecording(value);
    })
  )
);

export function applyBadgeState(state: VideoRecordingRuntimeState): void {
  recordingBadge.getOwner().apply(state);
}
