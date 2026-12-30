import { createBackgroundErasure } from '../../../application/privacy-erasure/composition';
import { createBackgroundRuntimeCleanupAdapter } from '../../../application/privacy-erasure/runtime-cleanup';
import { mediaPrivacyErasureCleanupAdapter } from '../../../media/privacy-erasure/cleanup';
import { getQuickActionSurfaceTransactionTabIds } from '../../../capture/quick-actions/flow/surface';
import { reservePopupExportErasureExclusion } from '../../../capture/page-package/job/lifecycle-gate';
import {
  erasePopupExportJobState,
  requestActivePagePackageJobCancellationForPrivacyErasure,
} from '../../../capture/page-package/job';

export const eraseLocalExtensionDataFromBackground = createBackgroundErasure({
  media: mediaPrivacyErasureCleanupAdapter,
  popupExport: {
    cancelActiveJob: requestActivePagePackageJobCancellationForPrivacyErasure,
    reserveErasureExclusion: reservePopupExportErasureExclusion,
  },
  runtime: createBackgroundRuntimeCleanupAdapter({
    getQuickActionSurfaceTransactionTabIds,
    erasePopupExportJobState,
  }),
});
