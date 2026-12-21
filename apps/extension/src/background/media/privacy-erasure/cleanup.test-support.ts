import { vi } from 'vitest';
import { browserStorage } from '../../../composition/persistence/infrastructure/browser-storage';
import { VideoProjectExportPhase } from '../../../features/video/project/types';
import type { ProjectExportJobLedgerEntry } from '../../../composition/persistence/export-ledger';

export const recordingLease = {
  captureMode: 'tab',
  controlToken: 'control-token',
  expiresAt: Date.now() + 10_000,
  ownerSenderUrl: 'chrome-extension://test/settings',
  recordingId: 'recording-1',
  recordingTabId: 7,
  surfaceBinding: null,
  viewportPresetId: null,
};

export function createRunningExportLedger(): ProjectExportJobLedgerEntry {
  return {
    cancelRequested: false,
    jobId: 'job-1',
    ownerDocumentId: null,
    ownerSenderUrl: null,
    phase: VideoProjectExportPhase.SAVING,
    progress: 80,
    projectId: 'project-1',
    startedAt: 100,
    status: 'running',
    terminalError: null,
    updatedAt: 200,
  };
}

export function installExportSession() {
  const values: Record<string, unknown> = {};
  const key = 'sniptale_project_export_active_job';
  const session = browserStorage.session;
  const available = vi.spyOn(session, 'isAvailable').mockReturnValue(true);
  vi.spyOn(session, 'get').mockImplementation(async () => ({ ...values }));
  const write = vi.spyOn(session, 'set').mockImplementation(async (items) => {
    Object.assign(values, items);
  });
  return {
    available,
    write,
    read: () => values[key],
    replace(entry?: ProjectExportJobLedgerEntry) {
      values[key] = entry;
    },
  };
}
