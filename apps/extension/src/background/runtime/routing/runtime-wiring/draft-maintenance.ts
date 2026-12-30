import { subscribeToChromeEvent } from '@sniptale/platform/browser/callback';
import { cleanupRetiredFonts } from '../../../../composition/persistence/font-library/cleanup';
import {
  cleanupDrafts,
  DraftCleanupError,
  type DraftCleanupResult,
} from '../../../../composition/persistence/library-lifecycle/cleanup';
import { loadSettings } from '../../../../composition/persistence/settings';
import { publishMediaHubLibraryChanged } from '../../../../features/media-hub/events';
import { tryRunLibraryMaintenance } from '../../../../workflows/media-hub/maintenance-admission';
import type { RuntimeWiringLogger } from './shared';

const DRAFT_MAINTENANCE_ALARM = 'sniptale:library-drafts';
const DRAFT_MAINTENANCE_PERIOD_MINUTES = 60;

function publishMovedDrafts(result: DraftCleanupResult): void {
  if (result.movedCount > 0) publishMediaHubLibraryChanged('cleanup', result.movedIds);
}

async function runDraftMaintenance(): Promise<void> {
  await tryRunLibraryMaintenance('drafts', async () => {
    const { localStoragePolicy } = await loadSettings();
    try {
      publishMovedDrafts(await cleanupDrafts({ policy: localStoragePolicy }));
    } catch (error) {
      if (error instanceof DraftCleanupError) publishMovedDrafts(error.result);
      throw error;
    }
    // Retry even if Gallery is closed and draft expiry is disabled.
    await cleanupRetiredFonts().catch(() => undefined);
  });
}

/** Register the wake event before checking whether the browser retained the scheduled alarm. */
export async function startDraftMaintenance(logger: RuntimeWiringLogger): Promise<void> {
  let pending: Promise<void> | undefined;
  const run = () => {
    pending ??= runDraftMaintenance()
      .catch((error: unknown) => logger.warn('Project retention or draft cleanup failed', error))
      .finally(() => {
        pending = undefined;
      });
    return pending;
  };

  subscribeToChromeEvent(chrome.alarms.onAlarm, (alarm) => {
    if (alarm.name === DRAFT_MAINTENANCE_ALARM) void run();
  });
  const existing = await chrome.alarms.get(DRAFT_MAINTENANCE_ALARM);
  if (existing?.periodInMinutes === DRAFT_MAINTENANCE_PERIOD_MINUTES) return;
  await chrome.alarms.create(DRAFT_MAINTENANCE_ALARM, {
    periodInMinutes: DRAFT_MAINTENANCE_PERIOD_MINUTES,
  });
  await run();
}
