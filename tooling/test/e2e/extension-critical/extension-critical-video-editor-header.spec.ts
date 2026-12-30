import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { expect, test, type Locator } from '@playwright/test';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { translate } from '../support/catalog-fixture';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';
import { startHostServer } from '../support/host-server';
import { chooseInspectorValue } from '../support/inspector-utilities';
import { seedNativeReviewWorkspace } from '../support/native-review-workspace';
import { readFixtureReviewWorkspace, seedReviewVideo } from '../support/quick-editor-media-fixture';

const execute = promisify(execFile);

const size = { width: 1600, height: 900, duration: 2 };

// Read the rendered pixels, independent of the scene layout and its coordinate transforms.
async function measure(png: string) {
  const img = new Image();
  img.src = png;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = 1600;
  canvas.height = 900;
  const ctx = canvas.getContext('2d')!;
  const { width, height } = canvas;
  ctx.drawImage(img, 0, 0, width, height);
  const bytes = ctx.getImageData(0, 0, width, height).data;
  const rect = () => ({ left: width, top: height, right: -1, bottom: -1 });
  const button = rect();
  const video = rect();
  const toolbar = rect();
  for (let i = 0; i < bytes.length; i += 4) {
    const r = bytes[i]!;
    const g = bytes[i + 1]!;
    const b = bytes[i + 2]!;
    const region =
      r > 165 && r - g > 65 && Math.abs(g - b) < 55
        ? button
        : b > 175 && r < 60 && g < 60
          ? video
          : Math.min(r, g, b) > 180
            ? toolbar
            : null;
    if (!region) continue;
    const x = (i / 4) % width;
    const y = Math.floor(i / 4 / width);
    region.left = Math.min(region.left, x);
    region.top = Math.min(region.top, y);
    region.right = Math.max(region.right, x);
    region.bottom = Math.max(region.bottom, y);
  }
  return { button, video, toolbar };
}

function checkFrame({ button, video, toolbar }: Awaited<ReturnType<typeof measure>>) {
  // The macOS close button is round. Antialiasing and the VP9 colour conversion affect its rim.
  expect(button.right - button.left).toBeGreaterThan(3);
  expect(Math.abs(button.right - button.left - (button.bottom - button.top))).toBeLessThanOrEqual(
    2
  );
  expect(Math.abs(toolbar.left - 90)).toBeLessThanOrEqual(2);
  expect(Math.abs(toolbar.top - 90)).toBeLessThanOrEqual(2);
  expect(Math.abs(toolbar.left - video.left)).toBeLessThanOrEqual(2);
  expect(Math.abs(toolbar.right - video.right)).toBeLessThanOrEqual(2);
  expect(Math.abs(toolbar.bottom + 1 - video.top)).toBeLessThanOrEqual(2);
  expect(video.bottom - video.top).toBeGreaterThan(500);
}

for (const [index, viewport] of PRIMARY_BROWSER_VIEWPORTS.entries()) {
  test(
    'Gallery keeps browser controls round and stops clips at margins, ' + viewport.name,
    async ({ page }, info) => {
      test.setTimeout(150000);
      page.setDefaultTimeout(15000);
      await page.setViewportSize({ ...viewport.size });
      const theme = index === 0 ? 'dark' : 'light';
      const locale = index === 0 ? 'en' : 'ru';
      const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
      const host = await startHostServer();
      try {
        const source = info.outputPath('document.webm');
        await execute('/usr/bin/ffmpeg', [
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          'color=blue:s=1600x900:r=15:d=2',
          '-c:v',
          'libvpx',
          '-g',
          '15',
          '-an',
          '-y',
          source,
        ]);
        await applyHarnessBootstrap(page, {
          preserveMediaLibrary: true,
          storage: { 'sniptale-locale-preference': locale, 'sniptale-theme-preference': theme },
        });
        await page.goto(host.origin + GALLERY_HARNESS_PATH + '?theme=' + theme);
        await page.locator('[data-ui="gallery.page.root"]').waitFor();
        await seedReviewVideo(page, 'document.webm', size, false, false, {
          bytes: await readFile(source),
          mimeType: 'video/webm',
        });
        await page.reload();
        await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
        await page.locator('[data-ui="gallery.videoReview.enter"]').click();
        const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
        const button = (key: Parameters<typeof translate>[0]) =>
          dialog.getByRole('button', { name: label(key), exact: true });
        await button('gallery.videoReview.advancedEditing').click();
        await expect
          .poll(() => new URL(page.url()).searchParams.get('mediaId'))
          .toMatch(/^recording:quick-project:/);
        await expect(dialog.locator('[data-review-video-clip]')).toHaveCount(1);
        const url = page.url();
        const saved = (await readFixtureReviewWorkspace(page))!;
        const sequence = saved.baseline!.sequence!;
        const track = sequence.tracks[0]!;
        track.appearance = {
          ...track.appearance,
          windowHeader: {
            kind: 'browser',
            style: 'macos',
            theme: 'light',
            title: 'Document',
            url: 'example.org',
            faviconEnabled: false,
          },
        };
        sequence.composition = { initial: { items: [], padding: 0.1 }, points: [] };
        const crop = { x: 0.225, y: 0, width: 0.55, height: 1 };
        track.clips[0]!.framing = { crop, scale: 0.8 };
        await page.goto(host.origin + GALLERY_HARNESS_PATH);
        await seedNativeReviewWorkspace(page, { ...saved, revision: saved.revision + 1 });
        await page.goto(url);
        const item = (id: string) => dialog.locator('[data-ui="gallery.videoReview.' + id + '"]');
        const moveToMargin = async (target: Locator) => {
          await expect(target).toBeVisible();
          const plane = (await dialog.locator('[data-review-window-plane]').boundingBox())!;
          const box = (await target.boundingBox())!;
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
          await page.mouse.down();
          await page.mouse.move(plane.x + 2, plane.y + 2, { steps: 8 });
          await page.mouse.up();
          const left = plane.x + plane.height * 0.1;
          await expect
            .poll(async () => Math.abs((await target.boundingBox())!.x - left))
            .toBeLessThan(1);
          const after = (await target.boundingBox())!;
          expect(Math.abs(after.width - box.width)).toBeLessThan(1);
          expect(Math.abs(after.height - box.height)).toBeLessThan(1);
        };
        const clip = dialog.locator('[data-review-video-clip]');
        await clip.click();
        const tab = dialog.getByRole('tab', {
          name: label('gallery.videoReview.framingTitle'),
          exact: true,
        });
        await expect(tab.or(item('framingEdit')).first()).toBeVisible();
        if (await tab.isVisible()) await tab.click();
        const handles = item('framingFrame');
        await item('framingEdit').click();
        await moveToMargin(handles);
        await page.screenshot({ path: info.outputPath('draft.png'), fullPage: false });
        await page.keyboard.press('Escape');
        await expect(handles).toHaveCount(0);
        await item('framingEdit').click();
        await moveToMargin(handles);
        await item('framingApply').click();
        await expect(handles).toHaveCount(0);
        const front = dialog.locator('canvas[data-preview-front=true]').first();
        const readPreview = () =>
          front.evaluate((canvas: HTMLCanvasElement) => {
            const image = document.createElement('canvas');
            image.width = canvas.width;
            image.height = canvas.height;
            image.getContext('2d')!.drawImage(canvas, 0, 0);
            return image.toDataURL();
          });
        await expect
          .poll(async () =>
            Math.abs((await page.evaluate(measure, await readPreview())).video.left - 90)
          )
          .toBeLessThanOrEqual(2);
        const png = await readPreview();
        const preview = await page.evaluate(measure, png);
        await writeFile(info.outputPath('preview.png'), Buffer.from(png.split(',')[1]!, 'base64'));
        await page.screenshot({ path: info.outputPath('accepted.png'), fullPage: false });

        await item('moreActions').click();
        await page.locator('[data-ui="gallery.videoReview.openExport"]').click();
        await chooseInspectorValue(
          page,
          dialog,
          label('videoEditor.exportDialog.formatLabel'),
          'WebM'
        );
        await dialog.locator('[data-ui="gallery.videoReview.profileDetails"] summary').click();
        await chooseInspectorValue(page, dialog, label('gallery.videoReview.exportCodec'), 'VP9');
        await dialog.locator('[data-ui="gallery.videoReview.profileDetails"] summary').click();
        await chooseInspectorValue(
          page,
          dialog,
          label('videoEditor.exportDialog.resolutionLabel'),
          label('gallery.videoReview.exportSceneSize')
        );
        const download = page.waitForEvent('download');
        await button('gallery.videoReview.downloadVideo').click();
        const output = info.outputPath('header.webm');
        await (await download).saveAs(output);
        const frame = info.outputPath('export.png');
        await execute('/usr/bin/ffmpeg', [
          '-v',
          'error',
          '-i',
          output,
          '-ss',
          '1',
          '-frames:v',
          '1',
          '-y',
          frame,
        ]);
        const exported = await page.evaluate(
          measure,
          'data:image/png;base64,' + (await readFile(frame)).toString('base64')
        );
        await writeFile(
          info.outputPath('geometry.json'),
          JSON.stringify({ preview, exported }, null, 2)
        );
        checkFrame(preview);
        checkFrame(exported);
        for (const region of ['toolbar', 'video', 'button'] as const) {
          for (const edge of ['left', 'top', 'right', 'bottom'] as const) {
            expect(Math.abs(preview[region][edge] - exported[region][edge])).toBeLessThanOrEqual(2);
          }
        }

        // Composition moves the containing window instead of the clip inside it.
        await page.reload();
        // The default fade starts at black. Compare the same 1 s frame as the exported sample.
        const ruler = item('ruler');
        await expect(ruler).toBeVisible();
        await ruler.click({ position: { x: (await ruler.boundingBox())!.width / 2, y: 8 } });
        const windowPixels = async () => (await page.evaluate(measure, await readPreview())).video;
        await expect
          .poll(async () => Math.abs((await windowPixels()).left - 90))
          .toBeLessThanOrEqual(2);
        await dialog
          .locator('[data-review-header-track="composition"] [data-review-track-select]')
          .click();
        await dialog.locator('[data-inspector-tab-motion="sequence-layout"] [role="tab"]').click();
        const name = label('gallery.videoReview.sequenceLayoutWindow');
        await item('sequenceLayout').getByRole('button', { name, exact: true }).click();
        // A pending preview can still contain the previous, full-size layer.
        await expect
          .poll(async () => {
            const video = await windowPixels();
            return video.left > 800 && video.right > video.left;
          })
          .toBe(true);
        const before = await windowPixels();
        await moveToMargin(item('focusArea').getByRole('group', { name, exact: true }));
        await expect.poll(async () => (await windowPixels()).left).toBeLessThan(150);
        const after = await windowPixels();
        expect(after.right - after.left).toBeGreaterThan(60);
        expect(
          Math.abs(after.right - after.left - (before.right - before.left))
        ).toBeLessThanOrEqual(2);
        expect(
          Math.abs(after.bottom - after.top - (before.bottom - before.top))
        ).toBeLessThanOrEqual(2);
        await page.screenshot({ path: info.outputPath('window.png'), fullPage: false });
      } finally {
        host.server.closeAllConnections();
        await new Promise<void>((resolve) => host.server.close(() => resolve()));
      }
    }
  );
}
