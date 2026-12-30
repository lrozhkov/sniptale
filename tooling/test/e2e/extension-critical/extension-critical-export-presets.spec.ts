import { expect, test } from '@playwright/test';
import { createTranslator } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import { seedReviewVideo } from '../support/quick-editor-media-fixture';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';

const key = 'sniptale_gallery_tool_templates:export';
test('named export profiles survive a new editor session, copy and deletion', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 560 });
  const host = await startHostServer();
  const locale = 'ru';
  const theme = 'light';
  const label = createTranslator(locale);
  const button = (name: Parameters<typeof label>[0]) =>
    page.getByRole('button', { name: label(name), exact: true });
  const drawer = page.locator('[data-ui="gallery.videoReview.renderPresetLibrary"]');
  const action = (name: Parameters<typeof label>[0]) =>
    drawer.getByRole('button', { name: label(name), exact: true });
  const option = (name: string) => page.getByRole('option', { name, exact: true });
  const name = drawer.getByRole('textbox', {
    name: label('gallery.videoReview.renderProfile.name'),
  });
  const library = button('gallery.videoReview.renderProfile.library');
  const settings = page.locator('[data-ui="gallery.videoReview.exportSettings"]');
  const save = async (file: string) => {
    await page.mouse.move(0, 0);
    await page.screenshot({
      path: info.outputPath(file + '.png'),
      fullPage: false,
      animations: 'disabled',
    });
  };
  const initial = {
    'sniptale-locale-preference': locale,
    'sniptale-theme-preference': theme,
  };
  const bootstrap = async (storage: Record<string, unknown>) => {
    await applyHarnessBootstrap(page, {
      preserveMediaLibrary: true,
      apiBehavior: { runtimeFallback: 'typed-success' },
      storage: { ...initial, ...storage },
    });
  };
  const open = async (restoring = false) => {
    await page.reload();
    // Gallery restores the selected project from the current URL on a second load.
    if (!restoring) {
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await button('gallery.videoReview.advancedEditing').click();
    }
    const more = page.locator('[data-ui="gallery.videoReview.moreActions"]');
    await more.click();
    await page.locator('[data-ui="gallery.videoReview.openExport"]').click();
    await expect(library).toBeEnabled();
  };
  const fps = button('gallery.videoReview.exportFrameRate');
  const choice = action('gallery.videoReview.renderProfile.savedChoice');
  const create = action('gallery.videoReview.renderProfile.saveCurrent');
  const apply = action('gallery.videoReview.presetDrawerApply');
  try {
    await page.emulateMedia({ colorScheme: theme });
    await bootstrap({});
    await page.goto(host.origin + GALLERY_HARNESS_PATH + '?theme=' + theme);
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
    await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
    await open();
    await fps.click();
    await option('60').click();
    await expect(fps).toContainText('60');
    await library.click();
    await create.click();
    await expect(name).toBeFocused();
    const original = 'Скринкаст и презентация с мелким текстом, 60 кадров в секунду';
    await name.fill(original);
    await save('save');
    await name.press('Enter');
    await expect(choice).toContainText(original);
    await expect(apply).toBeEnabled();
    await save('saved');
    await action('gallery.videoReview.renderProfile.makeCopy').click();
    await expect(action('common.actions.save')).toBeDisabled();
    await name.fill('Screen copy');
    await action('common.actions.save').click();
    await expect(choice).toContainText('Screen copy');
    await action('gallery.videoReview.renderProfile.remove').click();
    await save('remove');
    await action('common.actions.cancel').click();
    await expect(choice).toContainText('Screen copy');
    await action('gallery.videoReview.renderProfile.remove').click();
    await action('common.actions.delete').click();
    await expect(drawer.getByRole('status')).toContainText(
      label('gallery.videoReview.renderProfile.removed')
    );
    const saved = await page.evaluate(async (id) => chrome.storage.local.get(id), key);
    expect(saved[key]).toMatchObject({
      records: [
        {
          name: original,
          template: { version: 1, preset: 'balanced', settings: { frameRate: 60 } },
        },
      ],
    });
    // The harness keeps chrome.storage in page memory. Carry only the actual persisted catalog.
    await bootstrap(saved);
    await open(true);
    await expect(fps).toContainText(label('gallery.videoReview.exportSourceRate'));
    await library.click();
    await choice.click();
    await option(original).click();
    await expect(page.getByRole('option')).toHaveCount(0);
    await apply.scrollIntoViewIfNeeded();
    await expect(apply).toBeInViewport();
    await apply.click();
    await expect(drawer).toHaveCount(0);
    await expect(fps).toContainText('60');
    await expect(library).toBeEnabled();
    await library.scrollIntoViewIfNeeded();
    await save('applied');
    await page.setViewportSize({ width: 1200, height: 560 });
    await library.click();
    await expect(choice).toBeVisible();
    await expect
      .poll(() => drawer.evaluate((node) => node.scrollWidth <= node.clientWidth + 1))
      .toBe(true);
    await save('narrow');
    await action('common.actions.cancel').click();
    await expect(drawer).toHaveCount(0);
    await page.setViewportSize({ width: 1920, height: 900 });
    await library.scrollIntoViewIfNeeded();
    const field = settings.locator('fieldset');
    const separator = page.getByRole('separator', {
      name: label('videoEditor.sidebar.resizeInspector'),
    });
    for (const width of [523, 524, 525]) {
      const current = (await field.boundingBox())!.width;
      const handle = (await separator.boundingBox())!;
      await page.mouse.move(handle.x + handle.width / 2, handle.y + 10);
      await page.mouse.down();
      await page.mouse.move(handle.x + handle.width / 2 + current - width, handle.y + 10);
      await page.mouse.up();
      await expect.poll(async () => Math.round((await field.boundingBox())!.width)).toBe(width);
      await expect(library).toBeInViewport();
      await save('width-' + width);
    }
    expect(await settings.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    await button('gallery.videoReview.renderProfile.reset').click();
    await expect(fps).toContainText(label('gallery.videoReview.exportSourceRate'));
  } finally {
    host.server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      host.server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});
