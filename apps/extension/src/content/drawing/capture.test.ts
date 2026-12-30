// @vitest-environment jsdom
import { Image as CanvasImage } from '@napi-rs/canvas';
import { afterEach, expect, it, vi } from 'vitest';
import { compositeContentDrawingCapture, type ContentDrawingCaptureSnapshot } from './capture';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function source() {
  const canvas = document.createElement('canvas');
  canvas.width = 200;
  canvas.height = 150;
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#2266aa';
  context.fillRect(0, 0, canvas.width, canvas.height);
  return canvas.toDataURL();
}

function snapshot(): ContentDrawingCaptureSnapshot {
  return {
    objects: [
      {
        id: 'shape',
        kind: 'rectangle',
        bounds: { x: 30, y: 40, width: 20, height: 10 },
        color: '#ff0000',
        fillColor: '#ff0000',
        width: 1,
      },
    ],
    projection: { x: 10, y: 20 },
    viewport: { width: 100, height: 50 },
  };
}

async function pixels(dataUrl: string) {
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext('2d')!;
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

function pixel(image: ImageData, left: number, top: number) {
  const offset = (top * image.width + left) * 4;
  return Array.from(image.data.slice(offset, offset + 4));
}

it('returns an unchanged source without decoding when no crop drawing exists', async () => {
  const empty = { ...snapshot(), objects: [] };
  await expect(compositeContentDrawingCapture('original', empty)).resolves.toBe('original');
});

it('projects document ink and independently scales both raster axes without changing source', async () => {
  vi.stubGlobal('Image', CanvasImage);
  const original = source();
  const result = await pixels(await compositeContentDrawingCapture(original, snapshot()));
  expect(pixel(result, 60, 75)).toEqual([255, 0, 0, 255]);
  expect(pixel(result, 60, 110)).toEqual([34, 102, 170, 255]);
  expect(pixel(result, 10, 10)).toEqual([34, 102, 170, 255]);
  expect(pixel(await pixels(original), 60, 75)).toEqual([34, 102, 170, 255]);
});

it('rejects invalid viewport dimensions before decoding', async () => {
  await expect(
    compositeContentDrawingCapture(source(), {
      ...snapshot(),
      viewport: { width: 0, height: 50 },
    })
  ).rejects.toThrow('viewport is invalid');
});

it.each(['shape-first', 'text-first'])(
  'respects document order for overlapping ink and text created %s',
  async (order) => {
    vi.stubGlobal('Image', CanvasImage);
    const shape = snapshot().objects[0]!;
    const text: ContentDrawingCaptureSnapshot['objects'][number] = {
      id: 'text',
      kind: 'text',
      bounds: { x: 20, y: 30, width: 70, height: 25 },
      text: 'MMMM',
      color: '#000000',
      backgroundColor: '#ff8800',
      fontFamily: 'serif',
      fontSize: 20,
    };
    const textOnly = await compositeContentDrawingCapture(source(), {
      ...snapshot(),
      objects: [text],
    });
    const combined = await compositeContentDrawingCapture(source(), {
      ...snapshot(),
      objects: order === 'shape-first' ? [shape, text] : [text, shape],
    });
    const textPixels = await pixels(textOnly);
    const combinedPixels = await pixels(combined);
    let textPixelsCoveredByInk = 0;
    for (let top = 65; top < 85; top += 1) {
      for (let left = 45; left < 75; left += 1) {
        const offset = (top * textPixels.width + left) * 4;
        const below = textPixels.data.slice(offset, offset + 4);
        if (below[0] === 34 && below[1] === 102 && below[2] === 170) continue;
        textPixelsCoveredByInk += 1;
        expect(Array.from(combinedPixels.data.slice(offset, offset + 4))).toEqual(
          order === 'shape-first' ? Array.from(below) : [255, 0, 0, 255]
        );
      }
    }
    expect(textPixelsCoveredByInk).toBeGreaterThan(100);
  }
);

it('rejects undecodable capture input instead of exporting without drawings', async () => {
  vi.stubGlobal('Image', CanvasImage);
  await expect(compositeContentDrawingCapture('invalid', snapshot())).rejects.toThrow(
    'could not be decoded'
  );
});

it('fails closed when the canvas runtime cannot render requested blur', async () => {
  vi.stubGlobal('Image', CanvasImage);
  const original = source();
  const context = document.createElement('canvas').getContext('2d')!;
  const setFilter = vi.fn();
  Object.defineProperty(context, 'filter', {
    configurable: true,
    get: () => 'none',
    set: setFilter,
  });
  const missingFilter = new Proxy(context, {
    has: (target, key) => key !== 'filter' && Reflect.has(target, key),
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValueOnce(context)
    .mockReturnValueOnce(missingFilter)
    .mockReturnValue(context);
  const capture = () =>
    compositeContentDrawingCapture(original, {
      ...snapshot(),
      objects: [
        {
          id: 'blur',
          kind: 'blur',
          bounds: { x: 30, y: 40, width: 20, height: 10 },
          amount: 8,
        },
      ],
    });
  await expect(capture()).rejects.toThrow('blur is unavailable');
  expect(setFilter).not.toHaveBeenCalled();
  await expect(capture()).rejects.toThrow('blur is unavailable');
  expect(setFilter).toHaveBeenCalledWith('blur(16px)');
});

it('clips rotated blur in its document position after ordinary ink', async () => {
  vi.stubGlobal('Image', CanvasImage);
  const original = source();
  const context = document.createElement('canvas').getContext('2d')!;
  let filter = 'none';
  const filterWrites = vi.fn((value: string) => {
    filter = value;
  });
  Object.defineProperty(context, 'filter', {
    configurable: true,
    get: () => filter,
    set: filterWrites,
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
  const clip = vi.spyOn(context, 'clip');
  const rotate = vi.spyOn(context, 'rotate');
  const fill = vi.spyOn(context, 'fill');
  const drawImage = vi.spyOn(context, 'drawImage');
  await compositeContentDrawingCapture(original, {
    ...snapshot(),
    objects: [
      ...snapshot().objects,
      {
        id: 'blur',
        kind: 'blur',
        bounds: { x: 30, y: 40, width: 20, height: 10 },
        rotation: 45,
        amount: 8,
      },
    ],
  });
  expect(filterWrites).toHaveBeenCalledWith('blur(16px)');
  expect(rotate).toHaveBeenCalledWith(Math.PI / 4);
  expect(rotate).toHaveBeenCalledWith(-Math.PI / 4);
  expect(clip.mock.invocationCallOrder[0]).toBeGreaterThan(fill.mock.invocationCallOrder[0]!);
  expect(drawImage.mock.calls[1]![0]).toBeInstanceOf(HTMLCanvasElement);
});

it('waits for requested text fonts and keeps stencil glyphs transparent over source', async () => {
  vi.stubGlobal('Image', CanvasImage);
  const load = vi.fn(async () => []);
  Object.defineProperty(document, 'fonts', { configurable: true, value: { load } });
  try {
    const result = await compositeContentDrawingCapture(source(), {
      objects: [
        {
          id: 'text',
          kind: 'text',
          bounds: { x: 10, y: 5, width: 80, height: 30 },
          text: 'TEST',
          color: 'transparent',
          backgroundColor: '#ff8800',
          fontFamily: 'serif',
          fontSize: 20,
        },
      ],
      projection: { x: 0, y: 0 },
      viewport: { width: 100, height: 50 },
    });
    expect(load).toHaveBeenCalledWith(expect.stringContaining('20px'), 'TEST');
    expect(pixel(await pixels(result), 10, 10)).toEqual([34, 102, 170, 255]);
    expect(result).not.toBe(source());
  } finally {
    Reflect.deleteProperty(document, 'fonts');
  }
});

it('flattens only accepted Simplify tiles at the existing capture boundary', async () => {
  vi.stubGlobal('Image', CanvasImage);
  const tile = document.createElement('canvas');
  tile.width = 20;
  tile.height = 10;
  const tileContext = tile.getContext('2d')!;
  tileContext.fillStyle = '#eecc00';
  tileContext.fillRect(0, 0, 20, 10);
  const settings = {
    automatic: true,
    content: 'text',
    manualKind: 'text',
    sensitivity: 55,
    thickness: 0.5,
    lineSpacing: 1.5,
    textPattern: 'typical',
    textAlign: 'left',
    color: null,
  } as const;
  const original = source();
  const result = await compositeContentDrawingCapture(original, {
    ...snapshot(),
    objects: [
      {
        id: 'accepted',
        kind: 'simplify',
        bounds: { x: 30, y: 40, width: 20, height: 10 },
        settings,
        result: { dataUrl: tile.toDataURL(), width: 20, height: 10 },
      },
      {
        id: 'unaccepted',
        kind: 'simplify',
        bounds: { x: 0, y: 0, width: 200, height: 150 },
        settings,
      },
    ],
  });
  const output = await pixels(result);
  expect(pixel(output, 60, 75)).toEqual([238, 204, 0, 255]);
  expect(pixel(output, 10, 10)).toEqual([34, 102, 170, 255]);
  expect(pixel(await pixels(original), 60, 75)).toEqual([34, 102, 170, 255]);
});

it('clips a rotated Auto mask without rotating its recognized source content', async () => {
  vi.stubGlobal('Image', CanvasImage);
  const tile = document.createElement('canvas');
  tile.width = 20;
  tile.height = 40;
  const context = tile.getContext('2d')!;
  context.fillStyle = '#ff0000';
  context.fillRect(0, 0, 10, 40);
  context.fillStyle = '#0000ff';
  context.fillRect(10, 0, 10, 40);
  const settings = {
    automatic: true,
    content: 'text',
    manualKind: 'text',
    sensitivity: 55,
    thickness: 0.5,
    lineSpacing: 1.5,
    textPattern: 'typical',
    textAlign: 'left',
    color: null,
  } as const;
  const result = await compositeContentDrawingCapture(source(), {
    projection: { x: 0, y: 0 },
    viewport: { width: 200, height: 150 },
    objects: [
      {
        id: 'rotated-mask',
        kind: 'simplify',
        rotation: 90,
        bounds: { x: 10, y: 20, width: 40, height: 20 },
        settings,
        result: { dataUrl: tile.toDataURL(), width: 20, height: 40 },
      },
    ],
  });
  const output = await pixels(result);
  expect(pixel(output, 25, 15)).toEqual([255, 0, 0, 255]);
  expect(pixel(output, 35, 15)).toEqual([0, 0, 255, 255]);
  expect(pixel(output, 15, 30)).toEqual([34, 102, 170, 255]);
});
