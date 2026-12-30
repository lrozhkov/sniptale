import { createMaintenanceLog } from '../../composition/persistence/library-lifecycle/maintenance-log';
import type { MaintenanceLogOperation } from '../../composition/persistence/library-lifecycle/maintenance-log-model';
import { publishMediaHubLibraryChanged } from '../../features/media-hub/events';
import { createLogger } from '@sniptale/platform/observability/logger';
import { runStorageStartupPhase } from '../../composition/persistence/infrastructure/startup-diagnostics';
import { tryAssetResourceCleanup } from '../../composition/persistence/assets/resource-sessions';
import {
  readGalleryMaintenanceWake,
  writeGalleryMaintenanceWake,
} from '../../composition/persistence/library-lifecycle/gallery-maintenance-wake';
import { tryRunLibraryMaintenance } from './maintenance-admission';

const maintenanceLog = createMaintenanceLog();
const logger = createLogger({ namespace: 'LibraryAssetMaintenance' });
const GALLERY_MAINTENANCE_INTERVAL_MS = 5 * 60_000;

type GalleryMaintenanceOutcome =
  | { kind: 'busy' }
  | { kind: 'cooldown' | 'settled'; waitMs: number }
  | { kind: 'resource-blocked'; waitMs: number; blockedClaim: string };

/** Run after rendering. Report Gallery admission and optional resource-gate deferral. */
export async function maintainLibraryAssets(
  signal: AbortSignal,
  onTrashCleanupFailure?: () => void,
  resumeBlockedClaim?: string
): Promise<GalleryMaintenanceOutcome> {
  let outcome: GalleryMaintenanceOutcome = { kind: 'busy' };
  await tryRunLibraryMaintenance('gallery', async () => {
    if (signal.aborted) return;
    const previous = await readGalleryMaintenanceWake();
    if (signal.aborted) return;
    const now = Date.now();
    const waitMs = (previous?.nextAt ?? now) - now;
    if (
      waitMs > 0 &&
      waitMs <= GALLERY_MAINTENANCE_INTERVAL_MS &&
      !(resumeBlockedClaim && previous?.blockedClaim === resumeBlockedClaim)
    ) {
      outcome = { kind: 'cooldown', waitMs };
      return;
    }
    // Reserve before starting, since the page may close without a final write.
    await writeGalleryMaintenanceWake({ nextAt: now + GALLERY_MAINTENANCE_INTERVAL_MS });
    if (signal.aborted) return;
    const resourceBlocked = await runLibraryMaintenance(signal, onTrashCleanupFailure);
    if (signal.aborted) return;
    const nextAt = Date.now() + GALLERY_MAINTENANCE_INTERVAL_MS;
    if (resourceBlocked) {
      const blockedClaim = crypto.randomUUID();
      await writeGalleryMaintenanceWake({ nextAt, blockedClaim });
      outcome = { kind: 'resource-blocked', waitMs: GALLERY_MAINTENANCE_INTERVAL_MS, blockedClaim };
    } else {
      await writeGalleryMaintenanceWake({ nextAt });
      outcome = { kind: 'settled', waitMs: GALLERY_MAINTENANCE_INTERVAL_MS };
    }
  });
  return outcome;
}

async function runLibraryMaintenance(
  signal: AbortSignal,
  onTrashCleanupFailure?: () => void
): Promise<boolean> {
  const steps: Array<[MaintenanceLogOperation, () => Promise<void>]> = [
    [
      'usage-index',
      async () => {
        const { maintainProjectUsageIndex } =
          await import('../../composition/persistence/media-library/usage-index-maintenance');
        if (await maintainProjectUsageIndex(signal)) publishMediaHubLibraryChanged('sync', []);
      },
    ],
    [
      'provenance',
      async () => {
        const { maintainProvenanceUrls } =
          await import('../../composition/persistence/infrastructure/indexed-db/maintenance/provenance');
        if (!signal.aborted)
          await runStorageStartupPhase('database-url-maintenance', () =>
            maintainProvenanceUrls(signal)
          );
      },
    ],
    [
      'scenario-backfill',
      async () => {
        const { backfillScenarioLibraryAssets } =
          await import('../../composition/persistence/scenario/library-publication');
        if (
          !signal.aborted &&
          (await runStorageStartupPhase(
            'gallery-scenario-backfill',
            backfillScenarioLibraryAssets
          )) > 0
        )
          publishMediaHubLibraryChanged('sync', []);
      },
    ],
    [
      'drafts',
      async () => {
        const [{ loadSettings }, { cleanupDrafts, DraftCleanupError }] = await Promise.all([
          import('../../composition/persistence/settings'),
          import('../../composition/persistence/library-lifecycle/cleanup'),
        ]);
        const settings = await loadSettings();
        if (signal.aborted) return;
        const result = await runStorageStartupPhase('gallery-draft-cleanup', () =>
          cleanupDrafts({ policy: settings.localStoragePolicy, signal })
        ).catch((error: unknown) => {
          if (error instanceof DraftCleanupError) {
            if (error.result.movedCount > 0)
              publishMediaHubLibraryChanged('cleanup', error.result.movedIds);
            void maintenanceLog.append({
              operation: 'drafts',
              code: 'failed',
              counts: {
                moved: error.result.movedCount,
                retained: error.result.retainedCount,
                failed: 1,
              },
            });
          }
          throw error;
        });
        if (result.movedCount > 0) publishMediaHubLibraryChanged('cleanup', result.movedIds);
      },
    ],
    [
      'trash',
      async () => {
        const [{ loadSettings }, { cleanupLibraryTrash }] = await Promise.all([
          import('../../composition/persistence/settings'),
          import('./trash'),
        ]);
        const settings = await loadSettings();
        if (signal.aborted) return;
        const result = await runStorageStartupPhase('gallery-trash-cleanup', () =>
          cleanupLibraryTrash(settings.localStoragePolicy, Date.now(), signal)
        ).catch(() => ({ failedCount: 1 }));
        if (result.failedCount > 0) {
          if (!signal.aborted) onTrashCleanupFailure?.();
          throw new Error('Trash maintenance failed');
        }
      },
    ],
    [
      'publication-recovery',
      async () => {
        const { recoverPendingAssetPublications } =
          await import('../../composition/persistence/asset-publication-recovery');
        if (!signal.aborted) await recoverPendingAssetPublications(signal);
      },
    ],
    [
      'orphans',
      async () => {
        const [
          { cleanupProjectOriginals },
          { collectOrphanAssetObjectsDuringIdle },
          { cleanupVideoPreviewCache },
          { cleanupRetiredFonts },
        ] = await Promise.all([
          import('./trash'),
          import('../../composition/persistence/asset-publication-recovery/audit'),
          import('../../composition/persistence/video-preview-cache'),
          import('../../composition/persistence/font-library/cleanup'),
        ]);
        await cleanupProjectOriginals(signal);
        if (!signal.aborted) await collectOrphanAssetObjectsDuringIdle(signal);
        if (!signal.aborted) await cleanupVideoPreviewCache();
        if (!signal.aborted) await cleanupRetiredFonts(signal);
      },
    ],
  ];
  let resourceBlocked = false;
  for (const [operation, step] of steps) {
    await new Promise<void>((resolve) => setTimeout(resolve, 16));
    if (signal.aborted) return false;
    if (
      operation !== 'publication-recovery' &&
      !(await tryAssetResourceCleanup(async () => true))
    ) {
      resourceBlocked = true;
      continue;
    }
    const started = performance.now();
    void maintenanceLog.append({ operation, code: 'started' });
    try {
      let ran = true;
      if (operation === 'drafts') ran = await tryRunLibraryMaintenance('drafts', step);
      else await step();
      void maintenanceLog.append({
        operation,
        code: signal.aborted ? 'cancelled' : ran ? 'completed' : 'busy',
        durationMs: Math.round(performance.now() - started),
      });
    } catch {
      void maintenanceLog.append({
        operation,
        code: signal.aborted ? 'cancelled' : 'failed',
        durationMs: Math.round(performance.now() - started),
      });
      if (!signal.aborted) logger.debug('Library maintenance deferred');
      if (operation === 'drafts') break;
    }
  }
  return resourceBlocked && !signal.aborted;
}
