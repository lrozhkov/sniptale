/** The session transfers only the scaled filmstrip cell, never the source video. */
self.onmessage = async (event: MessageEvent<{ bitmap: ImageBitmap; quality: number }>) => {
  const { bitmap, quality } = event.data;
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const target = canvas.getContext('bitmaprenderer');
    if (!target) throw new Error('Missing thumbnail target');
    target.transferFromImageBitmap(bitmap);
    self.postMessage(await canvas.convertToBlob({ type: 'image/webp', quality }));
  } catch {
    self.postMessage(null);
  } finally {
    bitmap.close();
  }
};
export {};
