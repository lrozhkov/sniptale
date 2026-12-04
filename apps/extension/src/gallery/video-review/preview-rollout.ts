/** Select Gallery's playback configuration without changing shared preview consumers. */
export function resolveGalleryPreviewRollout() {
  const override: unknown = import.meta.env['VITE_SNIPTALE_GALLERY_PREPARED_PREVIEW'];
  if (override === '1' || override === '0') {
    const enabled = override === '1';
    return { preparedScene: enabled, readyImages: enabled };
  }
  return {
    preparedScene: import.meta.env['VITE_SNIPTALE_PREPARED_PREVIEW'] === '1',
    readyImages: import.meta.env['VITE_SNIPTALE_PREPARED_PREVIEW_IMAGES'] === '1',
  };
}
