import { aiSettingsQueryResponseSchema } from '../../../../apps/extension/src/contracts/messaging/contracts/ai-settings-schemas';
import { createServer } from 'node:http';
import { sendRuntimeMessage } from '../support/recording-action';
import { speechModelResponse, syntheticSpeechWav } from '../support/voiceover-speech-fixture';
import { translate } from '../support/catalog-fixture';
import { test as browserTest, expect } from '@playwright/test';
import { launchExtensionBrowser, closeExtensionBrowser } from '../support/extension-browser-launch';
import { expectReviewColorBars, seedReviewVideo } from '../support/quick-editor-media-fixture';
import { readNativeReviewWorkspace } from '../support/native-review-workspace';

// The recording and its saved projects belong to one test. A worker profile would share them.
const test = browserTest.extend<{ extension: Awaited<ReturnType<typeof launchExtensionBrowser>> }>({
  extension: async ({}, use) => {
    const launched = await launchExtensionBrowser();
    try {
      await use(launched);
    } finally {
      await closeExtensionBrowser(launched, { removeUserDataDir: true });
    }
  },
});

for (const reviewed of [false, true]) {
  test(`recording opens in the editor after metadata admission (reviewed=${reviewed})`, async ({
    extension,
  }, info) => {
    const page = await extension.context.newPage();
    const base = `chrome-extension://${extension.extensionId}/apps/extension/src`;
    await page.goto(`${base}/gallery/index.html`);
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
    await seedReviewVideo(
      page,
      'review-vp8-opus.webm',
      { width: 160, height: 90, duration: 12 },
      false,
      false,
      undefined,
      undefined,
      { modeChoice: 'manual' }
    );
    const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
    const source = 'recording:beta-v1-recording';
    let previous: string | null = null;
    if (reviewed) {
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await dialog.locator('[data-ui="gallery.videoReview.modeChoice.advanced"]').click();
      await expect(page).toHaveURL(
        (url) => url.searchParams.get('mediaId')?.startsWith('recording:quick-project:') === true
      );
      previous = new URL(page.url()).searchParams.get('mediaId');
      if (!previous) throw new Error('Review identity missing');
      expect((await readNativeReviewWorkspace(page, previous))?.sourceMediaId).toBe(source);
    }
    await page.goto(`${base}/video-editor/index.html?id=beta-v1-recording`);
    await dialog.locator('[data-ui="gallery.videoReview.modeChoice.advanced"]').click();
    await expect(page).toHaveURL((url) => url.searchParams.has('workspaceId'));
    const id = new URL(page.url()).searchParams.get('workspaceId');
    if (!id) throw new Error('Review identity missing');
    if (previous) {
      expect(id).not.toBe(previous);
      expect((await readNativeReviewWorkspace(page, previous))?.sourceMediaId).toBe(source);
    }
    expect((await readNativeReviewWorkspace(page, id))?.sourceMediaId).toBe(source);
    await expectReviewColorBars(page);
    await page.screenshot({ path: info.outputPath('opened-recording.png'), fullPage: false });
  });
}

test('standalone voiceover loads and uses a speech model after opening a video', async ({
  extension,
}, info) => {
  const page = await extension.context.newPage();
  const base = `chrome-extension://${extension.extensionId}/apps/extension/src`;
  const label = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
  const model = speechModelResponse.modelSelection!.models.find(
    (row) => row.operation === 'speech'
  )!;
  let requests = 0;
  const server = createServer((request, response) => {
    request.resume();
    if (request.method !== 'POST' || request.url !== '/v1/audio/speech') {
      response.writeHead(404).end();
      return;
    }
    requests++;
    response.writeHead(200, { 'Content-Type': 'audio/wav' }).end(syntheticSpeechWav(0.75));
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('Missing local speech endpoint');
    await page.goto(base + '/settings/index.html?section=ai-connections');
    await expect(page.getByRole('region', { name: /^(Providers|Провайдеры)$/u })).toBeVisible();
    await page.evaluate(async () => {
      await chrome.storage.local.set({ 'sniptale-locale-preference': 'en' });
      localStorage.setItem('sniptale-locale-preference', 'en');
    });
    expect(
      await sendRuntimeMessage(page, {
        type: 'AI_SETTINGS_MUTATION',
        operation: 'add-provider',
        provider: {
          id: model.providerId,
          name: 'Local voice test',
          baseUrl: `http://127.0.0.1:${address.port}/v1`,
          connectionType: 'lm-studio',
          management: 'manual',
          createdAt: Date.now(),
        },
      })
    ).toMatchObject({ success: true });
    const catalog = aiSettingsQueryResponseSchema.parse(
      await sendRuntimeMessage(page, {
        type: 'AI_SETTINGS_QUERY',
        operation: 'read-model-selection-bootstrap',
      })
    );
    const provider = catalog.modelSelection?.providers.find((row) => row.id === model.providerId);
    expect(provider?.incarnation).toBeTruthy();
    expect(
      await sendRuntimeMessage(page, {
        type: 'AI_SETTINGS_MUTATION',
        operation: 'add-model',
        providerIncarnation: provider!.incarnation,
        model,
      })
    ).toMatchObject({ success: true });
    await page.goto(base + '/video-editor/index.html');
    await page.locator('[data-ui="editor.start.actions"] button').first().click();
    await page
      .locator('[data-ui="video.start.picker"] input[type=file]')
      .setInputFiles('tooling/test/e2e/fixtures/review-vp9-opus.webm');
    await page.locator('[data-ui="gallery.videoReview.modeChoice.advanced"]').click();
    await expect(page).toHaveURL((url) => url.searchParams.has('workspaceId'));
    await page.locator('[data-review-header-track="voiceover"] [data-review-track-select]').click();
    await page
      .getByRole('button', { name: label('gallery.videoReview.aiVoiceover'), exact: true })
      .click();
    const panel = page.locator('[data-ui="gallery.videoReview.aiVoiceover"]');
    const selector = panel.locator('.sniptale-ai-model-selector-trigger');
    await expect(selector).toContainText(model.displayName);
    await selector.click();
    await page.getByRole('option', { name: model.displayName, exact: true }).click();
    await panel
      .getByRole('textbox', { name: label('gallery.videoReview.aiVoiceoverText') })
      .fill('Hello');
    const generate = panel.getByRole('button', {
      name: label('gallery.videoReview.aiVoiceoverGenerate'),
      exact: true,
    });
    await expect(generate).toBeEnabled();
    await expect(panel).toContainText('Local voice test');
    expect(requests).toBe(0);
    await generate.click();
    await expect(panel.locator('audio')).toHaveCount(1);
    expect(requests).toBe(1);
    expect(
      await sendRuntimeMessage(page, {
        type: 'AI_SETTINGS_QUERY',
        operation: 'read-scenario-selection',
        scenario: 'gallery-speech',
      })
    ).toMatchObject({ success: true, scenarioSelection: { modelId: model.id } });
    await page.screenshot({ path: info.outputPath('standalone-voiceover.png'), fullPage: false });
  } finally {
    server.close();
  }
});
