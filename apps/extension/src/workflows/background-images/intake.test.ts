// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import {
  prepareBackgroundSvg,
  prepareBackgroundImage,
  probeStoredBackgroundRaster,
} from './intake';
afterEach(() => vi.unstubAllGlobals());

function pngBytes(width: number, height: number) {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}

function webpVp8xBytes(width: number, height: number) {
  const bytes = new Uint8Array(30);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0);
  bytes.set([0x57, 0x45, 0x42, 0x50], 8);
  bytes.set([0x56, 0x50, 0x38, 0x58], 12);
  const w = width - 1;
  const h = height - 1;
  bytes[24] = w & 0xff;
  bytes[25] = (w >> 8) & 0xff;
  bytes[26] = (w >> 16) & 0xff;
  bytes[27] = h & 0xff;
  bytes[28] = (h >> 8) & 0xff;
  bytes[29] = (h >> 16) & 0xff;
  return bytes;
}

function jpegBytes(width: number, height: number, app1Payloads: readonly number[] = []) {
  let total = 2 + 13 + 2;
  for (const payload of app1Payloads) total += 4 + payload;
  const bytes = new Uint8Array(total);
  const view = new DataView(bytes.buffer);
  let offset = 0;
  bytes[offset++] = 0xff;
  bytes[offset++] = 0xd8;
  for (const payload of app1Payloads) {
    bytes[offset++] = 0xff;
    bytes[offset++] = 0xe1;
    view.setUint16(offset, payload + 2, false);
    offset += 2 + payload;
  }
  bytes[offset++] = 0xff;
  bytes[offset++] = 0xc0;
  view.setUint16(offset, 11, false);
  offset += 2;
  bytes[offset++] = 8;
  view.setUint16(offset, height, false);
  offset += 2;
  view.setUint16(offset, width, false);
  offset += 2;
  bytes[offset++] = 1;
  offset += 3;
  bytes[offset++] = 0xff;
  bytes[offset++] = 0xd9;
  return bytes;
}
it('reads an admitted compact lossless WebP and refuses a truncated version', async () => {
  const bytes = new Uint8Array(25);
  bytes.set(new TextEncoder().encode('RIFF'), 0);
  bytes.set(new TextEncoder().encode('WEBPVP8L'), 8);
  bytes.set([0x2f, 0x7f, 0xc2, 0x77, 0], 20);
  await expect(probeStoredBackgroundRaster(new Blob([bytes]))).resolves.toEqual({
    width: 640,
    height: 480,
  });
  await expect(probeStoredBackgroundRaster(new Blob([bytes.slice(0, 24)]))).rejects.toThrow(
    'Unsupported background image'
  );
});

it('retains passive SVG gradients while removing scripts, foreign content and external resources', () => {
  const result = prepareBackgroundSvg(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" onload="evil()"><script>evil()</script><foreignObject/><image href="https://example.com/a.png"/>' +
      '<defs><linearGradient id="g"><stop stop-color="red"/></linearGradient></defs>' +
      '<rect width="640" height="360" fill="url(#g)"/></svg>'
  );
  expect(result).toContain('width="640"');
  expect(
    new DOMParser()
      .parseFromString(result, 'image/svg+xml')
      .querySelector('rect')
      ?.getAttribute('fill')
  ).toBe('url("#g")');
  expect(result).not.toMatch(/evil|foreignObject|https:\/\/example/);
});
it('rejects malformed or oversized vector dimensions before decoding', () => {
  for (const text of [
    '<html/>',
    '<svg/>',
    '<svg width="9999999" height="200"/>',
    '<svg viewBox="0 0 -2 50"/>',
  ])
    expect(() => prepareBackgroundSvg(text)).toThrow();
});
it('rejects nonimage files and byte-budget violations before decoding', async () => {
  await expect(
    prepareBackgroundImage(new File(['text'], 'x.txt', { type: 'text/plain' }))
  ).rejects.toThrow();
  const large = new File(['x'], 'x.png', { type: 'image/png' });
  Object.defineProperty(large, 'size', { value: 17 * 1024 * 1024 });
  await expect(prepareBackgroundImage(large)).rejects.toThrow();
});

it('probes type-less PNG, WebP, and late-metadata JPEG without browser decode', async () => {
  const imageCtor = vi.fn(() => {
    throw new Error('Image must not be called');
  });
  const decodeBitmap = vi.fn(() => {
    throw new Error('createImageBitmap must not be called');
  });
  vi.stubGlobal('Image', imageCtor);
  vi.stubGlobal('createImageBitmap', decodeBitmap);

  await expect(probeStoredBackgroundRaster(new Blob([pngBytes(1280, 720)]))).resolves.toEqual({
    width: 1280,
    height: 720,
  });
  await expect(probeStoredBackgroundRaster(new Blob([webpVp8xBytes(640, 360)]))).resolves.toEqual({
    width: 640,
    height: 360,
  });

  const lateJpeg = new Blob([jpegBytes(1920, 1080, [45_000, 45_000])]);
  const sliceSpy = vi.spyOn(lateJpeg, 'slice');
  await expect(probeStoredBackgroundRaster(lateJpeg)).resolves.toEqual({
    width: 1920,
    height: 1080,
  });
  expect(sliceSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
  for (const [start = 0, end = lateJpeg.size] of sliceSpy.mock.calls) {
    expect(end - start).toBeLessThanOrEqual(64 * 1024);
  }
  expect(imageCtor).not.toHaveBeenCalled();
  expect(decodeBitmap).not.toHaveBeenCalled();
});

it('rejects prohibited, truncated, oversized, and aborted stored rasters', async () => {
  const gif = new Uint8Array([
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x10, 0x00, 0x10, 0x00, 0x00, 0x00, 0x00, 0x3b,
  ]);
  const avif = new Uint8Array([
    0x00, 0x00, 0x00, 0x10, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, 0x00, 0x00, 0x00, 0x00,
  ]);
  const svg = new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"/>'], {
    type: 'image/png',
  });
  const truncatedJpeg = new Blob([
    new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x20, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
  ]);
  const hugeBlob = new Blob([pngBytes(100, 100)]);
  Object.defineProperty(hugeBlob, 'size', { value: 16 * 1024 * 1024 + 1 });

  for (const blob of [
    new Blob([gif], { type: 'image/png' }),
    new Blob([avif], { type: 'image/webp' }),
    svg,
    new Blob(['plain-text-not-an-image'], { type: 'image/jpeg' }),
    truncatedJpeg,
    hugeBlob,
    new Blob([pngBytes(16_385, 10)]),
    new Blob([pngBytes(8_000, 5_001)]),
    new Blob([pngBytes(0, 100)]),
  ]) {
    await expect(probeStoredBackgroundRaster(blob)).rejects.toThrow();
  }

  const controller = new AbortController();
  controller.abort();
  await expect(
    probeStoredBackgroundRaster(new Blob([pngBytes(64, 64)]), controller.signal)
  ).rejects.toThrow();
});
