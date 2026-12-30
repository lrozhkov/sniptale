import type {
  ScenarioRecorderSurfaceState,
  ScenarioSessionState,
} from '@sniptale/runtime-contracts/scenario/types/session';
import type { ScenarioSessionServiceCore } from './runtime/types/core';
import {
  deletePendingScenarioAsset,
  listPendingScenarioAssets,
} from '../../../composition/persistence/scenario/projects/assets';
import { createLogger } from '@sniptale/platform/observability/logger';
import {
  readStoredScenarioSessions,
  writeStoredScenarioSessions,
} from '../../storage/scenario/session';
import {
  createDefaultScenarioSessionState,
  createDefaultScenarioSurfaceState,
  hydrateScenarioSessionMaps,
  serializeScenarioSessionMaps,
} from './helpers';
import type { PendingScenarioCapture } from './types';

const logger = createLogger({ namespace: 'BackgroundScenarioSession' });

type ScenarioSessionMaps = {
  pendingCaptures: Map<number, PendingScenarioCapture>;
  sessions: Map<number, ScenarioSessionState>;
  surfaces: Map<number, ScenarioRecorderSurfaceState>;
};

/** Recheck the accepted references under the same queue that stages and saves captures. */
export async function recoverPendingScenarioAssets(
  core: Pick<ScenarioSessionServiceCore, 'pendingCaptures' | 'runPersistedWrite'>
): Promise<void> {
  const candidates = await listPendingScenarioAssets();
  if (!candidates.length) return;

  await core.runPersistedWrite(async () => {
    const stored = await readStoredScenarioSessions({ requireCompleteOwnership: true });
    const owned = new Set<string>();
    for (const { pendingCapture } of stored.values()) {
      if (pendingCapture) owned.add(pendingCapture.pendingAssetId);
    }
    for (const capture of core.pendingCaptures.values()) owned.add(capture.pendingAssetId);

    await Promise.all(
      candidates.map(async (entry) => {
        // Deletion uses only the asset id, so a conflicting tab id cannot prove absence.
        if (owned.has(entry.id)) return;
        try {
          await deletePendingScenarioAsset(entry.id);
        } catch (error) {
          logger.warn('Failed to clear orphaned pending scenario capture asset', {
            error,
            pendingAssetId: entry.id,
            tabId: entry.tabId,
          });
        }
      })
    );
  });
}

export async function hydrateScenarioSessionState(state: ScenarioSessionMaps): Promise<void> {
  const storedSessions = await readStoredScenarioSessions();
  hydrateScenarioSessionMaps({
    pendingCaptures: state.pendingCaptures,
    sessions: state.sessions,
    storedSessions,
    surfaces: state.surfaces,
  });
}

export async function persistScenarioSessionState(state: ScenarioSessionMaps): Promise<void> {
  await writeStoredScenarioSessions(
    serializeScenarioSessionMaps({
      getMutableSurface: (tabId) => getMutableScenarioSurface(state.surfaces, tabId),
      pendingCaptures: state.pendingCaptures,
      sessions: state.sessions,
    })
  );
}

export function getMutableScenarioSession(
  sessions: Map<number, ScenarioSessionState>,
  tabId: number
): ScenarioSessionState {
  const existing = sessions.get(tabId);
  if (existing) {
    return existing;
  }

  const created = createDefaultScenarioSessionState();
  sessions.set(tabId, created);
  return created;
}

export function getMutableScenarioSurface(
  surfaces: Map<number, ScenarioRecorderSurfaceState>,
  tabId: number
): ScenarioRecorderSurfaceState {
  const existing = surfaces.get(tabId);
  if (existing) {
    return existing;
  }

  const created = createDefaultScenarioSurfaceState();
  surfaces.set(tabId, created);
  return created;
}
