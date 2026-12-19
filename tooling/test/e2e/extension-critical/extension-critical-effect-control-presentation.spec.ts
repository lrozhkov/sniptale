import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { parseAnimationTemplateSource } from '@sniptale/runtime-contracts/animation-template';
import { translate } from '../support/catalog-fixture';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { startHostServer } from '../support/host-server';
import { seedReviewVideo } from '../support/quick-editor-media-fixture';
import { chooseInspectorValue, checkInspectorLabels } from '../support/inspector-utilities';
import {
  applyHarnessBootstrap,
  GALLERY_HARNESS_PATH,
  SETTINGS_HARNESS_PATH,
} from '../extension-critical.helpers';

function metadataAnimationSource() {
  const parsed = parseAnimationTemplateSource(
    readFileSync('tooling/test/e2e/fixtures/lottie/neutral.sniptale-animation.json', 'utf8')
  );
  if (!parsed.template) throw new Error('Invalid metadata animation fixture.');
  const document = parsed.template;
  document.id = 'metadata-probe';
  document.label = { en: 'Metadata probe', ru: 'Metadata probe' };
  document.controlGroups = [
    {
      id: 'tracing',
      parentId: 'animation',
      label: { en: 'Line tracing', ru: 'Прорисовка линии' },
      order: 1,
    },
    { id: 'heading', parentId: 'content', label: { en: 'Heading', ru: 'Заголовок' } },
  ];
  document.controls.find((control) => control.id === 'title')!.group = 'heading';
  document.controls = [
    ...document.controls,
    {
      id: 'entry',
      kind: 'number',
      defaultValue: 24,
      min: 5,
      max: 40,
      step: 1,
      unit: 'percent',
      group: 'animation',
      label: { en: 'Entrance duration', ru: 'Длительность входа' },
    },
    {
      id: 'traceShare',
      kind: 'number',
      defaultValue: 60,
      min: 30,
      max: 85,
      step: 1,
      unit: 'percent',
      group: 'tracing',
      label: { en: 'Trace share', ru: 'Доля линии' },
    },
    {
      id: 'order',
      kind: 'number',
      defaultValue: 1,
      min: 0,
      max: 1,
      step: 1,
      group: 'animation',
      label: { en: 'Entrance order', ru: 'Порядок появления' },
      options: [
        { value: 0, label: { en: 'Together', ru: 'Одновременно' } },
        { value: 1, label: { en: 'In sequence', ru: 'Последовательно' } },
      ],
    },
  ];
  const source = JSON.stringify(document);
  if (!parseAnimationTemplateSource(source).ok)
    throw new Error('Invalid authored metadata source.');
  return source;
}

async function addAnnotation(
  page: Page,
  dialog: Locator,
  label: (key: Parameters<typeof translate>[0]) => string,
  title: string
) {
  await dialog
    .locator('[data-review-header-track="annotationEffects"] [data-review-track-select]')
    .click();
  await dialog
    .getByRole('button', { name: label('gallery.videoReview.annotationEffectsAdd'), exact: true })
    .click();
  await dialog
    .getByRole('button', {
      name: label('gallery.videoReview.annotationEffectsChoose'),
      exact: true,
    })
    .click();
  await page.getByRole('option', { name: title, exact: true }).click();
  const lane = dialog.locator('[data-ui="gallery.videoReview.annotationEffectsLane"]');
  await lane.scrollIntoViewIfNeeded();
  const box = await lane.boundingBox();
  if (!box) throw new Error('Missing annotation lane');
  await page.mouse.move(box.x + box.width / 12, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 3, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await dialog
    .getByRole('button', { name: label('gallery.videoReview.pointerTool'), exact: true })
    .click();
  await dialog.locator('[data-annotation-effect-id]').last().click();
}

async function checkGalleryParameters(
  page: Page,
  dialog: Locator,
  locale: 'ru' | 'en',
  info: TestInfo
) {
  const entryLabel = locale === 'ru' ? 'Длительность входа' : 'Entrance duration';
  const traceLabel = locale === 'ru' ? 'Прорисовка линии' : 'Line tracing';
  const orderLabel = locale === 'ru' ? 'Порядок появления' : 'Entrance order';
  const entry = dialog.getByRole('textbox', { name: entryLabel, exact: true });
  await expect(entry).toHaveValue('24');
  await expect(dialog.locator('[data-effect-control-id="entry"]')).toContainText('%');
  await entry.fill('30');
  await entry.press('Enter');
  await expect(entry).toHaveValue('30');
  const tracing = dialog
    .locator('summary')
    .filter({ has: page.getByRole('heading', { name: traceLabel, exact: true }) });
  await tracing.focus();
  await tracing.press('Enter');
  await expect(dialog.locator('[data-effect-control-id="traceShare"]')).toBeHidden();
  await tracing.press('Enter');
  await chooseInspectorValue(
    page,
    dialog,
    orderLabel,
    locale === 'ru' ? 'Одновременно' : 'Together'
  );
  await checkInspectorLabels(dialog);
  const position = dialog.locator('[data-ui="gallery.videoReview.timePlane"]');
  await position.focus();
  await position.press('Home');
  for (let frame = 0; frame < 20; frame++) await position.press('ArrowRight');
  await expect
    .poll(async () => Number(await position.getAttribute('aria-valuenow')))
    .toBeCloseTo(2, 5);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: info.outputPath('gallery-annotation-animation.png'),
    fullPage: false,
  });
}

for (const [index, viewport] of PRIMARY_BROWSER_VIEWPORTS.entries()) {
  test(`annotation metadata stays usable in Gallery ${viewport.name}`, async ({ page }, info) => {
    test.setTimeout(120000);
    page.setDefaultTimeout(15000);
    await page.setViewportSize({ ...viewport.size });
    const locale = index === 0 ? 'ru' : 'en';
    const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
    const host = await startHostServer();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: { 'sniptale-locale-preference': locale },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
      await page.goto(`${host.origin}${SETTINGS_HARNESS_PATH}?section=video-effects`);
      const chooser = page.waitForEvent('filechooser');
      await page
        .locator('[data-ui="settings.video-effects"]')
        .getByRole('button', { name: label('videoEditor.effectsLibrary.importMany'), exact: true })
        .click();
      await (
        await chooser
      ).setFiles({
        name: 'metadata-probe.sniptale-animation.json',
        mimeType: 'application/json',
        buffer: Buffer.from(metadataAnimationSource()),
      });
      await expect(
        page.locator('[data-settings-collection-item]').filter({ hasText: 'Metadata probe' })
      ).toBeVisible();
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}`);
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.advancedEditing'), exact: true })
        .click();
      await addAnnotation(page, dialog, label, 'Metadata probe');
      await checkGalleryParameters(page, dialog, locale, info);
      expect(errors).toEqual([]);
    } finally {
      await new Promise<void>((resolve, reject) =>
        host.server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
}
