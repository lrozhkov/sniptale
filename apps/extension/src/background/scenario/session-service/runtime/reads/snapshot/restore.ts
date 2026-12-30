import { readSessionSnapshot } from './session';
import { readSurfaceSnapshot } from './surface';
import type { ScenarioRestoreSnapshot } from '@sniptale/runtime-contracts/scenario/types/session';
import type { ScenarioSessionServiceCore } from '../../types/core';

export function createRestoreSnapshotApi(core: ScenarioSessionServiceCore) {
  return {
    async getRestoreSnapshot(
      tabId: number,
      projectRevision: number
    ): Promise<ScenarioRestoreSnapshot> {
      await core.ensureHydrated();
      return {
        session: readSessionSnapshot(core, tabId),
        surface: readSurfaceSnapshot(core, tabId),
        projectRevision,
      };
    },
  };
}
