import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { ALL_FORMATS, BlobSource, Input } from 'mediabunny';
import {
  replayReviewHistory,
  reviewDocumentBaseline,
} from '../../../../apps/extension/src/features/video/review/document';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';
import { translate } from '../support/catalog-fixture';
import { enableGpuPreviewProof } from '../support/gpu-preview-proof';
import { startHostServer } from '../support/host-server';
import { openNumericControl } from '../support/inspector-numeric';
import { readFixtureReviewWorkspace, seedReviewVideo } from '../support/quick-editor-media-fixture';

enableGpuPreviewProof();

async function selectInterval(page: Page, start: number, end: number) {
  const ruler = page.locator('[data-ui="gallery.videoReview.ruler"]');
  const box = (await ruler.boundingBox())!;
  const duration = Number(await ruler.getAttribute('aria-valuemax'));
  const x = (time: number) => box.x + (box.width * time) / duration;
  await page.mouse.move(x(start), box.y + 12);
  await page.mouse.down();
  await page.mouse.move(x(end), box.y + 12, { steps: 8 });
  await page.mouse.up();
}

for (const variant of [
  { locale: 'ru', theme: 'light' },
  { locale: 'en', theme: 'dark' },
] as const) {
  test(`gallery restores a saved speed ramp after undo and redo (${variant.locale}, ${variant.theme})`, async ({
    page,
  }) => {
    const host = await startHostServer();
    const label = (key: Parameters<typeof translate>[0]) => translate(key, variant.locale);
    const ui = (id: string) => page.locator(`[data-ui="gallery.videoReview.${id}"]`);
    const dialog = ui('dialog');
    const clips = dialog.locator('[data-review-video-clip]');
    const panel = dialog.locator('[data-review-ramp]');
    const graph = panel.locator('[data-ramp-duration]');
    const speedLock = variant.locale === 'en';
    const target = speedLock ? 2.45 : 2;
    const setNumber = async (key: Parameters<typeof translate>[0], value: number) => {
      const field = await openNumericControl(panel, label(key));
      await field.fill(String(value));
      await field.press('Enter');
    };
    const timeline = async (count: number, duration: number) => {
      await expect(clips).toHaveCount(count);
      await expect
        .poll(async () => Number(await ui('ruler').getAttribute('aria-valuemax')))
        .toBeCloseTo(duration, 1);
    };
    const profile = async () => {
      await timeline(3, 4 + target);
      await clips.nth(1).click({ position: { x: 22, y: 15 } });
      await expect(graph).toBeVisible();
      await expect(dialog.locator('[data-ramp-edge="inSeconds"]')).toHaveAttribute(
        'aria-valuenow',
        '0.4'
      );
      await expect(dialog.locator('[data-ramp-edge="outSeconds"]')).toHaveAttribute(
        'aria-valuenow',
        '0.8'
      );
      expect(Number(await graph.getAttribute('data-ramp-duration'))).toBeCloseTo(target, 1);
      expect(Number(await graph.getAttribute('data-ramp-rate'))).toBeCloseTo(
        speedLock ? 4 : 37 / 7,
        1
      );
    };
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: {
          'sniptale-locale-preference': variant.locale,
          'sniptale-theme-preference': variant.theme,
        },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${variant.theme}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(
        page,
        'review-vp8-opus.webm',
        { width: 160, height: 90, duration: 12 },
        false,
        false,
        undefined,
        undefined,
        { modeChoice: 'advanced' }
      );
      await page.reload();
      await page
        .locator('[data-gallery-keyboard-id="recording:beta-v1-recording"]')
        .getByRole('button', { name: 'beta-v1.webm', exact: true })
        .first()
        .click();
      await ui('enter').click();
      await expect
        .poll(() =>
          ui('stage')
            .locator('video')
            .first()
            .evaluate((v: HTMLVideoElement) => v.readyState)
        )
        .toBeGreaterThan(1);
      await timeline(1, 12);
      await selectInterval(page, 2, 10);
      const choose = async (
        group: Parameters<typeof translate>[0],
        key: Parameters<typeof translate>[0]
      ) => {
        const scope = ui('sequenceSpeed');
        const collapsed = scope.getByRole('button', { name: label(group), exact: true });
        const visible = scope.getByRole('button', { name: label(key), exact: true });
        await expect(collapsed.or(visible)).toBeVisible();
        if (await collapsed.isVisible()) {
          await collapsed.click();
          await page.getByRole('option', { name: label(key), exact: true }).click();
        } else await visible.click();
      };
      await choose('gallery.videoReview.speedNeighbours', 'gallery.videoReview.rampRipple');
      if (speedLock) await choose('gallery.videoReview.rampLock', 'gallery.videoReview.rampSpeed');
      const rateKey = speedLock
        ? 'gallery.videoReview.rampCenter'
        : 'gallery.videoReview.rampAverage';
      await setNumber(rateKey, 2);
      const rate = await openNumericControl(panel, label(rateKey));
      const step = (key: 'shared.ui.numericIncrease' | 'shared.ui.numericDecrease') =>
        panel.getByRole('button', {
          name: label(key).replace('{field}', label(rateKey)),
          exact: true,
        });
      await step('shared.ui.numericDecrease').click();
      await expect(rate).toHaveValue('1.5');
      await step('shared.ui.numericIncrease').click();
      await expect(rate).toHaveValue('2');
      await rate.hover();
      const box = (await rate.boundingBox())!;
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 10, box.y + box.height / 2);
      await expect(rate).toHaveValue('4');
      await page.mouse.up();
      await expect(rate).toHaveValue('4');
      const controls = graph.getByRole('group', {
        name: label('gallery.videoReview.keySpeedGraph'),
      });
      const entrance = controls.getByRole('slider').first();
      const exit = controls.getByRole('slider').last();
      await expect(entrance).toHaveAttribute('aria-valuenow', '0');
      await entrance.press('Shift+ArrowRight');
      await expect(entrance).toHaveAttribute('aria-valuenow', '0.1');
      await entrance.press('Home');
      await expect(entrance).toHaveAttribute('aria-valuenow', '0');
      const dragExit = async () => {
        await exit.scrollIntoViewIfNeeded();
        const handle = (await exit.boundingBox())!;
        const x = handle.x + handle.width / 2;
        const y = handle.y + handle.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x - 24, y, { steps: 4 });
        await expect
          .poll(async () => Number(await exit.getAttribute('aria-valuenow')))
          .toBeGreaterThan(0);
      };
      await dragExit();
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await expect(exit).toHaveAttribute('aria-valuenow', '0');
      await dragExit();
      await page.mouse.up();
      await expect
        .poll(async () => Number(await exit.getAttribute('aria-valuenow')))
        .toBeGreaterThan(0);
      await graph.screenshot({ path: test.info().outputPath('inspector-speed-curve.png') });
      await setNumber('gallery.videoReview.rampIn', 0.4);
      await setNumber('gallery.videoReview.rampOut', 0.8);
      await expect(clips).toHaveCount(1);
      await ui('sequenceSpeedApply').click();
      await timeline(3, 4 + target);
      await expect
        .poll(async () => (await readFixtureReviewWorkspace(page))?.formatVersion)
        .toBe(7);
      const saved = (await readFixtureReviewWorkspace(page))!;
      const command = saved.history[saved.cursor - 1];
      expect(command).toMatchObject({ target: 'sequence', action: 'speed' });
      const applied = replayReviewHistory(
        saved.history,
        saved.cursor,
        saved.source,
        reviewDocumentBaseline(saved)
      );
      expect(applied.sequence?.tracks[0]?.clips[1]?.ramp).toMatchObject({
        mode: speedLock ? 'speed' : 'duration',
        curve: 'smooth',
        inSeconds: 0.4,
        outSeconds: 0.8,
      });
      const persisted = async (cursor: number) => {
        await expect
          .poll(() => readFixtureReviewWorkspace(page))
          .toMatchObject({
            aggregateId: saved.aggregateId,
            formatVersion: 7,
            cursor,
            history: saved.history,
          });
      };
      await page.reload();
      await profile();
      await page.keyboard.press('Control+z');
      await timeline(1, 12);
      await persisted(saved.cursor - 1);
      await page.reload();
      await timeline(1, 12);
      await ui('timePlane').focus();
      await page.keyboard.press('Control+Shift+z');
      await profile();
      await persisted(saved.cursor);

      if (speedLock) {
        const button = (key: Parameters<typeof translate>[0]) =>
          dialog.getByRole('button', { name: label(key), exact: true });
        await dialog.locator('[data-primary-menu]').click();
        await page
          .getByRole('menuitem', { name: label('gallery.videoReview.exportSection'), exact: true })
          .click();
        const [download] = await Promise.all([
          page.waitForEvent('download'),
          button('gallery.videoReview.downloadVideo').click(),
        ]);
        const bytes = await readFile(await download.path());
        const input = new Input({
          source: new BlobSource(new Blob([Uint8Array.from(bytes)])),
          formats: ALL_FORMATS,
        });
        try {
          expect(await input.getPrimaryVideoTrack()).not.toBeNull();
          expect(await input.getPrimaryAudioTrack()).not.toBeNull();
          expect(await input.computeDuration()).toBeCloseTo(4 + target, 1);
        } finally {
          input.dispose();
        }
      } else {
        // A cut inside a saved profile keeps the two windows on the same source clock.
        await selectInterval(page, 2.4, 3.1);
        await ui('sequenceCut').click();
        await timeline(4, 4 + target - 0.7);
        await ui('timePlane').focus();
        await page.keyboard.press('Control+z');
        await profile();
      }
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}
