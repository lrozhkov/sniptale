import { afterEach, expect, it, vi } from 'vitest';
import { actionIconSizes } from '../../../../../application/action-indicator';
import { loadActionFrames } from './frames';

afterEach(() => vi.unstubAllGlobals());

function installStripReader(invalidSize = false) {
  const close = vi.fn();
  const request = vi.fn(async (url: string) => ({ ok: true, blob: async () => url }));
  vi.stubGlobal('chrome', {
    runtime: { getURL: (path: string) => 'chrome-extension://test/' + path },
  });
  vi.stubGlobal('fetch', request);
  vi.stubGlobal('createImageBitmap', async (path: string) => {
    const size = Number(path.match(/(\d+)\.png$/)?.[1]);
    return { width: size * (invalidSize ? 16 : 17), height: size, close };
  });
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      getContext() {
        return {
          drawImage: vi.fn(),
          getImageData: (x: number, y: number, width: number, height: number) => ({
            x,
            y,
            width,
            height,
          }),
        };
      }
    }
  );
  return { close, request };
}

it('decodes every size once and cuts 17 square frames at the original offsets', async () => {
  const { close, request } = installStripReader();
  const frames = await loadActionFrames();
  expect(frames).toHaveLength(17);
  expect(request).toHaveBeenCalledTimes(12);
  for (const size of actionIconSizes) {
    expect(request).toHaveBeenCalledWith(`chrome-extension://test/icons/strips/${size}.png`, {
      credentials: 'omit',
      redirect: 'error',
    });
    for (const [index, frame] of frames.entries())
      expect(frame.imageData).toMatchObject({
        [size]: { x: index * size, y: 0, width: size, height: size },
      });
  }
  expect(close).toHaveBeenCalledTimes(12);
});

it('rejects a missing strip without trying to use response bytes', async () => {
  installStripReader();
  vi.stubGlobal('fetch', async () => ({ ok: false }));
  await expect(loadActionFrames()).rejects.toThrow('Action strip unavailable');
});

it('rejects mismatched geometry and releases each bitmap', async () => {
  const { close } = installStripReader(true);
  await expect(loadActionFrames()).rejects.toThrow('Invalid action strip');
  expect(close).toHaveBeenCalledTimes(12);
});

it('releases the strips when a worker has no drawing context', async () => {
  const { close } = installStripReader();
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      getContext() {
        return null;
      }
    }
  );
  await expect(loadActionFrames()).rejects.toThrow('Action canvas unavailable');
  expect(close).toHaveBeenCalledTimes(12);
});
