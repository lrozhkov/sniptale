import { expect, test, type Page } from '@playwright/test';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { startHostServer } from '../support/host-server';
import {
  applyHarnessBootstrap,
  EDITOR_HARNESS_PATH,
  E2E_RUNTIME_SUCCESS_API_BEHAVIOR,
} from '../extension-critical.helpers';

async function openShapes(page: Page, origin: string) {
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 800;
    canvas.height = 520;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#fff';
    context.fillRect(0, 0, 800, 520);
    return canvas.toDataURL();
  });
  await applyHarnessBootstrap(page, {
    apiBehavior: E2E_RUNTIME_SUCCESS_API_BEHAVIOR,
    editorBootstrapPayload: { title: 'Outlines', dataUrl },
  });
  await page.goto(origin + EDITOR_HARNESS_PATH);
  await page.waitForFunction(
    () => window.__sniptaleEditorHarness?.getInteractionState().historyReady
  );
  await page.locator('[data-ui="editor.floating.layers.mode.layers"]').click();
  await page.evaluate(async () => {
    const h = window.__sniptaleEditorHarness!;
    const doc = h.exportDocument();
    const canvas: { objects: unknown[] } = JSON.parse(doc.canvasJson);
    const rect = (
      id: string,
      x: number,
      y: number,
      width: number,
      height: number,
      color: string
    ) => ({
      type: 'Rect',
      sniptaleType: 'shape',
      sniptaleId: id,
      sniptaleLabel: id,
      sniptaleRole: 'annotation',
      left: x - 2,
      top: y - 2,
      width,
      height,
      originX: 'left',
      originY: 'top',
      strokeWidth: 4,
      stroke: color,
      fill: 'transparent',
      sniptaleDrawingJson: JSON.stringify({
        version: 1,
        object: {
          id,
          kind: 'rectangle',
          bounds: { x, y, width, height },
          width: 4,
          color,
          fillColor: 'transparent',
        },
      }),
    });
    canvas.objects.push(
      rect('Button', 250, 150, 180, 90, '#e02020'),
      rect('Menu', 210, 205, 260, 175, '#2040e0')
    );
    await h.loadDocument({ ...doc, canvasJson: JSON.stringify(canvas) });
    h.clearSelection();
  });
}

const readDocument = (page: Page) =>
  page.evaluate(() => window.__sniptaleEditorHarness!.exportDocument());
const readPng = (page: Page) => page.evaluate(() => window.__sniptaleEditorHarness!.renderImage());
const readStep = (page: Page) =>
  page.evaluate(() => window.__sniptaleEditorHarness!.getInteractionState().historyIndex);
const layer = (page: Page, id: string) => page.locator('[data-editor-layer-id="' + id + '"]');
const command = (page: Page, id = '') =>
  page.locator('[data-ui="editor.contours' + id + '"]:visible');

async function edgePixels(page: Page) {
  return page.evaluate(async () => {
    const image = new Image();
    image.src = await window.__sniptaleEditorHarness!.renderImage();
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const pixel = (x: number, y: number) => [...context.getImageData(x, y, 1, 1).data];
    return { seam: pixel(330, 205), outer: pixel(210, 280) };
  });
}

async function currentContour(page: Page) {
  const doc = await readDocument(page);
  const canvas: unknown = JSON.parse(doc.canvasJson);
  if (!isRecord(canvas) || !Array.isArray(canvas['objects'])) throw new Error('Missing document');
  const owner: unknown = canvas['objects'].find(
    (obj: unknown) => isRecord(obj) && obj['sniptaleType'] === 'compound-shape'
  );
  if (!isRecord(owner) || typeof owner['sniptaleId'] !== 'string')
    throw new Error('Missing compound path');
  const shape = owner['sniptaleCompoundShape'];
  if (!isRecord(shape) || !Array.isArray(shape['parts'])) throw new Error('Missing contour parts');
  return {
    id: owner['sniptaleId'],
    operation: shape['operation'],
    parts: shape['parts'].map((part: unknown) => {
      if (!isRecord(part) || !Array.isArray(part['matrix'])) throw new Error('Missing part pose');
      return { id: part['id'], x: part['matrix'][4] as unknown, y: part['matrix'][5] as unknown };
    }),
  };
}

test('reversible outlines keep the accepted pixels through preview, file open and part editing', async ({
  page,
}) => {
  const host = await startHostServer();
  try {
    await openShapes(page, host.origin);
    const choose = (id: string) =>
      layer(page, id).locator('button[draggable="false"][title]').last();
    await choose('Menu').click();
    await choose('Button').click({ modifiers: ['ControlOrMeta'] });
    const original = await readPng(page);
    const before = await readDocument(page);
    await command(page).click();
    await command(page, '.union').hover();
    expect(await readPng(page)).toBe(original);
    await page.keyboard.press('Escape');
    await expect(command(page, '.union')).toHaveCount(0);
    expect(await readDocument(page)).toEqual(before);
    await command(page).click();
    await command(page, '.union').click();
    await expect.poll(() => readStep(page)).toBe(1);
    expect(await edgePixels(page)).toEqual({
      seam: [255, 255, 255, 255],
      outer: [224, 32, 32, 255],
    });
    const union = await readDocument(page);
    expect(union.version).toBe(5);
    const { id, parts } = await currentContour(page);
    expect(parts.map((part) => part.id)).toEqual(['Button', 'Menu']);
    await page.locator('[data-ui="editor.floating.tool-rail.history.undo"]').click();
    await expect.poll(() => readStep(page)).toBe(0);
    expect(await readPng(page)).toBe(original);
    const open = (canvasJson: string) =>
      page.locator('input[accept="application/json,.json"]').setInputFiles({
        name: 'outlines.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ ...union, canvasJson })),
      });
    await open(union.canvasJson.replace('"union"', '"unsupported"'));
    await expect(page.locator('[data-ui="editor.page.open-error"]')).toBeVisible();
    expect(await readPng(page)).toBe(original);
    expect(await readStep(page)).toBe(0);
    await open(union.canvasJson);
    await expect(page.locator('[data-ui="editor.page.open-error"]')).toBeHidden();
    await choose(id).click();
    await layer(page, 'Button').click();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => readStep(page)).toBe(1);
    const moved = await currentContour(page);
    expect(moved.parts).toEqual([{ ...parts[0], x: 341 }, parts[1]]);
    await page.keyboard.press('Escape');
    for (const operation of ['subtract', 'intersect', 'xor', 'union']) {
      await command(page).click();
      await command(page, '.' + operation).click();
      expect(await currentContour(page)).toEqual({ ...moved, operation });
    }
    await command(page).click();
    await command(page, '.separate').click();
    await expect(choose('Button')).toBeVisible();
    await expect(choose('Menu')).toBeVisible();
    expect((await readDocument(page)).version).toBe(2);
    expect(await readStep(page)).toBe(6);
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});
