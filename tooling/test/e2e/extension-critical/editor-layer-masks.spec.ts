import { expect, test, type Page } from '@playwright/test';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { translate } from '../support/catalog-fixture';
import {
  enterRasterEditing,
  rasterControl,
  rasterDrag,
  rasterSnapshot,
  sourceClientPoint,
} from '../support/raster-tools-probe';
import { startHostServer } from '../support/host-server';
import {
  applyHarnessBootstrap,
  EDITOR_HARNESS_PATH,
  E2E_RUNTIME_SUCCESS_API_BEHAVIOR,
} from '../extension-critical.helpers';

const command = (page: Page, id: string) =>
  page.locator('[data-ui="editor.mask.' + id + '"]:visible');
const row = (page: Page, id: string) => page.locator('[data-editor-layer-id="' + id + '"]');
const maskRow = (page: Page, id: string) => page.locator('[data-mask-owner="' + id + '"]');
const choose = (page: Page, id: string) =>
  row(page, id).locator('button[draggable="false"][title]').last();
const readDocument = (page: Page) =>
  page.evaluate(() => window.__sniptaleEditorHarness!.exportDocument());
const readStep = (page: Page) =>
  page.evaluate(() => window.__sniptaleEditorHarness!.getInteractionState().historyIndex);
const undo = (page: Page) =>
  page.locator('[data-ui="editor.floating.tool-rail.history.undo"]').click();

async function openPair(page: Page, origin: string, kind: 'source' | 'photo' | 'group') {
  const dataUrl = await page.evaluate(() => {
    const g = document.createElement('canvas').getContext('2d')!;
    g.canvas.width = 800;
    g.canvas.height = 520;
    g.fillStyle = '#1a4ac0';
    g.fillRect(0, 0, 800, 520);
    return g.canvas.toDataURL();
  });
  await applyHarnessBootstrap(page, {
    apiBehavior: E2E_RUNTIME_SUCCESS_API_BEHAVIOR,
    editorBootstrapPayload: { title: 'Masks', dataUrl },
  });
  await page.goto(origin + EDITOR_HARNESS_PATH);
  await page.waitForFunction(
    () => window.__sniptaleEditorHarness?.getInteractionState().historyReady
  );
  await page.locator('[data-ui="editor.floating.layers.mode.layers"]').click();
  return page.evaluate(async (kind) => {
    const h = window.__sniptaleEditorHarness!;
    const doc = h.exportDocument();
    const canvas: { objects: Record<string, unknown>[] } = JSON.parse(doc.canvasJson);
    const source = canvas.objects.find((o) => o['sniptaleType'] === 'source-image');
    if (!source || typeof source['sniptaleId'] !== 'string') throw new Error('Missing source');
    const g = document.createElement('canvas').getContext('2d')!;
    g.canvas.width = 300;
    g.canvas.height = 200;
    g.fillStyle = '#ed4040';
    g.fillRect(0, 0, 300, 200);
    const base = {
      originX: 'left',
      originY: 'top',
      sniptaleRole: 'annotation',
      strokeWidth: 0,
      sniptaleContentLocked: false,
    };
    const oval = (id: string, x: number, y: number) => ({
      ...base,
      type: 'Ellipse',
      sniptaleId: id,
      sniptaleType: 'shape',
      sniptaleLabel: id,
      left: x - 2,
      top: y - 2,
      width: 190,
      height: 130,
      rx: 95,
      ry: 65,
      stroke: '#000',
      strokeWidth: 4,
      fill: 'transparent',
      sniptaleDrawingJson: JSON.stringify({
        version: 1,
        object: {
          kind: 'ellipse',
          id,
          color: '#000',
          fillColor: null,
          width: 4,
          bounds: { x, y, width: 190, height: 130 },
        },
      }),
    });
    if (kind !== 'source')
      canvas.objects.push({
        ...base,
        type: 'Image',
        sniptaleId: 'photo',
        sniptaleType: 'image',
        sniptaleLabel: 'Image',
        width: 300,
        height: 200,
        left: 200,
        top: 160,
        src: g.canvas.toDataURL(),
      });
    canvas.objects.push(oval('oval', 250, 180));
    if (kind === 'group') canvas.objects.push(oval('other', 465, 315));
    await h.loadDocument({ ...doc, canvasJson: JSON.stringify(canvas) });
    h.clearSelection();
    return kind === 'source' ? source['sniptaleId'] : 'photo';
  }, kind);
}

async function createMask(page: Page, id: string) {
  await choose(page, id).click();
  await choose(page, 'oval').click({ modifiers: ['ControlOrMeta'] });
  const create = command(page, 'create');
  await expect(create).toBeVisible();
  expect(await create.evaluate((button) => button.scrollWidth <= button.clientWidth)).toBe(true);
  await create.click();
  await expect(maskRow(page, id)).toBeVisible();
  await expect(row(page, 'oval')).toHaveCount(0);
}

async function pixels(page: Page) {
  return page.evaluate(async () => {
    const image = new Image();
    image.src = await window.__sniptaleEditorHarness!.renderImage();
    await image.decode();
    const g = document.createElement('canvas').getContext('2d')!;
    g.canvas.width = image.width;
    g.canvas.height = image.height;
    g.drawImage(image, 0, 0);
    const at = (x: number, y: number) => [...g.getImageData(x, y, 1, 1).data];
    return { middle: at(345, 243), corner: at(211, 171), edge: at(250, 245) };
  });
}

function collect(objects: unknown): Record<string, unknown>[] {
  if (!Array.isArray(objects)) throw new Error('Expected layers');
  return objects.flatMap((object: unknown) => {
    if (!isRecord(object)) throw new Error('Expected layer');
    return object['sniptaleType'] === 'group' ? [object, ...collect(object['objects'])] : [object];
  });
}

async function layers(page: Page) {
  const doc = await readDocument(page);
  const root: unknown = JSON.parse(doc.canvasJson);
  if (!isRecord(root)) throw new Error('Missing scene');
  return collect(root['objects']);
}

async function readMask(page: Page, id: string) {
  const image = (await layers(page)).find((item) => item['sniptaleId'] === id);
  const value = image?.['sniptaleLayerMask'];
  if (!isRecord(value) || !isRecord(value['shape'])) throw new Error('Expected a mask');
  const shape = value['shape'];
  const matrix = shape['matrix'];
  if (!Array.isArray(matrix) || typeof matrix[4] !== 'number') throw new Error('Missing mask pose');
  return {
    id: shape['id'],
    x: matrix[4],
    enabled: value['enabled'],
    linked: value['linked'],
    inverted: value['inverted'],
    feather: value['feather'],
  };
}

async function menu(page: Page, id: string, action: string) {
  const button = maskRow(page, id).locator('[data-ui="editor.mask.thumbnail"]');
  await button.focus();
  await button.press('Shift+F10');
  await expect(command(page, action)).toBeVisible();
  await expect
    .poll(() =>
      command(page, action).evaluate((item) => {
        const rect = item.closest('[role="menu"]')!.parentElement!.getBoundingClientRect();
        return (
          rect.top >= 0 &&
          rect.bottom < window.innerHeight &&
          rect.left >= 0 &&
          rect.right <= window.innerWidth
        );
      })
    )
    .toBe(true);
  await command(page, action).click();
}

test('filter mask preserves color inside a selection and bakes the accepted projection', async ({
  page,
}, info) => {
  const host = await startHostServer();
  try {
    const id = await openPair(page, host.origin, 'photo');
    const color = [237, 64, 64, 255];
    const panel = page.locator('[data-ui="editor.floating.layer-effects-panel"]');
    const button = (name: string) => panel.getByRole('button', { name, exact: true });
    const addGray = async () => {
      await button(translate('videoEditor.sidebar.sourceFiltersAdd', 'en')).click();
      const drawer = panel.locator('.review-preset-drawer');
      const name = translate('editor.layerEffects.grayscale', 'en');
      await drawer.getByRole('searchbox').fill(name);
      await drawer.getByRole('button', { name, exact: true }).click();
      await drawer
        .locator('footer')
        .getByRole('button', { name: translate('common.actions.add', 'en') })
        .click();
      await expect(panel.locator('[data-layer-filter="grayscale"]')).toBeVisible();
    };
    await choose(page, id).click();
    await row(page, id).locator('[data-ui="editor.layers.image-settings"]').click();
    await button(translate('editor.toolbar.layerEffectsFilters', 'en')).click();
    await addGray();
    const gray = (await pixels(page)).middle;
    expect(gray).toEqual([gray[0], gray[0], gray[0], 255]);
    const addMask = button(translate('editor.layerEffects.addFilterMask', 'en'));
    const mask = panel.locator('[data-ui="editor.filters.mask"]');
    await addMask.click();
    await expect.poll(() => rasterSnapshot(page)).toMatchObject({ tool: 'select' });
    await page.keyboard.press('Escape');
    await expect(addMask).toBeVisible();
    expect(await readStep(page)).toBe(1);
    await addMask.click();
    await rasterDrag(page, [84, 42], [232, 156]);
    const confirm = rasterControl(page, 'confirmFilterMask');
    await expect(confirm).toBeInViewport();
    expect(await confirm.evaluate((button) => button.scrollWidth <= button.clientWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath('filter-selection.png'), fullPage: false });
    const center = await sourceClientPoint(page, 140, 80);
    await page.mouse.click(center.x, center.y, { button: 'right' });
    const menu = page.locator('[data-ui="editor.canvas.context-menu"]');
    await expect(menu).toBeVisible();
    expect(
      await menu
        .getByText(translate('editor.toolbar.layerMaskCreate', 'en'), { exact: true })
        .count()
    ).toBe(0);
    await confirm.click();
    await expect(mask).toBeVisible();
    expect(await readStep(page)).toBe(2);
    expect(await pixels(page)).toMatchObject({ middle: gray, corner: color });
    await mask.locator('[data-ui="editor.filters.mask.invert"]').click();
    const accepted = { middle: color, corner: gray };
    await expect.poll(() => pixels(page)).toMatchObject(accepted);
    const feather = mask.getByRole('textbox', {
      name: translate('editor.toolbar.layerMaskFeather', 'en'),
    });
    await feather.fill('4');
    await feather.press('Enter');
    await expect.poll(async () => (await readDocument(page)).canvasJson).toContain('"feather":4');
    await expect.poll(() => pixels(page)).toMatchObject(accepted);
    await page.screenshot({ path: info.outputPath('filter-mask.png'), fullPage: false });
    await button(translate('editor.toolbar.layerEffectsRemove', 'en')).click();
    await expect(panel.locator('[data-layer-filter]')).toHaveCount(0);
    await expect(mask).toBeVisible();
    expect(await pixels(page)).toMatchObject({ middle: color, corner: color });
    await addGray();
    expect(await pixels(page)).toMatchObject(accepted);
    const saved = await readDocument(page);
    expect(saved.version).toBe(8);
    await button(translate('editor.layerEffects.bakeEffects', 'en')).click();
    await expect(mask).toHaveCount(0);
    expect((await readDocument(page)).canvasJson).not.toContain('sniptaleFilterMask');
    expect(await pixels(page)).toMatchObject(accepted);
    await undo(page);
    await expect.poll(async () => (await readDocument(page)).version).toBe(8);
    expect(await pixels(page)).toMatchObject(accepted);
    await page.locator('input[accept="application/json,.json"]').setInputFiles({
      name: 'filter-mask.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(saved)),
    });
    await expect.poll(() => readStep(page)).toBe(0);
    expect(await pixels(page)).toMatchObject(accepted);
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

test('pixel layer mask from selection stays editable after undo and JSON reopening', async ({
  page,
}, info) => {
  const host = await startHostServer();
  try {
    const id = await openPair(page, host.origin, 'photo');
    const color = [237, 64, 64, 255];
    const blue = [26, 74, 192, 255];
    await choose(page, id).click();
    await enterRasterEditing(page);
    const control = (name: string) => rasterControl(page, name);
    await control('select').click();
    await expect(control('createMask')).toHaveCount(0);
    await rasterDrag(page, [84, 42], [232, 156]);
    await expect(control('createMask')).toBeInViewport();
    await page.screenshot({ path: info.outputPath('selection.png'), fullPage: false });
    await control('createMask').click();
    await expect(command(page, 'thumbnail')).toHaveAttribute('aria-pressed', 'true');
    await expect
      .poll(() => rasterSnapshot(page))
      .toMatchObject({ selection: 'none', tool: 'brush' });
    expect(await readStep(page)).toBe(1);
    const initial = await readDocument(page);
    expect(initial.version).toBe(7);
    expect(await pixels(page)).toMatchObject({ middle: color, corner: blue });
    await expect(control('maskOpacity')).toBeInViewport();
    await page.screenshot({ path: info.outputPath('mask.png'), fullPage: false });
    const opacity = control('maskOpacity').locator('input').first();
    for (const maskOpacity of [50, 100]) {
      await opacity.fill(String(maskOpacity));
      await opacity.press('Enter');
      await expect.poll(() => rasterSnapshot(page)).toMatchObject({ maskOpacity });
    }
    await control('erase').click();
    await rasterDrag(page, [134, 83], [154, 83]);
    expect(await readStep(page)).toBe(2);
    expect((await pixels(page)).middle).toEqual(blue);
    await undo(page);
    await expect.poll(() => readStep(page)).toBe(1);
    expect((await pixels(page)).middle).toEqual(color);
    await control('brush').click();
    await rasterDrag(page, [8, 11], [21, 11]);
    await expect.poll(() => readStep(page)).toBe(2);
    const saved = await readDocument(page);
    expect(saved.sourceImageData).toBe(initial.sourceImageData);
    expect(await pixels(page)).toMatchObject({ middle: color, corner: color });
    await command(page, 'content').click();
    await page.locator('input[accept="application/json,.json"]').setInputFiles({
      name: 'editable-mask.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(saved)),
    });
    await expect.poll(() => readStep(page)).toBe(0);
    expect(await pixels(page)).toMatchObject({ middle: color, corner: color });
    await command(page, 'thumbnail').click();
    await control('erase').click();
    await rasterDrag(page, [134, 83], [154, 83]);
    expect(await pixels(page)).toMatchObject({ middle: blue, corner: color });
    await menu(page, id, 'delete');
    expect((await pixels(page)).middle).toEqual(color);
    expect((await readDocument(page)).version).toBe(2);
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

for (const kind of ['photo', 'source'] as const) {
  test(
    'image layer mask preserves visible pixels and reversible edits on ' + kind,
    async ({ page }) => {
      const host = await startHostServer();
      try {
        const id = await openPair(page, host.origin, kind);
        const color = kind === 'photo' ? [237, 64, 64, 255] : [26, 74, 192, 255];
        await createMask(page, id);
        expect(await readStep(page)).toBe(1);
        const initial = await readDocument(page);
        expect(initial.version).toBe(6);
        const visible = await pixels(page);
        expect(visible.middle).toEqual(color);
        expect(visible.corner).not.toEqual(color);
        const mask = await readMask(page, id);
        expect(mask).toMatchObject({
          id: 'oval',
          enabled: true,
          inverted: false,
          linked: true,
          feather: 0,
        });
        await command(page, 'link').click();
        await command(page, 'thumbnail').click();
        await page.keyboard.press('ArrowRight');
        expect(await readMask(page, id)).toMatchObject({ linked: false, x: mask.x + 1 });
        await page.keyboard.press('Delete');
        await expect(maskRow(page, id)).toBeVisible();
        await command(page, 'invert').click();
        const field = command(page, 'feather').locator('input').first();
        await field.fill('12');
        await field.press('Enter');
        await expect.poll(() => readMask(page, id)).toMatchObject({ inverted: true, feather: 12 });
        const inverted = await pixels(page);
        expect(inverted.middle).not.toEqual(color);
        expect(inverted.corner).toEqual(color);
        expect(inverted.edge).not.toEqual(inverted.middle);
        expect(inverted.edge).not.toEqual(inverted.corner);
        const saved = await readDocument(page);
        await menu(page, id, 'toggle');
        expect((await pixels(page)).middle).toEqual(color);
        await menu(page, id, 'toggle');
        expect(await pixels(page)).toEqual(inverted);
        await menu(page, id, 'detach');
        await expect(row(page, 'oval')).toBeVisible();
        await undo(page);
        await expect(maskRow(page, id)).toBeVisible();
        expect(await pixels(page)).toEqual(inverted);
        await menu(page, id, 'delete');
        await expect(maskRow(page, id)).toHaveCount(0);
        expect((await pixels(page)).middle).toEqual(color);
        await undo(page);
        await expect(maskRow(page, id)).toBeVisible();
        const step = await readStep(page);
        await menu(page, id, 'apply');
        await expect(maskRow(page, id)).toHaveCount(0);
        await expect.poll(() => readStep(page)).toBe(step + 1);
        expect(await pixels(page)).toEqual(inverted);
        await undo(page);
        await expect(maskRow(page, id)).toBeVisible();
        await page.locator('input[accept="application/json,.json"]').setInputFiles({
          name: 'masked.json',
          mimeType: 'application/json',
          buffer: Buffer.from(JSON.stringify(saved)),
        });
        await expect.poll(() => readStep(page)).toBe(0);
        expect(await pixels(page)).toEqual(inverted);
        expect(await readMask(page, id)).toMatchObject({
          linked: false,
          inverted: true,
          feather: 12,
        });
      } finally {
        await new Promise<void>((resolve) => host.server.close(() => resolve()));
      }
    }
  );
}

async function dragOnScene(page: Page, x: number, y: number, dx: number) {
  const points = await page.evaluate(
    ({ x, y, dx }) => {
      const scene = window.__sniptaleEditorHarness!.getSceneProjection();
      if (!scene) throw new Error('Missing canvas geometry');
      const v = scene.viewport;
      const at = (u: number) => ({
        x: scene.rect.left + ((v[0]! * u + v[2]! * y + v[4]!) * scene.rect.width) / scene.width,
        y: scene.rect.top + ((v[1]! * u + v[3]! * y + v[5]!) * scene.rect.height) / scene.height,
      });
      return { a: at(x), b: at(x + dx) };
    },
    { x, y, dx }
  );
  await page.mouse.move(points.a.x, points.a.y);
  await page.mouse.down();
  await page.mouse.move(points.b.x, points.b.y, { steps: 4 });
  await page.mouse.up();
}
test('image layer mask stays on the canvas when unlinked, resizes and follows a linked photo', async ({
  page,
}) => {
  const host = await startHostServer();
  try {
    const id = await openPair(page, host.origin, 'photo');
    await createMask(page, id);
    const pose = async () => {
      const owner = (await layers(page)).find((item) => item['sniptaleId'] === id);
      const mask = owner?.['sniptaleLayerMask'];
      if (
        !isRecord(mask) ||
        !isRecord(mask['shape']) ||
        !Array.isArray(mask['shape']['matrix']) ||
        typeof owner?.['left'] !== 'number'
      )
        throw new Error('Missing native mask pose');
      const [scale, , , , offset] = mask['shape']['matrix'];
      if (typeof scale !== 'number' || typeof offset !== 'number')
        throw new Error('Missing mask scale');
      return { image: owner['left'], scale, offset };
    };
    const initial = await pose();
    await command(page, 'link').click();
    await command(page, 'content').click();
    await dragOnScene(page, 345, 245, 30);
    const moved = await pose();
    expect(moved.image).toBeGreaterThan(initial.image + 20);
    expect(moved.image + moved.offset).toBeCloseTo(initial.image + initial.offset, 3);
    await command(page, 'thumbnail').click();
    await dragOnScene(page, 440, 245, -40);
    const resized = await pose();
    expect(resized.scale).toBeLessThan(initial.scale);
    expect(resized.image).toEqual(moved.image);
    await command(page, 'content').click();
    await command(page, 'link').click();
    await dragOnScene(page, 325, 245, -22);
    const linked = await pose();
    expect(linked.image).toBeLessThan(resized.image - 10);
    expect(linked.offset).toEqual(resized.offset);
    expect(linked.scale).toEqual(resized.scale);
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

async function mass(page: Page, key: 'groupLayers' | 'duplicateLayer') {
  const name = translate(`editor.toolbar.${key}`, 'en');
  await page
    .locator('[data-ui="editor.layers.selection-actions.mass-group"]')
    .getByRole('button', { name, exact: true })
    .click();
}
for (const inside of [true, false])
  test(
    'image layer mask can be recovered by keyboard after duplication, created ' +
      (inside ? 'inside the group' : 'before grouping'),
    async ({ page }) => {
      const host = await startHostServer();
      try {
        const id = await openPair(page, host.origin, 'group');
        if (!inside) await createMask(page, id);
        await choose(page, id).click();
        await choose(page, inside ? 'oval' : 'other').click({ modifiers: ['ControlOrMeta'] });
        await mass(page, 'groupLayers');
        const group = (await layers(page)).find((item) => item['sniptaleType'] === 'group')?.[
          'sniptaleId'
        ];
        if (typeof group !== 'string') throw new Error('Missing group');
        if (inside) {
          await row(page, 'oval').click();
          await row(page, id).click({ modifiers: ['ControlOrMeta'] });
          await command(page, 'create').click();
        }
        await expect(maskRow(page, id)).toBeVisible();
        const original = await readMask(page, id);
        await choose(page, group).click();
        await mass(page, 'duplicateLayer');
        const findClone = async () =>
          (await layers(page)).find(
            (item) => item['sniptaleLayerMask'] && item['sniptaleId'] !== id
          )?.['sniptaleId'];
        await expect.poll(findClone).toEqual(expect.any(String));
        const clone = await findClone();
        if (typeof clone !== 'string') throw new Error('Missing copy');
        const copy = await readMask(page, clone);
        expect(copy.id).not.toBe(original.id);
        const target = maskRow(page, clone).locator('[data-ui="editor.mask.thumbnail"]');
        const child = page.locator(
          '[data-ui="editor.layers.group-child"][data-layer-id="' + clone + '"]'
        );
        await child.focus();
        await child.press('Enter');
        await target.focus();
        await target.press('Enter');
        await expect(target).toHaveAttribute('aria-pressed', 'true');
        // The keyboard moves five source pixels per Shift+Arrow step at this scale.
        for (let i = 0; i < 51; i++) await page.keyboard.press('Shift+ArrowRight');
        const outside = await readMask(page, clone);
        expect(outside.x).toBeGreaterThan(395);
        await page.keyboard.press('Escape');
        await child.focus();
        await child.press('Enter');
        await target.focus();
        await target.press('Enter');
        for (let i = 0; i < 51; i++) await page.keyboard.press('Shift+ArrowLeft');
        expect(await readMask(page, clone)).toEqual(copy);
        await menu(page, clone, 'toggle');
        expect((await readMask(page, clone)).enabled).toBe(false);
        await menu(page, clone, 'toggle');
        expect(await readMask(page, clone)).toEqual(copy);
        expect(await readMask(page, id)).toEqual(original);
      } finally {
        await new Promise<void>((resolve) => host.server.close(() => resolve()));
      }
    }
  );
