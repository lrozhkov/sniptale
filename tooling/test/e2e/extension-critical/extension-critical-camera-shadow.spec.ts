import { numericControl, openNumericControl } from '../support/inspector-numeric';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { translate } from '../support/catalog-fixture';
import type { AppLocale } from '../../../../apps/extension/src/platform/i18n';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import {
  readFixtureReviewWorkspace,
  seedReviewWebcamBundle,
} from '../support/quick-editor-media-fixture';
import { startHostServer } from '../support/host-server';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';

/** Reset the actual Gallery inspector scroll owner before each capture. */
async function inspectorTop(page: Page) {
  const owners = page.locator('.review-inspector-scroll:visible');
  await expect.poll(() => owners.count()).toBeGreaterThan(0);
  await owners.evaluateAll((nodes) => {
    for (const node of nodes) node.scrollTop = 0;
  });
  await expect
    .poll(() => owners.evaluateAll((nodes) => nodes.every((node) => node.scrollTop === 0)))
    .toBe(true);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
  });
}

async function captureGalleryAll(page: Page, screenshot: string) {
  const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
  const scroll = dialog.locator('.review-inspector-scroll:visible');
  const handle = dialog.locator('[data-ui="gallery.videoReview.resizeInspector"]');
  const width = () =>
    scroll.evaluate((node) => {
      const style = getComputedStyle(node);
      return node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    });
  const original = await width();
  const resize = async (target: number) => {
    const current = await width();
    const box = (await handle.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + 12);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + current - target, box.y + 12);
    await page.mouse.up();
    await expect.poll(width).toBe(target);
  };
  try {
    const sections = scroll.locator(
      '[data-ui="gallery.videoReview.webcamInspector"] [data-ui="gallery.videoReview.inspectorSections"]'
    );
    await expect(sections).toHaveAttribute('data-presentation', 'all');
    for (const width of [523, 524, 525, 600]) {
      await resize(width);
      const placement = (await sections.locator('[data-section="webcam-layout"]').boundingBox())!;
      const appearance = (await sections
        .locator('[data-section="webcam-appearance"]')
        .boundingBox())!;
      if (width < 524) {
        expect(appearance.y).toBeGreaterThan(placement.y);
        expect(Math.abs(appearance.x - placement.x)).toBeLessThanOrEqual(0.5);
      } else {
        await expect
          .poll(() =>
            sections.evaluate(
              (node) => getComputedStyle(node).gridTemplateColumns.split(' ').length
            )
          )
          .toBe(2);
        expect(
          appearance.x - placement.x,
          'camera appearance must use the second column'
        ).toBeGreaterThan(200);
        expect(Math.abs(appearance.y - placement.y)).toBeLessThanOrEqual(0.5);
      }
    }
    await inspectorTop(page);
    await page.screenshot({ path: screenshot, fullPage: false });
  } finally {
    await resize(original);
  }
}

type Message = Parameters<typeof translate>[0];
type Direction = 'classic' | 'angle' | 'center' | 'nearest-edge';

async function openCamera(dialog: Locator, locale: AppLocale) {
  await dialog.locator('[data-review-header-track="webcam"] [data-review-track-select]').click();
  const workspace = dialog.locator('[data-ui="gallery.videoReview.trackWorkspace"]');
  await workspace
    .getByRole('tab', { name: translate('gallery.videoReview.trackTab', locale), exact: true })
    .click();
  await workspace.locator('[data-track="webcam"] [data-track-item="source"] button').click();
  const inspector = dialog.locator(
    '.review-inspector-scroll:visible [data-ui="gallery.videoReview.webcamInspector"]'
  );
  await expect(inspector).toBeVisible();
  const presentation = dialog.locator('[data-ui="gallery.videoReview.inspectorPresentation"]');
  await expect(presentation).toBeVisible();
  if ((await presentation.getAttribute('aria-pressed')) === 'false') await presentation.click();
  await expect(presentation).toHaveAttribute('aria-pressed', 'true');
  return inspector;
}

async function savedCamera(page: Page) {
  const workspace = await readFixtureReviewWorkspace(page);
  const operation = workspace?.history
    .slice(0, workspace.cursor)
    .findLast((item) => item.target === 'advancedContent');
  return operation?.target === 'advancedContent'
    ? operation.after.webcam
    : workspace?.baseline?.advancedContent.webcam;
}

async function chooseDirection(surface: Locator, locale: AppLocale, mode: Direction) {
  const group = surface.getByRole('group', {
    name: translate('gallery.videoReview.webcamShadowDirection', locale),
    exact: true,
  });
  const choice = group.getByRole('button', {
    name: translate(`gallery.videoReview.webcamShadowDirection_${mode}`, locale),
    exact: true,
  });
  await choice.scrollIntoViewIfNeeded();
  await choice.click();
  await expect(choice).toHaveAttribute('aria-pressed', 'true');
  await expect(surface.page().getByRole('option')).toHaveCount(0);
}

async function setNumber(surface: Locator, locale: AppLocale, key: Message, value: number) {
  const input = numericControl(surface, translate(key, locale));
  await input.scrollIntoViewIfNeeded();
  await (await openNumericControl(surface, translate(key, locale))).fill(String(value));
  await input.press('Enter');
}

for (const { size } of PRIMARY_BROWSER_VIEWPORTS) {
  const locale: AppLocale = size.width === 1280 ? 'en' : 'ru';
  test(`Gallery shadow history and reload ${size.width}x${size.height} ${locale}`, async ({
    page,
  }, info) => {
    test.setTimeout(180000);
    page.setDefaultTimeout(15000);
    await page.setViewportSize(size);
    const host = await startHostServer();
    const label = (key: Message) => translate(key, locale);
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: { 'sniptale-locale-preference': locale },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewWebcamBundle(page, 'review-vp8-opus.webm');
      await page.reload();
      await page.getByRole('button', { name: /: Screen$/ }).click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.advancedEditing'), exact: true })
        .click();
      await expect(dialog.locator('[data-ui="gallery.videoReview.webcamTrack"]')).toBeVisible();
      const inspector = await openCamera(dialog, locale);
      const angle = numericControl(inspector, label('gallery.videoReview.webcamShadowAngle'));
      await setNumber(inspector, locale, 'gallery.videoReview.webcamShadow', 100);
      await chooseDirection(inspector, locale, 'angle');
      await setNumber(inspector, locale, 'gallery.videoReview.webcamShadowAngle', 225);
      await expect
        .poll(() => savedCamera(page))
        .toMatchObject({ shadowDirection: { mode: 'angle', angle: 225 } });
      await chooseDirection(inspector, locale, 'center');
      await expect
        .poll(() => savedCamera(page))
        .toMatchObject({ shadowDirection: { mode: 'center', angle: 225 } });
      await chooseDirection(inspector, locale, 'nearest-edge');
      await expect
        .poll(() => savedCamera(page))
        .toMatchObject({ shadowDirection: { mode: 'nearest-edge', angle: 225 } });
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.undo'), exact: true })
        .click();
      await openCamera(dialog, locale);
      await expect
        .poll(() => savedCamera(page))
        .toMatchObject({ shadowDirection: { mode: 'center', angle: 225 } });
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.redo'), exact: true })
        .click();
      await openCamera(dialog, locale);
      await expect
        .poll(() => savedCamera(page))
        .toMatchObject({ shadowDirection: { mode: 'nearest-edge', angle: 225 } });
      await chooseDirection(inspector, locale, 'classic');
      await chooseDirection(inspector, locale, 'angle');
      await expect(angle).toHaveValue('225');
      await expect
        .poll(() => savedCamera(page))
        .toMatchObject({ shadowDirection: { mode: 'angle', angle: 225 } });
      await dialog
        .locator('video')
        .first()
        .evaluate((video) => {
          video.currentTime = 1;
        });
      await expect
        .poll(() =>
          dialog
            .locator('video')
            .first()
            .evaluate(
              (video) =>
                video.readyState >= 2 && !video.seeking && Math.abs(video.currentTime - 1) < 0.02
            )
        )
        .toBe(true);
      const camera = await savedCamera(page);
      if (!camera) throw new Error('Missing saved camera placement');
      await expect(
        dialog.getByRole('group', {
          name: label('gallery.videoReview.webcamSettings'),
          exact: true,
        })
      ).toBeVisible();
      const cameraCanvas = dialog.locator(
        '[data-ui="gallery.videoReview.manualPreview"] canvas[data-preview-front="true"], ' +
          '[data-ui="gallery.videoReview.webcamOverlay"] canvas'
      );
      await expect
        .poll(() =>
          cameraCanvas.evaluate((node: HTMLCanvasElement, placement) => {
            const copy = document.createElement('canvas');
            copy.width = Math.floor(node.width * placement.width);
            copy.height = Math.floor(node.height * placement.height);
            if (!copy.width || !copy.height) return 0;
            const context = copy.getContext('2d')!;
            context.drawImage(node, -node.width * placement.x, -node.height * placement.y);
            const pixels = context.getImageData(0, 0, copy.width, copy.height).data;
            let painted = 0;
            for (let i = 0; i < pixels.length; i += 4)
              if (pixels[i + 3]! > 0 && Math.max(pixels[i]!, pixels[i + 1]!, pixels[i + 2]!) > 30)
                painted++;
            return painted;
          }, camera.placement)
        )
        .toBeGreaterThan(100);
      if (size.width === 1280) {
        await page.setViewportSize({ width: 1100, height: size.height });
        await angle.scrollIntoViewIfNeeded();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true
        );
        await inspectorTop(page);
        await page.screenshot({
          path: info.outputPath('gallery-narrow-shadow.png'),
          fullPage: false,
        });
        await page.setViewportSize(size);
      } else {
        await captureGalleryAll(page, info.outputPath('gallery-camera-all-wide-top.png'));
        await dialog.locator('[data-ui="gallery.videoReview.inspectorPresentation"]').click();
        await inspector
          .getByRole('tab', {
            name: label('videoEditor.effectsLibrary.objectAppearance'),
            exact: true,
          })
          .click();
        const columns = inspector.locator(
          '[data-section="webcam-appearance"] .review-inspector-columns'
        );
        const originalWidth = Math.round((await columns.boundingBox())!.width);
        const handle = dialog.getByRole('separator', {
          name: label('videoEditor.sidebar.resizeInspector'),
          exact: true,
        });
        // Two 316px groups fit once the shadow color and alpha controls have room for a 12px gap.
        for (const width of [523, 524, 525, 643, 644, 645, originalWidth]) {
          const currentWidth = (await columns.boundingBox())!.width;
          const box = (await handle.boundingBox())!;
          await page.mouse.move(box.x + box.width / 2, box.y + 10);
          await page.mouse.down();
          await page.mouse.move(box.x + box.width / 2 + currentWidth - width, box.y + 10);
          await page.mouse.up();
          await expect
            .poll(async () => Math.round((await columns.boundingBox())!.width))
            .toBe(width);
          await expect
            .poll(() =>
              columns.evaluate(
                (node) => getComputedStyle(node).gridTemplateColumns.split(' ').length
              )
            )
            .toBe(width < 644 ? 1 : 2);
          await angle.scrollIntoViewIfNeeded();
          if (width !== originalWidth) {
            await inspectorTop(page);
            await page.screenshot({
              path: info.outputPath(`gallery-shadow-breakpoint-${width}.png`),
              fullPage: false,
            });
          }
        }
      }
      await inspectorTop(page);
      await page.screenshot({ path: info.outputPath('gallery-shadow-angle.png'), fullPage: false });
      await page.reload();
      await expect(dialog).toBeVisible();
      await openCamera(dialog, locale);
      await expect(angle).toHaveValue('225');
    } finally {
      await new Promise<void>((resolve, reject) => {
        host.server.close((error) => (error ? reject(error) : resolve()));
        host.server.closeAllConnections();
      });
    }
  });
}
