import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { translate } from '../support/catalog-fixture';
import type { AppLocale } from '../../../../apps/extension/src/platform/i18n';
import type { QuickEditBorder } from '../../../../apps/extension/src/features/video/project/scene/focus-appearance';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import {
  addReviewFocus,
  persistedFocus,
  seedReviewVideo,
} from '../support/quick-editor-media-fixture';
import { chooseInspectorValue } from '../support/inspector-utilities';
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

type Message = Parameters<typeof translate>[0];
type Phase = 'enter' | 'hold' | 'exit';
const phaseKeys = {
  enter: 'gallery.videoReview.zoomTransitionIn',
  hold: 'gallery.videoReview.borderHold',
  exit: 'gallery.videoReview.zoomTransitionOut',
} as const;

function phaseGroup(surface: Locator, locale: AppLocale, phase: Phase) {
  return surface.getByRole('group', { name: translate(phaseKeys[phase], locale), exact: true });
}

async function numberField(surface: Locator, locale: AppLocale, key: Message, value: number) {
  const input = surface.getByRole('textbox', { name: translate(key, locale), exact: true });
  await input.scrollIntoViewIfNeeded();
  await input.fill(String(value));
  await input.press('Enter');
}

async function chooseOrigin(
  surface: Locator,
  locale: AppLocale,
  origin: NonNullable<QuickEditBorder['origin']>
) {
  const group = surface.getByRole('group', {
    name: translate('gallery.videoReview.borderOrigin', locale),
    exact: true,
  });
  const choice = group.getByRole('button', {
    name: translate(`gallery.videoReview.borderOrigin_${origin}`, locale),
    exact: true,
  });
  await choice.scrollIntoViewIfNeeded();
  await choice.click();
  await expect(choice).toHaveAttribute('aria-pressed', 'true');
  await expect(surface.page().getByRole('option')).toHaveCount(0);
}

async function seekGallery(page: Page, time: number) {
  const plane = page.locator('[data-ui="gallery.videoReview.timePlane"]');
  const ruler = plane.locator('[data-ui="gallery.videoReview.ruler"]');
  await ruler.scrollIntoViewIfNeeded();
  const box = (await ruler.boundingBox())!;
  const duration = Number(await plane.getAttribute('aria-valuemax'));
  await page.mouse.click(box.x + (box.width * time) / duration, box.y + 12);
  const video = page.locator('[data-ui="gallery.videoReview.stage"] video').first();
  await expect
    .poll(() =>
      video.evaluate(
        (node: HTMLVideoElement, target) =>
          node.readyState >= 2 && !node.seeking && Math.abs(node.currentTime - target) < 0.05,
        time
      )
    )
    .toBe(true);
}

/** Independent square-corner landmarks distinguish two growing branches from one CW stroke. */
function landmarks(width: number, height: number, border: QuickEditBorder) {
  const inset = border.width / 2;
  const left = border.area.x * width + inset;
  const right = (border.area.x + border.area.width) * width - inset;
  const top = border.area.y * height + inset;
  const bottom = (border.area.y + border.area.height) * height - inset;
  return [
    { x: (left + right) / 2, y: top },
    { x: left, y: (top + bottom) / 2 },
    { x: right, y: bottom },
  ];
}

async function galleryStroke(canvas: Locator, border: QuickEditBorder) {
  const dimensions = await canvas.evaluate((node: HTMLCanvasElement) => ({
    width: node.width,
    height: node.height,
  }));
  return canvas.evaluate(
    (node: HTMLCanvasElement, points) => {
      const context = node.getContext('2d')!;
      return points.map(({ x, y }) => {
        const pixels = context.getImageData(Math.round(x) - 1, Math.round(y) - 1, 3, 3).data;
        let alpha = 0;
        for (let i = 3; i < pixels.length; i += 4) alpha = Math.max(alpha, pixels[i]!);
        return alpha > 200;
      });
    },
    landmarks(dimensions.width, dimensions.height, border)
  );
}

async function galleryWidths(
  page: Page,
  dialog: Locator,
  inspector: Locator,
  locale: AppLocale,
  info: TestInfo
) {
  const size = page.viewportSize()!;
  const origin = inspector.getByRole('group', {
    name: translate('gallery.videoReview.borderOrigin', locale),
    exact: true,
  });
  if (size.width === 1280) {
    await page.setViewportSize({ width: 1100, height: size.height });
    await origin.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true
    );
    await inspectorTop(page);
    await page.screenshot({ path: info.outputPath('gallery-border-narrow.png'), fullPage: false });
    await page.setViewportSize(size);
    return;
  }
  const scroll = dialog.locator('.review-inspector-scroll');
  const width = () =>
    scroll.evaluate((node) => {
      const style = getComputedStyle(node);
      return node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    });
  const original = await width();
  const handle = dialog.locator('[data-ui="gallery.videoReview.resizeInspector"]');
  for (const target of [523, 524, 525, original]) {
    const current = await width(),
      box = (await handle.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + current - target, box.y + box.height / 2);
    await page.mouse.up();
    await expect.poll(width).toBe(target);
    await origin.scrollIntoViewIfNeeded();
    await expect(origin).toBeVisible();
    const sections = inspector.locator('[data-ui="gallery.videoReview.inspectorSections"]').first();
    const framing = await sections.locator('[data-section="framing"]').first().boundingBox();
    const animation = await sections.locator('[data-section="animation"]').first().boundingBox();
    expect(framing).not.toBeNull();
    expect(animation).not.toBeNull();
    if (target >= 524) {
      expect(
        Math.abs(animation!.x - framing!.x - framing!.width - 12),
        'parameter groups must occupy adjacent columns with the existing 12px gap'
      ).toBeLessThanOrEqual(0.5);
      expect(Math.abs(animation!.y - framing!.y)).toBeLessThanOrEqual(0.5);
    } else {
      expect(Math.abs(animation!.x - framing!.x)).toBeLessThanOrEqual(0.5);
    }
    if (target !== original) {
      await inspectorTop(page);
      await page.screenshot({
        path: info.outputPath(`gallery-border-width-${target}.png`),
        fullPage: false,
      });
    }
  }
}

for (const { size } of PRIMARY_BROWSER_VIEWPORTS) {
  const locale: AppLocale = size.width === 1280 ? 'en' : 'ru';
  test(`Border origins and two sides ${size.width}x${size.height} ${locale}`, async ({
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
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 4 });
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const dialog = page.locator('dialog');
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.advancedEditing'), exact: true })
        .click();
      await dialog.locator('[data-review-header-track="zoom"] [data-review-track-select]').click();
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.focusRangeTool'), exact: true })
        .click();
      const toolbar = dialog.locator('[data-ui="gallery.videoReview.editingTools"]');
      await toolbar
        .getByRole('button', { name: label('gallery.videoReview.focusType'), exact: true })
        .click();
      await page
        .getByRole('option', { name: label('gallery.videoReview.focusBorder'), exact: true })
        .click();
      await seekGallery(page, 0.5);
      await addReviewFocus(page);
      const blocks = dialog.locator('[data-ui="gallery.videoReview.zoomLane"] [role="button"]');
      await expect(blocks).toHaveCount(1);
      const inspector = dialog.locator('[data-ui="gallery.videoReview.zoomInspector"]');
      const all = dialog.getByRole('button', {
        name: label('scenario.editor.inspectorShowAll'),
        exact: true,
      });
      if (await all.isVisible()) await all.click();
      const enter = phaseGroup(inspector, locale, 'enter');
      const exit = phaseGroup(inspector, locale, 'exit');
      const hold = phaseGroup(inspector, locale, 'hold');
      await chooseInspectorValue(
        page,
        enter,
        label('gallery.videoReview.focusReveal'),
        label('gallery.videoReview.borderBothSides')
      );
      await numberField(enter, locale, 'gallery.videoReview.zoomTransitionDuration', 0.8);
      await chooseInspectorValue(
        page,
        exit,
        label('gallery.videoReview.focusReveal'),
        label('gallery.videoReview.borderBothSides')
      );
      await numberField(exit, locale, 'gallery.videoReview.zoomTransitionDuration', 0.8);
      await numberField(inspector, locale, 'gallery.videoReview.borderWidth', 6);
      await numberField(inspector, locale, 'gallery.videoReview.focusRoundness', 0);
      const color = inspector.getByRole('button', {
        name: label('gallery.videoReview.borderColor'),
        exact: true,
      });
      await color.click();
      const colorInput = inspector.getByRole('textbox', {
        name: label('gallery.videoReview.borderColor'),
        exact: true,
      });
      await colorInput.fill('#ffffffff');
      await colorInput.press('Enter');
      await expect
        .poll(() => persistedFocus(page))
        .toMatchObject({
          border: { reveal: 'draw-both', exitReveal: 'erase-both', width: 6, roundness: 0 },
        });
      await chooseOrigin(inspector, locale, 'top-left');
      await expect
        .poll(() => persistedFocus(page))
        .toMatchObject({
          border: {
            origin: 'top-left',
            reveal: 'draw-both',
            exitReveal: 'erase-both',
            roundness: 0,
            width: 6,
          },
        });
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.undo'), exact: true })
        .click();
      await blocks.first().click();
      await expect(
        inspector
          .getByRole('group', { name: label('gallery.videoReview.borderOrigin'), exact: true })
          .getByRole('button', {
            name: label('gallery.videoReview.borderOrigin_top-center'),
            exact: true,
          })
      ).toHaveAttribute('aria-pressed', 'true');
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.redo'), exact: true })
        .click();
      await blocks.first().click();
      await expect
        .poll(() => persistedFocus(page))
        .toMatchObject({ border: { origin: 'top-left' } });
      await chooseInspectorValue(
        page,
        hold,
        label('gallery.videoReview.focusReveal'),
        label('gallery.videoReview.borderRipple')
      );
      await expect
        .poll(() => persistedFocus(page))
        .toMatchObject({ border: { origin: 'top-left', motion: 'ripple', loop: true } });
      const authored = (await persistedFocus(page))!;
      const border = authored.border!;
      const start = authored.sourceAnchor?.start ?? authored.start;
      const end = authored.sourceAnchor?.end ?? authored.end;
      const times = {
        enter: start + authored.enter.duration / 2,
        hold: start + authored.enter.duration,
        exit: end - authored.exit.duration / 2,
      };
      const overlay = dialog.locator(
        '[data-ui="gallery.videoReview.stage"] [data-ui="gallery.videoReview.border"]'
      );
      for (const [phase, expected] of [
        ['enter', [true, true, false]],
        ['hold', [true, true, true]],
        ['exit', [false, false, true]],
      ] as const) {
        await seekGallery(page, times[phase]);
        await expect.poll(() => galleryStroke(overlay, border)).toEqual(expected);
        await inspectorTop(page);
        await page.screenshot({
          path: info.outputPath(`gallery-border-${phase}.png`),
          fullPage: false,
        });
      }
      await galleryWidths(page, dialog, inspector, locale, info);
      await page.reload();
      await expect(dialog).toBeVisible();
      await blocks.first().click();
      await expect
        .poll(() => persistedFocus(page))
        .toMatchObject({
          border: {
            origin: 'top-left',
            reveal: 'draw-both',
            exitReveal: 'erase-both',
            motion: 'ripple',
          },
        });
    } finally {
      await new Promise<void>((resolve, reject) =>
        host.server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
}
