import type { ErasureParticipantResult } from '@sniptale/runtime-contracts/privacy-erasure/types';

import { reserveNativeIngestionErasureExclusion } from '../../capture/native-app/lifecycle-gate';
import { getNativeAppRuntimeService } from './service-singleton';
import { renderServer } from './render-server';
import { interruptNativeRender } from './render-job';

function cleanupNativeIngestionRuntime(): Promise<readonly ErasureParticipantResult[]> {
  getNativeAppRuntimeService().quiesceForPrivacyErasure();
  return Promise.resolve([
    {
      id: 'native-ingestion-runtime-state',
      remainingCount: 0,
      severity: 'required',
      status: 'verified-empty',
    },
  ]);
}

export const nativeIngestionPrivacyErasureCleanupAdapter = {
  cleanup: cleanupNativeIngestionRuntime,
  reserveErasureExclusion() {
    const reservation = reserveNativeIngestionErasureExclusion();
    // Recovery can already be reading local state while the native port is still offline.
    interruptNativeRender();
    renderServer.interrupt();
    return reservation;
  },
};
