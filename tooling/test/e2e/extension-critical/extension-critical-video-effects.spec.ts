import { expect, test } from '../support/extension-fixture';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { translate } from '../support/catalog-fixture';
import { readFixtureReviewWorkspace, seedReviewVideo } from '../support/quick-editor-media-fixture';
import { persistedReviewContent } from '../support/voiceover-speech-fixture';
import { parseAnimationTemplateSource } from '@sniptale/runtime-contracts/animation-template';
import {
  LOTTIE_ANNOTATION_FIXTURE,
  readAnimationFixtureSource,
} from './extension-critical-video-effects.helpers';

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(`Lottie catalog changes stay live and preserve applied annotations ${viewport.name}`, async ({
    page,
    extensionId,
  }, info) => {
    test.setTimeout(90000);
    await page.setViewportSize(viewport.size);
    const origin = `chrome-extension://${extensionId}/apps/extension/src`;
    const label = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
    const errors: string[] = [];
    const settings = await page.context().newPage();
    await settings.setViewportSize(viewport.size);
    for (const target of [page, settings])
      target.on('pageerror', (error) => errors.push(error.message));
    try {
      await page.goto(`${origin}/gallery/index.html`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await page.evaluate(() => chrome.storage.local.set({ 'sniptale-locale-preference': 'en' }));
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
      await settings.goto(`${origin}/settings/index.html?section=video-effects`);
      const catalog = settings.locator('[data-ui="settings.video-effects"]');
      const title = 'E2E e2e-title';
      const original = await readAnimationFixtureSource(LOTTIE_ANNOTATION_FIXTURE, 'e2e-title');
      const upload = (source: string) =>
        catalog.locator('input[type="file"]').setInputFiles({
          name: 'e2e-title.sniptale-animation.json',
          mimeType: 'application/json',
          buffer: Buffer.from(source),
        });
      await upload(original);
      const row = catalog.locator('[data-settings-collection-item]').filter({ hasText: title });
      const toggle = row.getByRole('switch');
      await expect(toggle).toBeChecked();
      await page.bringToFront();
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
      const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
      const drawer = dialog.locator('[data-ui="gallery.videoReview.presetDrawer"]');
      const choice = drawer.getByRole('button', { name: title, exact: true });
      const chooseRange = async (second: number) => {
        await dialog
          .locator('[data-review-header-track="annotationEffects"] [data-review-track-select]')
          .click();
        await ruler.scrollIntoViewIfNeeded();
        const bounds = (await ruler.boundingBox())!;
        const duration = Number(
          await dialog
            .locator('[data-ui="gallery.videoReview.timePlane"]')
            .getAttribute('aria-valuemax')
        );
        const x = (time: number) => bounds.x + (bounds.width * time) / duration;
        await page.mouse.move(x(second), bounds.y + bounds.height / 2);
        await page.mouse.down();
        await page.mouse.move(x(second + 3), bounds.y + bounds.height / 2, { steps: 8 });
        await page.mouse.up();
        await dialog
          .getByRole('button', {
            name: label('gallery.videoReview.annotationEffectsAdd'),
            exact: true,
          })
          .click();
        await expect(choice).toBeVisible();
      };
      const refocus = async () => {
        await page.bringToFront();
        // Headless Chromium can keep both pages focused.
        await page.evaluate(() => window.dispatchEvent(new FocusEvent('focus')));
      };
      await chooseRange(1);
      for (const enabled of [false, true]) {
        await settings.bringToFront();
        await toggle.click();
        await expect(toggle).toBeChecked({ checked: enabled });
        await settings.reload();
        await expect(toggle).toBeChecked({ checked: enabled });
        await refocus();
        await expect(
          dialog.locator('[data-ui="gallery.videoReview.annotationType"]')
        ).toBeEnabled();
        await expect(drawer).toBeVisible();
        if (enabled) await expect(choice).toBeVisible();
        else await expect(choice).toHaveCount(0);
      }
      await choice.dblclick();
      await expect(drawer).toBeHidden();
      const instances = async () =>
        (await persistedReviewContent(page))?.annotationEffects?.instances;
      await expect.poll(instances).toHaveLength(1);
      const before = (await readFixtureReviewWorkspace(page))!;
      const [old] = (await instances())!;
      expect(old!.controls['accent']).toBe('#5f7cff');
      expect(before.effectSnapshots).toHaveLength(1);
      await settings.bringToFront();
      await row
        .getByRole('button', { name: label('settings.collection.actions.delete'), exact: true })
        .click();
      await settings
        .getByRole('alertdialog')
        .getByRole('button', { name: label('common.actions.delete'), exact: true })
        .click();
      await expect(row).toHaveCount(0);
      await refocus();
      await page.reload();
      await expect(dialog.locator('[data-annotation-effect-id]')).toHaveCount(1);
      expect(await instances()).toEqual([old]);
      expect((await readFixtureReviewWorkspace(page))!.effectSnapshots).toEqual(
        before.effectSnapshots
      );
      await page.screenshot({
        path: info.outputPath('applied-after-catalog-delete.png'),
        fullPage: false,
      });

      const parsedReplacement = parseAnimationTemplateSource(original);
      if (!parsedReplacement.template) throw new Error('Invalid replacement animation');
      const changed = parsedReplacement.template;
      const accent = changed.controls.find((control) => control.id === 'accent');
      if (accent?.kind !== 'color') throw new Error('Replacement colour control unavailable');
      accent.defaultValue = '#00ff00';
      const panelColor = changed.controls.find((control) => control.id === 'panel');
      if (panelColor?.kind !== 'color') throw new Error('Replacement panel control unavailable');
      panelColor.defaultValue = '#ec4899';
      for (const preset of changed.controlPresets ?? [])
        if ('accent' in preset.values) preset.values.accent = '#00ff00';
      await settings.bringToFront();
      await upload(JSON.stringify(changed));
      await expect(toggle).toBeChecked();
      await refocus();
      await chooseRange(6);
      await choice.dblclick();
      await expect(drawer).toBeHidden();
      await expect.poll(instances).toHaveLength(2);
      const after = (await instances())!;
      expect(after.find(({ id }) => id === old!.id)).toEqual(old);
      const added = after.find(({ id }) => id !== old!.id)!;
      expect(added.snapshotId).not.toBe(old!.snapshotId);
      expect(added.controls['accent']).toBe('#00ff00');
      const snapshots = (await readFixtureReviewWorkspace(page))!.effectSnapshots;
      expect(snapshots).toHaveLength(2);
      expect(snapshots).toContainEqual(before.effectSnapshots![0]);
      await page.screenshot({
        path: info.outputPath('applied-after-catalog-reimport.png'),
        fullPage: false,
      });
      expect(errors).toEqual([]);
    } finally {
      await settings.close();
    }
  });
}
