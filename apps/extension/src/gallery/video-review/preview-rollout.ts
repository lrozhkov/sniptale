/** Select Gallery's playback configuration without changing shared preview consumers. */
export function resolveGalleryPreviewRollout() {
  const override: unknown = import.meta.env['VITE_SNIPTALE_GALLERY_PREPARED_PREVIEW'];
  if (override === '1' || override === '0') {
    const enabled = override === '1';
    return { preparedScene: enabled, readyImages: enabled };
  }
  const sharedScene: unknown = import.meta.env['VITE_SNIPTALE_PREPARED_PREVIEW'];
  const sharedImages: unknown = import.meta.env['VITE_SNIPTALE_PREPARED_PREVIEW_IMAGES'];
  // Keep explicit diagnostic configurations available.
  if (sharedScene === '0' || sharedScene === '1' || sharedImages === '0' || sharedImages === '1') {
    return { preparedScene: sharedScene === '1', readyImages: sharedImages === '1' };
  }
  return { preparedScene: true, readyImages: true };
}
