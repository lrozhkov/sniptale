import { chooseInspectorValue } from '../support/inspector-utilities';
import { readFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { startHostServer } from '../support/host-server';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';
import { persistedFocus, seedReviewVideo } from '../support/quick-editor-media-fixture';
import { enableGpuPreviewProof } from '../support/gpu-preview-proof';
import { betaV1Fixture } from '../../../../apps/extension/src/composition/persistence/infrastructure/indexed-db/fixtures/beta-v1';
import { translate } from '../support/catalog-fixture';
import { persistedReviewContent } from '../support/voiceover-speech-fixture';

enableGpuPreviewProof();

type Message = Parameters<typeof translate>[0];
const variants = [
  { width: 1280, height: 560, locale: 'ru', theme: 'dark' },
  { width: 1920, height: 900, locale: 'en', theme: 'light' },
  { width: 960, height: 560, locale: 'en', theme: 'dark' },
] as const;

async function persistedPresentation(page: Page) {
  return (await persistedReviewContent(page))?.presentation;
}

async function showSourcePresentation(review: Locator) {
  await review.locator('[data-review-header-track="source"] [data-review-track-select]').click();
  await review.locator('[data-inspector-tab-motion="presentation"] [role="tab"]').click();
}

async function thumbnailCenter(canvas: Locator) {
  return canvas.evaluate((node: HTMLCanvasElement) => {
    const readback = document.createElement('canvas');
    readback.width = readback.height = 1;
    const context = readback.getContext('2d')!;
    context.drawImage(
      node,
      Math.floor(node.width / 2),
      Math.floor(node.height / 2),
      1,
      1,
      0,
      0,
      1,
      1
    );
    return Array.from(context.getImageData(0, 0, 1, 1).data);
  });
}

async function inspectorBreakpoints(
  page: Page,
  inspector: Locator,
  preview: Locator,
  info: TestInfo
) {
  const workspace = inspector.locator('[data-ui="gallery.videoReview.trackWorkspace"]');
  const width = () => workspace.evaluate((node) => node.clientWidth);
  const presentation = inspector.locator('[data-ui="gallery.videoReview.presentationInspector"]');
  const handle = inspector.locator('[data-review-panel-resize="inspector"]');
  for (const target of [523, 524, 525]) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = await width();
      if (Math.abs(current - target) < 0.5) break;
      const box = (await handle.boundingBox())!;
      const y = box.y + Math.min(20, box.height / 2);
      await page.mouse.move(box.x + box.width / 2, y);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + current - target, y, { steps: 4 });
      await page.mouse.up();
    }
    await expect.poll(width).toBe(target);
    await expect(presentation.getByRole('tab', { selected: true })).toHaveCount(1);
    await expect(presentation.getByRole('tabpanel')).toHaveCount(1);
    await preview.scrollIntoViewIfNeeded();
    await expect(preview).toBeInViewport({ ratio: 1 });
    await page.screenshot({
      path: info.outputPath(`presentation-inspector-${target}.png`),
      fullPage: false,
    });
  }
  await handle.focus();
  await handle.press('Home');
}

for (const variant of variants) {
  test(`presentation authoring and seam preview ${variant.width} ${variant.locale} ${variant.theme}`, async ({
    page,
  }, info) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width: variant.width, height: variant.height });
    const host = await startHostServer();
    const label = (key: Message) => translate(key, variant.locale);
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
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
      await page.reload();
      const open = async () => {
        await page
          .locator(`[data-gallery-keyboard-id="${betaV1Fixture.records.media_library[0].id}"]`)
          .getByRole('button', { name: 'beta-v1.webm', exact: true })
          .first()
          .click();
        await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      };
      await open();
      const review = page.locator('[data-ui="gallery.videoReview.dialog"]');
      const button = (key: Message) =>
        review.getByRole('button', { name: label(key), exact: true });
      await button('gallery.videoReview.advancedEditing').click();
      const inspector = review.locator('[data-ui="gallery.videoReview.inspector"]');
      const showScene = () => showSourcePresentation(review);
      await showScene();
      const fields = inspector.locator('[data-ui="gallery.videoReview.presentationInspector"]');
      const intro = fields.locator(
        `section[aria-label="${label('gallery.videoReview.presentationIntro')}"]`
      );
      const mode = (key: Message) => intro.getByRole('button', { name: label(key), exact: true });
      const settled = () => expect(fields).toHaveAttribute('aria-busy', 'false');
      const select = async (owner: Locator, field: Message, option: Message) => {
        await chooseInspectorValue(page, owner, label(field), label(option));
        await settled();
      };
      await fields.scrollIntoViewIfNeeded();
      await mode('gallery.videoReview.presentationFadeIn').click();
      await settled();
      await expect
        .poll(async () => (await persistedPresentation(page))?.introControl?.mode)
        .toBe('fade');
      const edgeDuration = fields
        .getByRole('textbox', {
          name: label('gallery.videoReview.presentationDuration'),
          exact: true,
        })
        .first();
      await edgeDuration.fill('0.6');
      await edgeDuration.press('Enter');
      await expect
        .poll(async () => (await persistedPresentation(page))?.introControl?.plain.duration)
        .toBe(0.6);
      const increaseDuration = intro.getByRole('button', {
        name: `${label('gallery.videoReview.presentationDuration')} increase`,
        exact: true,
      });
      await increaseDuration.click();
      await settled();
      await expect
        .poll(async () => (await persistedPresentation(page))?.introControl?.plain.duration)
        .toBeCloseTo(0.7);
      await edgeDuration.fill('0.6');
      await edgeDuration.press('Enter');
      await settled();

      await mode('gallery.videoReview.presentationBookend').click();
      const png = await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 300;
        canvas.height = 100;
        const context = canvas.getContext('2d')!;
        ['#ff0000', '#00ff00', '#0000ff'].forEach((color, index) => {
          context.fillStyle = color;
          context.fillRect(index * 100, 0, 100, 100);
        });
        return canvas.toDataURL('image/png').split(',')[1]!;
      });
      const chooser = page.waitForEvent('filechooser');
      await mode('gallery.videoReview.presentationComputer').click();
      await (
        await chooser
      ).setFiles({
        name: 'presentation-color-bands.png',
        mimeType: 'image/png',
        buffer: Buffer.from(png, 'base64'),
      });
      await expect.poll(async () => (await persistedPresentation(page))?.intro.mode).toBe('image');
      await settled();
      const saved = (await persistedPresentation(page))!.intro.image!;
      const previewCanvas = (owner: Locator) =>
        owner.locator('canvas[data-preview-inspector-canvas]');
      const canvas = previewCanvas(intro);
      await expect(canvas).toBeVisible();
      await expect.poll(() => thumbnailCenter(canvas)).toEqual([0, 255, 0, 255]);
      await expect
        .poll(() =>
          canvas.evaluate((node: HTMLCanvasElement) => {
            const readback = document.createElement('canvas');
            readback.width = readback.height = 1;
            const context = readback.getContext('2d')!;
            context.drawImage(node, 0, 0, 1, 1, 0, 0, 1, 1);
            return Array.from(context.getImageData(0, 0, 1, 1).data);
          })
        )
        .toEqual([0, 0, 0, 255]);
      await mode('gallery.videoReview.presentationNoEffect').click();
      await settled();
      await expect(canvas).toHaveCount(0);
      expect((await persistedPresentation(page))?.intro.image?.assetId).toBe(saved.assetId);
      await mode('gallery.videoReview.presentationBookend').click();
      await settled();
      await expect(canvas).toBeVisible();
      expect((await persistedPresentation(page))?.intro.image?.assetId).toBe(saved.assetId);
      await intro
        .locator('summary')
        .filter({ hasText: label('gallery.videoReview.presentationFraming') })
        .click();
      await select(
        intro,
        'gallery.videoReview.presentationFit',
        'gallery.videoReview.presentationCover'
      );
      const pan = intro.getByRole('textbox', {
        name: label('gallery.videoReview.presentationPanX'),
        exact: true,
      });
      await pan.fill('-100');
      await pan.press('Enter');
      await expect.poll(() => thumbnailCenter(canvas)).toEqual([255, 0, 0, 255]);
      await pan.fill('100');
      await pan.press('Enter');
      await expect.poll(() => thumbnailCenter(canvas)).toEqual([0, 0, 255, 255]);
      await canvas.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: info.outputPath('presentation-thumbnail-fill.png'),
        fullPage: false,
      });
      if (variant.width === 1920) await inspectorBreakpoints(page, inspector, canvas, info);
      const reset = intro.getByRole('button', {
        name: label('gallery.videoReview.presentationResetIntro'),
        exact: true,
      });
      await reset.scrollIntoViewIfNeeded();
      await expect(reset).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: info.outputPath('presentation-footer.png'), fullPage: false });
      if (variant.width === 960) {
        const scroll = review.locator('[data-ui="gallery.videoReview.workspaceScroll"]');
        expect(await scroll.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
        expect(await scroll.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);
      }
      await select(
        intro,
        'gallery.videoReview.presentationJoinIntro',
        'gallery.videoReview.cutDissolve'
      );
      await intro
        .locator('summary')
        .filter({ hasText: label('gallery.videoReview.presentationJoinTiming') })
        .click();
      const joinBefore = intro.getByRole('textbox', {
        name: label('gallery.videoReview.presentationJoinBefore'),
        exact: true,
      });
      await joinBefore.fill('0.4');
      await joinBefore.press('Enter');
      await settled();
      await expect
        .poll(async () => (await persistedPresentation(page))?.introTransition?.before)
        .toBe(0.4);
      await joinBefore.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: info.outputPath('presentation-join-controls.png'),
        fullPage: false,
      });
      if (variant.width === 1920) {
        // Use the current ruler selection and add actions for the two trimmed source edges.
        const plane = review.locator('[data-ui="gallery.videoReview.timePlane"]');
        const ruler = plane.locator('[data-ui="gallery.videoReview.ruler"]');
        const cuts = review.locator('[data-ui="gallery.videoReview.editBlock"]');
        const sourceDuration = Number(await plane.getAttribute('aria-valuemax'));
        const edges = [
          [0, 1],
          [11, sourceDuration],
        ] as const;
        for (const [index, [start, end]] of edges.entries()) {
          await ruler.scrollIntoViewIfNeeded();
          const rulerBox = (await ruler.boundingBox())!;
          const x = (time: number) =>
            rulerBox.x + Math.min(rulerBox.width - 1, (rulerBox.width * time) / sourceDuration);
          const y = rulerBox.y + 15;
          await page.mouse.move(x(start), y);
          await page.mouse.down();
          await page.mouse.move(x(end), y, { steps: 8 });
          await page.mouse.up();
          const edge = index === 0 ? 'start' : 'end';
          const boundary = index === 0 ? 0 : sourceDuration;
          const rangeHandle = plane.locator(`[data-playback-range-edge="${edge}"]`);
          await rangeHandle.press(index === 0 ? 'Home' : 'End');
          await expect(rangeHandle).toHaveAttribute('aria-valuenow', String(boundary));
          await button('gallery.videoReview.cutMode').click();
          await expect(cuts).toHaveCount(index + 1);
          const cut = cuts.and(review.locator(`[data-review-snap-${edge}="${boundary}"]`));
          await expect(cut).toHaveCount(1);
          const innerEdge = index === 0 ? 'end' : 'start';
          const actualInner = Number(await cut.getAttribute(`data-review-snap-${innerEdge}`));
          const expectedInner = index === 0 ? end : start;
          expect(Math.abs(actualInner - expectedInner)).toBeLessThan(0.03);
          await review
            .locator('[data-review-header-track="source"] [data-review-track-select]')
            .click();
        }
        await showScene();
      }
      const mainVideo = review.locator('video').first();
      const trigger = mode('gallery.videoReview.presentationPreviewJoinIntro');
      await trigger.click();
      const modal = page.locator('[data-ui="gallery.videoReview.presentationPreview"]');
      await expect(modal).toBeVisible();
      await expect(modal.getByRole('status')).toBeVisible();
      await page.screenshot({
        path: info.outputPath('presentation-seam-pending.png'),
        fullPage: false,
      });
      const clip = modal.locator('video');
      await expect(clip).toBeVisible({ timeout: 45_000 });
      await expect
        .poll(() => clip.evaluate((node: HTMLVideoElement) => node.readyState))
        .toBeGreaterThanOrEqual(4);
      await expect
        .poll(() => mainVideo.evaluate((node: HTMLVideoElement) => node.paused))
        .toBe(true);
      await modal.focus();
      await page.keyboard.press('Space');
      await expect.poll(() => clip.evaluate((node: HTMLVideoElement) => node.paused)).toBe(false);
      expect(await mainVideo.evaluate((node: HTMLVideoElement) => node.paused)).toBe(true);
      await page.keyboard.press('Space');
      await expect.poll(() => clip.evaluate((node: HTMLVideoElement) => node.paused)).toBe(true);
      await page.screenshot({
        path: info.outputPath('presentation-seam-ready.png'),
        fullPage: false,
      });
      const close = modal
        .getByRole('button', { name: label('common.actions.close'), exact: true })
        .last();
      await expect(close).toBeInViewport({ ratio: 1 });
      await page.keyboard.press('Escape');
      await expect(modal).toHaveCount(0);
      await expect(trigger).toBeFocused();
      expect(await mainVideo.evaluate((node: HTMLVideoElement) => node.paused)).toBe(true);
      const projectEditor = new URL(page.url());
      expect(projectEditor.searchParams.get('mediaId')).toMatch(/^recording:quick-project:/);
      projectEditor.searchParams.set('mode', 'edit');
      await review.locator('[data-ui="gallery.videoReview.moreActions"]').click();
      await review
        .getByRole('menuitem', { name: label('common.actions.close'), exact: true })
        .click();
      await expect(review).toBeHidden();
      await page.goto(projectEditor.href);
      await showScene();
      await expect
        .poll(async () => (await persistedPresentation(page))?.intro.image?.assetId)
        .toBe(saved.assetId);
      await expect.poll(() => thumbnailCenter(canvas)).toEqual([0, 0, 255, 255]);
      await canvas.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: info.outputPath('presentation-reopened.png'),
        fullPage: false,
      });
      if (variant.width === 1920) {
        // Beginning is the default segment; Ending mounts only after its tab is selected.
        await fields
          .getByRole('tab', { name: label('gallery.videoReview.presentationOutro'), exact: true })
          .click();
        const outro = fields.locator(
          `section[aria-label="${label('gallery.videoReview.presentationOutro')}"]`
        );
        await outro
          .getByRole('button', {
            name: label('gallery.videoReview.presentationBookend'),
            exact: true,
          })
          .click();
        const uploadVideo = async (filename: string) => {
          const choose = page.waitForEvent('filechooser');
          await outro
            .getByRole('button', {
              name: label('gallery.videoReview.presentationComputer'),
              exact: true,
            })
            .click();
          await (
            await choose
          ).setFiles({
            name: filename,
            mimeType: 'video/webm',
            buffer: await readFile(new URL(`../fixtures/${filename}`, import.meta.url)),
          });
          await settled();
          await expect(previewCanvas(outro)).toBeVisible();
        };
        await uploadVideo('review-vp8-opus.webm');
        const outroPreview = outro.getByRole('button', {
          name: label('gallery.videoReview.presentationPreviewJoinOutro'),
          exact: true,
        });
        await outroPreview.click();
        const outroModal = page.locator('[data-ui="gallery.videoReview.presentationPreview"]');
        await expect(outroModal.locator('video')).toBeVisible({ timeout: 45_000 });
        await expect
          .poll(() =>
            outroModal.locator('video').evaluate((node: HTMLVideoElement) => node.readyState)
          )
          .toBeGreaterThanOrEqual(4);
        await page.screenshot({
          path: info.outputPath('presentation-tail-cut-seam-ready.png'),
          fullPage: false,
        });
        await page.keyboard.press('Escape');
        await expect(outroModal).toHaveCount(0);

        await expect(
          outro.getByRole('switch', {
            name: label('gallery.videoReview.presentationSound'),
            exact: true,
          })
        ).toBeVisible();
        await expect(
          outro.getByRole('textbox', {
            name: label('gallery.videoReview.presentationVolume'),
            exact: true,
          })
        ).toBeVisible();
        await uploadVideo('review-webcam-clock.webm');
        await expect(
          outro.getByRole('switch', {
            name: label('gallery.videoReview.presentationSound'),
            exact: true,
          })
        ).toHaveCount(0);
        await expect(
          outro.getByRole('textbox', {
            name: label('gallery.videoReview.presentationVolume'),
            exact: true,
          })
        ).toHaveCount(0);
        const edit = async (key: Message, value: string) => {
          const input = outro.getByRole('textbox', { name: label(key), exact: true });
          await input.fill(value);
          await input.press('Enter');
          await settled();
        };
        await outro
          .locator('summary')
          .filter({ hasText: label('gallery.videoReview.presentationTrim') })
          .click();
        await edit('gallery.videoReview.presentationTrimStart', '1');
        await edit('gallery.videoReview.presentationTrimEnd', '2');
        await expect
          .poll(async () => (await persistedPresentation(page))?.outro.video?.trim)
          .toEqual({ start: 1, end: 2 });
        const outroCanvas = previewCanvas(outro);
        await expect(outroCanvas).toBeVisible();
        const beforeSeek = await thumbnailCenter(outroCanvas);
        await edit('gallery.videoReview.presentationMediaPosition', '2');
        await expect.poll(() => thumbnailCenter(outroCanvas)).not.toEqual(beforeSeek);
        await expect(outroCanvas).toBeVisible();
        await expect(outro.getByRole('alert')).toHaveCount(0);
        expect((await persistedPresentation(page))?.outro.video?.trim).toEqual({
          start: 1,
          end: 2,
        });
        expect(await mainVideo.evaluate((node: HTMLVideoElement) => node.paused)).toBe(true);
        await outroCanvas.scrollIntoViewIfNeeded();
        await page.screenshot({
          path: info.outputPath('presentation-video-trim-preview.png'),
          fullPage: false,
        });
      }
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

test.describe('GPU viewport fade coverage', () => {
  for (const viewport of [
    { width: 1280, height: 560 },
    { width: 1920, height: 900 },
  ])
    test(`plain and 3D fades cover the complete live canvas ${viewport.width}`, async ({
      page,
    }, info) => {
      test.setTimeout(180_000);
      await page.setViewportSize(viewport);
      const host = await startHostServer();
      const label = (key: Message) => translate(key, 'en');
      const review = page.locator('[data-ui="gallery.videoReview.dialog"]');
      const button = (key: Message) =>
        review.getByRole('button', { name: label(key), exact: true });
      try {
        await applyHarnessBootstrap(page, {
          preserveMediaLibrary: true,
          storage: { 'sniptale-locale-preference': 'en', 'sniptale-theme-preference': 'light' },
        });
        await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=light`);
        await page.locator('[data-ui="gallery.page.root"]').waitFor();
        await seedReviewVideo(page, 'review-vp8-opus.webm', {
          width: 160,
          height: 90,
          duration: 12,
        });
        await page.reload();
        await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
        await page.locator('[data-ui="gallery.videoReview.enter"]').click();
        await button('gallery.videoReview.advancedEditing').click();
        await showSourcePresentation(review);
        const fields = review.locator('[data-ui="gallery.videoReview.presentationInspector"]');
        for (const edge of ['intro', 'outro'] as const) {
          const fieldLabel =
            edge === 'intro'
              ? 'gallery.videoReview.presentationIntro'
              : 'gallery.videoReview.presentationOutro';
          const owner = fields.locator(`section[aria-label="${label(fieldLabel)}"]`);
          await fields.getByRole('tab', { name: label(fieldLabel), exact: true }).click();
          await owner
            .getByRole('button', {
              name: label(
                edge === 'intro'
                  ? 'gallery.videoReview.presentationFadeIn'
                  : 'gallery.videoReview.presentationFadeOut'
              ),
              exact: true,
            })
            .click();
          await expect(fields).toHaveAttribute('aria-busy', 'false');
          const duration = owner.getByRole('textbox', {
            name: label('gallery.videoReview.presentationDuration'),
            exact: true,
          });
          await duration.fill('0.6');
          await duration.press('Enter');
          await expect(fields).toHaveAttribute('aria-busy', 'false');
        }
        const video = review.locator('[data-ui="gallery.videoReview.stage"] video').first();
        const canvas = review.locator(
          '[data-ui="gallery.videoReview.manualPreview"] canvas[data-preview-front="true"]'
        );
        const seek = async (time: number) => {
          await video.evaluate(async (node: HTMLVideoElement, time) => {
            node.pause();
            if (Math.abs(node.currentTime - time) < 1e-6) return;
            await new Promise<void>((resolve) => {
              node.addEventListener('seeked', () => resolve(), { once: true });
              node.currentTime = time;
            });
          }, time);
        };
        const pixels = () =>
          canvas.evaluate((node: HTMLCanvasElement) => {
            const readback = document.createElement('canvas');
            readback.width = node.width;
            readback.height = node.height;
            const context = readback.getContext('2d')!;
            context.drawImage(node, 0, 0);
            const bytes = context.getImageData(0, 0, node.width, node.height).data;
            let maxRGB = 0,
              minAlpha = 255;
            for (let index = 0; index < bytes.length; index += 4) {
              maxRGB = Math.max(maxRGB, bytes[index]!, bytes[index + 1]!, bytes[index + 2]!);
              minAlpha = Math.min(minAlpha, bytes[index + 3]!);
            }
            return { maxRGB, minAlpha, width: node.width, height: node.height };
          });
        const proof = [];
        for (const pose of ['plain', '3D'] as const) {
          if (pose === '3D') {
            await seek(0);
            await review
              .locator('[data-review-header-track="zoom"] [data-review-track-select]')
              .click();
            const ruler = review.locator('[data-ui="gallery.videoReview.ruler"]');
            await ruler.scrollIntoViewIfNeeded();
            const box = (await ruler.boundingBox())!;
            await page.mouse.move(box.x + 0.1, box.y + 15);
            await page.mouse.down();
            await page.mouse.move(box.x + box.width - 0.1, box.y + 15, { steps: 8 });
            await page.mouse.up();
            const focus = review.locator(
              '[data-ui="gallery.videoReview.editingTools"] button:has(svg.lucide-focus)'
            );
            await focus.click();
            await expect(review.locator('[data-zoom-edge="start"]')).toHaveCount(1);
            await review.locator('[data-ui="gallery.videoReview.loopSummary"] button').click();
            if ((await focus.getAttribute('aria-pressed')) === 'true') await focus.click();
            await review
              .locator('[data-ui="gallery.videoReview.spatialTools"]')
              .getByRole('button', {
                name: label('gallery.videoReview.spatialToolTilt'),
                exact: true,
              })
              .click();
            const exact = async (key: Message, value: string) => {
              const field = review.getByRole('textbox', { name: label(key), exact: true });
              await field.fill(value);
              await field.press('Enter');
            };
            await exact('gallery.videoReview.perspectiveX', '25');
            await exact('gallery.videoReview.perspectiveY', '-30');
            await expect
              .poll(async () => (await persistedFocus(page))?.perspective?.rotateY)
              .toBe(-30);
            await seek(6);
            await expect(canvas).toBeVisible();
            const geometry = await persistedFocus(page);
            const size = await pixels();
            await exact('gallery.videoReview.perspectiveX', '35');
            await expect
              .poll(async () => (await persistedFocus(page))?.perspective?.rotateX)
              .toBe(35);
            await button('gallery.videoReview.undo').click();
            await expect.poll(() => persistedFocus(page)).toEqual(geometry);
            await expect
              .poll(async () => {
                const value = await pixels();
                return { width: value.width, height: value.height };
              })
              .toEqual({ width: size.width, height: size.height });
          }
          for (const edge of ['start', 'end'] as const) {
            const duration = await video.evaluate((node: HTMLVideoElement) => node.duration);
            await seek(edge === 'start' ? 0 : duration);
            await expect(canvas).toBeVisible();
            await expect.poll(pixels).toMatchObject({ maxRGB: 0, minAlpha: 255 });
            proof.push({ pose, edge, ...(await pixels()) });
          }
          await seek(6);
          await expect.poll(async () => (await pixels()).maxRGB).toBeGreaterThan(32);
        }
        await info.attach('whole-viewport-fade.json', {
          body: JSON.stringify(proof, null, 2),
          contentType: 'application/json',
        });
        await page.screenshot({
          path: info.outputPath('viewport-fade-nonfaded3D-edit.png'),
          fullPage: false,
        });
      } finally {
        await new Promise<void>((resolve) => host.server.close(() => resolve()));
      }
    });
});
