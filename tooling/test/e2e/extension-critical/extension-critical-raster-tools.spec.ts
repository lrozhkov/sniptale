import { writeFile } from 'node:fs/promises';
import { expect, test } from '../support/extension-fixture';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { translate } from '../support/catalog-fixture';
import {
  enterRasterEditing,
  openRasterFixture,
  rasterControl,
  rasterDocument,
  rasterDrag,
  rasterHistory,
  rasterParameter,
  rasterSnapshot,
  rasterSourcePixel,
  sourceClientPoint,
} from '../support/raster-tools-probe';

test('thick brush shows its final cap while held and commits the same cap on release', async ({
  page,
  hostOrigin,
}) => {
  await openRasterFixture(page, hostOrigin, { width: 1920, height: 900 });
  await rasterControl(page, 'brush').click();
  const size = rasterControl(page, 'brushSize').getByRole('textbox');
  await size.fill('48');
  await size.press('Enter');
  const start = await sourceClientPoint(page, 95, 85);
  const end = await sourceClientPoint(page, 151, 85);
  const cap = await sourceClientPoint(page, 172, 85);
  const canvas = page.locator('[data-ui="editor.canvas.layer"] canvas.lower-canvas');
  const readCap = () =>
    canvas.evaluate((element, point) => {
      if (!(element instanceof HTMLCanvasElement)) throw new Error('Expected native raster canvas');
      const rect = element.getBoundingClientRect();
      const x = Math.floor(((point.x - rect.left) * element.width) / rect.width);
      const y = Math.floor(((point.y - rect.top) * element.height) / rect.height);
      return [...element.getContext('2d')!.getImageData(x, y, 1, 1).data];
    }, cap);

  const baseline = await rasterHistory(page);
  const painted = [255, 69, 0, 255];
  expect(await readCap()).toEqual([255, 255, 255, 255]);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y);
  await expect.poll(readCap).toEqual(painted);
  expect(await rasterHistory(page)).toBe(baseline);
  await page.mouse.up();
  await expect.poll(() => rasterHistory(page)).toBe(baseline + 1);
  await expect.poll(readCap).toEqual(painted);
  await expect.poll(() => rasterSourcePixel(page, 172, 85)).toEqual(painted);
});

test('pixel selection animates its outline and clears on a new press or plain click', async ({
  page,
  hostOrigin,
}) => {
  await openRasterFixture(page, hostOrigin, { width: 1920, height: 900 });
  await rasterControl(page, 'select').click();
  await rasterDrag(page, [50, 40], [90, 90]);
  const edge = await sourceClientPoint(page, 55, 40);
  const readEdge = () =>
    page
      .locator('[data-ui="editor.canvas.layer"] canvas.upper-canvas')
      .evaluate((element, point) => {
        if (!(element instanceof HTMLCanvasElement))
          throw new Error('Expected native raster canvas');
        const rect = element.getBoundingClientRect();
        const x = Math.floor(((point.x - rect.left) * element.width) / rect.width);
        const y = Math.floor(((point.y - rect.top) * element.height) / rect.height);
        return [...element.getContext('2d')!.getImageData(x, y - 2, 20, 5).data];
      }, edge);
  await expect.poll(async () => (await readEdge()).some(Boolean)).toBe(true);
  const initialDash = await readEdge();
  await expect.poll(readEdge).not.toEqual(initialDash);

  const start = await sourceClientPoint(page, 200, 40);
  const end = await sourceClientPoint(page, 245, 90);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  try {
    await expect.poll(() => rasterSnapshot(page)).toMatchObject({ selection: 'none' });
    await expect.poll(async () => (await readEdge()).some(Boolean)).toBe(false);
    await page.mouse.move(end.x, end.y, { steps: 4 });
  } finally {
    await page.mouse.up();
  }
  await expect.poll(() => rasterSnapshot(page)).toMatchObject({ selection: 'active' });
  await page.mouse.click(start.x, start.y);
  await expect.poll(() => rasterSnapshot(page)).toMatchObject({ selection: 'none' });
  await expect(rasterControl(page, 'selection-actions')).toHaveCount(0);
  await rasterControl(page, 'brush').click();
  await rasterDrag(page, [60, 120], [100, 120]);
  await expect.poll(() => rasterSourcePixel(page, 80, 120)).toEqual([255, 69, 0, 255]);
});

test('Ctrl+A selects raster pixels with the cursor and selects text in a raster input', async ({
  page,
  hostOrigin,
}) => {
  await openRasterFixture(page, hostOrigin, { width: 1280, height: 560 }, { locale: 'ru' });
  await rasterControl(page, 'cursor').click();
  const recent = page.locator('[data-ui="editor.floating.document-bar.menu-button"]');
  await recent.click();
  await expect(recent).toHaveAttribute('aria-expanded', 'true');
  await recent.focus();
  await recent.dispatchEvent('keydown', {
    key: 'a',
    code: 'KeyA',
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  await expect.poll(() => rasterSnapshot(page)).toMatchObject({ selection: 'none' });
  await page.keyboard.press('Escape');
  await expect(recent).toHaveAttribute('aria-expanded', 'false');
  await rasterControl(page, 'cursor').dispatchEvent('keydown', {
    key: 'ф',
    code: 'KeyA',
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  await expect.poll(() => rasterSnapshot(page)).toMatchObject({ tool: null, selection: 'active' });
  await rasterControl(page, 'clearSelection').click();
  await rasterControl(page, 'brush').click();
  const size = rasterControl(page, 'brushSize').getByRole('textbox');
  await size.focus();
  await page.keyboard.press('Control+a');
  expect(
    await size.evaluate((input) => {
      const field = input as HTMLInputElement;
      return field.selectionStart === 0 && field.selectionEnd === field.value.length;
    })
  ).toBe(true);
  await expect.poll(() => rasterSnapshot(page)).toMatchObject({ selection: 'none' });
  await rasterControl(page, 'crop').click();
  await page.keyboard.press('Control+a');
  await expect.poll(() => rasterSnapshot(page)).toMatchObject({ tool: 'crop', selection: 'none' });
  await rasterControl(page, 'cursor').click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await expect.poll(() => rasterSourcePixel(page, 10, 10)).toEqual([0, 0, 0, 0]);
});

test('raster brush reuses its worker and source pixels across committed strokes', async ({
  page,
  hostOrigin,
}) => {
  await openRasterFixture(
    page,
    hostOrigin,
    { width: 1920, height: 900 },
    { width: 1280, height: 720, mixed: true }
  );
  await page.evaluate(() => {
    const workers = new Set<Worker>();
    const counters = document.createElement('output');
    counters.id = 'raster-stroke-counters';
    counters.hidden = true;
    document.body.append(counters);
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (
      this: Worker,
      message: unknown,
      ...options: unknown[]
    ) {
      const command =
        typeof message === 'object' && message && 'command' in message ? message.command : null;
      const kind =
        typeof command === 'object' && command && 'kind' in command ? command.kind : null;
      if (kind === 'decode' || kind === 'encode') {
        workers.add(this);
        counters.dataset[kind] = String(Number(counters.dataset[kind] ?? 0) + 1);
        counters.dataset.workers = String(workers.size);
        const start = performance.now();
        const reply = (event: MessageEvent) => {
          if (event.data?.value?.kind !== (kind === 'decode' ? 'decoded' : 'encoded')) return;
          this.removeEventListener('message', reply);
          const field = `${kind}Ms`;
          const elapsed = Math.round(performance.now() - start);
          counters.dataset[field] = [counters.dataset[field], elapsed].filter(Boolean).join(',');
        };
        this.addEventListener('message', reply);
      }
      Reflect.apply(post, this, [message, ...options]);
    };
  });
  const baseline = await rasterHistory(page);
  const original = await rasterSourcePixel(page, 580, 390);
  const timings: number[] = [];
  await rasterControl(page, 'brush').click();
  for (const [index, y] of [310, 350, 390].entries()) {
    const start = performance.now();
    await rasterDrag(page, [535, y], [625, y], 10);
    await expect.poll(() => rasterHistory(page)).toBe(baseline + index + 1);
    timings.push(Math.round(performance.now() - start));
  }
  const { decodeMs, encodeMs, ...counts } = await page
    .locator('#raster-stroke-counters')
    .evaluate((node) => ({
      ...node.dataset,
    }));
  console.log('Raster brush timings (ms):', {
    gestureHistory: timings,
    decodeMs,
    encodeMs,
    counts,
  });
  expect(counts).toEqual({ decode: '1', workers: '1' });
  await expect.poll(() => rasterSourcePixel(page, 580, 390)).not.toEqual(original);
  const previous = await rasterSourcePixel(page, 580, 350);
  await page.locator('[data-ui="editor.floating.tool-rail.history.undo"]').click();
  await expect.poll(() => rasterHistory(page)).toBe(baseline + 2);
  await expect.poll(() => rasterSourcePixel(page, 580, 390)).toEqual(original);
  await expect.poll(() => rasterSourcePixel(page, 580, 350)).toEqual(previous);
  const encodeCount = () =>
    page.locator('#raster-stroke-counters').evaluate((node) => node.dataset.encode);
  expect(await encodeCount()).toBeUndefined();
  await rasterControl(page, 'exit').click();
  await expect.poll(encodeCount).toBe('1');
  await expect
    .poll(async () => (await rasterDocument(page)).canvasJson)
    .not.toContain('sniptaleRasterTiles');
  expect(await rasterHistory(page)).toBe(baseline + 2);
});

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(`raster paint brush respects opacity selection and history ${viewport.name}`, async ({
    page,
    hostOrigin,
  }, info) => {
    await openRasterFixture(page, hostOrigin, viewport.size);
    const original = await rasterSourcePixel(page, 20, 10);
    const history = await rasterHistory(page);
    await rasterControl(page, 'brush').click();
    const size = rasterControl(page, 'brushSize').getByRole('textbox');
    await size.fill('8');
    await size.press('Enter');
    const setOpacity = async (value: string) => {
      await rasterControl(page, 'properties')
        .locator('[data-ui="shared.ui.color-selector.picker-trigger"]')
        .click();
      const picker = page.locator('[data-ui="shared.ui.color-selector.picker"]');
      await picker
        .getByRole('spinbutton', {
          name: translate('shared.ui.colorSelectorAlpha', 'en'),
          exact: true,
        })
        .fill(value);
      await picker
        .getByRole('button', { name: translate('shared.ui.colorSelectorApply', 'en'), exact: true })
        .click();
    };
    await expect(rasterControl(page, 'opacity')).toHaveCount(0);
    await setOpacity('50');
    await rasterDrag(page, [10, 10], [30, 10]);
    await expect.poll(() => rasterHistory(page)).toBe(history + 1);
    await expect.poll(() => rasterSourcePixel(page, 20, 10)).toEqual([255, 162, 127, 255]);
    await page.locator('[data-ui="editor.floating.tool-rail.history.undo"]').click();
    await expect.poll(() => rasterSourcePixel(page, 20, 10)).toEqual(original);
    await page.locator('[data-ui="editor.floating.tool-rail.history.redo"]').click();
    await expect.poll(() => rasterSourcePixel(page, 20, 10)).toEqual([255, 162, 127, 255]);
    await expect.poll(() => rasterSnapshot(page)).toMatchObject({ editing: true, tool: 'brush' });
    await rasterControl(page, 'select').click();
    await rasterDrag(page, [10, 20], [40, 40]);
    const outside = await rasterSourcePixel(page, 60, 30);
    await rasterControl(page, 'brush').click();
    await setOpacity('100');
    await rasterDrag(page, [20, 30], [70, 30]);
    await expect.poll(() => rasterSourcePixel(page, 30, 30)).toEqual([255, 69, 0, 255]);
    expect(await rasterSourcePixel(page, 60, 30)).toEqual(outside);
    await page.screenshot({ path: info.outputPath('paint-brush-selection.png'), fullPage: false });
  });

  test(`raster selected pixel hiding and history ${viewport.name}`, async ({
    page,
    hostOrigin,
  }, info) => {
    await openRasterFixture(page, hostOrigin, viewport.size);
    await rasterControl(page, 'select').click();
    await rasterDrag(page, [50, 40], [120, 100]);
    await expect
      .poll(() => rasterSnapshot(page))
      .toMatchObject({ selection: 'active', tool: 'select' });
    const baseline = await rasterHistory(page);
    const targetId = (await rasterSnapshot(page))?.targetId;
    expect(targetId).toBeTruthy();
    await page.keyboard.press('Delete');
    await expect.poll(() => rasterHistory(page)).toBe(baseline + 1);
    await expect.poll(() => rasterSourcePixel(page, 80, 70)).toEqual([0, 0, 0, 0]);
    expect(await rasterSourcePixel(page, 45, 70)).toEqual([37, 99, 235, 255]);
    const document = await rasterDocument(page);
    expect(document.version).toBe(3);
    expect(document.canvasJson).toContain('sniptaleRasterOriginalData');
    expect(document.canvasJson).toContain('sniptaleRasterTiles');
    await page.locator('[data-ui="editor.floating.tool-rail.history.undo"]').click();
    await expect.poll(() => rasterHistory(page)).toBe(baseline);
    await expect
      .poll(() => rasterSnapshot(page))
      .toMatchObject({
        available: true,
        editing: true,
        targetId,
        tool: 'select',
      });
    await expect(rasterControl(page, 'select')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => rasterSourcePixel(page, 80, 70)).toEqual([37, 99, 235, 255]);
    await page.locator('[data-ui="editor.floating.tool-rail.history.redo"]').click();
    await expect.poll(() => rasterHistory(page)).toBe(baseline + 1);
    await expect.poll(() => rasterSourcePixel(page, 80, 70)).toEqual([0, 0, 0, 0]);
    await expect
      .poll(() => rasterSnapshot(page))
      .toMatchObject({
        available: true,
        editing: true,
        targetId,
        tool: 'select',
      });
    await expect(rasterControl(page, 'select')).toHaveAttribute('aria-pressed', 'true');
    await page.screenshot({ path: info.outputPath('selected-pixels-hidden.png'), fullPage: false });
  });

  test(`raster fill remove-color and copied source fragment ${viewport.name}`, async ({
    page,
    hostOrigin,
  }, info) => {
    await openRasterFixture(page, hostOrigin, viewport.size);
    await rasterControl(page, 'fill').click();
    const white = await sourceClientPoint(page, 10, 10);
    await page.mouse.click(white.x, white.y);
    await expect.poll(() => rasterSnapshot(page)).toMatchObject({ busy: false, error: null });
    await expect.poll(() => rasterSourcePixel(page, 10, 10)).toEqual([255, 69, 0, 255]);
    expect(await rasterSourcePixel(page, 80, 70)).toEqual([37, 99, 235, 255]);
    await rasterControl(page, 'removeColor').click();
    await page.mouse.click(white.x, white.y);
    await expect.poll(() => rasterSourcePixel(page, 10, 10)).toEqual([0, 0, 0, 0]);
    const canvas = JSON.parse((await rasterDocument(page)).canvasJson);
    const tiles: string[] = canvas.objects[0].sniptaleRasterTiles.tiles;
    expect(tiles.map((tile) => JSON.parse(tile))).toContainEqual(
      expect.objectContaining({ x: 0, y: 0, key: expect.stringMatching(/.+/) })
    );
    await rasterControl(page, 'select').click();
    await rasterDrag(page, [50, 40], [110, 90]);
    await (await rasterParameter(page, 'copySelected')).click();
    await expect
      .poll(() => rasterSnapshot(page))
      .toMatchObject({ targetKind: 'image', permission: 'allowed', editing: false });
    const copied = await page.evaluate(() =>
      window
        .__sniptaleEditorHarness!.getCanvasObjects()
        .find((object) => object['sniptaleType'] === 'image')
    );
    expect(copied).toMatchObject({ width: 60, height: 50 });
    expect(await rasterSourcePixel(page, 20, 20)).toEqual([37, 99, 235, 255]);
    await enterRasterEditing(page);
    await page.screenshot({ path: info.outputPath('copied-source-fragment.png'), fullPage: false });
  });

  test(`raster fast erase restore and cancelled draft ${viewport.name}`, async ({
    page,
    hostOrigin,
  }, info) => {
    await openRasterFixture(page, hostOrigin, viewport.size);
    await rasterControl(page, 'erase').click();
    const before = await rasterHistory(page);
    const point = await sourceClientPoint(page, 75, 85);
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    await page.mouse.move(point.x + 35, point.y, { steps: 3 });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    expect(await rasterHistory(page)).toBe(before);
    expect(await rasterSourcePixel(page, 75, 85)).toEqual([37, 99, 235, 255]);
    await rasterDrag(page, [55, 85], [125, 85], 1);
    await expect.poll(() => rasterHistory(page)).toBe(before + 1);
    for (const x of [55, 75, 95, 120])
      expect(await rasterSourcePixel(page, x, 85)).toEqual([0, 0, 0, 0]);
    await rasterControl(page, 'restore').click();
    await rasterDrag(page, [55, 85], [125, 85], 1);
    await expect.poll(() => rasterHistory(page)).toBe(before + 2);
    for (const x of [55, 75, 95, 120])
      expect(await rasterSourcePixel(page, x, 85)).toEqual([37, 99, 235, 255]);
    await page.screenshot({ path: info.outputPath('restored-stroke.png'), fullPage: false });
  });

  test(`raster lasso wand boolean selection and empty protection ${viewport.name}`, async ({
    page,
    hostOrigin,
  }, info) => {
    await openRasterFixture(page, hostOrigin, viewport.size);
    await rasterControl(page, 'select').click();
    await rasterDrag(page, [50, 40], [90, 90]);
    await (await rasterParameter(page, 'lasso')).click();
    await expect.poll(() => rasterSnapshot(page)).toMatchObject({ selectionMethod: 'lasso' });
    const polygon = await Promise.all(
      [
        [200, 40],
        [280, 40],
        [240, 120],
      ].map(([x, y]) => sourceClientPoint(page, x!, y!))
    );
    await page.keyboard.down('Shift');
    try {
      await page.mouse.move(polygon[0]!.x, polygon[0]!.y);
      await page.mouse.down();
      for (const point of polygon.slice(1)) await page.mouse.move(point.x, point.y, { steps: 5 });
      await page.mouse.up();
    } finally {
      await page.keyboard.up('Shift');
    }
    await expect
      .poll(() => rasterSnapshot(page))
      .toMatchObject({ selection: 'active', busy: false });
    await (await rasterParameter(page, 'wand')).click();
    await expect.poll(() => rasterSnapshot(page)).toMatchObject({ selectionMethod: 'wand' });
    const blue = await sourceClientPoint(page, 70, 60);
    await page.keyboard.down('Control');
    try {
      await page.mouse.click(blue.x, blue.y);
    } finally {
      await page.keyboard.up('Control');
    }
    await expect
      .poll(() => rasterSnapshot(page))
      .toMatchObject({ selection: 'active', busy: false });
    await page.keyboard.press('Delete');
    await expect.poll(() => rasterSourcePixel(page, 240, 60)).toEqual([0, 0, 0, 0]);
    expect(await rasterSourcePixel(page, 70, 60)).toEqual([37, 99, 235, 255]);
    expect(await rasterSourcePixel(page, 240, 135)).toEqual([244, 197, 66, 255]);
    await (await rasterParameter(page, 'clearSelection')).click();
    await (await rasterParameter(page, 'rectangle')).click();
    await rasterDrag(page, [50, 40], [90, 90]);
    await page.keyboard.down('Control');
    try {
      await rasterDrag(page, [50, 40], [90, 90]);
    } finally {
      await page.keyboard.up('Control');
    }
    await expect.poll(() => rasterSnapshot(page)).toMatchObject({ selection: 'empty' });
    const history = await rasterHistory(page);
    await page.keyboard.press('Delete');
    expect(await rasterHistory(page)).toBe(history);
    expect(
      await page.evaluate(() => window.__sniptaleEditorHarness!.getCanvasObjects().length)
    ).toBe(1);
    expect(await rasterSourcePixel(page, 70, 60)).toEqual([37, 99, 235, 255]);
    await expect(rasterControl(page, 'invertSelection')).toBeDisabled();
    await expect(rasterControl(page, 'copySelected')).toBeDisabled();
    await expect(rasterControl(page, 'clearSelection')).toBeEnabled();
    await expect.poll(() => rasterSnapshot(page)).toMatchObject({ selection: 'empty' });
    await page.screenshot({ path: info.outputPath('lasso-wand-selection.png'), fullPage: false });
  });

  test(`raster flips and existing correction inspector preserve settings ${viewport.name}`, async ({
    page,
    hostOrigin,
  }, info) => {
    await openRasterFixture(page, hostOrigin, viewport.size);
    const before = await rasterHistory(page);
    await rasterControl(page, 'fill').click();
    await rasterControl(page, 'flipHorizontal').click();
    await expect.poll(() => rasterHistory(page)).toBe(before + 1);
    expect((await rasterDocument(page)).canvasJson).toContain('"flipX":true');
    await rasterControl(page, 'flipHorizontal').click();
    await expect.poll(() => rasterHistory(page)).toBe(before + 2);
    expect((await rasterDocument(page)).canvasJson).toContain('"flipX":false');
    await rasterControl(page, 'adjustments').click();
    const brightness = page.getByRole('slider', { name: 'Brightness range', exact: true });
    await expect(brightness).toHaveValue('0');
    const amount = page.getByRole('textbox', { name: 'Brightness', exact: true });
    await amount.click();
    await expect(amount).toBeFocused();
    await amount.fill('0.2');
    await amount.press('Enter');
    await expect
      .poll(async () => (await rasterDocument(page)).canvasJson)
      .toContain('"amount":0.2');
    await rasterControl(page, 'adjustments').click();
    await expect(brightness).toHaveValue('0.2');
    await page.screenshot({
      path: info.outputPath('existing-source-correction.png'),
      fullPage: false,
    });
  });

  test(`raster reversible layer crop keeps document and source ${viewport.name}`, async ({
    page,
    hostOrigin,
  }, info) => {
    await openRasterFixture(page, hostOrigin, viewport.size);
    const before = await rasterDocument(page);
    const history = await rasterHistory(page);
    await rasterControl(page, 'crop').click();
    await expect(page.locator('[data-ui="editor.canvas.selection-controls"]')).toBeEmpty();
    await expect(
      page.locator('[data-ui="editor.canvas.selection-chrome"]').locator('path,rect,circle,line')
    ).toHaveCount(0);
    await expect(rasterControl(page, 'freeRatio')).toHaveAttribute('aria-pressed', 'true');
    await expect(rasterControl(page, 'cropRatio').getByRole('button')).toHaveCount(2);
    await rasterDrag(page, [0, 0], [40, 30]);
    await rasterDrag(page, [320, 180], [140, 130]);
    await expect.poll(() => rasterSnapshot(page)).toMatchObject({ cropPending: true });
    expect((await rasterDocument(page)).canvasJson).toBe(before.canvasJson);
    await page.keyboard.press('Enter');
    await expect.poll(() => rasterHistory(page)).toBe(history + 1);
    const cropped = await rasterDocument(page);
    expect(cropped.canvasWidth).toBe(before.canvasWidth);
    expect(cropped.canvasHeight).toBe(before.canvasHeight);
    expect(cropped.canvasJson).toContain('"crop":{"x":40,"y":30,"width":100,"height":100}');
    await expect.poll(() => rasterSnapshot(page)).toMatchObject({ editing: true, tool: null });
    await expect(rasterControl(page, 'cursor')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('canvas.upper-canvas')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => rasterSnapshot(page)).toMatchObject({ tool: null });
    await rasterControl(page, 'crop').click();
    await rasterControl(page, 'originalRatio').click();
    await expect
      .poll(() => rasterSnapshot(page))
      .toMatchObject({ cropRatio: 'original', cropPending: true });
    await page.keyboard.press('Escape');
    await expect
      .poll(() => rasterSnapshot(page))
      .toMatchObject({ editing: true, tool: 'crop', cropPending: false });
    await rasterControl(page, 'freeRatio').click();
    await rasterDrag(page, [40, 30], [0, 0]);
    await rasterDrag(page, [140, 130], [320, 180]);
    await page.keyboard.press('Enter');
    await expect.poll(() => rasterHistory(page)).toBe(history + 2);
    const expanded = await rasterDocument(page);
    expect(expanded.canvasJson).toContain('"crop":{"x":0,"y":0,"width":320,"height":180}');
    expect(await rasterSourcePixel(page, 200, 70)).toEqual([244, 197, 66, 255]);
    await page.screenshot({ path: info.outputPath('expanded-layer-crop.png'), fullPage: false });
  });
}

test('raster inline numbers and adjacent selection actions remain usable at desktop widths', async ({
  page,
  hostOrigin,
}, info) => {
  await openRasterFixture(page, hostOrigin, { width: 1438, height: 560 });
  await rasterControl(page, 'select').click();
  await expect(rasterControl(page, 'selection-actions')).toHaveCount(0);
  await rasterDrag(page, [50, 40], [90, 90]);
  for (const width of [1438, 1439, 1440, 1280, 1024]) {
    await page.setViewportSize({ width, height: 560 });
    await expect(page.locator('[data-ui="editor.floating.tool-rail"]')).toBeInViewport();
    if (width >= 1280) {
      await expect
        .poll(async () => {
          const bounds = await page.locator('[data-ui="editor.floating.tool-rail"]').boundingBox();
          return bounds ? Math.abs(bounds.x + bounds.width / 2 - width / 2) : Infinity;
        })
        .toBeLessThanOrEqual(0.51);
    }
    await expect
      .poll(
        async () =>
          (await page.locator('[data-ui="editor.floating.tool-rail"]').boundingBox())?.height
      )
      .toBe(50);
    await expect(rasterControl(page, 'properties')).toBeInViewport();
    for (const name of ['rectangle', 'lasso', 'wand'])
      await expect(rasterControl(page, name)).toBeInViewport();
    const actions = rasterControl(page, 'selection-actions');
    await expect(actions).toBeInViewport();
    for (const name of ['clearSelection', 'invertSelection', 'copySelected']) {
      await expect(actions.locator(`[data-ui="editor.raster.${name}"]`)).toBeInViewport();
      await expect(
        rasterControl(page, 'properties').locator(`[data-ui="editor.raster.${name}"]`)
      ).toHaveCount(0);
    }
    await expect(rasterControl(page, 'selectionModifierHint')).toHaveCount(0);
    await expect(rasterControl(page, 'selectAll')).toHaveCount(0);
    await expect(rasterControl(page, 'lasso')).toHaveAttribute('title', /Shift.*Ctrl/);
    await expect(rasterControl(page, 'parameters')).toHaveCount(0);
    await rasterControl(page, 'wand').click();
    const tolerance = rasterControl(page, 'tolerance');
    await expect(tolerance).toBeInViewport();
    const value = tolerance.getByRole('textbox', { name: 'Tolerance', exact: true });
    await expect(value).toBeInViewport();
    await expect(page.getByRole('dialog', { name: 'Tolerance', exact: true })).toHaveCount(0);
    await value.fill('12');
    await value.press('Enter');
    await expect(value).not.toBeFocused();
    await expect.poll(() => rasterSnapshot(page)).toMatchObject({ settings: { tolerance: 12 } });
    await tolerance.hover();
    await expect(tolerance.locator('input[type="range"]')).toHaveCount(0);
    await page.screenshot({
      path: info.outputPath(`raster-tolerance-${width}.png`),
      fullPage: false,
    });
    await rasterControl(page, 'rectangle').click();
    await expect
      .poll(() => rasterSnapshot(page))
      .toMatchObject({
        editing: true,
        tool: 'select',
        settings: { tolerance: 12 },
      });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true);
  }
});

// NativeHints and the document focus owner are mounted by the extension entry point.
async function checkNativeRasterHint(page: Page, extensionId: string, png: string) {
  await page.setViewportSize({ width: 1920, height: 900 });
  await page.goto(`chrome-extension://${extensionId}/apps/extension/src/editor/index.html`);
  await expect(page.locator('[data-ui="editor.start"]')).toBeVisible();
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({
      name: 'Raster.png',
      mimeType: 'image/png',
      buffer: Buffer.from(png.split(',')[1]!, 'base64'),
    });
  const title = page.locator('[data-ui="editor.floating.document-bar.title"]');
  await expect(title).toContainText('Raster');
  await page.evaluate(() => document.fonts.ready);
  await page
    .locator('[data-ui="editor.layers.list-viewport"]')
    .getByRole('button', { name: 'Raster.png', exact: true })
    .click();
  const entry = rasterControl(page, 'enter');
  const label = (await entry.innerText()).trim();
  expect(label).toMatch(/^(Edit|Редактировать)$/);
  const hint = page.getByRole('tooltip');
  await entry.hover();
  await expect(entry).not.toHaveAttribute('title', /\S/);
  await expect(hint).toHaveCount(0);
  await page.mouse.move(0, 0);
  await entry.evaluate((button) => (button.style.maxInlineSize = '40px'));
  await expect
    .poll(() =>
      entry.locator('span.truncate').evaluate((text) => text.scrollWidth > text.clientWidth)
    )
    .toBe(true);
  await entry.focus();
  await entry.hover();
  await expect(hint).toBeVisible();
  await expect(hint).toHaveText(label);
  await entry.evaluate((button) => button.style.removeProperty('max-inline-size'));
  await expect(hint).toHaveCount(0);
  await expect(entry).not.toHaveAttribute('title', /\S/);
  await entry.click();
  await rasterControl(page, 'brush').click();
  const decrease = label === 'Edit' ? 'Brush size decrease' : 'Размер кисти уменьшить';
  const minus = rasterControl(page, 'brushSize').getByRole('button', {
    name: decrease,
    exact: true,
  });
  await minus.hover();
  await expect(hint).toHaveText(decrease);
  await expect(hint).toBeVisible();
  await expect(minus).not.toHaveAttribute('title', /\S/);
}

test('raster properties share control geometry and show hints on demand', async ({
  page,
  context,
  extensionId,
  hostOrigin,
}, info) => {
  await openRasterFixture(page, hostOrigin, { width: 1920, height: 900 }, { locale: 'ru' });
  await rasterControl(page, 'exit').click();
  await page.getByRole('button', { name: 'Основное изображение', exact: true }).click();
  const entry = rasterControl(page, 'enter');
  await expect(entry).toHaveAttribute('data-popup-hint', 'Редактировать');
  const native = await context.newPage();
  try {
    await checkNativeRasterHint(native, extensionId, (await rasterDocument(page)).sourceImageData);
  } finally {
    await native.close();
  }
  await page.bringToFront();
  await enterRasterEditing(page);

  for (const [tool, options] of Object.entries({
    select: ['rectangle', 'lasso', 'wand'],
    brush: ['brushSize', 'hardness'],
    erase: ['brushSize', 'hardness'],
    restore: ['brushSize', 'hardness'],
    fill: ['tolerance', 'grow', 'contiguous'],
    removeColor: ['tolerance', 'grow', 'contiguous'],
    crop: ['freeRatio', 'originalRatio', 'applyCrop', 'cancelCrop'],
  })) {
    const button = rasterControl(page, tool);
    await button.hover();
    await expect(button).toHaveAttribute('title', /\S/);
    await button.click();
    const properties = rasterControl(page, 'properties');
    await expect(properties).toBeInViewport();
    const row = (await properties.boundingBox())!;
    const controls = options.map((option) => rasterControl(page, option));
    if (tool === 'brush' || tool === 'fill') {
      controls.push(properties.locator('[data-ui="shared.ui.color-selector.picker-trigger"]'));
    }
    for (const field of controls) {
      await expect(field).toBeInViewport();
      const bounds = (await field.boundingBox())!;
      expect(bounds.height).toBe(28);
      expect(bounds.y + bounds.height / 2).toBeCloseTo(row.y + row.height / 2, 0);
    }
    if (tool === 'select') await rasterControl(page, 'wand').click();
    await page.screenshot({
      path: info.outputPath(`raster-panel-${tool}.png`),
      clip: { x: 630, y: 0, width: 660, height: 114 },
    });
  }

  await rasterControl(page, 'brush').click();
  const size = rasterControl(page, 'brushSize');
  const value = size.getByRole('textbox');
  await value.fill('512');
  await value.press('Enter');
  await value.hover();
  expect(await value.evaluate((input) => input.closest('[title]')?.getAttribute('title'))).toBe(
    undefined
  );
  const minus = size.getByRole('button', { name: 'Размер кисти уменьшить' });
  const plus = size.getByRole('button', { name: 'Размер кисти увеличить' });
  const number = (await value.boundingBox())!;
  const left = (await minus.boundingBox())!;
  const right = (await plus.boundingBox())!;
  expect(left.x + left.width).toBeLessThan(number.x);
  expect(right.x).toBeGreaterThan(number.x + number.width);
  expect(left.y + left.height / 2).toBeCloseTo(number.y + number.height / 2, 0);
  expect(right.y + right.height / 2).toBeCloseTo(number.y + number.height / 2, 0);
  await minus.hover();
  await expect(minus).toHaveAccessibleName('Размер кисти уменьшить');
  await minus.click();
  await expect.poll(() => rasterSnapshot(page)).toMatchObject({ settings: { brushSize: 511 } });
  await value.press('ArrowUp');
  await expect.poll(() => rasterSnapshot(page)).toMatchObject({ settings: { brushSize: 512 } });
  await rasterControl(page, 'cursor').click();
  await expect(rasterControl(page, 'properties')).toHaveCount(0);
});

test('raster Worker edits a representative4K image and restores accepted pixels', async ({
  page,
  hostOrigin,
}, info) => {
  test.setTimeout(120000);
  await openRasterFixture(
    page,
    hostOrigin,
    { width: 1280, height: 560 },
    { width: 3840, height: 2160, mixed: true }
  );
  await page.evaluate(() => window.__sniptaleEditorHarness!.setZoomLevel(0.2));
  await rasterControl(page, 'erase').click();
  const start = Date.now();
  await rasterDrag(page, [900, 1020], [1500, 1020], 2);
  await expect.poll(() => rasterSourcePixel(page, 1200, 1020)).toEqual([0, 0, 0, 0]);
  const eraseMs = Date.now() - start;
  expect(await rasterSourcePixel(page, 1200, 1080)).toEqual([37, 99, 235, 255]);
  await rasterControl(page, 'restore').click();
  const restoreStart = Date.now();
  await rasterDrag(page, [900, 1020], [1500, 1020], 2);
  await expect.poll(() => rasterSourcePixel(page, 1200, 1020)).toEqual([37, 99, 235, 255]);
  const restoreMs = Date.now() - restoreStart;
  await expect.poll(() => rasterSnapshot(page)).toMatchObject({ busy: false });
  const beforePaintRevision = await page.evaluate(
    () => window.__sniptaleEditorHarness!.getInteractionState().historyRevision
  );
  const objectCount = await page.evaluate(
    () => window.__sniptaleEditorHarness!.getCanvasObjects().length
  );
  await rasterControl(page, 'brush').click();
  const paintStart = Date.now();
  await rasterDrag(page, [600, 300], [3000, 1800], 60);
  await expect.poll(() => rasterSourcePixel(page, 1800, 1050)).toEqual([255, 69, 0, 255]);
  // A large distinct raster can prune old snapshots; the revision still counts publications.
  await expect
    .poll(() =>
      page.evaluate(() => window.__sniptaleEditorHarness!.getInteractionState().historyRevision)
    )
    .toBe(beforePaintRevision + 1);
  await expect.poll(() => rasterSourcePixel(page, 1800, 1050)).toEqual([255, 69, 0, 255]);
  expect(await page.evaluate(() => window.__sniptaleEditorHarness!.getCanvasObjects().length)).toBe(
    objectCount
  );
  const paintMs = Date.now() - paintStart;
  const observationPath = info.outputPath('4k-worker-observation.json');
  await writeFile(
    observationPath,
    JSON.stringify(
      {
        width: 3840,
        height: 2160,
        eraseMs,
        restoreMs,
        paintMs,
      },
      null,
      2
    )
  );
  await info.attach('4k-worker-observation', {
    path: observationPath,
    contentType: 'application/json',
  });
  await page.screenshot({ path: info.outputPath('4k-painted.png'), fullPage: false });
});

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(`raster local parameter choices stay anchored ${viewport.name}`, async ({
    page,
    hostOrigin,
  }, info) => {
    await openRasterFixture(page, hostOrigin, viewport.size, { locale: 'ru' });
    const initial = await rasterHistory(page);
    const strip = rasterControl(page, 'properties');
    const group = (name: string) => rasterControl(page, name);
    for (const tool of ['brush', 'erase', 'restore', 'fill', 'removeColor', 'select']) {
      await group(tool).click();
      if (tool === 'select') await group('wand').click();
      const paint = ['brush', 'erase', 'restore'].includes(tool);
      const fields = paint ? ['brushSize', 'hardness'] : ['tolerance', 'grow'];
      await expect(group(fields[0]!)).toBeVisible();
      const bounds = (await strip.boundingBox())!;
      const stable = async () => {
        await expect.poll(() => strip.boundingBox()).toEqual(bounds);
      };
      const first = tool === 'brush' || tool === 'fill';
      for (const name of fields) {
        const control = group(name);
        const mode = group(name + '.mode');
        const input = control.getByRole('textbox');
        if (first) {
          await expect(input).toBeVisible();
          await mode.click();
        } else await expect(input).toHaveCount(0);
        await expect(control.locator('.drawing-parameter-choices button')).toHaveCount(3);
        await control.locator('.drawing-parameter-choices button').nth(1).click();
        await stable();
      }
      await page.mouse.move(1, 1);
      await page.screenshot({
        path: info.outputPath(tool + '-presets.png'),
        clip: bounds,
        fullPage: false,
      });
      for (const name of fields) {
        const input = group(name).getByRole('textbox');
        await group(name + '.mode').click();
        await expect(input).toBeVisible();
        await stable();
        await input.fill('17');
        await input.press('Enter');
        await expect.poll(() => rasterSnapshot(page)).toMatchObject({ settings: { [name]: 17 } });
      }
      await page.screenshot({
        path: info.outputPath(tool + '-exact.png'),
        clip: bounds,
        fullPage: false,
      });
      for (const name of fields) {
        const mode = group(name + '.mode');
        await mode.click();
        await expect(mode).toHaveText('17');
        await stable();
      }
      if (!paint) {
        const toggle = group('contiguous');
        const before = await toggle.locator('svg').innerHTML();
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-pressed', 'false');
        await expect.poll(() => toggle.locator('svg').innerHTML()).not.toEqual(before);
        await stable();
        await page.mouse.move(1, 1);
        await page.screenshot({
          path: info.outputPath(tool + '-all.png'),
          clip: bounds,
          fullPage: false,
        });
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-pressed', 'true');
      }
    }
    expect(await rasterHistory(page)).toBe(initial);
  });
}

for (const corrected of [false, true]) {
  test(`image layer mask stays on transient tools and copied pixels with correction ${corrected}`, async ({
    page,
    hostOrigin,
  }) => {
    await openRasterFixture(page, hostOrigin, { width: 1366, height: 768 });
    await page.evaluate(async (corrected) => {
      const h = window.__sniptaleEditorHarness!;
      const doc = h.exportDocument();
      const canvas: { objects: Record<string, unknown>[] } = JSON.parse(doc.canvasJson);
      const source = canvas.objects.find((object) => object['sniptaleType'] === 'source-image')!;
      source['sniptaleLayerMask'] = {
        kind: 'vector',
        version: 1,
        enabled: true,
        linked: true,
        inverted: false,
        feather: 6,
        shape: {
          id: 'half',
          name: 'Half',
          kind: 'rectangle',
          width: 160,
          height: 180,
          skewX: 0,
          matrix: [1, 0, 0, 1, 80, 90],
          style: { stroke: '#000', fill: null, opacity: 1, strokeWidth: 1, shadow: null },
        },
      };
      if (corrected) source['sniptaleEffects'] = [{ id: 'brightness', enabled: true, amount: 0.2 }];
      await h.loadDocument({ ...doc, version: 6, canvasJson: JSON.stringify(canvas) });
      h.clearSelection();
      h.setZoomLevel(1);
    }, corrected);
    const title = page.getByRole('button', {
      name: translate('editor.runtime.sourceImage', 'en'),
      exact: true,
    });
    await title.click();
    await enterRasterEditing(page);
    const initial = await rasterHistory(page);
    const canvas = page.locator('[data-ui="editor.canvas.layer"] canvas.lower-canvas');
    const nativePixel = async (x: number) =>
      canvas.evaluate(
        (surface, point) => {
          if (!(surface instanceof HTMLCanvasElement)) throw new Error('Missing canvas');
          const rect = surface.getBoundingClientRect();
          return [
            ...surface
              .getContext('2d')!
              .getImageData(
                Math.floor(((point.x - rect.left) * surface.width) / rect.width),
                Math.floor(((point.y - rect.top) * surface.height) / rect.height),
                1,
                1
              ).data,
          ];
        },
        await sourceClientPoint(page, x, 85)
      );
    const inside = await nativePixel(90);
    const hidden = await nativePixel(240);
    expect(hidden).not.toEqual([244, 197, 66, 255]);
    for (const tool of ['brush', 'erase']) {
      await rasterControl(page, tool).click();
      const start = await sourceClientPoint(page, 75, 85);
      const end = await sourceClientPoint(page, 253, 85);
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(end.x, end.y, { steps: 2 });
      await expect.poll(() => nativePixel(90)).not.toEqual(inside);
      expect(await nativePixel(240)).toEqual(hidden);
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await expect.poll(() => nativePixel(90)).toEqual(inside);
      expect(await nativePixel(240)).toEqual(hidden);
      expect(await rasterHistory(page)).toBe(initial);
    }
    await rasterControl(page, 'crop').click();
    await rasterDrag(page, [24, 20], [276, 145], 1);
    await expect.poll(() => rasterSnapshot(page)).toMatchObject({ cropPending: true });
    expect(await nativePixel(240)).toEqual(hidden);
    await page.keyboard.press('Escape');
    await rasterControl(page, 'select').click();
    await rasterDrag(page, [50, 35], [280, 135], 1);
    await (await rasterParameter(page, 'copySelected')).click();
    await expect
      .poll(() => rasterSnapshot(page))
      .toMatchObject({ targetKind: 'image', editing: false });
    expect(await rasterSourcePixel(page, 40, 50)).toEqual(inside);
    expect(await rasterSourcePixel(page, 190, 50)).toEqual([0, 0, 0, 0]);
    const edge = await rasterSourcePixel(page, 110, 50);
    expect(edge?.[3]).toBeGreaterThan(0);
    expect(edge?.[3]).toBeLessThan(255);
    const scene: { objects: Record<string, unknown>[] } = JSON.parse(
      (await rasterDocument(page)).canvasJson
    );
    const copy = scene.objects.find((item) => item['sniptaleType'] === 'image');
    expect(copy).toBeDefined();
    expect(copy).not.toHaveProperty('sniptaleLayerMask');
    expect(copy?.['globalCompositeOperation'] ?? 'source-over').toBe('source-over');
    expect(scene.objects.find((item) => item['sniptaleType'] === 'source-image')).toHaveProperty(
      'sniptaleLayerMask'
    );
  });
}
