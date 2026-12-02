import { expect, test } from '@playwright/test';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import { readNativeReviewWorkspace } from '../support/native-review-workspace';
import { seedReviewWebcamBundle } from '../support/quick-editor-media-fixture';

for (const { name, size } of PRIMARY_BROWSER_VIEWPORTS) {
  test(`Gallery Freeze keeps independent lane settings through undo and reload (${name})`, async ({
    page,
  }, info) => {
    const locale = size.width === 1280 ? 'ru' : 'en';
    const theme = size.width === 1280 ? 'light' : 'dark';
    const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
    await page.setViewportSize(size);
    const host = await startHostServer();
    const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
    const button = (key: Parameters<typeof translate>[0]) =>
      dialog.getByRole('button', { name: label(key), exact: true });
    const camera = dialog.getByRole('switch', {
      name: label('gallery.videoReview.freezeShiftCamera'),
    });
    const audio = dialog.getByRole('switch', {
      name: label('gallery.videoReview.freezeShiftAudio'),
    });
    const labelFit = () =>
      dialog
        .getByTitle(label('gallery.videoReview.freezeShiftCamera'), { exact: true })
        .or(dialog.getByTitle(label('gallery.videoReview.freezeShiftAudio'), { exact: true }))
        .evaluateAll((nodes) =>
          nodes.map((node) => {
            const text = document.createRange();
            text.selectNodeContents(node);
            return text.getBoundingClientRect().right - node.getBoundingClientRect().right <= 1;
          })
        );
    const freeze = dialog
      .locator('[data-ui="gallery.videoReview.freezeBlock"]')
      .getByRole('button')
      .first();
    const editorState = async () => {
      const id = new URL(page.url()).searchParams.get('mediaId');
      if (!id || id === 'recording:beta-v1-recording') return undefined;
      const workspace = await readNativeReviewWorkspace(page, id);
      return workspace && workspace.cursor > 0
        ? workspace.history[workspace.cursor - 1]
        : undefined;
    };
    try {
      await page.addInitScript(() => {
        const Worklet = window.AudioWorkletNode;
        window.AudioWorkletNode = class extends Worklet {
          constructor(context: BaseAudioContext, name: string, options?: AudioWorkletNodeOptions) {
            super(context, name, options);
            if (name === 'sniptale-audio-processing-v1')
              document.documentElement.dataset['freezeAudioWorklet'] = 'true';
          }
        };
      });
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: {
          'sniptale-locale-preference': locale,
          'sniptale-theme-preference': theme,
        },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewWebcamBundle(page);
      await page.reload();
      await page.getByRole('button', { name: /: Screen$/ }).click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await button('gallery.videoReview.advancedEditing').click();
      await button('gallery.videoReview.sourceVideo').click();
      const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
      const width = (await ruler.boundingBox())!.width;
      await ruler.click({ position: { x: width / 3, y: 8 } });
      await button('gallery.videoReview.freezeFrame').click();
      await freeze.click();
      await expect(camera).toHaveAttribute('aria-checked', 'true');
      await expect(audio).toHaveAttribute('aria-checked', 'true');

      await camera.click();
      await expect(camera).toHaveAttribute('aria-checked', 'false');
      await expect(audio).toHaveAttribute('aria-checked', 'true');
      await audio.press('Space');
      await expect(audio).toHaveAttribute('aria-checked', 'false');
      await expect.poll(editorState).toMatchObject({
        target: 'edit',
        after: { kind: 'freeze', shiftCamera: false, shiftAudio: false },
      });
      await button('gallery.videoReview.undo').click();
      if (!(await audio.isVisible())) await freeze.click();
      await expect(camera).toHaveAttribute('aria-checked', 'false');
      await expect(audio).toHaveAttribute('aria-checked', 'true');
      await button('gallery.videoReview.redo').click();
      if (!(await audio.isVisible())) await freeze.click();
      await expect(audio).toHaveAttribute('aria-checked', 'false');
      await expect.poll(editorState).toMatchObject({
        target: 'edit',
        after: { shiftAudio: false },
      });

      await page.reload();
      await freeze.click();
      await expect(camera).toHaveAttribute('aria-checked', 'false');
      await expect(audio).toHaveAttribute('aria-checked', 'false');
      await camera.click();
      await expect(camera).toHaveAttribute('aria-checked', 'true');
      await expect(audio).toHaveAttribute('aria-checked', 'false');
      if (size.width === 1280) {
        await page.setViewportSize({ width: 1279, height: size.height });
        await expect(audio).toBeInViewport();
        await expect.poll(labelFit).toEqual([true, true]);
        const scroll = dialog.locator('.review-inspector-scroll:visible');
        await expect
          .poll(() => scroll.evaluate((node) => node.scrollWidth - node.clientWidth))
          .toBeLessThanOrEqual(1);
        await page.setViewportSize(size);
      }
      await audio.scrollIntoViewIfNeeded();
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await expect.poll(labelFit).toEqual([true, true]);
      await page.screenshot({ path: info.outputPath('freeze-lane-settings.png'), fullPage: false });

      await audio.click();
      await expect(audio).toHaveAttribute('aria-checked', 'true');
      await audio.click();
      await expect(audio).toHaveAttribute('aria-checked', 'false');
      await expect.poll(editorState).toMatchObject({ after: { shiftAudio: false } });
      const frozenRange = await dialog
        .locator('[data-ui="gallery.videoReview.freezeBlock"]')
        .boundingBox();
      const rulerBounds = await ruler.boundingBox();
      if (!frozenRange || !rulerBounds) throw new Error('Missing stop-frame ruler geometry');
      await ruler.click({
        position: { x: frozenRange.x - rulerBounds.x + frozenRange.width * 0.15, y: 8 },
      });
      const playhead = dialog.locator('[data-ui="gallery.videoReview.rulerPlayhead"]');
      const readPlayhead = () => playhead.evaluate((node) => node.getBoundingClientRect().x);
      const startingPosition = await readPlayhead();
      const toggle = dialog.locator('[data-ui="gallery.videoReview.toolbar"] [data-play-toggle]');
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-label', label('gallery.videoReview.pause'));
      await expect(page.locator('html')).toHaveAttribute('data-freeze-audio-worklet', 'true');
      await expect.poll(readPlayhead).toBeGreaterThan(startingPosition + 2);
      await button('gallery.videoReview.undo').click();
      await expect(toggle).toHaveAttribute('aria-label', label('gallery.videoReview.play'));
      if (!(await audio.isVisible())) await freeze.click();
      await expect(audio).toHaveAttribute('aria-checked', 'true');
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-label', label('gallery.videoReview.pause'));
      await button('gallery.videoReview.redo').click();
      await expect(toggle).toHaveAttribute('aria-label', label('gallery.videoReview.play'));
      if (!(await audio.isVisible())) await freeze.click();
      await expect(audio).toHaveAttribute('aria-checked', 'false');
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}
