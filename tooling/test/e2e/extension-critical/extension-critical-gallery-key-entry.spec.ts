import { expect, test } from '@playwright/test';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import { seedReviewVideo } from '../support/quick-editor-media-fixture';
import { persistedReviewContent } from '../support/voiceover-speech-fixture';

const viewports = [
  ...PRIMARY_BROWSER_VIEWPORTS.map(({ size }) => size),
  { width: 1024, height: 560 },
];
for (const size of viewports) {
  const lane = size.width === 1920 ? 'cursorMotion' : 'keyboard';
  const locale = size.width === 1920 ? 'en' : 'ru';
  const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
  test(`assigns a Gallery key from ${lane} at ${size.width}×${size.height}`, async ({
    page,
  }, info) => {
    await page.setViewportSize(size);
    const host = await startHostServer();
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: { 'sniptale-locale-preference': locale },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
      const button = (key: Parameters<typeof translate>[0]) =>
        dialog.getByRole('button', { name: label(key), exact: true });
      await button('gallery.videoReview.advancedEditing').click();
      const track = dialog.locator(
        `[data-review-header-track="${lane}"] [data-review-track-select]`
      );
      await track.scrollIntoViewIfNeeded();
      await track.click();

      const plane = dialog.locator('[data-ui="gallery.videoReview.timePlane"]');
      const seek = async (time: number) => {
        const ruler = (await plane.locator('[data-ui="gallery.videoReview.ruler"]').boundingBox())!;
        const duration = Number(await plane.getAttribute('aria-valuemax'));
        await page.mouse.click(ruler.x + (ruler.width * time) / duration, ruler.y + 12);
      };
      await seek(2);

      const toolbar = dialog.locator('[data-ui="gallery.videoReview.toolbar"]');
      const add = toolbar.getByRole('button', {
        name: label('gallery.videoReview.addKeyPress'),
        exact: true,
      });
      await expect(add).toBeVisible();
      await expect(add).not.toHaveAttribute('aria-expanded', /.+/);
      const addBox = (await add.boundingBox())!;
      const toolbarBox = (await toolbar.boundingBox())!;
      expect(addBox.x).toBeGreaterThanOrEqual(toolbarBox.x);
      expect(addBox.x + addBox.width).toBeLessThanOrEqual(toolbarBox.x + toolbarBox.width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        size.width
      );
      const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
      const chord = inspector.locator('[data-ui="gallery.videoReview.keyboardChord"]');
      const keyField = chord.getByRole('combobox').first();
      const duplicate = button('gallery.videoReview.createCopy');
      const plate = dialog.locator(
        '[data-review-track="keyboard"] [data-review-action-key^="telemetry:action:authored-press:"]'
      );
      const keys = async () => {
        const content = await persistedReviewContent(page);
        return (
          content?.interactionTimeline?.presses.filter((press) => press.family === 'keyboard') ?? []
        );
      };
      const inspectPending = async () => {
        await add.click();
        await expect(chord.getByRole('combobox')).toHaveCount(1);
        await expect(keyField).toBeFocused();
        await expect(keyField).toHaveValue('');
        await expect(duplicate).toBeDisabled();
        await expect(button('gallery.videoReview.selectionInterval')).toBeDisabled();
        await expect(button('gallery.videoReview.quickPreviewSelection')).toBeDisabled();
        await expect(plate).toHaveCount(0);
        expect(await keys()).toEqual([]);
      };
      await inspectPending();
      await page.screenshot({ path: info.outputPath('key-unassigned.png'), fullPage: false });

      await keyField.press('Space');
      await expect(button('gallery.videoReview.play')).toBeVisible();
      await expect(plate).toHaveCount(0);
      await keyField.press('Escape');
      if (await chord.isVisible()) await keyField.press('Escape');
      await expect(chord).toBeHidden();
      await expect(plate).toHaveCount(0);
      expect(await keys()).toEqual([]);

      await track.click();
      await inspectPending();
      await keyField.fill('Q');
      if (size.width === 1920) {
        await page.getByRole('option', { name: 'Q', exact: true }).click();
      } else {
        await keyField.press('Enter');
        await expect(keyField).toBeFocused();
      }
      await expect(plate).toHaveCount(1);
      await expect(duplicate).toBeEnabled();
      await expect.poll(async () => (await keys()).map((press) => press.keys)).toEqual([['Q']]);
      await expect
        .poll(async () => {
          const [press] = await keys();
          const content = await persistedReviewContent(page);
          return content?.keyAnimations?.find((animation) => animation.id === press?.id)?.enabled;
        })
        .toBe(true);
      await page.screenshot({ path: info.outputPath('key-assigned.png'), fullPage: false });
      await seek(2.5);
      await expect(
        dialog.locator(
          '[data-ui="gallery.videoReview.manualPreview"] canvas[data-preview-front="true"]'
        )
      ).toBeVisible();
      await page.screenshot({ path: info.outputPath('key-preview.png'), fullPage: false });

      await button('gallery.videoReview.undo').click();
      await expect(plate).toHaveCount(0);
      await button('gallery.videoReview.redo').click();
      await expect(plate).toHaveCount(1);
      await expect.poll(async () => (await keys()).length).toBe(1);
      await page.reload();
      await expect(plate).toHaveCount(1);
      await expect.poll(async () => (await keys()).map((press) => press.keys)).toEqual([['Q']]);

      const otherLane = lane === 'keyboard' ? 'cursorMotion' : 'keyboard';
      const otherTrack = dialog.locator(
        `[data-review-header-track="${otherLane}"] [data-review-track-select]`
      );
      await otherTrack.scrollIntoViewIfNeeded();
      await otherTrack.click();
      await seek(3.5);
      await add.click();
      await expect(keyField).toBeFocused();
      await expect(keyField).toHaveValue('');
      await expect(plate).toHaveCount(1);
      await keyField.fill('K');
      await page.getByRole('option', { name: 'K', exact: true }).click();
      await expect(plate).toHaveCount(2);
      await expect
        .poll(async () => (await keys()).map((press) => press.keys))
        .toEqual([['Q'], ['K']]);

      if (size.width === 1920) {
        const batch = inspector.locator('[data-ui="gallery.videoReview.timelineBatchInspector"]');
        await plate.nth(0).click();
        await plate.nth(1).click({ modifiers: ['Control'] });
        await expect(batch).toBeVisible();
        await add.click();
        await expect(batch).toBeHidden();
        await expect(keyField).toBeFocused();
        const remove = dialog
          .locator(
            '[data-ui="gallery.videoReview.selectionActions"] [data-selection-slot="delete"]'
          )
          .getByRole('button', { name: label('common.actions.delete'), exact: true });
        await remove.focus();
        await page.keyboard.press('Enter');
        await expect(chord).toBeHidden();
        await expect(batch).toBeHidden();
        await expect(add).toBeFocused();

        await plate.last().click();
        await expect(chord).toBeVisible();
        const presentation = inspector.locator(
          '[data-ui="gallery.videoReview.inspectorPresentation"]'
        );
        await presentation.click();
        await expect(presentation).toHaveAttribute('aria-pressed', 'true');
        const displayDisclosure = inspector
          .locator('details[data-ui="gallery.videoReview.disclosure"][data-level="section"]')
          .filter({ has: page.locator('[data-section="display"]') });
        await displayDisclosure.locator('summary').click();
        await expect(displayDisclosure).not.toHaveAttribute('open', '');
        await expect(keyField).toBeHidden();
        await seek(5);
        await add.click();
        await expect(keyField).toBeVisible();
        await expect(keyField).toBeFocused();
        await page.screenshot({
          path: info.outputPath('key-unassigned-all-settings.png'),
          fullPage: false,
        });
        await keyField.fill('Z');
        await keyField.press('Enter');
        await expect(plate).toHaveCount(3);
        await expect(displayDisclosure).not.toHaveAttribute('open', '');
        await expect(keyField).toBeHidden();
        await expect(displayDisclosure.locator('summary')).toBeFocused();
      }
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}
