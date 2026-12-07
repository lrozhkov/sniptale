import { expect, test, type Locator, type Page } from '@playwright/test';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import { seedReviewVideo } from '../support/quick-editor-media-fixture';
import {
  persistedReviewContent,
  speechModelResponse,
  syntheticSpeechWav,
} from '../support/voiceover-speech-fixture';

const selectorClass = '.sniptale-ai-model-selector-trigger, .sniptale-ai-model-selector-missing';
const removedName = 'Retired transcription model';
const longName = 'Speech model with very long capabilities and provider-specific details '
  .repeat(3)
  .trimEnd();
const variants = [
  { state: 'empty', width: 1280, height: 560, locale: 'en', theme: 'light' },
  { state: 'empty', width: 1920, height: 900, locale: 'ru', theme: 'dark' },
  { state: 'removed', width: 1920, height: 900, locale: 'ru', theme: 'dark' },
  { state: 'configured', width: 1024, height: 560, locale: 'en', theme: 'light' },
] as const;

async function openVoiceoverAllSettings(
  page: Page,
  dialog: Locator,
  inspector: Locator,
  label: (key: Parameters<typeof translate>[0]) => string
) {
  await dialog.locator('[data-review-header-track="voiceover"] [data-review-track-select]').click();
  await dialog
    .getByRole('button', { name: label('gallery.videoReview.audioImport'), exact: true })
    .click();
  const drawer = page.locator('[data-ui="music.library.drawer"]');
  await expect(drawer).toBeVisible();
  await drawer.locator('input[type="file"]').setInputFiles({
    name: 'voice-model-proof.wav',
    mimeType: 'audio/wav',
    buffer: syntheticSpeechWav(3),
  });
  await expect(drawer).toHaveCount(0);
  await dialog.locator('[data-audio-lane="voiceover"] [data-audio-id]').last().click();
  const presentation = inspector.locator('[data-ui="gallery.videoReview.inspectorPresentation"]');
  await expect(presentation).toBeVisible();
  if ((await presentation.getAttribute('aria-pressed')) !== 'true') await presentation.click();
  const all = inspector.locator('[data-presentation="all"]');
  await expect(all).toBeVisible();
  return all;
}

async function checkInspectorWidths(page: Page, dialog: Locator, inspector: Locator) {
  const resize = dialog.locator('[data-ui="gallery.videoReview.resizeInspector"]');
  const width = () =>
    inspector.evaluate((node) => {
      const style = getComputedStyle(node);
      return node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    });
  for (const target of [523, 524, 525]) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = await width();
      if (Math.abs(current - target) <= 0.5) break;
      const box = (await resize.boundingBox())!;
      const center = box.x + box.width / 2;
      await page.mouse.move(center, box.y + 20);
      await page.mouse.down();
      await page.mouse.move(center + current - target, box.y + 20, { steps: 4 });
      await page.mouse.up();
    }
    await expect.poll(async () => Math.abs((await width()) - target)).toBeLessThanOrEqual(1);
    await expect
      .poll(() => inspector.evaluate((node) => node.scrollWidth - node.clientWidth))
      .toBeLessThanOrEqual(1);
  }
}

for (const variant of variants) {
  test(
    'uses the standard Gallery model field in state ' + variant.state + ' at ' + variant.width,
    async ({ page }, info) => {
      await page.setViewportSize({ width: variant.width, height: variant.height });
      const label = (key: Parameters<typeof translate>[0]) => translate(key, variant.locale);
      const host = await startHostServer();
      try {
        if (!speechModelResponse.success) throw new Error('Missing model fixture');
        const catalog = speechModelResponse.modelSelection;
        const previous = catalog.models[0]!;
        const replacement = {
          ...previous,
          displayName: longName,
        };
        await applyHarnessBootstrap(page, {
          preserveMediaLibrary: true,
          storage: {
            'sniptale-locale-preference': variant.locale,
            'sniptale-theme-preference': variant.theme,
          },
          runtimeResponses: {
            AI_SETTINGS_QUERY: {
              ...speechModelResponse,
              scenarioSelection:
                variant.state === 'removed'
                  ? {
                      modelId: '00000000-0000-4000-8000-000000000177',
                      modelCode: 'removed-model-fixture',
                      providerId: catalog.providers[0]!.id,
                      providerIncarnation: catalog.providers[0]!.incarnation,
                      displayName: removedName,
                      source: 'explicit',
                      selectedAt: 1,
                    }
                  : null,
              modelSelection: {
                ...catalog,
                models: variant.state === 'empty' ? [] : [replacement],
              },
            },
            AI_SETTINGS_MUTATION: { success: true },
          },
        });
        await page.goto(host.origin + GALLERY_HARNESS_PATH + '?theme=' + variant.theme);
        await page.locator('[data-ui="gallery.page.root"]').waitFor();
        await seedReviewVideo(page, 'review-vp8-opus.webm', {
          width: 160,
          height: 90,
          duration: 12,
        });
        await page.reload();
        if (variant.state === 'empty') {
          await page.locator('[data-ui="gallery.page.root"]').waitFor();
          await page.evaluate(
            (response) => {
              const pending = new Promise<void>((release) => {
                Reflect.set(window, 'releaseModelCatalog', release);
              });
              window.__sniptaleHarness?.setRuntimeResponse('AI_SETTINGS_QUERY', async () => {
                await pending;
                return response;
              });
            },
            {
              ...speechModelResponse,
              scenarioSelection: null,
              modelSelection: { ...catalog, models: [] },
            }
          );
        }
        await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
        await page.locator('[data-ui="gallery.videoReview.enter"]').click();
        const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
        const advanced = dialog.getByRole('button', {
          name: label('gallery.videoReview.advancedEditing'),
          exact: true,
        });
        if ((await advanced.getAttribute('aria-pressed')) !== 'true') await advanced.click();
        await dialog
          .locator('[data-review-header-track="originalAudio"] [data-review-track-select]')
          .click();
        const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
        await inspector
          .getByRole('tab', { name: label('gallery.videoReview.recognitionTitle'), exact: true })
          .click();
        const field = inspector.locator(selectorClass);
        let loadingTop: number | undefined;
        if (variant.state === 'empty') {
          await expect(field).toHaveAttribute('aria-busy', 'true');
          await expect(field).toHaveCSS('height', '32px');
          loadingTop = (await field.boundingBox())!.y;
          await page.evaluate(() => Reflect.get(window, 'releaseModelCatalog')());
          await expect(field).not.toHaveAttribute('aria-busy', 'true');
        }
        await expect(field).toBeVisible();
        await expect(field).toHaveCSS('border-radius', '4px');
        await expect(field).toHaveCSS('height', '32px');
        const recognition = inspector.getByRole('button', {
          name: label('gallery.videoReview.recognitionStart'),
          exact: true,
        });
        const refresh = inspector.getByRole('button', {
          name: label('gallery.videoReview.speechReloadModels'),
          exact: true,
        });
        await expect.poll(() => persistedReviewContent(page)).not.toBeNull();
        const before = await persistedReviewContent(page);
        if (variant.state === 'empty') {
          expect(Math.abs((await field.boundingBox())!.y - loadingTop!)).toBeLessThanOrEqual(1);
          await expect(field).toBeDisabled();
          await expect(field).toHaveCSS('cursor', 'not-allowed');
          await expect(field).toHaveText(label('aiModal.modelsNotAvailable'));
          await expect(recognition).toBeDisabled();
          await expect(refresh).toBeEnabled();
        } else {
          await expect(field).toHaveCSS('cursor', 'pointer');
          if (variant.state === 'configured') {
            const name = catalog.providers[0]!.name + ' / ' + longName.trim();
            await expect(field).toHaveAccessibleName(name);
            await expect(field.locator('[title]')).toHaveAttribute('title', name);
          }
          if (variant.state === 'removed') {
            await expect(recognition).toBeDisabled();
            const warning = inspector.getByRole('alert').filter({ hasText: removedName });
            await expect(warning).toBeVisible();
            expect((await warning.boundingBox())!.y).toBeLessThan(
              (await recognition.boundingBox())!.y
            );
            await checkInspectorWidths(page, dialog, inspector);
          }
          await field.click();
          const search = dialog.getByRole('combobox', {
            name: label('aiModal.modelSearchPlaceholder'),
            exact: true,
          });
          await expect(search).toBeFocused();
          await search.fill('no-such-model-42');
          await expect(
            dialog.getByText(label('aiModal.modelsNotFound'), { exact: true })
          ).toBeVisible();
          await page.screenshot({
            path: info.outputPath('model-search-empty.png'),
            fullPage: false,
          });
          await search.press('Escape');
          await expect(field).toBeFocused();
          await expect(search).toHaveCount(0);
          if (variant.state === 'removed') {
            await page.evaluate(() =>
              window.__sniptaleHarness?.setRuntimeResponse('AI_SETTINGS_MUTATION', {
                success: false,
                error: 'Fixture refused the replacement',
              })
            );
            await field.click();
            await search.fill('Speech model');
            const option = dialog.getByRole('option', { name: longName.trim(), exact: true });
            await option.focus();
            await option.press('Enter');
            const failedReplacement = inspector.getByRole('alert').filter({
              hasText: label('aiModal.modelSelectionSaveFailed'),
            });
            await expect(failedReplacement.locator('bdi')).toHaveText(removedName);
            await expect(refresh).toBeEnabled();
            await expect(recognition).toBeDisabled();
            await page.screenshot({
              path: info.outputPath('model-replacement-refused.png'),
              fullPage: false,
            });
            await page.evaluate(() =>
              window.__sniptaleHarness?.setRuntimeResponse('AI_SETTINGS_MUTATION', {
                success: true,
              })
            );
            await field.click();
            await search.fill('Speech model');
            await option.focus();
            await option.press('Enter');
            await expect(field).toContainText(longName.trim());
            await expect(recognition).toBeEnabled();
          }
        }
        expect(await persistedReviewContent(page)).toEqual(before);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          variant.width
        );
        await page.screenshot({ path: info.outputPath('model-selector.png'), fullPage: false });
        if (variant.state === 'removed') {
          const all = await openVoiceoverAllSettings(page, dialog, inspector, label);
          const scroll = inspector.locator('.review-inspector-scroll:visible');
          await checkInspectorWidths(page, dialog, scroll);
          await expect(all).toHaveCSS('display', 'grid');
          await all.locator(selectorClass).scrollIntoViewIfNeeded();
          await expect(all.locator(selectorClass)).toHaveCSS('height', '32px');
          await page.screenshot({
            path: info.outputPath('model-selector-all.png'),
            fullPage: false,
          });
        }
      } finally {
        await new Promise<void>((resolve) => host.server.close(() => resolve()));
      }
    }
  );
}
