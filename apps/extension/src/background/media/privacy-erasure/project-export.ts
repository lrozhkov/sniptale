import type { ErasureParticipantResult } from '@sniptale/runtime-contracts/privacy-erasure/types';
import {
  inspectActiveProjectExportJobLedgerEntry,
  markProjectExportJobTerminal,
  type ProjectExportJobLedgerInspection,
} from '../../../composition/persistence/export-ledger';
import { failedExportParticipants, verifiedExportParticipants } from './result';

export async function finishRetiredExportAfterClose(
  ledger: Extract<ProjectExportJobLedgerInspection, { status: 'absent' | 'entry' }>
): Promise<readonly ErasureParticipantResult[]> {
  if (ledger.status === 'absent' || ledger.entry.status !== 'running') {
    return verifiedExportParticipants();
  }

  // Startup can finish this job while erasure is closing the offscreen document.
  const { jobId } = ledger.entry;
  try {
    const terminal = await markProjectExportJobTerminal(jobId, 'cancelled');
    if (terminal?.jobId === jobId && terminal.status !== 'running') {
      const saved = await inspectActiveProjectExportJobLedgerEntry();
      if (
        saved.status === 'entry' &&
        saved.entry.jobId === jobId &&
        saved.entry.status === terminal.status
      ) {
        return verifiedExportParticipants();
      }
    }
  } catch {
    return failedExportParticipants('project-export-terminal-verification-failed');
  }
  return failedExportParticipants('project-export-terminal-verification-failed');
}
