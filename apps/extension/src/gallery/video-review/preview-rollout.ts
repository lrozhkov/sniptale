import { resolvePreparedPreviewRollout } from '../../workflows/video/preview-rollout';

/** The Gallery override remains available for isolated diagnostic builds. */
export function resolveGalleryPreviewRollout() {
  return resolvePreparedPreviewRollout(import.meta.env['VITE_SNIPTALE_GALLERY_PREPARED_PREVIEW']);
}
