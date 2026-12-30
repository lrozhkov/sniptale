import type { ScenarioRecorderSurfaceState } from '@sniptale/runtime-contracts/scenario/types/session';
import { createDefaultScenarioSurfaceState } from '../../../helpers';
import type { ScenarioSessionServiceCore } from '../../types/core';

export function readSurfaceSnapshot(core: ScenarioSessionServiceCore, tabId: number) {
  const existing = core.surfaces.get(tabId);
  return existing ? { ...existing } : createDefaultScenarioSurfaceState();
}

export function createSurfaceSnapshotApi(core: ScenarioSessionServiceCore) {
  return {
    async getSurface(tabId: number): Promise<ScenarioRecorderSurfaceState> {
      await core.ensureHydrated();
      return readSurfaceSnapshot(core, tabId);
    },
  };
}
