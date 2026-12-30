import { expect, test } from '@playwright/test';
import { openReviewExport } from '../support/inspector-utilities';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import { seedReviewVideo } from '../support/quick-editor-media-fixture';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';

for (const variant of [
  { locale: 'en', theme: 'light', viewport: { width: 1280, height: 560 } },
  { locale: 'ru', theme: 'dark', viewport: { width: 1920, height: 900 } },
  { locale: 'en', theme: 'light', viewport: { width: 1200, height: 560 } },
] as const) {
  test(
    [
      'export feedback locks editing and playback and releases after ',
      'completion/cancel/error (',
      String(variant.locale),
      String(variant.viewport.width),
      ')',
    ].join(''),
    async ({ page }, info) => {
      if ('viewport' in variant) await page.setViewportSize(variant.viewport);
      const host = await startHostServer();
      const label = (key: Parameters<typeof translate>[0]) => translate(key, variant.locale);
      const dialog = page.locator('dialog');
      const button = (key: Parameters<typeof translate>[0]) =>
        dialog.getByRole('button', { name: label(key), exact: true });
      try {
        await applyHarnessBootstrap(page, {
          preserveMediaLibrary: true,
          storage: {
            'sniptale-locale-preference': variant.locale,
            'sniptale-theme-preference': variant.theme,
          },
        });
        await page.addInitScript(() =>
          Object.defineProperty(navigator, 'gpu', { configurable: true, value: undefined })
        );
        await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${variant.theme}`);
        await page.locator('[data-ui="gallery.page.root"]').waitFor();
        await seedReviewVideo(page, 'review-cut-vfr.webm', { width: 160, height: 90, duration: 6 });
        await page.reload();
        await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
        await page.locator('[data-ui="gallery.videoReview.enter"]').click();
        await button('gallery.videoReview.advancedEditing').click();
        await dialog
          .locator('[data-review-header-track="composition"] [data-review-track-select]')
          .click();
        const style = dialog.locator('[data-ui="gallery.videoReview.sequencePositionInspector"]');
        await style.locator('[role="tab"][aria-controls$="-sequence-background"]').click();
        const solid = style.getByRole('button', {
          name: label('gallery.videoReview.backgroundSolid'),
          exact: true,
        });
        if (await solid.count()) await solid.click();
        else {
          await style
            .getByRole('button', { name: label('gallery.videoReview.background'), exact: true })
            .and(style.locator('[aria-haspopup="listbox"]'))
            .click();
          await page
            .getByRole('option', {
              name: label('gallery.videoReview.backgroundSolid'),
              exact: true,
            })
            .click();
        }
        const back = dialog.locator('[data-ui="gallery.videoReview.inspectorBack"]');
        const more = dialog.locator('[data-ui="gallery.videoReview.moreActions"]');
        const basicMode = page.getByRole('menuitem', {
          name: label('gallery.videoReview.returnBasicMode'),
          exact: true,
        });
        await openReviewExport(page);
        await dialog.locator('[data-ui="gallery.videoReview.profileDetails"] summary').click();
        const detailField = dialog.locator('[data-ui="video.exportDetailEnhancement"]');
        const detailChoice = detailField.getByRole('button', {
          name: label('videoEditor.exportDialog.detailEnhancementLabel'),
          exact: true,
        });
        await detailChoice.scrollIntoViewIfNeeded();
        const title = await detailField.getAttribute('title');
        expect(title).toContain(label('videoEditor.exportDialog.detailEnhancementHint'));
        expect(title).toContain(
          label('videoEditor.exportDialog.detailEnhancementWebGpuUnavailable')
        );
        await detailChoice.focus();
        await page.keyboard.press('Enter');
        await expect(
          page.getByRole('option', {
            name: label('videoEditor.exportDialog.detailEnhancementClark'),
            exact: true,
          })
        ).toBeDisabled();
        await page
          .getByRole('option', {
            name: label('videoEditor.exportDialog.detailEnhancementBicubic'),
            exact: true,
          })
          .click();
        await expect(detailChoice).toContainText(
          label('videoEditor.exportDialog.detailEnhancementBicubic')
        );
        await expect(page.getByRole('listbox')).toHaveCount(0);
        await detailChoice.focus();
        await detailChoice.press('Enter');
        await page
          .getByRole('option', {
            name: label('videoEditor.exportDialog.detailEnhancementOff'),
            exact: true,
          })
          .click();
        await back.click();

        // Hold the real encoder flush so every busy state can be inspected deterministically.
        await page.evaluate(() => {
          const flush = VideoEncoder.prototype.flush;
          VideoEncoder.prototype.flush = async function () {
            await flush.call(this);
            document.body.dataset.exportHeld = 'true';
            await new Promise<void>((resolve, reject) => {
              window.addEventListener(
                'release-review-export',
                () => {
                  document.body.dataset.exportHeld = 'false';
                  if (document.body.dataset.exportFailure === 'true')
                    reject(new Error('Test encoder flush failure'));
                  else resolve();
                },
                { once: true }
              );
            });
          };
        });
        // The editor can present decoded frames while its source video stays paused.
        const toggle = dialog.locator('[data-play-toggle]');
        const head = dialog.locator('[data-ui="gallery.videoReview.rulerPlayhead"]');
        const position = () => head.evaluate((node) => node.getBoundingClientRect().x);
        const video = dialog.locator('video').first();
        const expectStopped = async () => {
          await expect(toggle).toHaveAttribute('data-playing', 'false');
          await expect
            .poll(() => video.evaluate((node) => node instanceof HTMLVideoElement && node.paused))
            .toBe(true);
        };
        for (const outcome of ['complete', 'cancel', 'error'] as const) {
          if (outcome === 'cancel') {
            await back.click();
            await expect(dialog.getByRole('progressbar')).toHaveCount(0);
            const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
            const box = (await ruler.boundingBox())!;
            await page.mouse.move(box.x + box.width * 0.2, box.y + 12);
            await page.mouse.down();
            await page.mouse.move(box.x + box.width * 0.7, box.y + 12, { steps: 8 });
            await page.mouse.up();
          }
          await openReviewExport(page);
          await button('gallery.videoReview.play').click();
          await expect(toggle).toHaveAttribute('data-playing', 'true');
          const playingX = await position();
          await expect.poll(position).toBeGreaterThan(playingX);
          const start =
            outcome === 'cancel'
              ? button('gallery.videoReview.exportSelection')
              : button('gallery.videoReview.exportVideo');
          await expect(start).toBeEnabled();
          await start.click();
          await expect(
            dialog.locator('[data-ui="gallery.videoReview.exportSection"]')
          ).toBeVisible();
          await expect(dialog.getByRole('progressbar')).toBeVisible();
          await expect(button('gallery.videoReview.play')).toBeDisabled();
          // This project is editing the composition track. Its keyframe command owns the edit lock.
          await expect(button('gallery.videoReview.sequenceAddPoint')).toBeDisabled();
          await more.press('ArrowDown');
          await expect(basicMode).toBeDisabled();
          await page.keyboard.press('Escape');
          await expect(basicMode).toBeHidden();
          // The menu trigger owns Space locally. Send the playback shortcut to the timeline.
          await dialog.locator('[data-ui="gallery.videoReview.timePlane"]').focus();
          await expectStopped();
          const stoppedX = await position();
          await page.keyboard.press('Space');
          await expect(page.locator('body')).toHaveAttribute('data-export-held', 'true');
          await page.evaluate(
            () =>
              new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
              )
          );
          await expectStopped();
          expect(await position()).toBe(stoppedX);
          await dialog.locator('.review-inspector-scroll').evaluate((node) => {
            node.scrollTop = node.scrollHeight;
          });
          await expect(dialog.getByRole('progressbar')).toBeInViewport();
          await expect(button('gallery.videoReview.cancelExport')).toBeInViewport();
          if (outcome === 'complete')
            await page.screenshot({
              path: info.outputPath('export-progress.png'),
              fullPage: false,
            });
          if (outcome === 'cancel') await button('gallery.videoReview.cancelExport').click();
          await page.evaluate((outcome) => {
            document.body.dataset.exportFailure = String(outcome === 'error');
            window.dispatchEvent(new Event('release-review-export'));
          }, outcome);
          if (outcome === 'complete') {
            await expect(dialog.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
            await expect(
              dialog
                .getByRole('status')
                .filter({ hasText: label('gallery.videoReview.exportAdded') })
            ).toBeVisible();
            await expect(button('gallery.videoReview.openExportInLibrary')).toBeInViewport();
            await expect(dialog.locator('[data-ui="video.exportTimeEstimate"]')).toHaveCount(0);
            await expect(button('gallery.videoReview.cancelExport')).toHaveCount(0);
            await page.screenshot({
              path: info.outputPath('export-completed.png'),
              fullPage: false,
            });
          } else await expect(dialog.getByRole('progressbar')).toHaveCount(0);
          await expect(button('gallery.videoReview.play')).toBeEnabled();
          await expect(button('gallery.videoReview.sequenceAddPoint')).toBeEnabled();
          await expect(button('gallery.videoReview.exportVideo')).toBeEnabled();
          await more.press('ArrowDown');
          await expect(basicMode).toBeEnabled();
          await page.keyboard.press('Escape');
          await expect(basicMode).toBeHidden();
          if (outcome === 'error') {
            const alert = dialog
              .getByRole('alert')
              .filter({ hasText: label('gallery.videoReview.exportFailed') });
            await expect(alert).toBeVisible();
            await alert.scrollIntoViewIfNeeded();
            const colors = await alert.evaluate((node) => {
              const probe = document.createElement('span');
              probe.style.color = 'var(--sniptale-color-danger)';
              node.append(probe);
              const colors = [getComputedStyle(node).color, getComputedStyle(probe).color];
              probe.remove();
              return colors;
            });
            expect.soft(colors[0]).toBe(colors[1]);
            const fragment = dialog
              .locator('[data-ui="gallery.videoReview.exportActions"]')
              .getByRole('button', { name: label('gallery.videoReview.exportSelection') });
            const caption = fragment.getByText(label('gallery.videoReview.exportSelection'), {
              exact: true,
            });
            await caption.evaluate((node: HTMLElement) => {
              node.style.fontSize = `${parseFloat(getComputedStyle(node).fontSize) * 1.5}px`;
            });
            for (const target of [fragment, caption]) {
              expect
                .soft(await target.evaluate((node) => node.scrollWidth - node.clientWidth))
                .toBeLessThanOrEqual(1);
            }
            const buttonBounds = (await fragment.boundingBox())!;
            const labelBounds = (await caption.boundingBox())!;
            expect.soft(labelBounds.y).toBeGreaterThanOrEqual(buttonBounds.y - 1);
            expect
              .soft(labelBounds.y + labelBounds.height)
              .toBeLessThanOrEqual(buttonBounds.y + buttonBounds.height + 1);
            await fragment.scrollIntoViewIfNeeded();
            await page.screenshot({
              path: info.outputPath('export-error-and-enlarged-command.png'),
              fullPage: false,
              animations: 'disabled',
            });
          }
        }
      } finally {
        await new Promise<void>((resolve, reject) =>
          host.server.close((error) => (error ? reject(error) : resolve()))
        );
      }
    }
  );
}

for (const viewport of [
  { width: 1920, height: 900 },
  { width: 1280, height: 560 },
  { width: 1200, height: 560 },
]) {
  test(`selected fragment is available from ordinary export menu ${viewport.width}x${viewport.height}`, async ({
    page,
  }, info) => {
    await page.setViewportSize(viewport);
    const locale = viewport.width === 1280 ? 'ru' : 'en';
    const theme = locale === 'ru' ? 'dark' : 'light';
    const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
    const host = await startHostServer();
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: { 'sniptale-locale-preference': locale, 'sniptale-theme-preference': theme },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const dialog = page.locator('dialog');
      const actions = dialog.locator('[data-ui="gallery.videoReview.exportActions"]');
      const fragment = actions.getByRole('button', {
        name: label('gallery.videoReview.exportSelection'),
        exact: true,
      });
      await openReviewExport(page);
      await expect(fragment).toHaveCount(0);
      const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
      const box = (await ruler.boundingBox())!;
      await page.mouse.move(box.x + box.width * 0.2, box.y + 12);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.7, box.y + 12, { steps: 8 });
      await page.mouse.up();
      await openReviewExport(page);
      await expect(fragment).toBeEnabled();
      await expect(
        actions.getByRole('button', { name: label('gallery.videoReview.exportVideo'), exact: true })
      ).toBeEnabled();
      await expect(
        actions.getByRole('button', {
          name: label('gallery.videoReview.downloadVideo'),
          exact: true,
        })
      ).toBeEnabled();
      await fragment.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: info.outputPath('fragment-export-actions.png'),
        fullPage: false,
      });
      const download = page.waitForEvent('download');
      await fragment.click();
      expect((await download).suggestedFilename()).toContain('fragment-');
      await expect(dialog.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.advancedEditing'), exact: true })
        .click();
      await openReviewExport(page);
      await expect(fragment).toBeEnabled();
      await fragment.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: info.outputPath('advanced-fragment-export-actions.png'),
        fullPage: false,
      });
      const advancedDownload = page.waitForEvent('download');
      await fragment.click();
      expect((await advancedDownload).suggestedFilename()).toContain('fragment-');
      const progress = dialog.locator('[data-ui="gallery.videoReview.exportProgress"]');
      await expect(progress.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
      const scroll = progress.locator(
        'xpath=ancestor::*[contains(@class,"review-inspector-scroll")][1]'
      );
      await scroll.evaluate((node) => {
        node.scrollTop = 0;
      });
      const before = (await progress.boundingBox())!.y;
      await scroll.hover();
      await page.mouse.wheel(0, 600);
      await expect.poll(() => scroll.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
      expect((await progress.boundingBox())!.y).toBeCloseTo(before, 0);
      const backgrounds = await progress.evaluate((node) => {
        const surface = getComputedStyle(node);
        const dialog = getComputedStyle(node.closest('dialog')!);
        return [
          surface.backgroundColor,
          surface.backgroundImage,
          dialog.backgroundColor,
          dialog.backgroundImage,
        ];
      });
      expect(backgrounds.slice(0, 2)).toEqual(backgrounds.slice(2));
      await page.screenshot({
        path: info.outputPath('export-progress-sticky.png'),
        fullPage: false,
      });
    } finally {
      await new Promise<void>((resolve, reject) =>
        host.server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
}
