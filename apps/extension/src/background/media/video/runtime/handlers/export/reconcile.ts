import { translate } from '../../../../../../platform/i18n';
import {
  loadActiveProjectExportJobLedgerEntry,
  markProjectExportJobTerminal,
} from '../../../../../../composition/persistence/export-ledger';
import { deleteProjectExportInput } from '../../../../../../composition/persistence/project-export-inputs';
import { coordinateProjectExportLifecycle } from '../../../application/export/coordination';

export function reconcileRetiredProjectExport(): Promise<void> {
  return coordinateProjectExportLifecycle(async () => {
    const active = await loadActiveProjectExportJobLedgerEntry();
    if (!active) return;

    const terminal =
      active.status === 'running'
        ? await markProjectExportJobTerminal(
            active.jobId,
            'failed',
            translate('offscreenExport.interruptedByRuntimeRestart')
          )
        : active;
    // A previous startup may have saved the terminal state before cleanup failed.
    if (terminal?.jobId === active.jobId && terminal.status !== 'running') {
      await deleteProjectExportInput(active.jobId);
    }
  });
}
