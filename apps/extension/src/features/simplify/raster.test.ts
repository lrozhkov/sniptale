// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Image as CanvasImage } from '@napi-rs/canvas';
import { afterEach, expect, it, vi } from 'vitest';
import { claimCompactGraphics } from './engine/compact-graphics.mjs';
import { createSimplifyRaster } from './raster';
import { createDefaultSimplifySettings } from './settings';

function canvas(width: number, height: number) {
  const element = document.createElement('canvas');
  element.width = width;
  element.height = height;
  const context = element.getContext('2d');
  if (!context) throw new Error('Test canvas is unavailable.');
  return { element, context };
}

function expectNoRetainedInk(
  source: Uint8ClampedArray,
  output: Uint8ClampedArray,
  background: readonly [number, number, number]
) {
  expect(output.length).toBe(source.length);
  let retained = 0;
  for (let i = 0; i < source.length; i += 4) {
    const contrast = Math.max(
      Math.abs((source[i] ?? 0) - background[0]),
      Math.abs((source[i + 1] ?? 0) - background[1]),
      Math.abs((source[i + 2] ?? 0) - background[2])
    );
    // Ignore sub-threshold antialias rounding, but preserve no visible original ink.
    if (
      contrast > 12 &&
      source.slice(i, i + 4).every((value, channel) => value === output[i + channel])
    )
      retained++;
  }
  expect(retained).toBe(0);
}

it('restores manual text background and removes ink outside the replacement stripe', () => {
  const source = canvas(120, 60);
  source.context.fillStyle = '#f5f5f5';
  source.context.fillRect(0, 0, 120, 60);
  source.context.fillStyle = '#202020';
  source.context.fillRect(18, 15, 60, 5);
  source.context.fillRect(18, 35, 60, 3);
  const image = source.context.getImageData(0, 0, 120, 60);
  const original = image.data.slice();
  const raster = createSimplifyRaster(image);
  const output = canvas(120, 60);
  raster.render(
    output.context,
    source.element,
    { x: 12, y: 12, width: 80, height: 28 },
    {
      ...createDefaultSimplifySettings(),
      automatic: false,
      manualKind: 'text',
      thickness: 0.35,
    }
  );
  expect([...output.context.getImageData(25, 16, 1, 1).data]).toEqual([245, 245, 245, 255]);
  expect([...output.context.getImageData(25, 36, 1, 1).data]).toEqual([245, 245, 245, 255]);
  expect([...output.context.getImageData(25, 25, 1, 1).data]).toEqual([184, 193, 205, 255]);
  expect(image.data).toEqual(original);
});

it('manual image fills exactly the selected rectangle without analysis', () => {
  const source = canvas(80, 40);
  source.context.fillStyle = '#ecede2';
  source.context.fillRect(0, 0, 80, 40);
  const output = canvas(80, 40);
  createSimplifyRaster(source.context.getImageData(0, 0, 80, 40)).render(
    output.context,
    source.element,
    { x: 10, y: 5, width: 50, height: 30 },
    { ...createDefaultSimplifySettings(), automatic: false, manualKind: 'image', color: '#405065' }
  );
  expect([...output.context.getImageData(11, 6, 1, 1).data]).toEqual([64, 80, 101, 255]);
  expect([...output.context.getImageData(9, 6, 1, 1).data]).toEqual([236, 237, 226, 255]);
});

it('rejects invalid pixel geometry, region and mismatched source before painting', () => {
  expect(() =>
    createSimplifyRaster({ width: -1, height: 1, data: new Uint8ClampedArray(4) })
  ).toThrow();
  expect(() =>
    createSimplifyRaster({ width: 2, height: 2, data: new Uint8ClampedArray(4) })
  ).toThrow();
  const source = canvas(8, 8);
  const raster = createSimplifyRaster(source.context.getImageData(0, 0, 8, 8));
  const output = canvas(8, 8);
  const settings = createDefaultSimplifySettings();
  expect(() =>
    raster.render(output.context, source.element, { x: 7, y: 0, width: 2, height: 1 }, settings)
  ).toThrow();
  expect(() =>
    raster.render(output.context, source.element, { x: 0.5, y: 0, width: 2, height: 1 }, settings)
  ).toThrow();
  expect(() =>
    raster.render(
      output.context,
      canvas(7, 8).element,
      { x: 0, y: 0, width: 2, height: 1 },
      settings
    )
  ).toThrow();
});

afterEach(() => vi.unstubAllGlobals());

it.each([10, 55, 90] as const)(
  'replaces uniform colored antialiased labels at sensitivity %s',
  async (sensitivity) => {
    vi.stubGlobal('Image', CanvasImage);
    const image = new Image();
    image.src = `data:image/png;base64,${readFileSync(resolve('apps/extension/src/features/simplify/fixtures/antialiased-labels.png')).toString('base64')}`;
    await image.decode();
    const source = canvas(image.width, image.height);
    source.context.drawImage(image, 0, 0);
    const raster = createSimplifyRaster(
      source.context.getImageData(0, 0, image.width, image.height)
    );
    const output = canvas(image.width, image.height);
    raster.render(
      output.context,
      source.element,
      { x: 0, y: 0, width: image.width, height: image.height },
      {
        ...createDefaultSimplifySettings(),
        sensitivity,
        color: '#ff7f50',
      }
    );
    // These are the five authored fixture rows, independent of installed CI fonts.
    for (const [top, bottom] of [
      [0, 50],
      [60, 110],
      [120, 170],
      [180, 230],
      [240, 290],
    ]) {
      const pixels = output.context.getImageData(0, top!, image.width, bottom! - top!).data;
      let replacement = 0;
      for (let i = 0; i < pixels.length; i += 4)
        if (pixels[i] === 255 && pixels[i + 1] === 127 && pixels[i + 2] === 80) replacement++;
      expect(replacement).toBeGreaterThan(100);
    }
    expectNoRetainedInk(
      source.context.getImageData(0, 0, image.width, image.height).data,
      output.context.getImageData(0, 0, image.width, image.height).data,
      [16, 20, 24]
    );
  }
);

it('keeps genuine colored interior texture uncertain beside a neutral text body', () => {
  const source = canvas(320, 60);
  source.context.fillStyle = '#101418';
  source.context.fillRect(0, 0, 320, 60);
  source.context.fillStyle = '#cccccc';
  source.context.font = '16px sans-serif';
  source.context.fillText('Text with colored interior support', 10, 36);
  source.context.fillStyle = '#00aaff';
  source.context.fillRect(120, 24, 4, 9);
  source.context.fillStyle = '#ff00ff';
  source.context.fillRect(124, 24, 5, 9);
  const result = claimCompactGraphics(
    source.context.getImageData(0, 0, 320, 60),
    [
      {
        x: 8,
        y: 20,
        w: 270,
        h: 22,
        bg: [16, 20, 24],
        shape: 'text',
        typeMetrics: { xHeight: 8 },
      },
    ],
    () => ({ xHeight: 8 })
  );
  expect(result).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        shape: 'unknown',
        roleEvidence: 'uncertain-color-texture',
      }),
    ])
  );
});

it.each([10, 55, 90] as const)(
  'recovers faintly connected glyphs at sensitivity %s',
  (sensitivity) => {
    const source = canvas(260, 110);
    source.context.fillStyle = '#222222';
    source.context.fillRect(0, 0, 260, 110);
    source.context.fillStyle = '#a7a7a7';
    for (let i = 0; i < 10; i++) {
      const left = 40 + i * 16;
      const top = i === 6 || i === 7 ? 54 : 48;
      source.context.fillRect(left, top, 2, 60 - top);
      source.context.fillRect(left + 8, top, 2, 60 - top);
      source.context.fillRect(left, top + Math.floor((60 - top) / 2), 10, 2);
    }
    source.context.strokeStyle = '#626262';
    source.context.lineWidth = 1;
    source.context.beginPath();
    source.context.moveTo(40, 59.5);
    source.context.lineTo(129, 59.5);
    source.context.stroke();
    const raster = createSimplifyRaster(source.context.getImageData(0, 0, 260, 110));
    const output = canvas(260, 110);
    raster.render(
      output.context,
      source.element,
      { x: 0, y: 0, width: 260, height: 110 },
      {
        ...createDefaultSimplifySettings(),
        sensitivity,
        color: '#ff7f50',
      }
    );
    const pixels = output.context.getImageData(0, 0, 260, 110).data;
    let replacement = 0;
    for (let i = 0; i < pixels.length; i += 4)
      if (pixels[i] === 255 && pixels[i + 1] === 127 && pixels[i + 2] === 80) replacement++;
    expect(replacement).toBeGreaterThan(1000);
    expectNoRetainedInk(source.context.getImageData(0, 0, 260, 110).data, pixels, [34, 34, 34]);
  }
);

it.each([36, 40])(
  'keeps a compound outline of size %s intact in text mode and simplifies it in All',
  (size) => {
    const source = canvas(220, 150);
    const context = source.context;
    context.fillStyle = '#222222';
    context.fillRect(0, 0, 220, 150);
    context.strokeStyle = '#999999';
    context.fillStyle = '#999999';
    context.lineWidth = size * 0.085;
    context.lineJoin = 'round';
    const left = 80,
      top = 48;
    context.strokeRect(left, top, size, size);
    context.beginPath();
    context.moveTo(left + size * 0.4, top);
    context.lineTo(left + size * 0.4, top + size);
    context.moveTo(left, top + size * 0.7);
    context.lineTo(left + size, top + size * 0.7);
    context.stroke();
    context.fillRect(left + size * 0.58, top + size * 0.2, size * 0.12, size * 0.25);
    context.fillRect(left + size * 0.8, top + size * 0.2, size * 0.1, size * 0.25);
    const pixels = context.getImageData(0, 0, 220, 150);
    const raster = createSimplifyRaster(pixels);
    const output = canvas(220, 150);
    const region = { x: 0, y: 0, width: 220, height: 150 };
    const settings = {
      ...createDefaultSimplifySettings(),
      sensitivity: 90 as const,
      color: '#ff7f50',
    };
    raster.render(output.context, source.element, region, settings);
    expect(output.context.getImageData(0, 0, 220, 150).data).toEqual(pixels.data);
    raster.render(output.context, source.element, region, { ...settings, content: 'all' });
    const all = output.context.getImageData(0, 0, 220, 150).data;
    let replacement = 0;
    for (let i = 0; i < all.length; i += 4)
      if (all[i] === 255 && all[i + 1] === 127 && all[i + 2] === 80) replacement++;
    expect(replacement).toBeGreaterThan(500);
  }
);

function replacementBands(output: ReturnType<typeof canvas>, x: number, y: number, height: number) {
  const pixels = output.context.getImageData(x, y, 1, height).data;
  const bands: { y: number; height: number }[] = [];
  for (let row = 0; row < height; row++) {
    const at = row * 4;
    if (pixels[at] !== 64 || pixels[at + 1] !== 80 || pixels[at + 2] !== 101) continue;
    const previous = bands.at(-1);
    if (previous && previous.y + previous.height === row) previous.height++;
    else bands.push({ y: row, height: 1 });
  }
  return bands;
}

it.each([
  [1, 7],
  [1.5, 5],
  [2, 4],
] as const)(
  'manual text spacing %s paints %s equal rows and removes source ink between them',
  (lineSpacing, count) => {
    const source = canvas(120, 144);
    source.context.fillStyle = '#f5f5f5';
    source.context.fillRect(0, 0, 120, 144);
    source.context.fillStyle = '#202020';
    for (let y = 12; y < 116; y += 9) source.context.fillRect(20, y, 50, 2);
    const image = source.context.getImageData(0, 0, 120, 144);
    const original = image.data.slice();
    const output = canvas(120, 144);
    createSimplifyRaster(image).render(
      output.context,
      source.element,
      { x: 12, y: 8, width: 80, height: 112 },
      {
        ...createDefaultSimplifySettings(),
        automatic: false,
        manualKind: 'text',
        lineSpacing,
        color: '#405065',
      }
    );
    const bands = replacementBands(output, 30, 8, 112);
    expect(bands).toHaveLength(count);
    expect(new Set(bands.map((b) => b.height))).toEqual(new Set([6]));
    expect(new Set(bands.slice(1).map((b, i) => b.y - bands[i]!.y))).toEqual(
      new Set([16 * lineSpacing])
    );
    const pixels = output.context.getImageData(30, 8, 1, 112).data;
    for (let y = 0; y < 112; y++) {
      if (bands.some((b) => y >= b.y && y < b.y + b.height)) continue;
      expect([...pixels.slice(y * 4, y * 4 + 4)]).toEqual([245, 245, 245, 255]);
    }
    expect(output.context.getImageData(0, 0, 120, 8).data).toEqual(
      source.context.getImageData(0, 0, 120, 8).data
    );
    expect(image.data).toEqual(original);
  }
);
it('manual height adds rows while width changes and repeated resize preserve row thickness', () => {
  const source = canvas(120, 160);
  source.context.fillStyle = '#ffffff';
  source.context.fillRect(0, 0, 120, 160);
  const raster = createSimplifyRaster(source.context.getImageData(0, 0, 120, 160));
  const output = canvas(120, 160);
  const settings = { ...createDefaultSimplifySettings(), automatic: false, color: '#405065' };
  for (const [height, width, count] of [
    [16, 60, 1],
    [64, 80, 3],
    [112, 60, 5],
    [16, 80, 1],
  ]) {
    raster.render(
      output.context,
      source.element,
      { x: 8, y: 8, width: width!, height: height! },
      settings
    );
    const bands = replacementBands(output, 30, 8, height!);
    expect(bands).toHaveLength(count!);
    expect(bands.every((b) => b.height === 6)).toBe(true);
  }
  raster.render(output.context, source.element, { x: 8, y: 8, width: 60, height: 3 }, settings);
  expect(replacementBands(output, 30, 0, 160)).toHaveLength(1);
});
it.each([true, false])('spacing has no effect on automatic=%s image content', (automatic) => {
  const source = canvas(80, 40);
  source.context.fillStyle = '#eeeeee';
  source.context.fillRect(0, 0, 80, 40);
  const raster = createSimplifyRaster(source.context.getImageData(0, 0, 80, 40));
  const outputs = [1, 2] as const;
  const rendered = outputs.map((lineSpacing) => {
    const output = canvas(80, 40);
    raster.render(
      output.context,
      source.element,
      { x: 0, y: 0, width: 80, height: 40 },
      {
        ...createDefaultSimplifySettings(),
        automatic,
        manualKind: 'image',
        lineSpacing,
        textPattern: lineSpacing === 1 ? 'typical' : 'random',
        textAlign: lineSpacing === 1 ? 'left' : 'right',
      }
    );
    return output.context.getImageData(0, 0, 80, 40).data;
  });
  expect(rendered[0]).toEqual(rendered[1]);
});

function paintedRows(output: ReturnType<typeof canvas>) {
  const { width, height } = output.element;
  const pixels = output.context.getImageData(0, 0, width, height).data;
  const rows: { x: number; y: number; width: number; height: number }[] = [];
  for (let y = 0; y < height; y++) {
    let first = width,
      last = -1;
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      if (pixels[at] === 64 && pixels[at + 1] === 80 && pixels[at + 2] === 101) {
        first = Math.min(first, x);
        last = x;
      }
    }
    if (last < first) continue;
    const previous = rows.at(-1);
    if (previous && previous.y + previous.height === y) {
      previous.height++;
      const right = Math.max(previous.x + previous.width, last + 1);
      previous.x = Math.min(previous.x, first);
      previous.width = right - previous.x;
    } else rows.push({ x: first, y, width: last - first + 1, height: 1 });
  }
  return rows;
}
function manualLayoutFixture() {
  const source = canvas(280, 200),
    output = canvas(280, 200);
  source.context.fillStyle = '#ffffff';
  source.context.fillRect(0, 0, 280, 200);
  const raster = createSimplifyRaster(source.context.getImageData(0, 0, 280, 200));
  const settings = { ...createDefaultSimplifySettings(), automatic: false, color: '#405065' };
  const region = { x: 12, y: 8, width: 100, height: 112 };
  return { source, output, raster, settings, region };
}
it.each(['left', 'center', 'right'] as const)(
  'typical paragraph shortens only the final row with %s alignment',
  (textAlign) => {
    const { source, output, raster, settings, region } = manualLayoutFixture();
    raster.render(output.context, source.element, region, { ...settings, textAlign });
    const rows = paintedRows(output);
    expect(rows).toHaveLength(5);
    expect(rows.slice(0, -1).map((row) => [row.x, row.width])).toEqual(
      Array.from({ length: 4 }, () => [14, 96])
    );
    expect(rows.at(-1)).toMatchObject({
      x: textAlign === 'left' ? 14 : textAlign === 'center' ? 30 : 46,
      width: 64,
    });
    expect(rows.every((row) => row.height === 6)).toBe(true);
    raster.render(
      output.context,
      source.element,
      { ...region, height: 16 },
      { ...settings, textAlign }
    );
    expect(paintedRows(output)).toMatchObject([{ x: 14, width: 96, height: 6 }]);
  }
);
it.each(['left', 'center', 'right'] as const)(
  'varied paragraph lengths are stable and correctly aligned: %s',
  (textAlign) => {
    const { source, output, raster, settings, region } = manualLayoutFixture();
    const style = { ...settings, textAlign, textPattern: 'random' as const };
    raster.render(output.context, source.element, region, style);
    const rows = paintedRows(output),
      firstPixels = output.context.getImageData(0, 0, 280, 200).data;
    expect(rows).toHaveLength(5);
    expect(new Set(rows.map((row) => row.width)).size).toBeGreaterThan(2);
    for (const row of rows) {
      expect(row.width).toBeGreaterThanOrEqual(51);
      expect(row.width).toBeLessThanOrEqual(96);
      if (textAlign === 'left') expect(row.x).toBe(14);
      else if (textAlign === 'right') expect(row.x + row.width).toBe(110);
      else expect(Math.abs(row.x + row.width / 2 - 62)).toBeLessThanOrEqual(0.5);
    }
    raster.render(output.context, source.element, region, style);
    expect(output.context.getImageData(0, 0, 280, 200).data).toEqual(firstPixels);
    raster.render(output.context, source.element, { ...region, x: 19, y: 14 }, style);
    expect(paintedRows(output).map((row) => row.width)).toEqual(rows.map((row) => row.width));
    raster.render(output.context, source.element, { ...region, width: 200, height: 160 }, style);
    const resized = paintedRows(output);
    expect(resized).toHaveLength(7);
    for (let i = 0; i < rows.length; i++)
      expect(Math.abs(resized[i]!.width + 4 - 2 * (rows[i]!.width + 4))).toBeLessThanOrEqual(1);
  }
);
it('restores source ink outside narrowed right-aligned rows and keeps all paint inside the selection', () => {
  const { source, output, settings, region } = manualLayoutFixture();
  source.context.fillStyle = '#202020';
  for (let y = 10; y < 120; y += 7) source.context.fillRect(16, y, 92, 2);
  const original = source.context.getImageData(0, 0, 280, 200);
  createSimplifyRaster(original).render(output.context, source.element, region, {
    ...settings,
    textPattern: 'random',
    textAlign: 'right',
  });
  const result = output.context.getImageData(0, 0, 280, 200);
  expectNoRetainedInk(original.data, result.data, [255, 255, 255]);
  for (const row of paintedRows(output))
    expect(row.x >= region.x && row.x + row.width <= region.x + region.width).toBe(true);
  expect(output.context.getImageData(0, 0, 280, 8).data).toEqual(
    source.context.getImageData(0, 0, 280, 8).data
  );
});

it('cleanup removes text without placeholders and preserves the separator and pixels outside the region', () => {
  const source = canvas(400, 180);
  source.context.fillStyle = '#f5f5f5';
  source.context.fillRect(0, 0, 400, 180);
  source.context.strokeStyle = '#a0a0a0';
  source.context.beginPath();
  source.context.moveTo(10, 120.5);
  source.context.lineTo(390, 120.5);
  source.context.stroke();
  source.context.fillStyle = '#202020';
  source.context.font = '16px Arial';
  source.context.fillText('Private information', 24, 45);
  source.context.fillText('Account number', 24, 80);
  const image = source.context.getImageData(0, 0, 400, 180);
  const raster = createSimplifyRaster(image),
    output = canvas(400, 180);
  const region = { x: 16, y: 20, width: 300, height: 125 };
  raster.render(output.context, source.element, region, {
    ...createDefaultSimplifySettings(),
    content: 'all',
    sensitivity: 90,
    erase: true,
  });
  const result = output.context.getImageData(0, 0, 400, 180).data;
  let remaining = 0,
    outside = 0;
  for (let y = 0; y < 180; y++)
    for (let x = 0; x < 400; x++) {
      const i = (y * 400 + x) * 4;
      if (x >= 20 && x < 210 && y >= 22 && y < 90 && result[i]! < 200) remaining++;
      if (
        (x < region.x ||
          x >= region.x + region.width ||
          y < region.y ||
          y >= region.y + region.height) &&
        image.data.slice(i, i + 4).some((v, c) => v !== result[i + c])
      )
        outside++;
    }
  expect(remaining).toBe(0);
  expect(outside).toBe(0);
  expect([...output.context.getImageData(30, 120, 1, 1).data]).toEqual([
    ...source.context.getImageData(30, 120, 1, 1).data,
  ]);
});

it('cleanup removes a continuous image while retaining a uniform panel, smooth gradient and frame lines', () => {
  const source = canvas(420, 220),
    output = canvas(420, 220);
  source.context.fillStyle = '#fff';
  source.context.fillRect(0, 0, 420, 220);
  const ctx = source.context;
  const photo = ctx.createLinearGradient(30, 30, 170, 110);
  photo.addColorStop(0, '#4b91be');
  photo.addColorStop(1, '#c7a342');
  ctx.fillStyle = photo;
  ctx.fillRect(30, 30, 140, 80);
  ctx.fillStyle = '#245f47';
  ctx.beginPath();
  ctx.moveTo(30, 110);
  ctx.lineTo(65, 50);
  ctx.lineTo(110, 90);
  ctx.lineTo(140, 50);
  ctx.lineTo(170, 110);
  ctx.fill();
  ctx.fillStyle = '#e0e8f0';
  ctx.fillRect(210, 30, 150, 60);
  const background = ctx.createLinearGradient(210, 120, 360, 190);
  background.addColorStop(0, '#4692c0');
  background.addColorStop(1, '#d0ac60');
  ctx.fillStyle = background;
  ctx.fillRect(210, 120, 150, 70);
  ctx.strokeStyle = '#222';
  ctx.strokeRect(15.5, 15.5, 380, 190);
  const before = ctx.getImageData(0, 0, 420, 220);
  createSimplifyRaster(before).render(
    output.context,
    source.element,
    { x: 20, y: 20, width: 350, height: 180 },
    { ...createDefaultSimplifySettings(), content: 'all', sensitivity: 90, erase: true }
  );
  expect([...output.context.getImageData(80, 70, 1, 1).data]).toEqual([255, 255, 255, 255]);
  expect([...output.context.getImageData(250, 50, 1, 1).data]).toEqual([
    ...ctx.getImageData(250, 50, 1, 1).data,
  ]);
  expect([...output.context.getImageData(280, 150, 1, 1).data]).toEqual([
    ...ctx.getImageData(280, 150, 1, 1).data,
  ]);
  expect([...output.context.getImageData(15, 50, 1, 1).data]).toEqual([
    ...ctx.getImageData(15, 50, 1, 1).data,
  ]);
});
