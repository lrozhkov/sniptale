import { translate } from '../i18n';

export async function createImageThumbnailBlob(
  blob: Blob,
  width = 320,
  height = 180,
  options: { verticalAnchor?: 'center' | 'top' } = {}
): Promise<Blob> {
  const bitmap = await createImageBitmap(blob);

  try {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');

    if (!context) {
      throw new Error(translate('shared.runtime.thumbnailContextFailed'));
    }

    // Page captures show the top of the document. Ordinary artwork must keep all edges.
    const scale =
      options.verticalAnchor === 'top'
        ? Math.max(width / bitmap.width, height / bitmap.height)
        : Math.min(width / bitmap.width, height / bitmap.height);
    const drawWidth = bitmap.width * scale;
    const drawHeight = bitmap.height * scale;
    const offsetX = (width - drawWidth) / 2;
    const offsetY = options.verticalAnchor === 'top' ? 0 : (height - drawHeight) / 2;

    context.drawImage(bitmap, offsetX, offsetY, drawWidth, drawHeight);

    return canvas.convertToBlob({
      type: 'image/webp',
      quality: 0.88,
    });
  } finally {
    bitmap.close();
  }
}
