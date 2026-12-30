import { runtimeInfo } from '@sniptale/platform/browser/runtime';
import { actionIconSizes, type ActionIcon } from '../../../../../application/action-indicator';

const frameCount = 17;
export const recordingIcon: ActionIcon = {
  path: { 16: 'icons/motion/16/09-recording.png', 32: 'icons/motion/32/09-recording.png' },
};
export const pausedIcon: ActionIcon = {
  path: { 16: 'icons/motion/16/13-paused.png', 32: 'icons/motion/32/13-paused.png' },
};

async function readStrip(size: (typeof actionIconSizes)[number]) {
  const response = await fetch(runtimeInfo.getURL(`icons/strips/${size}.png`), {
    credentials: 'omit',
    redirect: 'error',
  });
  if (!response.ok) throw new Error('Action strip unavailable.');
  const bitmap = await createImageBitmap(await response.blob());
  try {
    if (bitmap.width !== size * frameCount || bitmap.height !== size) {
      throw new Error('Invalid action strip dimensions.');
    }
    const canvas = new OffscreenCanvas(bitmap.width, size);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Action canvas unavailable.');
    context.drawImage(bitmap, 0, 0);
    return Array.from({ length: frameCount }, (_, index) =>
      context.getImageData(index * size, 0, size, size)
    );
  } finally {
    bitmap.close();
  }
}

export async function loadActionFrames(): Promise<readonly ActionIcon[]> {
  const strips = await Promise.all(actionIconSizes.map(readStrip));
  return Array.from({ length: frameCount }, (_, frame) => ({
    imageData: Object.fromEntries(
      actionIconSizes.map((size, index) => [size, strips[index]![frame]!])
    ),
  }));
}
