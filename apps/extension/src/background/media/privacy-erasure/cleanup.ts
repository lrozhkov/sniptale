import type { ErasureParticipantResult } from '@sniptale/runtime-contracts/privacy-erasure/types';

import {
  inspectActiveProjectExportJobLedgerEntry,
  type ProjectExportJobLedgerInspection,
} from '../../../composition/persistence/export-ledger';
import { inspectPersistedLease } from '../../storage/video/recording-control-lease';
import type { PersistedLeaseInspection } from '../../storage/video/recording-control-lease';
import { reserveMediaErasureExclusion } from '../../mutation-exclusion/media-activity';
import { closeOffscreenDocumentForPrivacyErasure } from '../../offscreen-document/service';
import { finishRetiredExportAfterClose } from './project-export';
import { cleanupRecording } from './recording';
import { recoverDurableMediaStateForErasure } from './recovery';
import {
  failed,
  failedExportParticipants,
  RECORDING_PARTICIPANT_ID,
  verified,
  VOICE_INPUT_PARTICIPANT_ID,
} from './result';
import {
  cleanupVoiceInputForPrivacyErasure,
  type createVoiceInputCoordinator,
} from '../../voice-input/coordinator';

export const mediaPrivacyErasureCleanupAdapter = {
  reserveErasureExclusion: reserveMediaErasureExclusion,
  async cleanup(state?: {
    voiceInputRuntime?: ReturnType<typeof createVoiceInputCoordinator>;
  }): Promise<readonly ErasureParticipantResult[]> {
    let voiceInputResult: ErasureParticipantResult;
    try {
      voiceInputResult = (await cleanupVoiceInputForPrivacyErasure(state?.voiceInputRuntime))
        ? verified(VOICE_INPUT_PARTICIPANT_ID)
        : failed(VOICE_INPUT_PARTICIPANT_ID, 'voice-input-stop-failed');
    } catch {
      voiceInputResult = failed(VOICE_INPUT_PARTICIPANT_ID, 'voice-input-stop-failed');
    }
    let persistedLease: PersistedLeaseInspection;
    let exportLedger: ProjectExportJobLedgerInspection;
    try {
      [persistedLease, exportLedger] = await Promise.all([
        inspectPersistedLease(),
        inspectActiveProjectExportJobLedgerEntry(),
      ]);
    } catch {
      return [
        voiceInputResult,
        failed(RECORDING_PARTICIPANT_ID, 'media-authority-read-failed'),
        ...failedExportParticipants('media-authority-read-failed'),
      ];
    }

    if (persistedLease.status === 'unavailable' || exportLedger.status === 'unavailable') {
      return [
        voiceInputResult,
        failed(RECORDING_PARTICIPANT_ID, 'media-authority-read-unavailable'),
        ...failedExportParticipants('media-authority-read-unavailable'),
      ];
    }
    const requiresTerminalContainment =
      persistedLease.status === 'entry' &&
      persistedLease.lease.phase === 'terminal' &&
      persistedLease.lease.terminal.outcome !== 'stopped';
    if (
      persistedLease.status === 'invalid' ||
      exportLedger.status === 'invalid' ||
      requiresTerminalContainment
    ) {
      return [voiceInputResult, ...(await recoverDurableMediaStateForErasure())];
    }

    const recording = await cleanupRecording().catch(() =>
      failed(RECORDING_PARTICIPANT_ID, 'recording-stop-failed')
    );
    try {
      await closeOffscreenDocumentForPrivacyErasure();
    } catch {
      return [
        voiceInputResult,
        failed(RECORDING_PARTICIPANT_ID, 'offscreen-media-close-failed'),
        ...failedExportParticipants('offscreen-media-close-failed'),
      ];
    }
    const projectExport = await finishRetiredExportAfterClose(exportLedger);
    return [voiceInputResult, recording, ...projectExport];
  },
};
