import { ALL_FORMATS, BlobSource, EncodedPacketSink, Input } from 'mediabunny';
import { readFile, writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import { seedReviewVideo } from '../support/quick-editor-media-fixture';
import {
  applyHarnessBootstrap,
  GALLERY_HARNESS_PATH,
  OFFSCREEN_HARNESS_PATH,
} from '../extension-critical.helpers';

for (const variant of [
  { locale: 'en' as const, theme: 'dark' as const, width: 1280, height: 560 },
  { locale: 'ru' as const, theme: 'light' as const, width: 1920, height: 900 },
  { locale: 'en' as const, theme: 'light' as const, width: 1200, height: 560 },
]) {
  test(`export frame rate controls ${variant.locale} ${variant.width}`, async ({ page }, info) => {
    const host = await startHostServer();
    const label = (key: Parameters<typeof translate>[0]) => translate(key, variant.locale);
    await page.setViewportSize({ width: variant.width, height: variant.height });
    await page.emulateMedia({ colorScheme: variant.theme });
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        apiBehavior: { runtimeFallback: 'typed-success' },
        storage: {
          'sniptale-locale-preference': variant.locale,
          'sniptale-theme-preference': variant.theme,
        },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${variant.theme}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await page
        .getByRole('button', { name: label('gallery.videoReview.advancedEditing'), exact: true })
        .click();
      await page.locator('[data-ui="gallery.videoReview.moreActions"]').click();
      await page.locator('[data-ui="gallery.videoReview.openExport"]').click();
      const fps = page.getByRole('button', {
        name: label('gallery.videoReview.exportFrameRate'),
        exact: true,
      });
      await expect(fps).toBeEnabled();
      await fps.press('Enter');
      await expect(page.getByRole('option')).toHaveText([
        label('gallery.videoReview.exportSourceRate'),
        '24',
        '30',
        '60',
      ]);
      await page.getByRole('option', { name: '60', exact: true }).click();
      await expect(fps).toContainText('60');
      const estimate = page.locator('[data-ui="video.exportSizeEstimate"]');
      await expect(estimate).toContainText('≈', { timeout: 20000 });
      await page.mouse.move(0, 0);
      await fps.evaluate((node) => node.scrollIntoView({ block: 'center' }));
      await expect(fps).toBeInViewport();
      const settings = page.locator('[data-ui="gallery.videoReview.exportSettings"]');
      expect(await settings.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(
        true
      );
      await page.screenshot({ path: info.outputPath('export-rate.png'), fullPage: false });
      if (variant.width === 1920) {
        const columns = page.locator('[data-ui="gallery.videoReview.exportSettings"] fieldset');
        const separator = page.getByRole('separator', {
          name: label('videoEditor.sidebar.resizeInspector'),
        });
        for (const width of [523, 524, 525]) {
          const current = (await columns.boundingBox())!.width;
          const handle = (await separator.boundingBox())!;
          await page.mouse.move(handle.x + handle.width / 2, handle.y + 10);
          await page.mouse.down();
          await page.mouse.move(handle.x + handle.width / 2 + current - width, handle.y + 10);
          await page.mouse.up();
          await expect
            .poll(async () => Math.round((await columns.boundingBox())!.width))
            .toBe(width);
          await expect(fps).toBeInViewport();
          await page.screenshot({
            path: info.outputPath(`export-rate-${width}.png`),
            fullPage: false,
          });
        }
      }

      const exportButton = page.getByRole('button', {
        name: label('gallery.videoReview.exportVideo'),
        exact: true,
      });
      await exportButton.scrollIntoViewIfNeeded();
      await expect(exportButton).toBeInViewport();
      await expect(estimate).toBeInViewport();
      await exportButton.focus();
      await page.screenshot({ path: info.outputPath('export-rate-footer.png'), fullPage: false });
      await fps.click();
      await page.getByRole('option', { name: '30', exact: true }).click();
      await expect(fps).toContainText('30');
      await fps.click();
      await page.getByRole('option', { name: '24', exact: true }).click();
      await expect(fps).toContainText('24');
      await fps.click();
      await page
        .getByRole('option', { name: label('gallery.videoReview.exportSourceRate'), exact: true })
        .click();
      await expect(fps).toContainText(label('gallery.videoReview.exportSourceRate'));
    } finally {
      host.server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        host.server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
}

for (const format of ['mp4', 'webm'] as const) {
  test(`60 fps ${format} preserves pulse, motion, audio and selected tail`, async ({
    page,
  }, info) => {
    test.setTimeout(180_000);
    const host = await startHostServer();
    try {
      await applyHarnessBootstrap(page);
      await page.goto(`${host.origin}${OFFSCREEN_HARNESS_PATH}`);
      await page.locator('[data-ui="offscreen.harness.root"][data-state="ready"]').waitFor();
      for (const fragment of [false, true]) {
        const result = await page.evaluate(
          async ({ format, fragment }) =>
            window.__sniptaleOffscreenHarness!.exportFrameRateProof(format, fragment, fragment),
          { format, fragment }
        );
        await info.attach(`quick-${format}-${fragment ? 'fragment-audio' : 'whole-silent'}.json`, {
          body: JSON.stringify(result, null, 2),
          contentType: 'application/json',
        });
        await writeFile(
          info.outputPath(`quick-${format}-${fragment}.json`),
          JSON.stringify(result, null, 2)
        );
        const expectedEnd = 2.223 - (fragment ? 0.137 : 0);
        const { packets, colors, videoDuration, metadataDuration, audioDuration } = result;
        expect(packets).toHaveLength(Math.ceil(expectedEnd * 60));
        expect(packets[0]).toMatchObject({ timestamp: 0, key: true });
        // WebM uses millisecond ticks. MP4 can use a finer track clock.
        const tolerance = format === 'webm' ? 0.00101 : 0.00003;
        for (const [i, packet] of packets.entries()) {
          expect(Math.abs(packet.timestamp - i / 60)).toBeLessThan(tolerance);
          if (i) expect(packet.timestamp).toBeGreaterThan(packets[i - 1]!.timestamp);
        }
        // MP4 stores sample durations. A WebM SimpleBlock stores the final PTS
        // without a duration. Its end is in the Segment, or padded by Opus.
        if (format === 'mp4') {
          expect(Math.abs(videoDuration - expectedEnd)).toBeLessThan(tolerance);
          const last = packets.at(-1)!;
          expect(Math.abs(last.duration - (expectedEnd - last.timestamp))).toBeLessThan(tolerance);
        } else {
          expect(metadataDuration).not.toBeNull();
          expect(Math.abs(metadataDuration! - expectedEnd)).toBeLessThan(tolerance);
          expect(packets.at(-1)!.timestamp).toBeLessThan(expectedEnd);
        }
        if (fragment) {
          expect(audioDuration).not.toBeNull();
          // The nearest retained 20 ms Opus packet must be audible within half a packet plus a WebM tick.
          expect(Math.abs(audioDuration! - expectedEnd)).toBeLessThan(0.0111);
          expect(result.audibleEnd).toBe(audioDuration);
        } else {
          expect(audioDuration).toBeNull();
        }
        // The red pulse lasts one frame. A moving rectangle crosses this pixel later.
        expect(colors[1]![0]).toBeGreaterThan(180);
        expect(colors[3]![0]).toBeGreaterThan(180);
        expect(colors[4]![0]).toBeGreaterThan(180);
        for (const i of [0, 2, 5]) expect(colors[i]![0]).toBeLessThan(70);
      }
    } finally {
      host.server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        host.server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
}

test('Gallery exports AV1 WebM with sound and reopens the encoded video', async ({
  page,
}, info) => {
  test.setTimeout(180_000);
  const host = await startHostServer();
  const url = host.origin + GALLERY_HARNESS_PATH;
  const button = (key: Parameters<typeof translate>[0]) =>
    page.getByRole('button', { name: translate(key, 'en'), exact: true });
  const option = (name: string) => page.getByRole('option', { name, exact: true });
  const open = async () => {
    await page.goto(url);
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
  };
  try {
    await page.setViewportSize({ width: 1280, height: 560 });
    await applyHarnessBootstrap(page, {
      preserveMediaLibrary: true,
      apiBehavior: { runtimeFallback: 'typed-success' },
      storage: { 'sniptale-locale-preference': 'en', 'sniptale-theme-preference': 'dark' },
    });
    await open();
    await seedReviewVideo(page, 'review-avc-aac.mp4', { width: 160, height: 90, duration: 12 });
    await open();
    const original = page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first();
    await original.click();
    await page.locator('[data-ui="gallery.videoReview.enter"]').click();
    await button('gallery.videoReview.advancedEditing').click();
    await page.locator('[data-ui="gallery.videoReview.moreActions"]').click();
    await page.locator('[data-ui="gallery.videoReview.openExport"]').click();
    const codec = button('gallery.videoReview.exportCodec');
    const preset = button('gallery.videoReview.renderProfile.label');
    const settings = page.locator('[data-ui="gallery.videoReview.exportSettings"]');
    const presentation = page.locator(
      '[data-ui="gallery.videoReview.inspectorPresentation"]:visible'
    );
    const showAllSettings = async () => {
      await expect(presentation).toBeVisible();
      if ((await presentation.getAttribute('aria-pressed')) !== 'true') await presentation.click();
      await expect(presentation).toHaveAttribute('aria-pressed', 'true');
    };
    await showAllSettings();
    const details = page.locator('[data-ui="gallery.videoReview.profileDetails"] summary');
    const download = button('gallery.videoReview.downloadVideo');
    const shot = async (name: string) => {
      await page.mouse.move(0, 0);
      await page.screenshot({
        path: info.outputPath(name + '.png'),
        fullPage: false,
        animations: 'disabled',
      });
    };
    const choosePreset = async (name: 'compact' | 'size' | 'balanced' | 'compatible') => {
      await preset.click();
      await option(translate(`gallery.videoReview.renderProfile.${name}`, 'en')).click();
      await expect(preset).toBeEnabled();
    };
    await expect(preset).toContainText(
      translate('gallery.videoReview.renderProfile.balanced', 'en')
    );
    await expect(codec).toBeHidden();
    await details.click();
    await expect(codec).toBeEnabled();
    await choosePreset('compact');
    await expect(codec).toHaveText('AV1');
    await expect(button('videoEditor.exportDialog.formatLabel')).toHaveText('WebM');
    await button('gallery.videoReview.exportFrameRate').click();
    await option('60').click();
    await expect(button('gallery.videoReview.renderProfile.reset')).toBeEnabled();
    await details.focus();
    await details.press('Enter');
    await expect(codec).toBeHidden();
    await preset.scrollIntoViewIfNeeded();
    await shot('compact');
    await choosePreset('compatible');
    await expect(button('videoEditor.exportDialog.formatLabel')).toHaveText('MP4');
    await expect(button('videoEditor.exportDialog.formatLabel')).toBeDisabled();
    await choosePreset('compact');
    await expect(button('gallery.videoReview.exportFrameRate')).toContainText('60');
    await button('gallery.videoReview.renderProfile.reset').click();
    await expect(button('gallery.videoReview.exportFrameRate')).toContainText(
      translate('gallery.videoReview.exportSourceRate', 'en')
    );
    await choosePreset('size');
    const target = page.locator('[data-ui="gallery.videoReview.sizeTarget"] input[type="text"]');
    await target.fill('0.05');
    await target.press('Enter');
    await expect(settings).toContainText(
      translate('gallery.videoReview.renderProfile.budget', 'en')
    );
    await expect(download).toBeDisabled();
    await expect(button('gallery.videoReview.exportVideo')).toBeDisabled();
    await shot('size-refused');
    await target.fill('0.32');
    await target.press('Enter');
    await expect(settings).toContainText(
      translate('gallery.videoReview.renderProfile.approximate', 'en')
    );
    await details.click();
    await expect(codec).toBeEnabled();
    await expect(button('gallery.videoReview.exportQuality')).toHaveCount(0);
    await button('videoEditor.exportDialog.formatLabel').click();
    await option('WebM').click();
    await button('gallery.videoReview.exportFrameRate').click();
    await option('30').click();
    await expect(codec).toBeEnabled();
    await codec.click();
    await expect(option('AV1')).toBeInViewport();
    await page.screenshot({
      path: info.outputPath('av1-choice.png'),
      fullPage: false,
      animations: 'disabled',
    });
    await option('AV1').click();
    await expect(codec).toHaveText('AV1');
    await expect(download).toBeEnabled();
    await expect(page.locator('[data-ui="video.exportSizeEstimate"]')).toContainText('≈', {
      timeout: 20000,
    });
    await download.scrollIntoViewIfNeeded();
    await expect(download).toBeInViewport();
    await page.screenshot({
      path: info.outputPath('av1-settings.png'),
      fullPage: false,
      animations: 'disabled',
    });
    const pending = page.waitForEvent('download', { timeout: 90000 });
    await download.click();
    const file = await pending;
    const bytes = await readFile(await file.path());
    await writeFile(info.outputPath('av1.webm'), bytes);
    const input = new Input({ source: new BlobSource(new Blob([bytes])), formats: ALL_FORMATS });
    try {
      const video = await input.getPrimaryVideoTrack();
      const audio = await input.getPrimaryAudioTrack();
      expect(video?.codec).toBe('av1');
      expect(audio?.codec).toBe('opus');
      expect(await audio!.getSampleRate()).toBe(48000);
      let count = 0;
      const keys: number[] = [];
      for await (const packet of new EncodedPacketSink(video!).packets()) {
        expect(Math.abs(packet.timestamp - count / 30)).toBeLessThan(0.00101);
        if (packet.type === 'key') keys.push(count);
        count++;
      }
      expect(count).toBeGreaterThanOrEqual(360);
      expect(count).toBeLessThanOrEqual(361);
      expect(keys[0]).toBe(0);
      for (const [i, start] of keys.entries())
        expect((keys[i + 1] ?? count) - start).toBeLessThanOrEqual(61);
      const duration = await audio!.computeDuration();
      expect(Math.abs(duration - 12)).toBeLessThan(0.021);
      await writeFile(
        info.outputPath('av1.json'),
        JSON.stringify({ bytes: bytes.length, count, keys, duration })
      );
    } finally {
      input.dispose();
    }
    const playback = await page.evaluate(async (encoded) => {
      const body = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
      const audio = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(body.slice().buffer);
      const samples = audio.getChannelData(0);
      const url = URL.createObjectURL(new Blob([body], { type: 'video/webm' }));
      const video = document.createElement('video');
      try {
        await new Promise<void>((resolve, reject) => {
          video.onloadeddata = () => resolve();
          video.onerror = () => reject(Error('WebM playback failed.'));
          video.src = url;
        });
        await new Promise<void>((resolve, reject) => {
          video.onseeked = () => resolve();
          video.onerror = () => reject(Error('WebM seek failed.'));
          video.currentTime = 6;
        });
        return {
          width: video.videoWidth,
          height: video.videoHeight,
          time: video.currentTime,
          sound: [1, 6, 10].map((s) =>
            samples.subarray(s * 48000, (s + 1) * 48000).some((x) => Math.abs(x) > 0.001)
          ),
        };
      } finally {
        video.removeAttribute('src');
        video.load();
        URL.revokeObjectURL(url);
      }
    }, bytes.toString('base64'));
    expect(playback).toMatchObject({ width: 160, height: 90, time: 6, sound: [true, true, true] });
    await page.setViewportSize({ width: 1920, height: 900 });
    await open();
    await page.locator('input[type="file"][multiple]').first().setInputFiles({
      name: 'av1-roundtrip.webm',
      mimeType: 'video/webm',
      buffer: bytes,
    });
    const copy = page.getByRole('button', { name: 'av1-roundtrip.webm', exact: true }).first();
    await expect(copy).toBeVisible();
    await expect(original).toBeVisible();
    await copy.click();
    await page.locator('[data-ui="gallery.videoReview.enter"]').click();
    await button('gallery.videoReview.advancedEditing').click();
    await page.locator('[data-ui="gallery.videoReview.moreActions"]').click();
    await page.locator('[data-ui="gallery.videoReview.openExport"]').click();
    await showAllSettings();
    // A fresh tab only restores the presentation. Encoding starts closed.
    if (!(await codec.isVisible())) await details.click();
    await expect(codec).toBeEnabled();
    await codec.click();
    await expect(option('AV1')).toBeInViewport();
    await page.keyboard.press('Escape');
    await expect(codec).toBeFocused();
    await expect(option('AV1')).toBeHidden();
    await shot('av1-import');
    await choosePreset('size');
    await expect(target).toBeVisible();
    // Measure the settings themselves, not one half of the two-column list.
    await presentation.click();
    await expect(presentation).toHaveAttribute('aria-pressed', 'false');
    await expect(target).toBeVisible();
    const columns = settings.locator('fieldset');
    const separator = page.getByRole('separator', {
      name: translate('videoEditor.sidebar.resizeInspector', 'en'),
    });
    for (const width of [523, 524, 525]) {
      const current = (await columns.boundingBox())!.width;
      const handle = (await separator.boundingBox())!;
      await page.mouse.move(handle.x + handle.width / 2, handle.y + 10);
      await page.mouse.down();
      await page.mouse.move(handle.x + handle.width / 2 + current - width, handle.y + 10);
      await page.mouse.up();
      await expect.poll(async () => Math.round((await columns.boundingBox())!.width)).toBe(width);
      await target.scrollIntoViewIfNeeded();
      await expect(target).toBeInViewport();
      expect(await settings.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(
        true
      );
      await shot('size-' + width);
    }
    await page.setViewportSize({ width: 1200, height: 560 });
    await choosePreset('balanced');
    await preset.scrollIntoViewIfNeeded();
    expect(await settings.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    await shot('narrow');
  } finally {
    host.server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      host.server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});
