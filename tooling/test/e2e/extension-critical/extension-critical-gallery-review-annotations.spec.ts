import { readNativeVideoProject } from '../support/native-video-project';
import { encodedNativeVideoSamples } from '../support/native-video-export-proof';
import {
  replayReviewHistory,
  reviewDocumentBaseline,
} from '../../../../apps/extension/src/features/video/review/document';
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { parseAnimationTemplateSource } from '@sniptale/runtime-contracts/animation-template';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import { createInlineWorkerBundlePlugin } from '../support/inline-worker-bundle';
import { readFixtureReviewWorkspace, seedReviewVideo } from '../support/quick-editor-media-fixture';
import { readNativeReviewWorkspace } from '../support/native-review-workspace';
import { persistedReviewContent } from '../support/voiceover-speech-fixture';
import {
  applyHarnessBootstrap,
  GALLERY_HARNESS_PATH,
  VIDEO_EDITOR_HARNESS_PATH,
  SETTINGS_HARNESS_PATH,
} from '../extension-critical.helpers';

const templates = [
  { ru: 'Имя и роль', en: 'Name and role' },
  { ru: 'Заголовок', en: 'Title' },
  { ru: 'Глава', en: 'Chapter' },
  { ru: 'Выноска', en: 'Callout' },
  { ru: 'Рамка', en: 'Frame' },
  { ru: 'Уголки', en: 'Corners' },
  { ru: 'Стрелка', en: 'Arrow' },
] as const;

async function drawInterval(
  page: Page,
  lane: Locator,
  start: number,
  end: number,
  checkCursor = false
) {
  await lane.scrollIntoViewIfNeeded();
  await expect(lane).toBeInViewport();
  const bounds = await lane.boundingBox();
  if (!bounds) throw new Error('Annotation lane is absent');
  const y = await lane.evaluate((node, start) => {
    const bounds = node.getBoundingClientRect();
    let top = Math.max(0, bounds.top),
      bottom = Math.min(innerHeight, bounds.bottom);
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      if (style.display === 'contents' || !/auto|scroll|hidden|clip/.test(style.overflowY))
        continue;
      const clip = parent.getBoundingClientRect();
      top = Math.max(top, clip.top);
      bottom = Math.min(bottom, clip.bottom);
      if (style.position === 'fixed') break;
    }
    const x = bounds.x + (bounds.width * start) / 12;
    for (let y = Math.ceil(top) + 1; y < bottom - 1; y += 1) {
      if (document.elementFromPoint(x, y) === node) return y;
    }
    throw new Error('Annotation lane has no visible empty placement area');
  }, start);
  await page.mouse.move(bounds.x + (bounds.width * start) / 12, y);
  if (checkCursor)
    await expect
      .poll(() => lane.evaluate((node) => getComputedStyle(node).cursor))
      .toContain('4 16, cell');
  await page.mouse.down();
  await page.mouse.move(bounds.x + (bounds.width * end) / 12, y, { steps: 8 });
  await page.mouse.up();
}

test('native embedded PNG annotations retain complete sources after Undo, catalog deletion and reopen', async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1920, height: 900 });
  const host = await startHostServer();
  const title = 'Встроенные PNG';
  const label = (key: Parameters<typeof translate>[0]) => translate(key, 'ru');
  const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
  const button = (key: Parameters<typeof translate>[0]) =>
    dialog.getByRole('button', { name: label(key), exact: true });
  const workspace = () => readNativeReviewWorkspace(page, 'recording:beta-v1-recording');
  const open = async () => {
    await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}`);
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
    await page
      .locator('[data-gallery-keyboard-id="recording:beta-v1-recording"]')
      .getByRole('button', { name: 'beta-v1.webm', exact: true })
      .first()
      .click();
    await page.locator('[data-ui="gallery.videoReview.enter"]').click();
  };
  const settings = async () => {
    await page.goto(`${host.origin}${SETTINGS_HARNESS_PATH}?section=video-effects`);
    await page.locator('[data-ui="settings.video-effects"]').waitFor();
  };
  try {
    await applyHarnessBootstrap(page, {
      preserveMediaLibrary: true,
      storage: {
        'sniptale-locale-preference': 'ru',
        'sniptale-theme-preference': 'light',
      },
    });
    await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}`);
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
    await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
    const dataUrls = await page.evaluate(() =>
      ['#17b65a', '#a832b6'].map((color) => {
        const canvas = Object.assign(document.createElement('canvas'), { width: 32, height: 32 });
        canvas.getContext('2d')!.fillStyle = color;
        canvas.getContext('2d')!.fillRect(0, 0, 32, 32);
        return canvas.toDataURL('image/png');
      })
    );
    const resources = dataUrls.map((dataUrl, index) => {
      const bytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
      return {
        path: `images/mark-${index}.png`,
        mimeType: 'image/png',
        byteLength: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        base64: bytes.toString('base64'),
      };
    });
    const authoredSource = JSON.stringify({
      format: 'sniptale-animation',
      version: 1,
      id: 'native-gallery-assets',
      label: { ru: title, en: 'Embedded PNG marks' },
      controls: [],
      bindings: [],
      resources,
      animation: {
        v: '5.12.2',
        w: 160,
        h: 90,
        fr: 30,
        ip: 0,
        op: 90,
        ddd: 0,
        assets: resources.map((_, index) => ({
          id: `mark-${index}`,
          w: 32,
          h: 32,
          u: 'images/',
          p: `mark-${index}.png`,
          e: 0,
        })),
        layers: resources.map((_, index) => ({
          ty: 2,
          ind: index + 1,
          refId: `mark-${index}`,
          ddd: 0,
          sr: 1,
          ip: 0,
          op: 90,
          st: 0,
          ks: {
            p: { a: 0, k: [8 + index * 80, 9, 0] },
            a: { a: 0, k: [0, 0, 0] },
            s: { a: 0, k: [200, 196.875, 100] },
            r: { a: 0, k: 0 },
            o: { a: 0, k: 100 },
          },
        })),
      },
    });
    const admitted = parseAnimationTemplateSource(authoredSource);
    expect(admitted.diagnostics, JSON.stringify(admitted.diagnostics)).toEqual([]);
    expect(admitted.ok).toBe(true);
    const source = JSON.stringify(admitted.template);
    await settings();
    const chooser = page.waitForEvent('filechooser');
    await page
      .locator('[data-ui="settings.video-effects"]')
      .getByRole('button', { name: label('videoEditor.effectsLibrary.importMany'), exact: true })
      .click();
    await (
      await chooser
    ).setFiles({
      name: 'native-assets.sniptale-animation.json',
      mimeType: 'application/json',
      buffer: Buffer.from(source),
    });
    const importedRow = page.locator('[data-settings-collection-item]').filter({ hasText: title });
    await expect(importedRow).toBeVisible();
    await open();
    await button('gallery.videoReview.advancedEditing').click();
    await expect.poll(async () => (await workspace())?.advanced.ui.mode).toBe('advanced');
    await expect.poll(async () => (await persistedReviewContent(page))?.zoom.enabled).toBe(true);
    const durableBeforeAdd = JSON.stringify(await workspace());
    const toggleAutosave = async (enabled: boolean) => {
      await dialog.locator('[data-ui="autosave-control"] button').first().click();
      const control = page.getByRole('switch', {
        name: label('editor.documentActions.autosaveSwitch'),
        exact: true,
      });
      await control.locator('..').click();
      await expect(control).toBeChecked({ checked: enabled });
      await page.keyboard.press('Escape');
    };
    await toggleAutosave(false);
    await dialog
      .locator('[data-review-header-track="annotationEffects"] [data-review-track-select]')
      .click();
    await button('gallery.videoReview.annotationEffectsAdd').click();
    const typeSelector = button('gallery.videoReview.annotationEffectsChoose');
    await typeSelector.click();
    await page.getByRole('option', { name: title, exact: true }).click();
    expect(JSON.stringify(await workspace())).toBe(durableBeforeAdd);
    await drawInterval(
      page,
      dialog.locator('[data-ui="gallery.videoReview.annotationEffectsLane"]'),
      1,
      7
    );
    await expect(dialog.locator('[data-annotation-effect-id]')).toHaveCount(1);
    expect(JSON.stringify(await workspace())).toBe(durableBeforeAdd);
    await dialog
      .locator('[data-review-header-track="annotationEffects"] [data-review-track-select]')
      .click();
    await button('gallery.videoReview.annotationEffectsAdd').click();
    await typeSelector.click();
    await page.getByRole('option', { name: templates[0].ru, exact: true }).click();
    expect(JSON.stringify(await workspace())).toBe(durableBeforeAdd);
    await drawInterval(
      page,
      dialog.locator('[data-ui="gallery.videoReview.annotationEffectsLane"]'),
      1,
      7
    );
    await expect(dialog.locator('[data-annotation-effect-id]')).toHaveCount(2);
    await button('gallery.videoReview.undo').click();
    await expect(dialog.locator('[data-annotation-effect-id]')).toHaveCount(1);
    expect(JSON.stringify(await workspace())).toBe(durableBeforeAdd);
    // Enabling autosave adopts both sources and keeps the undone builtin in the retained redo branch.
    await toggleAutosave(true);
    await expect.poll(async () => (await workspace())?.effectSnapshots?.length).toBe(2);
    await expect
      .poll(
        async () =>
          (await workspace())?.effectSnapshots?.find(
            (snapshot) => snapshot.documentId === 'native-gallery-assets'
          )?.assets.length
      )
      .toBe(0);
    expect(
      (await workspace())?.effectSnapshots?.find(
        (snapshot) => snapshot.documentId === 'native-gallery-assets'
      )?.source
    ).toBe(source);
    const savedSource = (await workspace())?.effectSnapshots?.find(
      (snapshot) => snapshot.documentId === 'native-gallery-assets'
    )?.source;
    expect(parseAnimationTemplateSource(savedSource ?? '').template?.resources).toEqual(resources);
    await button('gallery.videoReview.undo').click();
    await expect(dialog.locator('[data-annotation-effect-id]')).toHaveCount(0);
    await page.reload();
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('[data-ui="gallery.videoReview.stage"] video')).toBeVisible();
    await button('gallery.videoReview.redo').click();
    await expect(dialog.locator('[data-annotation-effect-id]')).toHaveCount(1);
    await settings();
    await importedRow
      .getByRole('button', { name: label('common.actions.delete'), exact: true })
      .click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: label('common.actions.delete'), exact: true })
      .click();
    await expect(importedRow).toHaveCount(0);
    await open();
    await expect(dialog.locator('[data-annotation-effect-id]')).toHaveCount(1);
    await dialog
      .locator('video')
      .first()
      .evaluate((video) => {
        video.currentTime = 3;
      });
    const canvas = dialog.locator(
      '[data-ui="gallery.videoReview.manualPreview"] canvas[data-preview-front="true"]'
    );
    await expect
      .poll(() =>
        canvas.evaluate((node) => {
          const readback = Object.assign(document.createElement('canvas'), {
            width: node.width,
            height: node.height,
          });
          const paint = readback.getContext('2d')!;
          paint.drawImage(node, 0, 0);
          const bytes = paint.getImageData(0, 0, node.width, node.height).data;
          let green = 0,
            magenta = 0;
          for (let i = 0; i < bytes.length; i += 4) {
            if (
              Math.abs(bytes[i]! - 23) < 3 &&
              Math.abs(bytes[i + 1]! - 182) < 3 &&
              Math.abs(bytes[i + 2]! - 90) < 3
            )
              green++;
            if (
              Math.abs(bytes[i]! - 168) < 3 &&
              Math.abs(bytes[i + 1]! - 50) < 3 &&
              Math.abs(bytes[i + 2]! - 182) < 3
            )
              magenta++;
          }
          return green > 200 && magenta > 200;
        })
      )
      .toBe(true);
    expect(
      (await workspace())?.effectSnapshots?.find(
        (snapshot) => snapshot.documentId === 'native-gallery-assets'
      )?.source
    ).toBe(source);
    const retained = (await workspace())?.effectSnapshots?.find(
      (snapshot) => snapshot.documentId === 'native-gallery-assets'
    );
    expect(retained?.assets).toHaveLength(0);
    expect(parseAnimationTemplateSource(retained?.source ?? '').template?.resources).toHaveLength(
      2
    );
    await page.screenshot({
      path: info.outputPath('annotation-native-png-svg-retained.png'),
      fullPage: false,
    });
    const bundle = await build({
      entryPoints: ['tooling/test/e2e/support/quick-review-annotation-portable-probe.ts'],
      plugins: [createInlineWorkerBundlePlugin()],
      bundle: true,
      format: 'esm',
      platform: 'browser',
      write: false,
      loader: { '.svg': 'text', '.woff2': 'dataurl', '.bin': 'dataurl' },
      define: { 'process.env.NODE_ENV': '"production"' },
    });
    await dialog
      .locator('header')
      .getByRole('button', { name: label('common.actions.close'), exact: true })
      .click();
    const portable = await page.evaluate(async (text) => {
      const url = URL.createObjectURL(new Blob([text], { type: 'text/javascript' }));
      try {
        const module: typeof import('../support/quick-review-annotation-portable-probe') =
          await import(url);
        return await module.portableProbe('recording:beta-v1-recording');
      } finally {
        URL.revokeObjectURL(url);
      }
    }, bundle.outputFiles[0]!.text);
    await writeFile(
      info.outputPath('annotation-native-portable.json'),
      JSON.stringify(portable, null, 2)
    );
    expect(portable.archiveBytes).toBeGreaterThan(1000);
    expect(portable.imported).toBeGreaterThan(0);
    expect(portable.catalogRoots).toBe(0);
    expect(portable.trashUnchanged).toBe(true);
    expect(portable.restoredUnchanged).toBe(true);
    expect(portable.sourceUnchanged).toBe(true);
    expect(portable.completeHistory).toBe(true);
    expect(portable.cursor).toBe(portable.expectedCursor);
    expect(portable.exactSource).toBe(true);
    expect(portable.resources).toHaveLength(3);
    expect(
      portable.resources.filter((resource) => resource.mimeType.startsWith('image/'))
    ).toHaveLength(2);
    expect(
      portable.resources.filter((resource) => resource.mimeType.startsWith('font/'))
    ).toHaveLength(1);
    expect(portable.resources.every((resource) => resource.exact && resource.embedded)).toBe(true);
    expect(portable.detachedAssets).toBe(0);
  } finally {
    // Restored-library previews may keep requests alive; release the page before its test server.
    await page.close();
    await new Promise<void>((resolve, reject) =>
      host.server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});

async function resizeInspector(
  page: Page,
  dialog: Locator,
  width: number,
  content = dialog.locator('.review-inspector-scroll'),
  tolerance = 0
) {
  const current = await content.evaluate((node) => Number.parseFloat(getComputedStyle(node).width));
  const handle = await dialog
    .locator('[data-ui="gallery.videoReview.resizeInspector"]')
    .boundingBox();
  if (!handle) throw new Error('Inspector resize handle unavailable');
  await page.mouse.move(handle.x + handle.width / 2, handle.y + 20);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 - (width - current), handle.y + 20, {
    steps: 12,
  });
  await page.mouse.up();
  if (tolerance > 0) {
    await expect
      .poll(async () =>
        Math.abs(
          (await content.evaluate((node) => Number.parseFloat(getComputedStyle(node).width))) -
            width
        )
      )
      .toBeLessThanOrEqual(tolerance);
    return;
  }
  await expect
    .poll(() => content.evaluate((node) => Number.parseFloat(getComputedStyle(node).width)))
    .toBe(width);
}

async function verifyAnnotationControls(
  page: Page,
  dialog: Locator,
  locale: 'ru' | 'en',
  info: TestInfo
) {
  const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
  const inspector = dialog.locator('[data-ui="gallery.videoReview.annotationInspector"]');
  const workspace = () => readNativeReviewWorkspace(page, 'recording:beta-v1-recording');
  const field = inspector.getByRole('textbox', {
    name: label('gallery.videoReview.annotationX'),
    exact: true,
  });
  const row = field.locator(
    'xpath=ancestor::*[@data-ui="shared.ui.compact-inspector.numeric-row"]'
  );
  await expect(row.getByRole('slider')).toHaveCount(0);
  await expect(row.locator('[data-stepper-placement="sides"]')).toBeVisible();
  const before = (await persistedReviewContent(page))!.annotationEffects!.instances[0]!.transform.x;
  const cursor = (await workspace())!.cursor;
  const next = (Math.floor(before * 100 + 1e-10) + 2) / 100;
  await field.fill(String(next * 100));
  await page.screenshot({
    path: info.outputPath('annotation-placement-focused.png'),
    fullPage: false,
  });
  expect((await workspace())!.cursor).toBe(cursor);
  await field.press('Enter');
  await expect
    .poll(
      async () => (await persistedReviewContent(page))!.annotationEffects!.instances[0]!.transform.x
    )
    .toBe(next);
  expect((await workspace())!.cursor).toBe(cursor + 1);
  await dialog
    .getByRole('button', { name: label('gallery.videoReview.undo'), exact: true })
    .click();
  await expect
    .poll(
      async () => (await persistedReviewContent(page))!.annotationEffects!.instances[0]!.transform.x
    )
    .toBe(before);
  await dialog
    .getByRole('button', { name: label('gallery.videoReview.redo'), exact: true })
    .click();
  await expect
    .poll(
      async () => (await persistedReviewContent(page))!.annotationEffects!.instances[0]!.transform.x
    )
    .toBe(next);
  await field.fill(String(next * 100 + 10));
  await field.press('Escape');
  expect((await workspace())!.cursor).toBe(cursor + 1);
  await expect
    .poll(
      async () => (await persistedReviewContent(page))!.annotationEffects!.instances[0]!.transform.x
    )
    .toBe(next);
  const preset = inspector.getByRole('button', {
    name: label('gallery.videoReview.annotationPresets'),
    exact: true,
  });
  const drawer = dialog.locator('[data-ui="gallery.videoReview.presetDrawer"]');
  const previousLabel = await preset.locator('.review-preset-trigger-value').textContent();
  await preset.click();
  const chosen = drawer.locator('.review-preset-card[aria-pressed="false"]').first();
  const selectedLabel = await chosen.textContent();
  await chosen.dblclick();
  await expect(preset.locator('.review-preset-trigger-value')).toHaveText(selectedLabel!);
  await expect.poll(async () => (await workspace())!.cursor).toBe(cursor + 2);
  await preset.click();
  await expect(drawer.locator('.review-preset-card[aria-pressed="true"]')).toHaveText(
    selectedLabel!
  );
  await page.screenshot({
    path: info.outputPath('annotation-preset-selected.png'),
    fullPage: false,
  });
  await drawer.getByRole('searchbox').press('Escape');
  await dialog
    .getByRole('button', { name: label('gallery.videoReview.undo'), exact: true })
    .click();
  await expect(preset.locator('.review-preset-trigger-value')).toHaveText(previousLabel!);
  await dialog
    .getByRole('button', { name: label('gallery.videoReview.redo'), exact: true })
    .click();
  await expect(preset.locator('.review-preset-trigger-value')).toHaveText(selectedLabel!);
}

for (const variant of [
  { width: 1280, height: 560, locale: 'ru', theme: 'light' },
  { width: 1920, height: 900, locale: 'en', theme: 'dark' },
] as const) {
  test(`native annotation lane, seven templates and history at ${variant.width}x${variant.height}`, async ({
    page,
  }, info) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: variant.width, height: variant.height });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const host = await startHostServer();
    const label = (key: Parameters<typeof translate>[0]) => translate(key, variant.locale);
    const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
    const button = (key: Parameters<typeof translate>[0]) =>
      dialog.getByRole('button', { name: label(key), exact: true });
    const lane = dialog.locator('[data-ui="gallery.videoReview.annotationEffectsLane"]');
    const plates = lane.locator('[data-annotation-effect-id]');
    const workspace = () => readNativeReviewWorkspace(page, 'recording:beta-v1-recording');
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: {
          'sniptale-locale-preference': variant.locale,
          'sniptale-theme-preference': variant.theme,
          sniptale_quick_preview_preferences: {
            rasterPreset: '360p',
            frameRate: '30',
            pausedQuality: 'same',
            showFrameRate: false,
          },
        },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${variant.theme}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await button('gallery.videoReview.advancedEditing').click();
      await expect.poll(async () => (await persistedReviewContent(page))?.zoom.enabled).toBe(true);
      for (const [index, template] of templates.entries()) {
        await dialog
          .locator('[data-review-header-track="annotationEffects"] [data-review-track-select]')
          .click();
        const toggle = button('gallery.videoReview.annotationEffectsAdd');
        if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click();
        const selector = button('gallery.videoReview.annotationEffectsChoose');
        await expect(selector).not.toHaveAttribute('aria-describedby');
        await expect(selector).not.toHaveText(label('gallery.videoReview.annotationEffectsChoose'));
        await expect(lane).toBeInViewport();
        await expect(dialog.locator('[data-ui="gallery.videoReview.timeline"]')).toHaveAttribute(
          'data-active-tool-lane',
          'annotation'
        );
        await expect(dialog.locator('[data-ui="gallery.videoReview.timePlane"]')).toHaveAttribute(
          'data-active-tool-lane',
          'annotation'
        );
        const before = (await workspace())!.cursor;
        await selector.click();
        const choice = page.getByRole('option', { name: template[variant.locale], exact: true });
        await expect(choice).toBeEnabled();
        if (index === 0)
          await page.screenshot({
            path: info.outputPath('annotation-type-before-draw.png'),
            fullPage: false,
          });
        await choice.click();
        expect((await workspace())!.cursor).toBe(before);
        await expect(toggle).toHaveAttribute('aria-pressed', 'true');
        await expect(button('gallery.videoReview.pointerTool')).toHaveAttribute(
          'aria-pressed',
          'false'
        );
        if (index === 0) {
          await lane.focus();
          await page.keyboard.press('v');
          await expect(toggle).toHaveAttribute('aria-pressed', 'false');
          await expect(selector).toHaveCount(0);
          await expect(button('gallery.videoReview.pointerTool')).toHaveAttribute(
            'aria-pressed',
            'true'
          );
          expect((await workspace())!.cursor).toBe(before);
          await toggle.click();
          await expect(selector).not.toHaveText(
            label('gallery.videoReview.annotationEffectsChoose')
          );
          await selector.click();
          await page.getByRole('option', { name: template[variant.locale], exact: true }).click();
        }
        await drawInterval(page, lane, 1, 7, true);
        await expect(selector).toHaveCount(0);
        await expect(toggle).toHaveAttribute('aria-pressed', 'false');
        await expect(button('gallery.videoReview.pointerTool')).toHaveAttribute(
          'aria-pressed',
          'true'
        );
        await expect(plates).toHaveCount(index + 1);
        await expect(
          dialog.locator('[data-ui="gallery.videoReview.annotationInspector"]')
        ).toBeVisible();
        await expect
          .poll(
            async () => (await persistedReviewContent(page))?.annotationEffects?.instances.length
          )
          .toBe(index + 1);
      }
      await button('gallery.videoReview.pointerTool').click();
      await expect(button('gallery.videoReview.annotationEffectsAdd')).toHaveAttribute(
        'aria-pressed',
        'false'
      );
      const saved = await workspace();
      expect(saved?.effectSnapshots).toHaveLength(templates.length);
      const content = await persistedReviewContent(page);
      expect(content?.annotationEffects?.instances).toHaveLength(templates.length);
      for (const instance of content?.annotationEffects?.instances ?? []) {
        expect(instance.start).toBeCloseTo(1, 1);
        expect(instance.end).toBeCloseTo(7, 1);
      }
      expect(
        new Set(
          await plates.evaluateAll((nodes) =>
            nodes.map((node) => node.getAttribute('data-annotation-effect-row'))
          )
        ).size
      ).toBe(templates.length);
      await button('gallery.videoReview.undo').click();
      await expect(plates).toHaveCount(templates.length - 1);
      await button('gallery.videoReview.redo').click();
      await expect(plates).toHaveCount(templates.length);
      const mute = button('gallery.videoReview.annotationEffectsEnabled');
      await mute.click();
      await expect(mute).toHaveAttribute('aria-pressed', 'false');
      await plates.first().click();
      await expect(
        dialog.locator('[data-ui="gallery.videoReview.annotationInspector"]')
      ).toBeVisible();
      await mute.click();
      await expect(mute).toHaveAttribute('aria-pressed', 'true');
      const inspector = dialog.locator('[data-ui="gallery.videoReview.annotationInspector"]');
      const name = inspector.getByRole('textbox', {
        name: variant.locale === 'ru' ? 'Текст' : 'Text',
        exact: true,
      });
      await inspector.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: info.outputPath('annotation-parameters.png'),
        fullPage: false,
      });
      await name.scrollIntoViewIfNeeded();
      const original = await name.inputValue();
      await name.fill('Cancelled native field');
      await name.press('Escape');
      await expect(name).toHaveValue(original);
      const cursor = (await workspace())!.cursor;
      await name.fill('Accepted native field');
      await name.press('Tab');
      await expect
        .poll(
          async () =>
            (await persistedReviewContent(page))?.annotationEffects?.instances[0]?.controls.title
        )
        .toBe('Accepted native field');
      expect((await workspace())!.cursor).toBe(cursor + 1);
      await button('gallery.videoReview.undo').click();
      await expect(name).toHaveValue(original);
      await button('gallery.videoReview.redo').click();
      await expect(name).toHaveValue('Accepted native field');
      await verifyAnnotationControls(page, dialog, variant.locale, info);
      if (variant.width === 1920) {
        const initialWidth = await dialog
          .locator('.review-inspector-scroll')
          .evaluate((node) => Number.parseFloat(getComputedStyle(node).width));
        for (const width of [523, 524, 525]) {
          await resizeInspector(page, dialog, width);
          await name.scrollIntoViewIfNeeded();
          await expect(name).toBeInViewport();
          const scrollOwner = dialog.locator('.review-inspector-scroll');
          await expect
            .poll(() => scrollOwner.evaluate((node) => node.scrollWidth <= node.clientWidth))
            .toBe(true);
          const viewportBounds = (await scrollOwner.boundingBox())!;
          const steppers = await inspector
            .locator('[data-ui="shared.ui.compact-inspector.numeric-stepper"]')
            .all();
          for (const stepper of steppers) {
            const bounds = (await stepper.boundingBox())!;
            expect(bounds.x + bounds.width).toBeLessThanOrEqual(
              viewportBounds.x + viewportBounds.width
            );
          }
          await page.screenshot({
            path: info.outputPath(`annotation-inspector-${width}.png`),
            fullPage: false,
          });
        }
        await resizeInspector(page, dialog, initialWidth);
      }
      await dialog
        .locator('video')
        .first()
        .evaluate((video) => {
          video.currentTime = 3;
        });
      const canvas = dialog.locator(
        '[data-ui="gallery.videoReview.manualPreview"] canvas[data-preview-front="true"]'
      );
      await expect(canvas).toBeVisible();
      await expect
        .poll(() =>
          canvas.evaluate((node) =>
            node
              .getContext('2d')!
              .getImageData(0, 0, node.width, node.height)
              .data.some((value, index) => index % 4 !== 3 && value > 0)
          )
        )
        .toBe(true);
      await page.screenshot({
        path: info.outputPath('annotation-lane-inspector.png'),
        fullPage: false,
      });
      await name.fill('Field accepted by close');
      await dialog
        .locator('header')
        .getByRole('button', { name: label('common.actions.close'), exact: true })
        .click();
      await expect(dialog).toHaveCount(0);
      await expect
        .poll(
          async () =>
            (await persistedReviewContent(page))?.annotationEffects?.instances[0]?.controls.title
        )
        .toBe('Field accepted by close');
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await expect(plates).toHaveCount(templates.length);
      expect((await workspace())?.effectSnapshots).toHaveLength(templates.length);
      if (variant.width === 1280) {
        await page.setViewportSize({ width: 1024, height: 560 });
        const workspaceScroll = dialog.locator('[data-ui="gallery.videoReview.workspaceScroll"]');
        await expect
          .poll(() => workspaceScroll.evaluate((node) => node.scrollWidth > node.clientWidth))
          .toBe(true);
        await workspaceScroll.evaluate((node) => {
          node.scrollLeft = node.scrollWidth;
        });
        await expect(
          dialog
            .locator('header')
            .getByRole('button', { name: label('common.actions.close'), exact: true })
        ).toBeInViewport();
        await page.screenshot({
          path: info.outputPath('annotation-horizontal-scroll-1024.png'),
          fullPage: false,
        });
      }
      expect(errors).toEqual([]);
    } finally {
      await new Promise<void>((resolve, reject) =>
        host.server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
}

for (const locale of ['en', 'ru'] as const) {
  test(`editable text stays on the Gallery annotation lane in ${locale}`, async ({
    page,
  }, info) => {
    test.setTimeout(90_000);
    const size = locale === 'ru' ? { width: 1280, height: 560 } : { width: 1920, height: 900 };
    await page.setViewportSize(size);
    if (locale === 'ru')
      await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }));
    const host = await startHostServer();
    const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
    const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
    const button = (key: Parameters<typeof translate>[0]) =>
      dialog.getByRole('button', { name: label(key), exact: true });
    const lane = dialog.locator('[data-ui="gallery.videoReview.annotationEffectsLane"]');
    const plates = lane.locator('[data-annotation-effect-id]');
    const inspector = dialog.locator('[data-ui="gallery.videoReview.annotationTextInspector"]');
    const text = inspector.getByRole('textbox', {
      name: label('gallery.videoReview.annotationText'),
      exact: true,
    });
    const projectId = () => new URL(page.url()).searchParams.get('mediaId');
    const clip = async () => {
      const id = projectId();
      if (!id) return undefined;
      const workspace = await readNativeReviewWorkspace(page, id);
      if (!workspace) return undefined;
      const document = replayReviewHistory(
        workspace.history,
        workspace.cursor,
        workspace.source,
        reviewDocumentBaseline(workspace)
      );
      return document.advancedContent.annotationEffects?.textClips?.[0];
    };
    const open = async () => {
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await expect(dialog).toBeVisible();
      const bounds = await dialog.boundingBox();
      expect(bounds?.width).toBe(size.width - 24);
      expect(bounds?.height).toBe(size.height - 24);
      expect(bounds?.x).toBeCloseTo(12);
      expect(bounds?.y).toBeCloseTo(12);
    };
    const selectCatalogOption = async (control: Locator, name: string) => {
      await control.click();
      await page.getByRole('option', { name, exact: true }).click();
    };
    const drawer = dialog.locator('[data-ui="gallery.videoReview.presetDrawer"]');
    const templatesTrigger = inspector.getByRole('button', {
      name: label('gallery.videoReview.annotationTextTemplates'),
      exact: true,
    });
    const drawerTemplate = (title: string) =>
      drawer.getByRole('button', { name: title, exact: true });
    const selectPresetOption = async (control: Locator, name: string) => {
      await control.click();
      await expect(drawer).toBeVisible();
      await drawer.getByRole('searchbox').fill(name);
      await drawer.getByRole('button', { name, exact: true }).dblclick();
      await expect(drawer).toBeHidden();
    };
    try {
      await page.addInitScript((locale) => {
        // The HTTP harness resets its chrome.storage mock on navigation. Replay the value that
        // the app actually wrote, as a persistent browser profile does on a new page.
        const saved = sessionStorage.getItem('gallery-template-proof');
        window.__sniptaleHarnessBootstrap = {
          preserveMediaLibrary: true,
          storage: {
            'sniptale-locale-preference': locale,
            'sniptale-theme-preference': locale === 'ru' ? 'dark' : 'light',
            sniptale_quick_preview_preferences: {
              rasterPreset: locale === 'ru' ? 'current' : '360p',
              frameRate: locale === 'ru' ? 'current' : '30',
              pausedQuality: 'same',
              showFrameRate: false,
            },
            ...(saved ? { sniptale_gallery_annotation_text_templates: JSON.parse(saved) } : {}),
          },
        };
      }, locale);
      const theme = locale === 'ru' ? 'dark' : 'light';
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
      await page.reload();
      await open();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await button('gallery.videoReview.advancedEditing').click();
      const subtitles = dialog.locator(
        '[data-review-header-track="text"] [data-review-track-select]'
      );
      await expect(subtitles).toHaveAccessibleName(label('gallery.videoReview.textTrack'));
      await dialog
        .locator('[data-review-header-track="annotationEffects"] [data-review-track-select]')
        .click();
      await button('gallery.videoReview.annotationTextAdd').click();
      await expect(plates).toHaveCount(1);
      await expect(text).toHaveValue(label('gallery.videoReview.annotationTextStarter'));
      await expect.poll(projectId).toMatch(/^recording:quick-project:/);
      await expect.poll(async () => (await clip())?.loop.preset).toBe('none');
      await text.fill('Заголовок 👩🏽‍💻');
      await text.press('Tab');
      await expect.poll(async () => (await clip())?.text).toBe('Заголовок 👩🏽‍💻');

      const video = dialog.locator('[data-ui="gallery.videoReview.stage"] video').first();
      await video.evaluate((node: HTMLVideoElement) => {
        node.currentTime = 0.8;
      });
      await expect.poll(() => video.evaluate((node: HTMLVideoElement) => node.seeking)).toBe(false);
      const selectBuiltinTemplate = (name: 'clean' | 'block' | 'marker') =>
        selectPresetOption(
          templatesTrigger,
          label(`gallery.videoReview.annotationTextTemplate_${name}`)
        );
      const original = (await clip())!;
      await selectBuiltinTemplate('block');
      await expect.poll(clip).toMatchObject({
        text: original.text,
        transform: original.transform,
        start: original.start,
        end: original.end,
        appearance: { background: { mode: 'block' } },
        entrance: { preset: 'fade' },
      });
      await selectBuiltinTemplate('marker');
      await expect.poll(clip).toMatchObject({
        text: original.text,
        transform: original.transform,
        start: original.start,
        end: original.end,
        appearance: { background: { mode: 'marker' } },
        entrance: { preset: 'cascade' },
      });
      await button('gallery.videoReview.undo').click();
      await expect.poll(async () => (await clip())?.appearance?.background.mode).toBe('block');
      await button('gallery.videoReview.redo').click();
      await expect.poll(async () => (await clip())?.appearance?.background.mode).toBe('marker');
      await selectBuiltinTemplate('clean');
      await expect.poll(clip).toEqual(original);
      await expect(templatesTrigger.locator('.review-preset-trigger-value')).toHaveText(
        label('gallery.videoReview.annotationTextTemplate_clean')
      );
      await dialog.locator('.review-inspector-scroll').evaluate((panel) => {
        panel.scrollTop = 0;
      });
      const personalDisclosure = inspector
        .locator('[data-ui="gallery.videoReview.disclosure"]')
        .filter({
          has: page.locator('summary', {
            hasText: label('gallery.videoReview.annotationTextTemplatesPersonal'),
          }),
        });
      const openPersonalTemplates = async () => {
        if ((await personalDisclosure.getAttribute('open')) === null) {
          await personalDisclosure.locator('summary').click();
        }
      };
      await expect(
        dialog.locator('[data-ui="gallery.videoReview.inspector"] header h2')
      ).toHaveText(label('gallery.videoReview.annotationText'));
      await expect(personalDisclosure).not.toHaveAttribute('open', '');
      await openPersonalTemplates();
      const personal = inspector.getByRole('group', {
        name: label('gallery.videoReview.annotationTextTemplatesPersonal'),
        exact: true,
      });
      const saveAs = personal.getByRole('button', {
        name: label('gallery.videoReview.annotationTextTemplateSave'),
        exact: true,
      });
      await expect(saveAs).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: info.outputPath('text-template-picker.png'), fullPage: false });

      const move = dialog.getByRole('button', {
        name: label('gallery.videoReview.annotationTextMove'),
      });
      await move.scrollIntoViewIfNeeded();
      const body = await move.boundingBox();
      if (!body) throw new Error('Missing selected text geometry');
      const stage = await dialog.locator('[data-ui="gallery.videoReview.stage"]').boundingBox();
      expect(body.width).toBeLessThan(stage!.width * 0.45);
      const appearanceTab = inspector.getByRole('tab', {
        name: label('gallery.videoReview.annotationTextAppearance'),
        exact: true,
      });
      await appearanceTab.click();
      const alignment = inspector.getByRole('button', {
        name: label('gallery.videoReview.annotationTextAlign'),
        exact: true,
      });
      await selectCatalogOption(alignment, label('gallery.videoReview.annotationTextAlignLeft'));
      await expect.poll(async () => (await clip())?.appearance?.align).toBe('left');
      await inspector
        .getByRole('tab', { name: label('gallery.videoReview.annotationText') })
        .click();
      await expect(templatesTrigger.locator('.review-preset-trigger-value')).toHaveText(
        label('gallery.videoReview.annotationTextTemplate_clean')
      );
      await appearanceTab.click();
      const leftAligned = (await move.boundingBox())!;
      expect(Math.abs(leftAligned.x - body.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(leftAligned.width - body.width)).toBeLessThanOrEqual(1);
      await selectCatalogOption(alignment, label('gallery.videoReview.annotationTextAlignCenter'));
      await expect.poll(async () => (await clip())?.appearance?.align).toBe('center');
      const x = body.x + body.width / 2;
      const y = body.y + body.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 18, y + 10, { steps: 4 });
      await page.mouse.up();
      await expect.poll(async () => (await clip())?.transform.x ?? 0).toBeGreaterThan(0.15);
      const moved = (await move.boundingBox())!;
      expect(Math.abs(moved.x - body.x - 18)).toBeLessThanOrEqual(2);
      expect(Math.abs(moved.y - body.y - 10)).toBeLessThanOrEqual(2);
      expect(Math.abs(moved.width - body.width)).toBeLessThanOrEqual(1);

      const before = (await clip())!;
      await plates.first().press('ArrowRight');
      await expect.poll(async () => (await clip())?.start ?? -1).toBeGreaterThan(before.start);
      const afterMove = (await clip())!;
      const edge = plates.first().locator('[data-annotation-effect-edge="end"]');
      await edge.scrollIntoViewIfNeeded();
      const trim = await edge.boundingBox();
      if (!trim) throw new Error('Missing text resize handle');
      const edgeX = trim.x + trim.width / 2;
      const edgeY = trim.y + trim.height / 2;
      await page.mouse.move(edgeX, edgeY);
      await page.mouse.down();
      await page.mouse.move(edgeX + 32, edgeY, { steps: 6 });
      await page.mouse.up();
      await expect.poll(async () => (await clip())?.end ?? -1).toBeGreaterThan(afterMove.end);
      await expect.poll(async () => (await clip())?.start).toBe(afterMove.start);

      const animationTab = inspector.getByRole('tab', {
        name: label('gallery.videoReview.annotationTextMotion'),
        exact: true,
      });
      if (await animationTab.isVisible()) await animationTab.click();
      const duration = (phase: 'Entrance' | 'Exit') =>
        inspector
          .getByRole('group', {
            name: label(`gallery.videoReview.annotationText${phase}`),
            exact: true,
          })
          .getByRole('textbox', {
            name: label('gallery.videoReview.annotationTextPhaseTime'),
            exact: true,
          });
      const changeNumber = async (field: Locator, en: string) => {
        await field.fill(en);
        await field.press('Tab');
      };
      const phases = inspector
        .getByRole('group', {
          name: label('gallery.videoReview.annotationTextMotion'),
          exact: true,
        })
        .locator('[data-segment-face]');
      await expect(phases).toHaveCount(3);
      await expect(phases.first()).toHaveAttribute('aria-pressed', 'true');
      await selectPresetOption(
        inspector.getByRole('button', {
          name: label('gallery.videoReview.annotationTextEntrance'),
          exact: true,
        }),
        label('gallery.videoReview.annotationTextPreset_cascade')
      );
      await changeNumber(duration('Entrance'), '0.62');
      await phases.nth(1).press('Enter');
      await expect(duration('Entrance')).toHaveCount(0);
      await selectPresetOption(
        inspector.getByRole('button', {
          name: label('gallery.videoReview.annotationTextHold'),
          exact: true,
        }),
        label('gallery.videoReview.annotationTextPreset_shine')
      );
      await changeNumber(
        inspector.getByRole('textbox', {
          name: label('gallery.videoReview.annotationTextPeriod'),
          exact: true,
        }),
        '2.25'
      );
      await phases.nth(2).click();
      await selectPresetOption(
        inspector.getByRole('button', {
          name: label('gallery.videoReview.annotationTextExit'),
          exact: true,
        }),
        label('gallery.videoReview.annotationTextPreset_blur')
      );
      await changeNumber(duration('Exit'), '0.48');
      await expect(inspector.locator('fieldset.review-text-motion-phase')).toHaveCount(1);
      await expect(inspector.locator('.review-annotation-dependent')).toHaveCount(1);
      for (const [index, preset] of (['cascade', 'shine', 'blur'] as const).entries()) {
        await expect(phases.nth(index)).toContainText(
          label(`gallery.videoReview.annotationTextPreset_${preset}`)
        );
      }
      if (size.width === 1920) {
        const scrollOwner = dialog.locator('.review-inspector-scroll');
        const initialWidth = await scrollOwner.evaluate((node) =>
          Number.parseFloat(getComputedStyle(node).width)
        );
        for (const width of [320, 523, 524, 525, 800]) {
          await resizeInspector(page, dialog, width, scrollOwner, width === 800 ? 1 : 0);
          await expect
            .poll(() => scrollOwner.evaluate((node) => node.scrollWidth <= node.clientWidth))
            .toBe(true);
        }
        await resizeInspector(page, dialog, initialWidth);
      }
      await expect.poll(clip).toMatchObject({
        entrance: { preset: 'cascade', duration: 0.62 },
        loop: { preset: 'shine', period: 2.25 },
        exit: { preset: 'blur', duration: 0.48 },
      });
      await video.evaluate((node: HTMLVideoElement) => {
        node.currentTime = 1.2;
      });
      await expect.poll(() => video.evaluate((node: HTMLVideoElement) => node.seeking)).toBe(false);
      const rendered = dialog.locator('canvas[data-preview-front="true"]');
      await expect(rendered).toBeVisible();
      await expect
        .poll(() =>
          rendered.evaluate((node: HTMLCanvasElement) => {
            const readback = document.createElement('canvas');
            readback.width = node.width;
            readback.height = node.height;
            const context = readback.getContext('2d')!;
            context.drawImage(node, 0, 0);
            const pixels = context.getImageData(
              0,
              Math.floor(node.height / 3),
              node.width,
              Math.floor(node.height / 3)
            ).data;
            let bright = 0;
            for (let i = 0; i < pixels.length; i += 4)
              if (pixels[i]! > 190 && pixels[i + 1]! > 180 && pixels[i + 2]! > 160) bright++;
            return bright;
          })
        )
        .toBeGreaterThan(30);
      await page.screenshot({
        path: info.outputPath('animated-text-inspector.png'),
        fullPage: false,
      });
      await button('gallery.videoReview.undo').click();
      await expect.poll(async () => (await clip())?.exit.duration).toBe(0.35);
      await button('gallery.videoReview.redo').click();
      await expect.poll(async () => (await clip())?.exit.duration).toBe(0.48);

      await button('gallery.videoReview.annotationEffectsAdd').click();
      await dialog
        .locator('[data-ui="gallery.videoReview.presetDrawer"]')
        .getByRole('button', { name: templates[2][locale], exact: true })
        .dblclick();
      await expect(plates).toHaveCount(2);
      await expect(
        dialog.locator('[data-ui="gallery.videoReview.annotationInspector"]')
      ).toBeVisible();
      await plates.filter({ hasText: 'Заголовок' }).click();
      await expect(inspector).toBeVisible();
      const placement = inspector.getByRole('tab', {
        name: label('gallery.videoReview.annotationPlacement'),
      });
      const attachment = inspector.getByRole('button', {
        name: label('gallery.videoReview.annotationAttachment'),
        exact: true,
      });
      const screen = label('gallery.videoReview.annotationViewportAttachment');
      const content = label('gallery.videoReview.annotationContentAttachment');
      const beforeAttachment = await clip();
      await placement.click();
      await expect(attachment).toHaveText(screen);
      await selectCatalogOption(attachment, content);
      await expect.poll(async () => (await clip())?.attachment).toBe('content');
      await expect(attachment).toHaveText(content);
      const firstContent = await clip();
      await button('gallery.videoReview.undo').click();
      await expect.poll(clip).toEqual(beforeAttachment);
      await button('gallery.videoReview.redo').click();
      await expect.poll(clip).toEqual(firstContent);
      if (!(await attachment.isVisible())) await placement.click();
      await selectCatalogOption(attachment, screen);
      await expect.poll(async () => (await clip())?.attachment).toBe('viewport');
      await selectCatalogOption(attachment, content);
      await expect.poll(async () => (await clip())?.attachment).toBe('content');
      const positionX = inspector.getByRole('textbox', {
        name: label('gallery.videoReview.annotationX'),
        exact: true,
      });
      await positionX.fill('25');
      await positionX.press('Enter');
      await expect.poll(async () => (await clip())?.transform.x).toBeCloseTo(0.25, 4);
      await page.screenshot({ path: info.outputPath('text-placement.png'), fullPage: false });
      const saved = await clip();
      const savedProject = projectId();
      await page.goto(
        `${host.origin}${GALLERY_HARNESS_PATH}?mediaId=${encodeURIComponent(savedProject!)}&mode=edit`
      );
      await expect(dialog).toBeVisible();
      await plates.filter({ hasText: 'Заголовок' }).click();
      await expect(inspector).toBeVisible();
      await expect.poll(clip).toEqual(saved);
      await placement.click();
      await expect(attachment).toHaveText(content);

      if (await appearanceTab.isVisible()) await appearanceTab.click();
      await selectCatalogOption(
        inspector.getByRole('button', {
          name: label('gallery.videoReview.annotationTextWeight'),
          exact: true,
        }),
        '800'
      );
      await expect.poll(async () => (await clip())?.appearance?.weight).toBe(800);
      const custom = (await clip())!;
      await page.screenshot({ path: info.outputPath('text-style-controls.png'), fullPage: false });
      await inspector
        .getByRole('tab', { name: label('gallery.videoReview.annotationText') })
        .click();
      await openPersonalTemplates();
      await saveAs.click();
      const name = personal.getByRole('textbox', {
        name: label('gallery.videoReview.annotationTextTemplateName'),
        exact: true,
      });
      await expect(name).toBeFocused();
      await name.press('Escape');
      await expect(name).toHaveCount(0);
      await expect(saveAs).toBeFocused();
      await saveAs.click();
      await name.fill('Мой титр');
      const confirmSave = personal.getByRole('button', {
        name: label('gallery.videoReview.annotationTextTemplateConfirm'),
        exact: true,
      });
      await expect(confirmSave).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: info.outputPath('text-template-save.png'), fullPage: false });
      await confirmSave.click();
      await expect(name).toHaveCount(0);
      await page.evaluate(() => {
        const profile = window.__sniptaleHarness?.getStorageState();
        const saved = profile?.['sniptale_gallery_annotation_text_templates'];
        if (!saved) throw new Error('Missing profile template write');
        sessionStorage.setItem('gallery-template-proof', JSON.stringify(saved));
      });
      await page.goto(
        `${host.origin}${GALLERY_HARNESS_PATH}?mediaId=${encodeURIComponent(savedProject!)}&mode=edit`
      );
      await expect(dialog).toBeVisible();
      await button('gallery.videoReview.moreActions').click();
      await page
        .getByRole('menuitem', {
          name: label('videoEditor.app.newProjectAction'),
          exact: true,
        })
        .click();
      const advanced = button('gallery.videoReview.advancedEditing');
      await advanced.click();
      await dialog
        .locator('[data-review-header-track="annotationEffects"] [data-review-track-select]')
        .click();
      await button('gallery.videoReview.annotationTextAdd').click();
      await selectPresetOption(templatesTrigger, 'Мой титр');
      await text.fill('Новый проект');
      await text.press('Tab');
      await expect.poll(projectId).not.toBe(savedProject);
      await expect.poll(clip).toMatchObject({
        text: 'Новый проект',
        color: custom.color,
        fontSize: custom.fontSize,
        appearance: custom.appearance,
        entrance: custom.entrance,
        loop: custom.loop,
        exit: custom.exit,
      });
      const reused = await clip();
      await openPersonalTemplates();
      const update = personal.getByRole('button', {
        name: label('gallery.videoReview.annotationTextTemplateUpdate'),
        exact: true,
      });
      await update.click();
      const target = label('gallery.videoReview.annotationTextTemplateUpdateTarget').replace(
        '{name}',
        'Мой титр'
      );
      await expect(personal.getByRole('form', { name: target, exact: true })).toBeVisible();
      await expect(name).toHaveValue('Мой титр');
      await name.fill('Мой титр 2');
      await personal
        .getByRole('button', {
          name: label('gallery.videoReview.annotationTextTemplateConfirmUpdate'),
          exact: true,
        })
        .click();
      await expect(name).toHaveCount(0);
      await expect(templatesTrigger.locator('.review-preset-trigger-value')).toHaveText(
        'Мой титр 2'
      );
      await templatesTrigger.click();
      await expect(drawer).toBeVisible();
      await expect(drawerTemplate('Мой титр 2')).toBeVisible();
      await expect(drawerTemplate('Мой титр')).toHaveCount(0);
      await drawer.getByRole('searchbox').press('Escape');
      await expect(drawer).toBeHidden();
      await expect.poll(clip).toEqual(reused);
      const deleteTemplate = personal.getByRole('button', {
        name: label('gallery.videoReview.annotationTextTemplateDelete'),
        exact: true,
      });
      await deleteTemplate.click();
      await expect(deleteTemplate).toHaveCount(0);
      await templatesTrigger.click();
      await expect(drawer).toBeVisible();
      await expect(drawerTemplate('Мой титр 2')).toHaveCount(0);
      await drawer.getByRole('searchbox').press('Escape');
      await expect(drawer).toBeHidden();
      const newSaved = await clip();
      await page.evaluate(() => {
        const profile = window.__sniptaleHarness?.getStorageState();
        sessionStorage.setItem(
          'gallery-template-proof',
          JSON.stringify(profile?.['sniptale_gallery_annotation_text_templates'])
        );
      });
      await page.reload();
      await expect(dialog).toBeVisible();
      await plates.filter({ hasText: 'Новый проект' }).click();
      await templatesTrigger.click();
      await expect(drawer).toBeVisible();
      await expect(drawerTemplate('Мой титр 2')).toHaveCount(0);
      await drawer.getByRole('searchbox').press('Escape');
      await expect(drawer).toBeHidden();
      await expect.poll(clip).toEqual(newSaved);
    } finally {
      await new Promise<void>((resolve, reject) =>
        host.server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
}

test('previews localized text motion and keeps the visual preset after editing an annotation', async ({
  page,
}, info) => {
  const host = await startHostServer();
  const locale = page.viewportSize()!.width === 1280 ? 'ru' : 'en';
  const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
  const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
  const button = (key: Parameters<typeof translate>[0]) =>
    dialog.getByRole('button', { name: label(key), exact: true });
  const drawer = dialog.locator('[data-ui="gallery.videoReview.presetDrawer"]');
  const fixtureTitle = 'Frame preset proof — extended catalog title';
  try {
    await applyHarnessBootstrap(page, {
      preserveMediaLibrary: true,
      storage: { 'sniptale-locale-preference': locale },
    });
    await page.addInitScript(() => {
      const original = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (text, x, y, maxWidth) {
        if (this.canvas.closest('.review-preset-text')) this.canvas.dataset['sampleText'] = text;
        if (maxWidth === undefined) original.call(this, text, x, y);
        else original.call(this, text, x, y, maxWidth);
      };
    });
    await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}`);
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
    await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
    const source = JSON.parse(
      await readFile(
        'apps/extension/public/video-effects/animations/frame.sniptale-animation.json',
        'utf8'
      )
    );
    const heavyLabel = { en: 'Thick border', ru: 'Толстая рамка' };
    const heavy = {
      ...source.controlPresets[0],
      id: 'heavy-stroke',
      label: heavyLabel,
      style: { id: 'heavy-stroke', label: heavyLabel },
      values: { stroke: 15 },
    };
    const longControlLabel = {
      en: 'Extended frame outline entrance and fade animation profile',
      ru: 'Расширенный профиль анимации появления и затухания контура рамки',
    };
    const motionControl = {
      id: 'motionProfile',
      label: longControlLabel,
      group: 'animation',
      kind: 'text',
      presentation: 'dropdown',
      defaultValue: 'draw',
      options: [
        { value: 'draw', label: { en: 'Draw', ru: 'Прорисовка' } },
        { value: 'fade', label: { en: 'Fade', ru: 'Плавное появление' } },
      ],
    };
    await page.goto(`${host.origin}${SETTINGS_HARNESS_PATH}?section=video-effects`);
    const chooser = page.waitForEvent('filechooser');
    await page
      .locator('[data-ui="settings.video-effects"]')
      .getByRole('button', { name: label('videoEditor.effectsLibrary.importMany'), exact: true })
      .click();
    await (
      await chooser
    ).setFiles({
      name: 'frame-preset-proof.sniptale-animation.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({
          ...source,
          id: 'frame-preset-proof',
          label: { en: fixtureTitle, ru: fixtureTitle },
          controls: [...source.controls, motionControl],
          controlPresets: [...source.controlPresets, heavy],
        })
      ),
    });
    await expect(
      page.locator('[data-settings-collection-item]').filter({ hasText: fixtureTitle })
    ).toBeVisible();
    await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}`);
    await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
    await page.locator('[data-ui="gallery.videoReview.enter"]').click();
    await button('gallery.videoReview.advancedEditing').click();
    await dialog
      .locator('[data-review-header-track="annotationEffects"] [data-review-track-select]')
      .click();
    const trigger = button('gallery.videoReview.annotationEffectsAdd');
    const stageVideo = dialog.locator('[data-ui="gallery.videoReview.stage"] video').first();
    const inspectorHost = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
    const typeChoice = drawer.getByRole('button', { name: fixtureTitle, exact: true });
    const search = drawer.getByRole('searchbox');
    const placed = dialog.locator(
      '[data-ui="gallery.videoReview.annotationEffectsLane"] [data-annotation-effect-id]'
    );
    await trigger.press('Space');
    await expect(inspectorHost.locator('.review-preset-drawer')).toBeVisible();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await expect(search).toBeFocused();
    expect(await stageVideo.evaluate((video: HTMLVideoElement) => video.paused)).toBe(true);
    const shortChoice = drawer.getByRole('button', { name: templates[2][locale], exact: true });
    const shortLabel = shortChoice.locator('.review-preset-card-label');
    await expect(shortLabel).toHaveCSS('white-space', 'nowrap');
    await expect(shortLabel).toHaveCSS('text-overflow', 'ellipsis');
    expect(await shortLabel.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await shortChoice.hover();
    await expect(shortChoice).not.toHaveAttribute('title');
    await search.fill(fixtureTitle);
    await expect(typeChoice.locator('canvas')).toHaveAttribute('data-preview-state', 'ready');
    const longLabel = typeChoice.locator('.review-preset-card-label');
    await expect(longLabel).toHaveCSS('white-space', 'nowrap');
    await expect(longLabel).toHaveCSS('text-overflow', 'ellipsis');
    await expect(longLabel).toHaveCSS('overflow-x', 'hidden');
    expect(await longLabel.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
    await expect(typeChoice).not.toHaveAttribute('title');
    await typeChoice.hover();
    await expect(typeChoice).toHaveAttribute('title', fixtureTitle);
    await page.screenshot({
      path: info.outputPath('annotation-toolbar-catalog.png'),
      fullPage: false,
      animations: 'disabled',
    });
    const scroll = drawer.locator('.review-preset-scroll');
    const fits = () => scroll.evaluate((node) => node.scrollWidth <= node.clientWidth);
    if (locale === 'en') {
      const initialWidth = await drawer.evaluate((node) =>
        Number.parseFloat(getComputedStyle(node).width)
      );
      for (const width of [523, 524, 525]) {
        await resizeInspector(page, dialog, width, drawer);
        await expect.poll(fits).toBe(true);
        await expect(drawer.locator('footer')).toBeInViewport();
      }
      await page.screenshot({
        path: info.outputPath('annotation-toolbar-catalog-525.png'),
        fullPage: false,
        animations: 'disabled',
      });
      await resizeInspector(page, dialog, initialWidth, drawer);
    } else {
      await page.setViewportSize({ width: 1180, height: 560 });
      await expect.poll(fits).toBe(true);
      await expect(drawer.locator('footer')).toBeInViewport();
      await page.setViewportSize({ width: 1280, height: 560 });
    }
    await typeChoice.click();
    await expect(placed).toHaveCount(0);
    await drawer.getByRole('button', { name: label('common.actions.cancel'), exact: true }).click();
    await expect(trigger).toBeFocused();
    await expect(placed).toHaveCount(0);

    await trigger.click();
    await button('gallery.videoReview.annotationTextAdd').focus();
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(placed).toHaveCount(0);

    await trigger.click();
    await typeChoice.click();
    await drawer
      .locator('header')
      .getByRole('button', { name: label('gallery.videoReview.presetDrawerApply'), exact: true })
      .click();
    await expect(placed).toHaveCount(1);
    const inspector = dialog.locator('[data-ui="gallery.videoReview.annotationInspector"]');
    await expect(inspector).toBeVisible();
    await expect(dialog.locator('[data-ui="gallery.videoReview.inspector"] header h2')).toHaveText(
      fixtureTitle
    );
    const appearance = inspector.getByRole('tab', {
      name: label('videoEditor.effectsLibrary.objectAppearance'),
      exact: true,
    });
    if (await appearance.isVisible()) await appearance.click();
    const preset = button('gallery.videoReview.annotationPresets');
    const initialPreset = await preset.locator('.review-preset-trigger-value').textContent();
    await preset.click();
    const choice = drawer.locator('button[data-preset-value="midnight-blue"]');
    for (const [id, warm] of [
      ['midnight-blue', false],
      ['midnight-amber', true],
    ] as const) {
      const preview = drawer.locator(`button[data-preset-value="${id}"] canvas`);
      await expect(preview).toHaveAttribute('data-preview-state', 'ready');
      const coloredSpan = await preview.evaluate((canvas: HTMLCanvasElement, warm) => {
        const pixels = canvas
          .getContext('2d')!
          .getImageData(0, 0, canvas.width, canvas.height).data;
        let left = canvas.width;
        let right = 0;
        for (let index = 0; index < pixels.length; index += 4) {
          const delta = pixels[index]! - pixels[index + 2]!;
          if (pixels[index + 3]! < 80 || (warm ? delta : -delta) < 40) continue;
          const x = (index / 4) % canvas.width;
          left = Math.min(left, x);
          right = Math.max(right, x);
        }
        return right - left;
      }, warm);
      expect(coloredSpan).toBeGreaterThan(80);
    }
    const chosen = await choice.textContent();
    await choice.dblclick();
    await expect(preset.locator('.review-preset-trigger-value')).toHaveText(chosen!);
    const accent = dialog.locator('[data-effect-control-id="accent"]');
    const changeAccent = async (color: string) => {
      const field = accent.locator('[data-ui="shared.ui.color-selector.value-trigger"]');
      await field.click();
      const hex = accent.locator('input[aria-label]').first();
      await hex.fill(color);
      await hex.press('Enter');
      await expect(field).toContainText(color);
    };
    await changeAccent('#123456');
    await expect(preset.locator('.review-preset-trigger-value')).toHaveText(chosen!);
    await preset.click();
    await expect(choice).toHaveAttribute('aria-pressed', 'true');
    await expect(choice.locator('canvas')).toHaveAttribute('data-preview-state', 'ready');
    await page.screenshot({
      path: info.outputPath('visual-preset-after-edit.png'),
      fullPage: false,
      animations: 'disabled',
    });
    await drawer.getByRole('searchbox').press('Escape');
    const undo = button('gallery.videoReview.undo');
    await undo.click();
    await expect(preset.locator('.review-preset-trigger-value')).toHaveText(chosen!);
    await undo.click();
    await expect(preset.locator('.review-preset-trigger-value')).toHaveText(initialPreset!);
    await changeAccent('#654321');
    await expect(preset.locator('.review-preset-trigger-value')).toHaveText(initialPreset!);
    await preset.click();
    await choice.dblclick();
    await expect(preset.locator('.review-preset-trigger-value')).toHaveText(chosen!);
    await preset.click();
    await drawer.locator('button[data-preset-value="heavy-stroke"]').dblclick();
    await expect(preset.locator('.review-preset-trigger-value')).toHaveText(heavyLabel[locale]);
    await expect(
      accent.locator('[data-ui="shared.ui.color-selector.value-trigger"]')
    ).toContainText(/#73acff/i);

    const animationTab = inspector.getByRole('tab', {
      name: label('videoEditor.effectsLibrary.objectAnimation'),
      exact: true,
    });
    if (await animationTab.isVisible()) await animationTab.click();
    await inspector.getByRole('button', { name: longControlLabel[locale], exact: true }).click();
    await expect(drawer).toBeVisible();
    const drawerHeading = drawer.locator('.review-preset-header h2');
    await expect(drawerHeading).toHaveText(longControlLabel[locale]);
    await expect(drawerHeading).toHaveCSS('white-space', 'nowrap');
    await expect(drawerHeading).toHaveCSS('text-overflow', 'ellipsis');
    await expect(drawerHeading).toHaveCSS('overflow-x', 'hidden');
    expect(await drawerHeading.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
    await expect(drawerHeading).not.toHaveAttribute('title');
    await drawerHeading.hover();
    await expect(drawerHeading).toHaveAttribute('title', longControlLabel[locale]);
    await drawer.getByRole('searchbox').press('Escape');
    await expect(drawer).toBeHidden();

    await button('gallery.videoReview.annotationTextAdd').click();
    const text = dialog.locator('[data-ui="gallery.videoReview.annotationTextInspector"]');
    await expect(text).toBeVisible();
    const motion = text.getByRole('tab', {
      name: label('gallery.videoReview.annotationTextMotion'),
      exact: true,
    });
    if (await motion.isVisible()) await motion.click();
    await text
      .getByRole('button', {
        name: label('gallery.videoReview.annotationTextEntrance'),
        exact: true,
      })
      .click();
    const fade = drawer.locator('button[data-preset-value="fade"]');
    await expect(fade.locator('canvas')).toHaveAttribute(
      'data-sample-text',
      label('gallery.videoReview.annotationTextSample')
    );
    await page.screenshot({
      path: info.outputPath('localized-motion-preview.png'),
      fullPage: false,
      animations: 'disabled',
    });
    await drawer.getByRole('searchbox').press('Escape');
    await expect(drawer).toBeHidden();

    await text
      .locator('[data-property-segments]:has(+ .review-text-motion-phase) button')
      .nth(1)
      .click();
    const hold = text.getByRole('button', {
      name: label('gallery.videoReview.annotationTextHold'),
      exact: true,
    });
    await expect(hold).toBeVisible();
    expect((await hold.boundingBox())!.height).toBeGreaterThanOrEqual(68);
    await expect(hold.locator('.review-preset-trigger-value')).toHaveText(
      label('gallery.videoReview.annotationTextPreset_none')
    );
    await expect(hold.locator('.review-preset-trigger-frame canvas')).toHaveAttribute(
      'data-sample-text',
      label('gallery.videoReview.annotationTextSample')
    );
    await hold.click();
    await expect(drawer).toBeVisible();
    await expect(drawer.locator('.review-preset-header h2')).toHaveText(
      label('gallery.videoReview.annotationTextHold')
    );
    await expect(drawer.locator('.review-preset-count')).toHaveText('7');
    const shine = drawer.locator('button[data-preset-value="shine"]');
    const shineCanvas = shine.locator('canvas');
    await expect(shineCanvas).toHaveAttribute(
      'data-sample-text',
      label('gallery.videoReview.annotationTextSample')
    );
    const staticShineFrame = await shineCanvas.evaluate((node: HTMLCanvasElement) =>
      node.toDataURL()
    );
    await shine.hover();
    await expect
      .poll(() => shineCanvas.evaluate((node: HTMLCanvasElement) => node.toDataURL()))
      .not.toBe(staticShineFrame);
    await page.screenshot({
      path: info.outputPath('localized-hold-preview.png'),
      fullPage: false,
      animations: 'disabled',
    });
    await shine.click();
    await drawer.locator('.review-preset-header .review-preset-apply').click();
    await expect(drawer).toBeHidden();
    await expect(hold.locator('.review-preset-trigger-value')).toHaveText(
      label('gallery.videoReview.annotationTextPreset_shine')
    );
    const period = text.getByRole('textbox', {
      name: label('gallery.videoReview.annotationTextPeriod'),
      exact: true,
    });
    const amount = text.getByRole('textbox', {
      name: label('gallery.videoReview.annotationTextAmount'),
      exact: true,
    });
    await period.fill('2.25');
    await period.press('Tab');
    await amount.fill('65');
    await amount.press('Tab');
    const savedPeriod = await period.inputValue();
    const savedAmount = await amount.inputValue();
    expect(Number(savedPeriod.replace(',', '.'))).toBeCloseTo(2.25, 2);
    expect(Number(savedAmount.replace(',', '.'))).toBeCloseTo(65, 2);
    await hold.click();
    await drawer.locator('button[data-preset-value="pulse"]').click();
    await drawer.getByRole('button', { name: label('common.actions.cancel'), exact: true }).click();
    await expect(drawer).toBeHidden();
    await expect(hold.locator('.review-preset-trigger-value')).toHaveText(
      label('gallery.videoReview.annotationTextPreset_shine')
    );
    await expect(period).toHaveValue(savedPeriod);
    await expect(amount).toHaveValue(savedAmount);
    await hold.click();
    await drawer.locator('button[data-preset-value="pulse"]').dblclick();
    await expect(drawer).toBeHidden();
    await expect(hold.locator('.review-preset-trigger-value')).toHaveText(
      label('gallery.videoReview.annotationTextPreset_pulse')
    );
    await expect(period).toHaveValue(savedPeriod);
    await expect(amount).toHaveValue(savedAmount);
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

async function selectAnnotationRulerRange(page: Page, dialog: Locator, start: number, end: number) {
  const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
  await ruler.scrollIntoViewIfNeeded();
  const bounds = await ruler.boundingBox();
  if (!bounds) throw new Error('Timeline ruler is absent');
  const y = bounds.y + Math.min(15, bounds.height / 2);
  await page.mouse.move(bounds.x + (bounds.width * start) / 12, y);
  await page.mouse.down();
  await page.mouse.move(bounds.x + (bounds.width * end) / 12, y, { steps: 8 });
  await page.mouse.up();
}

async function closeAnnotationReviewDialog(page: Page, dialog: Locator, locale: 'ru' | 'en') {
  const moreActions = translate('gallery.videoReview.moreActions', locale);
  await dialog.getByRole('button', { name: moreActions, exact: true }).click();
  await page
    .getByRole('menu', { name: moreActions, exact: true })
    .getByRole('menuitem', { name: translate('common.actions.close', locale), exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
}

async function visibleHandlePoint(handle: Locator) {
  await handle.scrollIntoViewIfNeeded();
  await expect(handle).toBeVisible();
  return handle.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    let left = Math.max(0, rect.left);
    let right = Math.min(innerWidth, rect.right);
    let top = Math.max(0, rect.top);
    let bottom = Math.min(innerHeight, rect.bottom);
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      if (style.display === 'contents') continue;
      const clip = parent.getBoundingClientRect();
      if (/auto|scroll|hidden|clip/.test(style.overflowX)) {
        left = Math.max(left, clip.left);
        right = Math.min(right, clip.right);
      }
      if (/auto|scroll|hidden|clip/.test(style.overflowY)) {
        top = Math.max(top, clip.top);
        bottom = Math.min(bottom, clip.bottom);
      }
      if (style.position === 'fixed') break;
    }
    const xs = [(left + right) / 2, Math.ceil(left) + 1, Math.floor(right) - 1].filter(
      (x) => x > left && x < right
    );
    const ys = [(top + bottom) / 2, Math.ceil(top) + 1, Math.floor(bottom) - 1].filter(
      (y) => y > top && y < bottom
    );
    let lastHit = 'none';
    for (const y of ys) {
      for (const x of xs) {
        const hit = document.elementFromPoint(x, y);
        if (hit && (hit === node || node.contains(hit))) return { x, y };
        const dataUi = hit?.getAttribute('data-ui');
        lastHit = hit
          ? `${hit.tagName.toLowerCase()}${dataUi ? `[data-ui="${dataUi}"]` : ''}`
          : 'null';
      }
    }
    throw new Error(`Annotation resize handle is obscured (last elementFromPoint: ${lastHit})`);
  });
}

for (const variant of [
  { width: 1280, height: 560, locale: 'ru', theme: 'light', lowerThird: 'Имя и должность' },
  { width: 1920, height: 900, locale: 'en', theme: 'dark', lowerThird: 'Name and role' },
] as const) {
  test(
    'annotation phase tempo edits, undo/redo, trim and reopen at ' +
      `${variant.width}x${variant.height} ${variant.locale}`,
    async ({ page }, info) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width: variant.width, height: variant.height });
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const host = await startHostServer();
      const label = (key: Parameters<typeof translate>[0]) => translate(key, variant.locale);
      const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
      const button = (key: Parameters<typeof translate>[0]) =>
        dialog.getByRole('button', { name: label(key), exact: true });
      const lane = dialog.locator('[data-ui="gallery.videoReview.annotationEffectsLane"]');
      const plates = lane.locator('[data-annotation-effect-id]');
      const inspector = dialog.locator('[data-ui="gallery.videoReview.annotationInspector"]');
      const workspace = () => readFixtureReviewWorkspace(page);
      const instance = async () =>
        (await persistedReviewContent(page))?.annotationEffects?.instances[0];
      const phaseField = (phase: 'enter' | 'hold' | 'exit', key: Parameters<typeof translate>[0]) =>
        inspector
          .locator(`[data-annotation-phase-tempo="${phase}"]`)
          .getByRole('textbox', { name: label(key), exact: true });
      const readNumber = async (field: Locator) =>
        Number((await field.inputValue()).replace(',', '.'));
      try {
        await applyHarnessBootstrap(page, {
          preserveMediaLibrary: true,
          storage: {
            'sniptale-locale-preference': variant.locale,
            'sniptale-theme-preference': variant.theme,
            sniptale_quick_preview_preferences: {
              rasterPreset: '360p',
              frameRate: '30',
              pausedQuality: 'same',
              showFrameRate: false,
            },
          },
        });
        await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${variant.theme}`);
        await page.locator('[data-ui="gallery.page.root"]').waitFor();
        await seedReviewVideo(page, 'review-vp8-opus.webm', {
          width: 160,
          height: 90,
          duration: 12,
        });
        await page.reload();
        await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
        await page.locator('[data-ui="gallery.videoReview.enter"]').click();
        await expect(dialog).toBeVisible();
        await button('gallery.videoReview.advancedEditing').click();
        await expect.poll(async () => (await workspace())?.advanced.ui.mode).toBe('advanced');
        await expect
          .poll(async () => (await persistedReviewContent(page))?.zoom.enabled)
          .toBe(true);
        await expect
          .poll(() => new URL(page.url()).searchParams.get('mediaId'))
          .toMatch(/^recording:quick-project:/);
        const projectId = new URL(page.url()).searchParams.get('mediaId')!;

        await dialog
          .locator('[data-review-header-track="annotationEffects"] [data-review-track-select]')
          .click();
        await selectAnnotationRulerRange(page, dialog, 1, 7);
        const drawer = dialog.locator('[data-ui="gallery.videoReview.presetDrawer"]');
        await button('gallery.videoReview.annotationEffectsAdd').click();
        await expect(drawer).toBeVisible();
        const lowerThirdChoice = drawer.getByRole('button', {
          name: variant.lowerThird,
          exact: true,
        });
        await expect(lowerThirdChoice).toBeEnabled();
        await lowerThirdChoice.dblclick();
        await expect(drawer).toBeHidden();
        await expect(plates).toHaveCount(1);
        await expect(inspector).toBeVisible();
        await expect
          .poll(
            async () => (await persistedReviewContent(page))?.annotationEffects?.instances.length
          )
          .toBe(1);

        const before = (await instance())!;
        expect(before.start).toBeCloseTo(1, 1);
        expect(before.end).toBeCloseTo(7, 1);
        expect(before.phaseTempo).toBeUndefined();

        const animationTab = inspector.getByRole('tab', {
          name: label('videoEditor.effectsLibrary.objectAnimation'),
          exact: true,
        });
        await expect(animationTab).toBeVisible();
        await animationTab.click();

        const enter = phaseField('enter', 'gallery.videoReview.annotationPhaseTempoEnter');
        const hold = phaseField('hold', 'gallery.videoReview.annotationPhaseTempoHold');
        const exit = phaseField('exit', 'gallery.videoReview.annotationPhaseTempoExit');
        for (const field of [enter, hold, exit]) {
          await field.scrollIntoViewIfNeeded();
          await expect(field).toBeVisible();
          await expect.poll(() => readNumber(field)).toBeCloseTo(1, 2);
        }

        const setTempo = async (
          phase: 'enter' | 'hold' | 'exit',
          field: Locator,
          value: number
        ) => {
          await field.scrollIntoViewIfNeeded();
          await field.fill(String(value));
          await field.press('Enter');
          await expect.poll(async () => (await instance())?.phaseTempo?.[phase]).toBe(value);
        };
        await setTempo('enter', enter, 1.5);
        await setTempo('hold', hold, 0.75);
        await setTempo('exit', exit, 2);

        const afterTempo = (await instance())!;
        expect(afterTempo.phaseTempo).toEqual({ enter: 1.5, hold: 0.75, exit: 2 });
        expect(afterTempo.start).toBe(before.start);
        expect(afterTempo.end).toBe(before.end);
        expect(afterTempo.end - afterTempo.start).toBeCloseTo(before.end - before.start, 6);
        await exit.scrollIntoViewIfNeeded();
        await page.screenshot({
          path: info.outputPath(
            `annotation-phase-tempo-${variant.locale}-${variant.width}x${variant.height}.png`
          ),
          fullPage: false,
        });

        const cursorAfterTempo = (await workspace())!.cursor;
        await button('gallery.videoReview.undo').click();
        await expect
          .poll(async () => ({
            cursor: (await workspace())?.cursor,
            phaseTempo: (await instance())?.phaseTempo,
          }))
          .toEqual({
            cursor: cursorAfterTempo - 1,
            phaseTempo: { enter: 1.5, hold: 0.75 },
          });
        await expect.poll(() => readNumber(exit)).toBeCloseTo(1, 2);

        await button('gallery.videoReview.redo').click();
        await expect
          .poll(async () => ({
            cursor: (await workspace())?.cursor,
            phaseTempo: (await instance())?.phaseTempo,
          }))
          .toEqual({
            cursor: cursorAfterTempo,
            phaseTempo: { enter: 1.5, hold: 0.75, exit: 2 },
          });
        await expect.poll(() => readNumber(exit)).toBeCloseTo(2, 2);

        const edge = plates.first().locator('[data-annotation-effect-edge="end"]');
        const handlePoint = await visibleHandlePoint(edge);
        await page.mouse.move(handlePoint.x, handlePoint.y);
        await page.mouse.down();
        await page.mouse.move(handlePoint.x + 32, handlePoint.y, { steps: 6 });
        await page.mouse.up();
        await expect.poll(async () => (await instance())?.end ?? 0).toBeGreaterThan(before.end);
        const afterResize = (await instance())!;
        expect(afterResize.start).toBe(before.start);
        expect(afterResize.phaseTempo).toEqual({ enter: 1.5, hold: 0.75, exit: 2 });
        await expect.poll(() => readNumber(enter)).toBeCloseTo(1.5, 2);
        await expect.poll(() => readNumber(hold)).toBeCloseTo(0.75, 2);
        await expect.poll(() => readNumber(exit)).toBeCloseTo(2, 2);

        await closeAnnotationReviewDialog(page, dialog, variant.locale);
        await expect
          .poll(async () => {
            const current = await readNativeReviewWorkspace(page, projectId);
            if (!current) return undefined;
            const saved = replayReviewHistory(
              current.history,
              current.cursor,
              current.source,
              reviewDocumentBaseline(current)
            ).advancedContent.annotationEffects?.instances[0];
            return saved ? { end: saved.end, phaseTempo: saved.phaseTempo } : undefined;
          })
          .toEqual({
            end: afterResize.end,
            phaseTempo: { enter: 1.5, hold: 0.75, exit: 2 },
          });

        const reopenEnter = page.locator('[data-ui="gallery.videoReview.enter"]');
        await reopenEnter.click();
        await reopenEnter
          .locator('..')
          .locator('button.gallery-preview-related[title="beta-v1.webm"]')
          .click();
        await expect(dialog).toBeVisible();
        await expect.poll(() => new URL(page.url()).searchParams.get('mediaId')).toBe(projectId);
        await expect(plates).toHaveCount(1);
        await plates.first().click();
        await expect(inspector).toBeVisible();
        await animationTab.click();
        await expect
          .poll(async () => await instance())
          .toMatchObject({
            start: before.start,
            end: afterResize.end,
            phaseTempo: { enter: 1.5, hold: 0.75, exit: 2 },
          });
        for (const [field, expected] of [
          [enter, 1.5],
          [hold, 0.75],
          [exit, 2],
        ] as const) {
          await field.scrollIntoViewIfNeeded();
          await expect.poll(() => readNumber(field)).toBeCloseTo(expected, 2);
        }
        await page.screenshot({
          path: info.outputPath(
            `annotation-phase-tempo-reopened-${variant.locale}-${variant.width}x${variant.height}.png`
          ),
          fullPage: false,
        });

        await dialog.locator('[data-ui="gallery.videoReview.moreActions"]').click();
        await page
          .getByRole('menuitem', { name: label('gallery.videoReview.openVideoEditor') })
          .click();
        await expect
          .poll(() => page.evaluate(() => window.__sniptaleHarness?.getCreatedTabs().length))
          .toBe(1);
        const tab = await page.evaluate(() => window.__sniptaleHarness!.getCreatedTabs()[0]!);
        await page.goto(host.origin + VIDEO_EDITOR_HARNESS_PATH + new URL(tab.url!).search);
        await page.locator('[data-ui="video-editor.timeline.surface"]').waitFor();
        const native = (await readNativeVideoProject(page))!;
        expect(native.effectInstances).toHaveLength(1);
        const hosts = native.clips.filter((c) => c.type === 'EFFECT');
        expect(hosts).toHaveLength(1);
        const body = page.locator(`[data-project-timeline-clip="${hosts[0]!.id}"]`);
        await body.click();
        await page
          .getByRole('button', {
            name: label('videoEditor.effectsLibrary.effectAnimation'),
            exact: true,
          })
          .click({ timeout: 5000 });
        const control = page.locator('[data-annotation-phase-tempo="hold"]').getByRole('textbox');
        await expect.poll(() => readNumber(control)).toBeCloseTo(0.75, 2);
        await control.fill('1.25');
        await control.press('Enter');
        const tempos = async () =>
          (await readNativeVideoProject(page))?.effectInstances?.map((i) => i.phaseTempo);
        await expect.poll(tempos).toEqual([{ enter: 1.5, hold: 1.25, exit: 2 }]);
        const bounds = (await body.boundingBox())!;
        const ruler = (await page
          .locator('[data-ui="video-editor.timeline.ruler"]')
          .boundingBox())!;
        await page.mouse.click(bounds.x + bounds.width * 0.25, ruler.y + 10);
        // The lower third paints a 90% opaque #10141b panel over the saturated video bars.
        await expect
          .poll(() =>
            page.locator('[data-preview-stage-canvas]').evaluate(
              (canvas: HTMLCanvasElement, box) => {
                const surface = document.createElement('canvas');
                surface.width = 320;
                surface.height = 180;
                const ctx = surface.getContext('2d')!;
                ctx.drawImage(canvas, 0, 0, 320, 180);
                const pixels = ctx.getImageData(box.x, box.y, box.width, box.height).data;
                let panel = 0;
                for (let i = 0; i < pixels.length; i += 4) {
                  const [r, g, b] = [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!];
                  if (r >= 10 && r <= 44 && g >= 14 && g <= 48 && b >= 20 && b <= 54) panel++;
                }
                return (4 * panel) / pixels.length;
              },
              {
                x: before.transform.x * 320,
                y: before.transform.y * 180,
                width: before.transform.width * 320,
                height: before.transform.height * 180,
              }
            )
          )
          .toBeGreaterThan(0.15);
        await page.screenshot({
          path: info.outputPath(`native-phases-${variant.width}.png`),
          fullPage: false,
        });
        await page.reload();
        await expect(body).toBeVisible();
        await expect.poll(tempos).toEqual([{ enter: 1.5, hold: 1.25, exit: 2 }]);
        expect((await readNativeVideoProject(page))!.effectSnapshots).toEqual(
          native.effectSnapshots
        );
        expect(errors).toEqual([]);
      } finally {
        await new Promise<void>((resolve, reject) =>
          host.server.close((error) => (error ? reject(error) : resolve()))
        );
      }
    }
  );
}

test('custom PNG annotation without phases omits phase tempo controls in Gallery inspector', async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1920, height: 900 });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const host = await startHostServer();
  const title = 'PNG без фаз';
  const label = (key: Parameters<typeof translate>[0]) => translate(key, 'ru');
  const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
  const button = (key: Parameters<typeof translate>[0]) =>
    dialog.getByRole('button', { name: label(key), exact: true });
  const workspace = () => readFixtureReviewWorkspace(page);
  try {
    await applyHarnessBootstrap(page, {
      preserveMediaLibrary: true,
      storage: {
        'sniptale-locale-preference': 'ru',
        'sniptale-theme-preference': 'light',
      },
    });
    await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}`);
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
    await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
    const dataUrl = await page.evaluate(() => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 32, height: 32 });
      canvas.getContext('2d')!.fillStyle = '#17b65a';
      canvas.getContext('2d')!.fillRect(0, 0, 32, 32);
      return canvas.toDataURL('image/png');
    });
    const bytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
    const authoredSource = JSON.stringify({
      format: 'sniptale-animation',
      version: 1,
      id: 'custom-png-no-phases',
      label: { ru: title, en: 'Custom PNG without phases' },
      controls: [],
      bindings: [],
      resources: [
        {
          path: 'images/mark.png',
          mimeType: 'image/png',
          byteLength: bytes.length,
          sha256: createHash('sha256').update(bytes).digest('hex'),
          base64: bytes.toString('base64'),
        },
      ],
      animation: {
        v: '5.12.2',
        w: 160,
        h: 90,
        fr: 30,
        ip: 0,
        op: 90,
        ddd: 0,
        assets: [{ id: 'mark', w: 32, h: 32, u: 'images/', p: 'mark.png', e: 0 }],
        layers: [
          {
            ty: 2,
            ind: 1,
            refId: 'mark',
            ddd: 0,
            sr: 1,
            ip: 0,
            op: 90,
            st: 0,
            ks: {
              p: { a: 0, k: [16, 16, 0] },
              a: { a: 0, k: [0, 0, 0] },
              s: { a: 0, k: [100, 100, 100] },
              r: { a: 0, k: 0 },
              o: { a: 0, k: 100 },
            },
          },
        ],
      },
    });
    const admitted = parseAnimationTemplateSource(authoredSource);
    expect(admitted.diagnostics, JSON.stringify(admitted.diagnostics)).toEqual([]);
    expect(admitted.ok).toBe(true);

    await page.goto(`${host.origin}${SETTINGS_HARNESS_PATH}?section=video-effects`);
    await page.locator('[data-ui="settings.video-effects"]').waitFor();
    const chooser = page.waitForEvent('filechooser');
    await page
      .locator('[data-ui="settings.video-effects"]')
      .getByRole('button', { name: label('videoEditor.effectsLibrary.importMany'), exact: true })
      .click();
    await (
      await chooser
    ).setFiles({
      name: 'custom-png-no-phases.sniptale-animation.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(admitted.template)),
    });
    await expect(
      page.locator('[data-settings-collection-item]').filter({ hasText: title })
    ).toBeVisible();

    await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}`);
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
    await page
      .locator('[data-gallery-keyboard-id="recording:beta-v1-recording"]')
      .getByRole('button', { name: 'beta-v1.webm', exact: true })
      .first()
      .click();
    await page.locator('[data-ui="gallery.videoReview.enter"]').click();
    await expect(dialog).toBeVisible();
    await button('gallery.videoReview.advancedEditing').click();
    await expect.poll(async () => (await workspace())?.advanced.ui.mode).toBe('advanced');
    await expect.poll(async () => (await persistedReviewContent(page))?.zoom.enabled).toBe(true);

    await dialog
      .locator('[data-review-header-track="annotationEffects"] [data-review-track-select]')
      .click();
    await selectAnnotationRulerRange(page, dialog, 1, 7);
    const drawer = dialog.locator('[data-ui="gallery.videoReview.presetDrawer"]');
    await button('gallery.videoReview.annotationEffectsAdd').click();
    await expect(drawer).toBeVisible();
    await drawer.getByRole('button', { name: title, exact: true }).dblclick();
    await expect(drawer).toBeHidden();
    await expect(dialog.locator('[data-annotation-effect-id]')).toHaveCount(1);

    const inspector = dialog.locator('[data-ui="gallery.videoReview.annotationInspector"]');
    await expect(inspector).toBeVisible();
    await expect(
      inspector.getByRole('tab', {
        name: label('videoEditor.effectsLibrary.objectAnimation'),
        exact: true,
      })
    ).toHaveCount(0);
    await expect(inspector.locator('[data-annotation-phase-tempo]')).toHaveCount(0);
    await expect
      .poll(async () => {
        const persisted = await workspace();
        const instance = (await persistedReviewContent(page))?.annotationEffects?.instances[0];
        const snapshot =
          instance && persisted?.effectSnapshots?.find((item) => item.id === instance.snapshotId);
        return snapshot?.documentId ?? null;
      })
      .toBe('custom-png-no-phases');
    expect(
      (await persistedReviewContent(page))?.annotationEffects?.instances[0]?.phaseTempo
    ).toBeUndefined();
    await page.screenshot({
      path: info.outputPath('annotation-custom-png-no-phase-tempo.png'),
      fullPage: false,
    });
    expect(errors).toEqual([]);
  } finally {
    await new Promise<void>((resolve, reject) =>
      host.server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});

test('Native marker title survives Gallery transfer, reload and export without subtitles', async ({
  page,
}, info) => {
  test.setTimeout(150000);
  const host = await startHostServer();
  const label = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
  const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
  const button = (key: Parameters<typeof translate>[0]) =>
    dialog.getByRole('button', { name: label(key), exact: true });
  try {
    await applyHarnessBootstrap(page, {
      preserveMediaLibrary: true,
      storage: { 'sniptale-locale-preference': 'en' },
    });
    await page.goto(host.origin + GALLERY_HARNESS_PATH);
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
    await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
    await page.reload();
    await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
    await page.locator('[data-ui="gallery.videoReview.enter"]').click();
    await button('gallery.videoReview.advancedEditing').click();
    await dialog
      .locator('[data-review-header-track="annotationEffects"] [data-review-track-select]')
      .click();
    await button('gallery.videoReview.annotationTextAdd').click();
    const inspector = dialog.locator('[data-ui="gallery.videoReview.annotationTextInspector"]');
    const text = inspector.getByRole('textbox', {
      name: label('gallery.videoReview.annotationText'),
      exact: true,
    });
    const witness = 'AAA\u2003\u2003\u2003AAA';
    await text.fill(witness);
    await text.press('Tab');
    await inspector
      .getByRole('button', {
        name: label('gallery.videoReview.annotationTextTemplates'),
        exact: true,
      })
      .click();
    const drawer = dialog.locator('[data-ui="gallery.videoReview.presetDrawer"]');
    await drawer
      .getByRole('button', {
        name: label('gallery.videoReview.annotationTextTemplate_marker'),
        exact: true,
      })
      .dblclick();
    await expect(drawer).toBeHidden();
    await expect
      .poll(() => new URL(page.url()).searchParams.get('mediaId'))
      .toMatch(/^recording:quick-project:/);
    const id = new URL(page.url()).searchParams.get('mediaId')!;
    const source = async () => {
      const workspace = await readNativeReviewWorkspace(page, id);
      if (!workspace) return;
      return replayReviewHistory(
        workspace.history,
        workspace.cursor,
        workspace.source,
        reviewDocumentBaseline(workspace)
      ).advancedContent.annotationEffects?.textClips?.[0];
    };
    await expect.poll(source).toMatchObject({ text: witness, entrance: { preset: 'cascade' } });
    const original = (await source())!;
    await dialog.locator('[data-ui="gallery.videoReview.moreActions"]').click();
    await page
      .getByRole('menuitem', { name: label('gallery.videoReview.openVideoEditor') })
      .click();
    await expect
      .poll(() => page.evaluate(() => window.__sniptaleHarness?.getCreatedTabs().length))
      .toBe(1);
    const tab = await page.evaluate(() => window.__sniptaleHarness!.getCreatedTabs()[0]!);
    await page.goto(host.origin + VIDEO_EDITOR_HARNESS_PATH + new URL(tab.url!).search);
    await page.locator('[data-ui="video-editor.timeline.surface"]').waitFor();

    await page.reload();
    await page.locator('[data-ui="video-editor.timeline.surface"]').waitFor();
    const project = (await readNativeVideoProject(page))!;
    const title = project.clips.find((c) => c.type === 'TEXT' && c.title)!;
    expect(title).toMatchObject({
      text: witness,
      title: {
        appearance: original.appearance,
        entrance: original.entrance,
        loop: original.loop,
        exit: original.exit,
      },
    });
    const item = page.locator(`[data-project-timeline-clip="${title.id}"]`);
    await item.click();
    const bounds = (await item.boundingBox())!;
    const ruler = (await page.locator('[data-ui="video-editor.timeline.ruler"]').boundingBox())!;
    await page.mouse.click(bounds.x + bounds.width / 2, ruler.y + 10);
    const expected = [255, 223, 115];
    await expect
      .poll(() =>
        page.locator('[data-preview-stage-canvas]').evaluate((node: HTMLCanvasElement, rgb) => {
          const ctx = document.createElement('canvas').getContext('2d')!;
          ctx.drawImage(node, 0, 0, 160, 90);
          const actual = ctx.getImageData(80, 45, 1, 1).data;
          return Math.max(...rgb.map((v, i) => Math.abs(v - actual[i]!)));
        }, expected)
      )
      .toBeLessThan(14);
    const style = page.getByRole('tab', {
      name: label('videoEditor.sidebar.inspectorGroupStyle'),
      exact: true,
    });
    await style.click({ timeout: 5000 });
    await expect(
      page.getByRole('button', {
        name: label('videoEditor.sidebar.textTemplateUpgradeLabel'),
        exact: true,
      })
    ).toHaveCount(0);
    const panel = page.locator('[data-ui="video-editor.animated-title"]');
    const savedTitle = async () =>
      (await readNativeVideoProject(page))?.clips.find((c) => c.id === title.id);
    const entrance = panel
      .getByLabel(label('gallery.videoReview.annotationTextEntrance'), { exact: true })
      .filter({ visible: true })
      .last();
    await entrance.click({ timeout: 5000 });
    await page
      .getByRole('option', {
        name: label('gallery.videoReview.annotationTextPreset_fade'),
        exact: true,
      })
      .click({ timeout: 5000 });
    await expect.poll(savedTitle).toMatchObject({ title: { entrance: { preset: 'fade' } } });
    await page.screenshot({ path: info.outputPath('native-marker.png'), fullPage: false });
    await page.keyboard.press('Control+z');
    await expect.poll(savedTitle).toMatchObject({ title: { entrance: original.entrance } });
    await page.keyboard.press('Control+Shift+z');
    await expect.poll(savedTitle).toMatchObject({ title: { entrance: { preset: 'fade' } } });
    await page.reload();
    await expect(item).toBeVisible();
    const edited = (await readNativeVideoProject(page))!;
    expect(edited.clips.find((c) => c.id === title.id)).toMatchObject({
      title: { entrance: { preset: 'fade' }, appearance: original.appearance },
    });
    expect(await source()).toEqual(original);
    const point = {
      time: title.startTime + title.duration / 2,
      x: project.width / 2,
      y: project.height / 2,
      expected,
    };
    const output = await encodedNativeVideoSamples(page, host.origin, edited, 'WEBM', [point], {
      start: 0,
      end: title.startTime + title.duration,
    });
    expect(output.samples[0]!.error, JSON.stringify(output.samples)).toBeLessThan(14);
  } finally {
    await new Promise<void>((resolve, reject) =>
      host.server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});

for (const locale of ['ru', 'en'] as const) {
  test('Gallery animated rectangle goes to Native in ' + locale, async ({ page }, info) => {
    test.setTimeout(90000);
    const theme = locale === 'ru' ? 'light' : 'dark';
    await page.setViewportSize(
      locale === 'ru' ? { width: 1280, height: 560 } : { width: 1920, height: 900 }
    );
    const host = await startHostServer();
    const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
    const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
    const button = (key: Parameters<typeof translate>[0]) =>
      dialog.getByRole('button', { name: label(key), exact: true });
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: { 'sniptale-locale-preference': locale, 'sniptale-theme-preference': theme },
      });
      await page.goto(host.origin + GALLERY_HARNESS_PATH + '?theme=' + theme);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await button('gallery.videoReview.advancedEditing').click();
      await dialog
        .locator('[data-review-header-track="annotationEffects"] [data-review-track-select]')
        .click();
      const video = dialog.locator('[data-ui="gallery.videoReview.stage"] video').first();
      await video.evaluate((node: HTMLVideoElement) => {
        node.currentTime = 1;
      });
      await expect.poll(() => video.evaluate((node: HTMLVideoElement) => node.seeking)).toBe(false);
      await button('gallery.videoReview.shapeAdd').click();
      const panel = dialog.locator('[data-ui="gallery.videoReview.shapeInspector"]');
      await expect(panel).toBeVisible();
      await expect(button('gallery.videoReview.shapeFade')).toBeEnabled();
      const front = dialog.locator('canvas[data-preview-front="true"]');
      const checkFrame = async () =>
        expect
          .poll(() =>
            front.evaluate((canvas: HTMLCanvasElement) => {
              const read = document.createElement('canvas');
              read.width = read.height = 10;
              const ctx = read.getContext('2d')!;
              ctx.drawImage(canvas, 0, 0, 10, 10);
              return Array.from(ctx.getImageData(5, 5, 1, 1).data);
            })
          )
          .toEqual([23, 25, 31, 255]);
      await checkFrame();
      await page.screenshot({ path: info.outputPath('rectangle.png'), fullPage: false });
      await button('gallery.videoReview.shapeFade').click();
      await expect(button('gallery.videoReview.focusKeyNext')).toBeEnabled();
      const markers = dialog.locator('[data-shape-key-row] button');
      await expect(markers).toHaveCount(4);
      await markers.first().scrollIntoViewIfNeeded();
      await button('gallery.videoReview.focusKeyNext').press('Enter');
      await expect(button('gallery.videoReview.focusKeyPrev')).toBeEnabled();
      await checkFrame();
      await page.screenshot({ path: info.outputPath('keys.png'), fullPage: false });
      if (locale === 'en') {
        const scroll = dialog.locator('.review-inspector-scroll');
        const original = await scroll.evaluate((node) =>
          Number.parseFloat(getComputedStyle(node).width)
        );
        for (const width of [320, 523, 524, 525]) {
          await resizeInspector(page, dialog, width);
          await expect
            .poll(() => scroll.evaluate((node) => node.scrollWidth <= node.clientWidth))
            .toBe(true);
        }
        await resizeInspector(page, dialog, original);
        const toolbar = dialog.locator('.review-timeline-toolbar');
        const readWidth = () =>
          toolbar.evaluate((n) => Number.parseFloat(getComputedStyle(n).width));
        const inset = 1920 - (await readWidth());
        for (const width of [1439, 1440, 1441]) {
          await page.setViewportSize({ width: Math.round(width + inset), height: 900 });
          await expect.poll(readWidth).toBe(width);
          await expect(button('gallery.videoReview.shapeAdd')).toBeInViewport();
        }
        await page.setViewportSize({ width: 1920, height: 900 });
      } else {
        await page.setViewportSize({ width: 1024, height: 560 });
        const scroll = dialog.locator('[data-ui="gallery.videoReview.workspaceScroll"]');
        await expect
          .poll(() => scroll.evaluate((node) => node.scrollWidth > node.clientWidth))
          .toBe(true);
        await scroll.evaluate((node) => {
          node.scrollLeft = node.scrollWidth;
        });
        await button('gallery.videoReview.shapeClear').scrollIntoViewIfNeeded();
        await expect(button('gallery.videoReview.shapeClear')).toBeInViewport();
        await page.setViewportSize({ width: 1280, height: 560 });
      }
      await button('gallery.videoReview.undo').click();
      await expect(button('gallery.videoReview.shapeFade')).toBeEnabled();
      await button('gallery.videoReview.redo').click();
      await expect(button('gallery.videoReview.shapeClear')).toBeEnabled();
      await dialog.locator('[data-ui="gallery.videoReview.moreActions"]').click();
      await page
        .getByRole('menuitem', { name: label('gallery.videoReview.openVideoEditor') })
        .click();
      await expect
        .poll(() => page.evaluate(() => window.__sniptaleHarness?.getCreatedTabs().length))
        .toBe(1);
      const tab = await page.evaluate(() => window.__sniptaleHarness!.getCreatedTabs()[0]!);
      await page.goto(host.origin + VIDEO_EDITOR_HARNESS_PATH + new URL(tab.url!).search);
      await page.locator('[data-ui="video-editor.timeline.surface"]').waitFor();
      await page.reload();
      await page.locator('[data-ui="video-editor.timeline.surface"]').waitFor();
      const project = (await readNativeVideoProject(page))!;
      expect(project.clips.find((c) => c.type === 'SHAPE')).toMatchObject({
        rectangle: { keys: { opacity: [{ value: 0 }, { value: 1 }, { value: 1 }, { value: 0 }] } },
      });
      const shape = project.clips.find((c) => c.type === 'SHAPE')!;
      await page.locator('[data-project-timeline-clip="' + shape.id + '"]').click();
      await page
        .getByRole('tab', { name: label('videoEditor.sidebar.inspectorGroupStyle'), exact: true })
        .click();
      await page
        .getByRole('button', { name: label('videoEditor.sidebar.fillLabel'), exact: true })
        .click();
      const fill = page.getByRole('textbox', {
        name: label('videoEditor.sidebar.fillLabel'),
        exact: true,
      });
      await fill.fill('#749ACE', { timeout: 5000 });
      await fill.press('Enter');
      await expect
        .poll(async () =>
          (await readNativeVideoProject(page))?.clips.find((c) => c.id === shape.id)
        )
        .toMatchObject({
          style: { fillColor: '#749ace' },
          rectangle: {
            keys: { opacity: [{ value: 0 }, { value: 1 }, { value: 1 }, { value: 0 }] },
          },
        });
      const ruler = page.locator('[data-ui="video-editor.timeline.ruler"]');
      const bounds = await ruler.boundingBox();
      if (!bounds) throw new Error('Missing timeline ruler');
      await ruler.click({ position: { x: bounds.width / 6, y: bounds.height / 2 } });
      await expect
        .poll(() =>
          page.locator('[data-preview-stage-canvas]').evaluate((node: HTMLCanvasElement) => {
            const canvas = document.createElement('canvas');
            const context = canvas.getContext('2d')!;
            context.drawImage(node, 0, 0, 10, 10);
            return Array.from(context.getImageData(5, 5, 1, 1).data);
          })
        )
        .toEqual([116, 154, 206, 255]);
      await page.screenshot({ path: info.outputPath('native-rectangle.png'), fullPage: false });
    } finally {
      await new Promise<void>((resolve, reject) =>
        host.server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
}
