import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it.each([true, false])(
  'closes the received bitmap after encoding (available %s)',
  async (available) => {
    const postMessage = vi.fn();
    const scope = { postMessage, onmessage: vi.fn() };
    const transferFromImageBitmap = vi.fn();
    const blob = new Blob(['encoded'], { type: 'image/webp' });
    const convertToBlob = vi.fn(async () => blob);
    const bitmap = { width: 320, height: 180, close: vi.fn() };
    vi.stubGlobal('self', scope);
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        getContext() {
          return available ? { transferFromImageBitmap } : null;
        }
        convertToBlob = convertToBlob;
      }
    );
    await import('./timeline-frame-worker');
    await scope.onmessage({ data: { bitmap, quality: 0.72 } });
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect(postMessage).toHaveBeenCalledExactlyOnceWith(available ? blob : null);
    if (available) {
      expect(transferFromImageBitmap).toHaveBeenCalledWith(bitmap);
      expect(convertToBlob).toHaveBeenCalledWith({ type: 'image/webp', quality: 0.72 });
    }
  }
);
