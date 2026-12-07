import { expect, test, type Locator } from '@playwright/test';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import { seedReviewVideo } from '../support/quick-editor-media-fixture';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';
import {
  installSpeechPortFixture,
  persistedReviewContent,
  persistedSpeech,
  speechModelResponse,
  syntheticSpeechWav,
} from '../support/voiceover-speech-fixture';
const label = (key: Parameters<typeof translate>[0]) => translate(key, 'en');

async function uploadAudio(dialog: Locator, lane: 'voiceover' | 'music', name: string) {
  await dialog.locator(`[data-review-header-track="${lane}"] [data-review-track-select]`).click();
  await dialog
    .locator('[data-ui="gallery.videoReview.timeline"]')
    .getByRole('button', {
      name: label(
        lane === 'voiceover'
          ? 'gallery.videoReview.audioImport'
          : 'gallery.videoReview.musicLibrary'
      ),
      exact: true,
    })
    .click();
  const drawer = dialog
    .locator('[data-ui="gallery.videoReview.inspector"]')
    .locator('.review-preset-host > [data-ui="gallery.videoReview.presetDrawer"]')
    .locator('[data-ui="music.library.drawer"]');
  await expect(drawer).toBeVisible();
  await drawer.locator('input[type="file"]').setInputFiles({
    name,
    mimeType: 'audio/wav',
    buffer: syntheticSpeechWav(lane === 'voiceover' ? 3 : 6),
  });
  await expect(drawer).toHaveCount(0);
}

async function openRecognitionPanel(dialog: Locator) {
  const speech = dialog.locator('[data-ui="gallery.videoReview.speechPanel"]');
  const tabName = label('gallery.videoReview.recognitionTitle');
  const tab = speech.getByRole('tab', { name: tabName, exact: true });
  await expect(tab).toBeVisible();
  await tab.click();
  const recognition = speech.getByRole('tabpanel', { name: tabName, exact: true });
  await expect(recognition).toBeVisible();
  return recognition;
}
test('ordinary voiceover recognition links canonical text and excludes Music', async ({
  page,
}, info) => {
  const host = await startHostServer();
  try {
    await page.setViewportSize({ width: 1280, height: 560 });
    await applyHarnessBootstrap(page, {
      preserveMediaLibrary: true,
      storage: { 'sniptale-locale-preference': 'en', 'sniptale-theme-preference': 'light' },
      runtimeResponses: {
        AI_SETTINGS_QUERY: { ...speechModelResponse, scenarioSelection: null },
        AI_SETTINGS_MUTATION: { success: true },
      },
    });
    await page.goto(host.origin + GALLERY_HARNESS_PATH + '?theme=light');
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
    await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
    await page.reload();
    await installSpeechPortFixture(page);
    const open = async () => {
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
    };
    await open();
    const dialog = page.locator('dialog');
    await dialog
      .getByRole('button', { name: label('gallery.videoReview.advancedEditing'), exact: true })
      .click();
    const panel = dialog.locator('[data-ui="gallery.videoReview.speechPanel"]');
    let total = 0;
    for (const name of ['first-voice.wav', 'second-voice.wav']) {
      await uploadAudio(dialog, 'voiceover', name);
      await dialog.locator('[data-audio-lane="voiceover"] [data-audio-id]').last().click();
      await expect(panel.locator('[data-ui="gallery.videoReview.audioInspector"]')).toBeVisible();
      const recognition = await openRecognitionPanel(dialog);
      const before = (await persistedReviewContent(page))?.audio;
      await recognition
        .getByRole('button', { name: label('gallery.videoReview.recognitionStart'), exact: true })
        .click();
      await recognition
        .getByRole('button', {
          name: label('gallery.videoReview.speechConsentContinue'),
          exact: true,
        })
        .click();
      const phrases = recognition
        .locator('[data-ui="gallery.videoReview.recognitionResult"]')
        .locator('[data-ui="gallery.videoReview.textPhrase"]');
      await expect(phrases).toHaveCount(3);
      expect((await persistedReviewContent(page))?.text?.fragments.length ?? 0).toBe(total);
      const apply = recognition.getByRole('button', {
        name: label('gallery.videoReview.recognitionApply'),
        exact: true,
      });
      await apply.scrollIntoViewIfNeeded();
      await expect(apply).toBeInViewport();
      await apply.click();
      total += 3;
      await expect
        .poll(async () => (await persistedReviewContent(page))?.text?.fragments.length)
        .toBe(total);
      expect((await persistedReviewContent(page))?.audio).toEqual(before);
      const related = recognition.getByLabel('First phrase.', { exact: true });
      await expect(related).toBeVisible();
      await related.click();
      await expect(panel).toHaveCount(0);
      await expect(dialog.locator('[data-ui="gallery.videoReview.textDocument"]')).toHaveCount(0);
      await expect(
        dialog.getByRole('textbox', { name: label('gallery.videoReview.speechText'), exact: true })
      ).toHaveValue('First phrase.');
    }
    const accepted = await persistedReviewContent(page);
    expect(
      accepted?.text?.fragments.every(
        (fragment) => fragment.timeDomain === 'result' && fragment.origin?.kind === 'voiceover'
      )
    ).toBe(true);
    expect((await persistedSpeech(page))?.clips).toHaveLength(2);
    await uploadAudio(dialog, 'music', 'music-only.wav');
    await dialog.locator('[data-audio-lane="music"] [data-audio-id]').last().click();
    await expect(panel).toHaveCount(0);
    await expect(
      dialog.getByRole('button', {
        name: label('gallery.videoReview.recognitionStart'),
        exact: true,
      })
    ).toHaveCount(0);
    await dialog.locator('[data-review-header-track="text"] [data-review-track-select]').click();
    const document = dialog.locator('[data-ui="gallery.videoReview.textDocument"]');
    await document
      .getByRole('button', { name: label('gallery.videoReview.textViewList'), exact: true })
      .click();
    await expect(document.locator('[data-ui="gallery.videoReview.textPhrase"]')).toHaveCount(6);
    await page.screenshot({
      path: info.outputPath('voiceover-recognized-track-text.png'),
      fullPage: false,
    });
    await page.reload();
    await expect(dialog).toBeVisible();
    await dialog.locator('[data-review-header-track="text"] [data-review-track-select]').click();
    await document
      .getByRole('button', { name: label('gallery.videoReview.textViewList'), exact: true })
      .click();
    await expect(document.locator('[data-ui="gallery.videoReview.textPhrase"]')).toHaveCount(6);
    expect((await persistedReviewContent(page))?.audio.music).toHaveLength(1);
    expect((await persistedSpeech(page))?.clips).toHaveLength(2);
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

for (const layout of [
  { theme: 'light', width: 1280, height: 560 },
  { theme: 'dark', width: 1920, height: 900 },
] as const) {
  test(`recognition model catalog fits the inspector ${layout.theme}`, async ({ page }, info) => {
    const host = await startHostServer();
    try {
      await page.setViewportSize({ width: layout.width, height: layout.height });
      if (!speechModelResponse.success) throw new Error('Speech fixture must succeed');
      const catalog = speechModelResponse.modelSelection;
      const response = {
        ...speechModelResponse,
        modelSelection: {
          ...catalog,
          models: [
            ...catalog.models,
            ...Array.from({ length: 79 }, (_, index) => ({
              ...catalog.models[0]!,
              id: `30000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
              modelCode: `recognition-${index + 1}`,
              displayName: `Recognition ${index + 1} — extended user-defined model name`,
            })),
          ],
        },
      };
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: { 'sniptale-locale-preference': 'en', 'sniptale-theme-preference': layout.theme },
        runtimeResponses: {
          AI_SETTINGS_QUERY: { ...response, scenarioSelection: null },
          AI_SETTINGS_MUTATION: { success: true },
        },
      });
      await page.goto(host.origin + GALLERY_HARNESS_PATH + `?theme=${layout.theme}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const dialog = page.locator('dialog');
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.advancedEditing'), exact: true })
        .click();
      await uploadAudio(dialog, 'voiceover', 'catalog-voice.wav');
      await dialog.locator('[data-audio-lane="voiceover"] [data-audio-id]').last().click();
      const recognition = await openRecognitionPanel(dialog);
      const trigger = recognition.locator('.sniptale-ai-model-selector-trigger').first();
      const openControlledMenu = async () => {
        await trigger.click();
        await expect(trigger).toHaveAttribute('aria-controls', /.+/u);
        const menuId = await trigger.getAttribute('aria-controls');
        if (!menuId) throw new Error('Model selector must expose aria-controls');
        return dialog
          .locator('.sniptale-dropdown-menu')
          .filter({ has: page.locator(`[role=listbox][id=${JSON.stringify(menuId)}]`) });
      };
      await trigger.scrollIntoViewIfNeeded();
      const menu = await openControlledMenu();
      const search = menu.locator('input');
      await expect(search).toBeFocused();
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: info.outputPath('recognition-catalog.png'), fullPage: false });
      const bounds = (await menu.boundingBox())!;
      expect(bounds.y).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(layout.width + 1);
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(layout.height + 1);
      await search.fill('Recognition 79');
      const option = menu.getByRole('option', { name: /Recognition 79/u });
      await expect(option).toBeVisible();
      await option.click();
      await expect(menu).toHaveCount(0);
      await expect(trigger).toContainText('Recognition 79');
      const reopenedMenu = await openControlledMenu();
      await reopenedMenu.locator('input').press('Escape');
      await expect(trigger).toBeFocused();
      await expect(dialog).toBeVisible();
      if (layout.width === 1280) {
        await page.setViewportSize({ width: 960, height: 560 });
        const workspaceScroll = dialog.locator('[data-ui="gallery.videoReview.workspaceScroll"]');
        await expect
          .poll(() => workspaceScroll.evaluate((node) => node.scrollWidth - node.clientWidth))
          .toBeGreaterThan(0);
        await workspaceScroll.evaluate((node) => {
          node.scrollLeft = node.scrollWidth;
        });
        await expect(trigger).toBeVisible();
        await expect(trigger).toBeInViewport();
        const scrolledMenu = await openControlledMenu();
        await expect(scrolledMenu).toBeVisible();
        await workspaceScroll.evaluate((node) => {
          node.scrollLeft = 0;
        });
        await expect(trigger).not.toBeInViewport();
        await expect(scrolledMenu).toHaveCount(0);
      }
    } finally {
      await new Promise<void>((resolve, reject) =>
        host.server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
}

test('nested text fragment voiceover drawer preserves parent and focus', async ({ page }, info) => {
  const host = await startHostServer();
  try {
    await page.setViewportSize({ width: 1280, height: 560 });
    await applyHarnessBootstrap(page, {
      preserveMediaLibrary: true,
      storage: { 'sniptale-locale-preference': 'en', 'sniptale-theme-preference': 'light' },
      runtimeResponses: {
        AI_SETTINGS_QUERY: { ...speechModelResponse, scenarioSelection: null },
        AI_SETTINGS_MUTATION: { success: true },
      },
    });
    await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=light`);
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
    await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
    await page.reload();
    await installSpeechPortFixture(page);
    await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
    await page.locator('[data-ui="gallery.videoReview.enter"]').click();
    const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
    const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
    const btn = (root: Locator, key: Parameters<typeof translate>[0]) =>
      root.getByRole('button', { name: label(key), exact: true });
    await btn(dialog, 'gallery.videoReview.advancedEditing').click();
    await uploadAudio(dialog, 'voiceover', 'first-voice.wav');
    await dialog.locator('[data-audio-lane="voiceover"] [data-audio-id]').last().click();
    const recognition = await openRecognitionPanel(dialog);
    await btn(recognition, 'gallery.videoReview.recognitionStart').click();
    await btn(recognition, 'gallery.videoReview.speechConsentContinue').click();
    const phrases = recognition
      .locator('[data-ui="gallery.videoReview.recognitionResult"]')
      .locator('[data-ui="gallery.videoReview.textPhrase"]');
    await expect(phrases).toHaveCount(3);
    const apply = btn(recognition, 'gallery.videoReview.recognitionApply');
    await apply.scrollIntoViewIfNeeded();
    await apply.click();
    await expect
      .poll(async () => (await persistedReviewContent(page))?.text?.fragments.length)
      .toBe(3);

    await dialog.locator('[data-review-header-track="text"] [data-review-track-select]').click();
    const textDoc = dialog.locator('[data-ui="gallery.videoReview.textDocument"]');
    await btn(textDoc, 'gallery.videoReview.textViewList').click();
    await textDoc
      .locator('[data-ui="gallery.videoReview.textPhrase"] [data-text-open]')
      .first()
      .click();
    const phraseDrawer = inspector.locator(
      '.review-preset-host > [data-ui="gallery.videoReview.textPhraseDrawer"]'
    );
    await expect(phraseDrawer).toBeVisible();
    await phraseDrawer.locator('[data-phrase-form="voice"]').click();

    const parentDrawer = inspector.locator(
      '.review-preset-host > [data-ui="gallery.videoReview.textOperationDrawer"]'
    );
    const childHost = inspector.locator(
      '.review-preset-host > [data-ui="gallery.videoReview.presetDrawer"]'
    );
    const childDrawer = childHost.locator('[data-ui="music.library.drawer"]');
    const parentInert = () => parentDrawer.evaluate((n) => n instanceof HTMLElement && n.inert);
    await expect(parentDrawer).toBeVisible();
    await btn(parentDrawer, 'gallery.videoReview.textVoiceAudioFile').click();
    const chooseTrigger = btn(parentDrawer, 'gallery.videoReview.textVoiceChooseAudio');
    const search = childDrawer.getByRole('searchbox');
    const upload = btn(childDrawer, 'gallery.videoReview.musicUpload');
    const cancel = btn(childDrawer, 'common.actions.cancel');
    const addFooter = childDrawer.locator('.review-preset-footer-apply');

    await chooseTrigger.click();
    await expect(page.locator('dialog[open]')).toHaveCount(1);
    await expect(parentDrawer).toHaveCount(1);
    await expect.poll(parentInert).toBe(true);
    await expect(childDrawer).toBeVisible();
    await expect(search).toBeFocused();
    await expect(addFooter).toBeDisabled();
    await childHost.evaluate(async (node) => {
      await document.fonts.ready;
      await Promise.all(node.getAnimations().map((animation) => animation.finished));
    });
    const [inspectorBox, childBox] = await Promise.all([
      inspector.boundingBox(),
      childHost.boundingBox(),
    ]);
    expect(Math.abs(childBox!.x - inspectorBox!.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(childBox!.y - inspectorBox!.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(childBox!.width - inspectorBox!.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(childBox!.height - inspectorBox!.height)).toBeLessThanOrEqual(1);
    expect(await childHost.evaluate((n) => n.scrollWidth - n.clientWidth)).toBeLessThanOrEqual(1);
    const frontLayer = await page.evaluate(() => {
      const parent = document.querySelector(
        '.review-preset-host > [data-ui="gallery.videoReview.textOperationDrawer"]'
      );
      const child = document.querySelector(
        '.review-preset-host > [data-ui="gallery.videoReview.presetDrawer"]'
      );
      if (!parent || !child) return null;
      const box = child.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return {
        afterParent: Boolean(
          parent.compareDocumentPosition(child) & Node.DOCUMENT_POSITION_FOLLOWING
        ),
        hitInChild: Boolean(hit && child.contains(hit)),
        hitInParent: Boolean(hit && parent.contains(hit)),
      };
    });
    expect(frontLayer).toEqual({ afterParent: true, hitInChild: true, hitInParent: false });
    for (const control of [search, upload, cancel, addFooter])
      await expect(control).toBeInViewport({ ratio: 1 });
    await expect
      .poll(async () => {
        const [u, c, a] = await Promise.all([
          upload.boundingBox(),
          cancel.boundingBox(),
          addFooter.boundingBox(),
        ]);
        return Boolean(u && c && a && u.x + u.width <= c.x + 1 && c.x + c.width <= a.x + 1);
      })
      .toBe(true);
    await page.screenshot({
      path: info.outputPath('nested-text-voiceover-audio-drawer.png'),
      fullPage: false,
    });

    await page.keyboard.press('Escape');
    await expect(childDrawer).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await expect(parentDrawer).toBeVisible();
    await expect.poll(parentInert).toBe(false);
    await expect(chooseTrigger).toBeFocused();

    await chooseTrigger.click();
    await expect(childDrawer).toBeVisible();
    await expect.poll(parentInert).toBe(true);
    await cancel.click();
    await expect(childDrawer).toHaveCount(0);
    await expect(parentDrawer).toBeVisible();
    await expect.poll(parentInert).toBe(false);
    await expect(chooseTrigger).toBeFocused();

    await chooseTrigger.click();
    const row = childDrawer.locator('[role="listitem"]').filter({ hasText: 'first-voice.wav' });
    await expect(row).toHaveCount(1);
    await row.locator('.review-preset-card').click();
    await expect(addFooter).toBeEnabled();
    await addFooter.click();
    await expect(childDrawer).toHaveCount(0);
    await expect.poll(parentInert).toBe(false);
    const replaceTrigger = btn(parentDrawer, 'gallery.videoReview.textVoiceReplaceAudio');
    await expect(replaceTrigger).toBeFocused();
    const takes = parentDrawer.locator('.review-text-voice-take');
    await expect(takes.filter({ hasText: 'first-voice.wav' })).toHaveCount(1);
    await expect(btn(parentDrawer, 'gallery.videoReview.speechApply')).toBeVisible();

    await replaceTrigger.click();
    await expect(childDrawer).toBeVisible();
    const chooser = page.waitForEvent('filechooser');
    await upload.click();
    await (
      await chooser
    ).setFiles({ name: 'nested-upload.wav', mimeType: 'audio/wav', buffer: syntheticSpeechWav(1) });
    await expect(childDrawer).toHaveCount(0);
    await expect.poll(parentInert).toBe(false);
    await expect(replaceTrigger).toBeFocused();
    await expect(takes.filter({ hasText: 'nested-upload.wav' })).toHaveCount(1);
  } finally {
    await new Promise<void>((resolve, reject) =>
      host.server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});
