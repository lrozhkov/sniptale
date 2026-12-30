import { build } from 'esbuild';
import type { Locator, Page, TestInfo } from '@playwright/test';
import { installBrowserLocaleBeforeNavigation } from '../../support/browser-preferences';
import {
  applyHarnessBootstrap,
  EDITOR_HARNESS_PATH,
  GALLERY_HARNESS_PATH,
} from '../extension-critical.helpers';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { createTranslator } from '../support/catalog-fixture';
import { expect, test } from '../support/extension-fixture';
import { createInlineWorkerBundlePlugin } from '../support/inline-worker-bundle';

const [short, wide] = PRIMARY_BROWSER_VIEWPORTS;
const course = 'Course · Тест';
const photos = 'Фотографии и иллюстрации для следующего занятия';
const fileName = 'Lecture source.png';
const projectName = 'Lecture project';
const en = createTranslator('en');
const ru = createTranslator('ru');

function button(owner: Page | Locator, name: string) {
  return owner.getByRole('button', { name, exact: true });
}

function cards(page: Page) {
  return page.locator('[data-gallery-keyboard-id]');
}

async function shot(page: Page, info: TestInfo, name: string) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: info.outputPath(name + '.png'),
    fullPage: false,
    animations: 'disabled',
  });
}

async function bootstrap(page: Page, locale: 'ru' | 'en', dataUrl?: string) {
  await page.setViewportSize(locale === 'en' ? short.size : wide.size);
  await installBrowserLocaleBeforeNavigation(page, locale);
  await applyHarnessBootstrap(page, {
    preserveMediaLibrary: true,
    storage: {
      'sniptale-locale-preference': locale,
      'sniptale-theme-preference': locale === 'en' ? 'light' : 'dark',
    },
    ...(dataUrl && { editorBootstrapPayload: { dataUrl, title: 'Layer target' } }),
  });
}

/** Use the same native source for two separately saved roots. No folder data is seeded. */
async function seedImageAndProject(page: Page) {
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        export { saveScreenshotMediaAsset } from './apps/extension/src/composition/persistence/media-library/index.screenshots';
        export { commitImageWorkspace, readImageAggregateOriginalDocument } from './apps/extension/src/composition/persistence/image-aggregates';
        export { readImageOriginalSource } from './apps/extension/src/composition/persistence/image-workspaces';
      `,
    },
    plugins: [createInlineWorkerBundlePlugin()],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    write: false,
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  });
  return page.evaluate(
    async ({ source, fileName, projectName }) => {
      const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
      try {
        type Writers =
          typeof import('../../../../apps/extension/src/composition/persistence/media-library/index.screenshots') &
            typeof import('../../../../apps/extension/src/composition/persistence/image-aggregates') &
            typeof import('../../../../apps/extension/src/composition/persistence/image-workspaces');
        const writer: Writers = await import(url);
        const canvas = new OffscreenCanvas(160, 90);
        const drawing = canvas.getContext('2d')!;
        drawing.fillStyle = '#224566';
        drawing.fillRect(0, 0, canvas.width, canvas.height);
        drawing.fillStyle = '#67baad';
        drawing.fillRect(16, 16, 128, 58);
        const id = 'lecture-source';
        await writer.saveScreenshotMediaAsset({
          id,
          filename: fileName,
          blob: await canvas.convertToBlob({ type: 'image/png' }),
          storageClass: 'library',
        });
        const original = await writer.readImageAggregateOriginalDocument(id);
        if (!original) throw Error('Missing source document');
        const { sourceGeneration } = await writer.readImageOriginalSource(id, {
          includeBlob: false,
        });
        await writer.commitImageWorkspace({
          aggregateId: 'lecture-project',
          document: { ...original, displayName: projectName },
          original: { mediaId: id, generation: sourceGeneration },
          expectedRevision: 0,
        });
        const target = document.createElement('canvas');
        target.width = 480;
        target.height = 270;
        const background = target.getContext('2d')!;
        background.fillStyle = '#2c3742';
        background.fillRect(0, 0, target.width, target.height);
        return target.toDataURL('image/png');
      } finally {
        URL.revokeObjectURL(url);
      }
    },
    { source: bundle.outputFiles[0]!.text, fileName, projectName }
  );
}

async function createChild(page: Page, parent: string, child: string) {
  const create = button(page, en('gallery.folders.createIn').replace('{name}', parent));
  expect(
    await create.locator('svg').evaluate((icon) => icon.getBoundingClientRect().width)
  ).toBeGreaterThanOrEqual(15);
  await create.click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: en('gallery.folders.folderName') }).fill(child);
  await dialog.locator('button[type="submit"]').click();
  await expect(dialog).toHaveCount(0);
}

async function verifyLayer(page: Page, hostOrigin: string, dataUrl: string, info: TestInfo) {
  await bootstrap(page, 'en', dataUrl);
  await page.goto(hostOrigin + EDITOR_HARNESS_PATH);
  await page.bringToFront();
  const ui = (id: string) => page.locator('[data-ui="' + id + '"]');
  await expect
    .poll(() =>
      page.evaluate(() => window.__sniptaleEditorHarness?.getInteractionState().historyReady)
    )
    .toBe(true);
  const imageWidths = () =>
    page.evaluate(() =>
      window
        .__sniptaleEditorHarness!.getCanvasObjects()
        .filter((object) => object['sniptaleType'] === 'image')
        .map((object) => object['sourceWidth'])
    );
  await ui('editor.floating.layers.mode.layers').click();
  await ui('editor.layers.add-image').click();
  const panel = ui('editor.layers.image-library');
  const row = ui('editor.layers.image-library.item').filter({ hasText: fileName });
  await expect(row).toBeVisible();
  await button(panel, en('shared.libraryPicker.folders')).click();
  await expect(row).toHaveCount(0);
  const directories = ui('library-picker.directories');
  await button(directories, course).click();
  await button(directories, photos).click();
  await row.click();
  await expect(row).toHaveAttribute('aria-pressed', 'true');
  expect(await imageWidths()).toEqual([]);
  await shot(page, info, 'library-layer-drawer-1280');
  await ui('editor.layers.image-library.insert').click();
  await expect(panel).toHaveCount(0);
  await expect.poll(imageWidths).toEqual([160]);
  await ui('editor.floating.tool-rail.history.undo').click();
  await expect.poll(imageWidths).toEqual([]);
}

async function checkListWidths(page: Page, location: Locator) {
  const list = page.locator('[data-ui="gallery.content.surface"].gallery-list');
  const measure = () => list.evaluate((node) => node.clientWidth);
  async function check(width: number) {
    await page.setViewportSize({ width, height: short.size.height });
    await expect(location).toBeVisible();
    await expect
      .poll(() =>
        location.evaluate((control) => {
          const row = control.closest('[role="row"]')?.getBoundingClientRect();
          const bounds = control.getBoundingClientRect();
          return (
            !!row &&
            bounds.top >= row.top &&
            bounds.bottom <= row.bottom &&
            bounds.left >= row.left &&
            bounds.right <= row.right
          );
        })
      )
      .toBe(true);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
      )
    ).toBe(true);
  }
  for (const width of [831, 832, 833, 834]) await check(width);
  for (const threshold of [600, 900]) {
    for (const target of [threshold - 1, threshold, threshold + 1]) {
      // The gallery rail has a fluid width above its minimum.
      let width = page.viewportSize()!.width;
      for (let attempt = 0; attempt < 4; attempt++) {
        const difference = target - (await measure());
        if (!difference) break;
        width += difference;
        await check(width);
      }
      expect(await measure()).toBe(target);
    }
  }
  await page.setViewportSize(short.size);
}

test('Library folders keep an image and its project separate through layer selection and promotion', async ({
  page,
  context,
  hostOrigin,
}, info) => {
  await bootstrap(page, 'en');
  await page.goto(hostOrigin + GALLERY_HARNESS_PATH);
  await expect(page.locator('[data-ui="gallery.page.root"]')).toBeVisible();
  const dataUrl = await seedImageAndProject(page);
  await page.reload();
  await expect(cards(page)).toHaveCount(2);
  await button(page, en('gallery.folders.folders')).click();
  const tree = page.getByRole('navigation', { name: en('gallery.folders.folders') });
  const image = page.locator('[data-gallery-keyboard-id="lecture-source"]');
  const project = page.locator('[data-gallery-keyboard-id="image-project:lecture-project"]');
  await expect(image).toBeVisible();
  await expect(project).toHaveCount(0);
  await createChild(page, en('gallery.folders.files'), course);
  await button(tree, course).click();
  await createChild(page, course, photos);
  await button(tree, en('gallery.folders.files')).click();
  await button(image, en('gallery.app.selectItem')).click();
  await button(tree, en('gallery.folders.projects')).click();
  await expect(project).toBeVisible();
  await expect(image).toHaveCount(0);
  await createChild(page, en('gallery.folders.projects'), course);
  await button(project, en('gallery.app.selectItem')).click();
  const toolbar = page.locator('[data-ui="gallery.selection.toolbar"]');
  const dialog = page.getByRole('dialog');
  await button(toolbar, en('gallery.folders.move')).click();
  await expect(dialog).toContainText(fileName);
  await expect(dialog).toContainText(en('gallery.folders.hidden'));
  await button(dialog, course).click();
  await button(dialog, photos).click();
  await shot(page, info, 'library-move-1280');
  await dialog.locator('button[type="submit"]').click();
  await expect(dialog).toHaveCount(0);
  await expect(button(project, en('gallery.app.selectItem'))).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await button(toolbar, en('gallery.folders.move')).click();
  await expect(dialog).toContainText(projectName);
  await button(dialog, course).click();
  await dialog.locator('button[type="submit"]').click();
  await expect(dialog).toHaveCount(0);
  await expect(toolbar).toHaveCount(0);
  const search = page.locator('[data-ui="gallery.header.search"] input');
  await search.fill('Lecture');
  await search.press('Enter');
  await expect(project).toBeVisible();
  await expect(image).toHaveCount(0);
  await button(page, en('gallery.folders.everywhere')).click();
  await expect(cards(page)).toHaveCount(2);
  await button(page, en('gallery.app.viewModeList')).click();
  const path = [en('gallery.folders.files'), course, photos].join(' › ');
  const location = button(image, en('gallery.folders.open') + ' · ' + path);
  await expect(location).toBeVisible();
  await shot(page, info, 'library-search-1280');
  await checkListWidths(page, location);
  await location.click();
  await expect(search).toHaveValue('');
  await expect(image).toBeFocused();
  await page.keyboard.press('Enter');
  const inspector = page.locator('[data-ui="gallery.preview.inspector"]');
  await expect(inspector).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(inspector).toHaveCount(0);
  await expect(image).toBeFocused();
  await page.locator('[data-ui="gallery.sidebar.toggle"]').click();
  await expect(tree).toHaveCount(0);
  await button(
    page.locator('[data-ui="gallery.sidebar.scroll"]'),
    en('gallery.folders.folders')
  ).click();
  await expect(button(tree, photos)).toHaveAttribute('aria-current', 'location');

  const editor = await context.newPage();
  await verifyLayer(editor, hostOrigin, dataUrl, info);
  await editor.close();
  const reopened = await context.newPage();
  await page.close();
  await bootstrap(reopened, 'ru');
  await reopened.goto(hostOrigin + GALLERY_HARNESS_PATH + '?theme=dark');
  await expect(reopened.locator('html')).toHaveAttribute('data-theme', 'dark');
  const nav = reopened.getByRole('navigation', { name: ru('gallery.folders.folders') });
  const children = reopened.getByRole('group', {
    name: ru('gallery.folders.folders'),
    exact: true,
  });
  await expect(nav).toBeVisible();
  await button(children, course).click();
  await button(children, photos).click();
  await expect(reopened.locator('[data-gallery-keyboard-id="lecture-source"]')).toBeVisible();
  await shot(reopened, info, 'library-folders-1920');
  await button(reopened, ru('gallery.folders.up')).click();
  const current = nav
    .locator('li')
    .filter({ has: reopened.locator('[aria-current="location"]') })
    .last();
  await button(current, ru('gallery.folders.actions').replace('{name}', course)).click();
  await reopened.getByRole('menuitem', { name: ru('gallery.folders.remove'), exact: true }).click();
  const removal = reopened.getByRole('dialog');
  await expect(removal).toBeVisible();
  await shot(reopened, info, 'library-promote-1920');
  await removal.locator('button[type="submit"]').click();
  await expect(removal).toHaveCount(0);
  await expect(button(nav, ru('gallery.folders.files'))).toHaveAttribute(
    'aria-current',
    'location'
  );
  await button(children, photos).click();
  await expect(reopened.locator('[data-gallery-keyboard-id="lecture-source"]')).toBeVisible();
  await button(nav, ru('gallery.folders.projects')).click();
  await button(children, course).click();
  await expect(
    reopened.locator('[data-gallery-keyboard-id="image-project:lecture-project"]')
  ).toBeVisible();
  await expect(reopened.locator('[data-gallery-keyboard-id="lecture-source"]')).toHaveCount(0);
});
