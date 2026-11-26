import { readFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  replayReviewHistory,
  reviewAdvancedContentBaseline,
} from '../../../../apps/extension/src/features/video/review/document';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import { readNativeReviewWorkspace } from '../support/native-review-workspace';
import {
  addReviewFocus,
  clickReviewExport,
  seedReviewVideo,
} from '../support/quick-editor-media-fixture';
import { webcamVideoPixels } from '../support/quick-editor-webcam-proof';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';

async function openAdvancedReview(
  page: Page,
  origin: string,
  options: { width: number; height: number; locale: 'en' | 'ru'; theme: 'light' | 'dark' }
) {
  await page.setViewportSize({ width: options.width, height: options.height });
  await applyHarnessBootstrap(page, {
    preserveMediaLibrary: true,
    storage: {
      'sniptale-locale-preference': options.locale,
      'sniptale-theme-preference': options.theme,
    },
  });
  await page.goto(`${origin}${GALLERY_HARNESS_PATH}?theme=${options.theme}`);
  await page.locator('[data-ui="gallery.page.root"]').waitFor();
  await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
  await page.reload();
  await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
  await page.locator('[data-ui="gallery.videoReview.enter"]').click();
  const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
  const label = (key: Parameters<typeof translate>[0]) => translate(key, options.locale);
  const button = (key: Parameters<typeof translate>[0]) =>
    dialog.getByRole('button', { name: label(key), exact: true });
  await button('gallery.videoReview.advancedEditing').click();
  return { dialog, label, button };
}

async function seekRuler(page: Page, dialog: Locator, time: number) {
  const plane = dialog.locator('[data-ui="gallery.videoReview.timePlane"]');
  const ruler = plane.locator('[data-ui="gallery.videoReview.ruler"]');
  const box = (await ruler.boundingBox())!;
  const duration = Number(await plane.getAttribute('aria-valuemax'));
  await ruler.click({ position: { x: (box.width * time) / duration, y: 8 } });
  await expect
    .poll(async () => Number(await plane.getAttribute('aria-valuenow')))
    .toBeCloseTo(time, 0);
}

async function selectRulerRange(page: Page, dialog: Locator, start: number, end: number) {
  const plane = dialog.locator('[data-ui="gallery.videoReview.timePlane"]');
  const ruler = plane.locator('[data-ui="gallery.videoReview.ruler"]');
  const box = (await ruler.boundingBox())!;
  const duration = Number(await plane.getAttribute('aria-valuemax'));
  const x = (time: number) => box.x + (box.width * time) / duration;
  const y = box.y + 8;
  await page.mouse.move(x(start), y);
  await page.mouse.down();
  await page.mouse.move(x(end), y, { steps: 8 });
  await page.mouse.up();
}

async function chooseSolidBackground(
  page: Page,
  scope: Locator,
  label: (key: Parameters<typeof translate>[0]) => string,
  colorHex: string,
  paddingValue: string
) {
  const solid = scope.getByRole('button', {
    name: label('gallery.videoReview.backgroundSolid'),
    exact: true,
  });
  if (await solid.count()) {
    await solid.click();
  } else {
    await scope
      .getByRole('button', { name: label('gallery.videoReview.background'), exact: true })
      .and(scope.locator('[aria-haspopup="listbox"]'))
      .click();
    await page
      .getByRole('option', { name: label('gallery.videoReview.backgroundSolid'), exact: true })
      .click();
  }
  const hexTrigger = scope.locator('[data-ui="shared.ui.color-selector.value-trigger"]').first();
  await hexTrigger.click();
  const hexInput = scope.getByRole('textbox', { name: /· HEX$/u }).first();
  await hexInput.fill(colorHex);
  await hexInput.press('Enter');
  const padding = scope.getByRole('textbox', {
    name: label('gallery.videoReview.backgroundPadding'),
    exact: true,
  });
  await padding.fill(paddingValue);
  await padding.press('Enter');
}

type BackgroundZoomTargetKey =
  | 'gallery.videoReview.backgroundZoomWindow'
  | 'gallery.videoReview.backgroundZoomContent';

async function expectBackgroundZoomTarget(
  scope: Locator,
  label: (key: Parameters<typeof translate>[0]) => string,
  targetKey: BackgroundZoomTargetKey
) {
  await expect(scope.locator('[data-ui="gallery.videoReview.backgroundInspector"]')).toBeVisible();
  const zoomGroup = scope.getByRole('group', {
    name: label('gallery.videoReview.backgroundZoom'),
    exact: true,
  });
  if (await zoomGroup.count()) {
    await expect(
      zoomGroup.getByRole('button', { name: label(targetKey), exact: true })
    ).toHaveAttribute('aria-pressed', 'true');
    return;
  }
  const zoomSelect = scope
    .getByRole('button', { name: label('gallery.videoReview.backgroundZoom'), exact: true })
    .and(scope.locator('[aria-haspopup="listbox"]'));
  await expect(zoomSelect).toHaveText(label(targetKey));
}

async function chooseBackgroundZoomTarget(
  page: Page,
  scope: Locator,
  label: (key: Parameters<typeof translate>[0]) => string,
  targetKey: BackgroundZoomTargetKey
) {
  await expect(scope.locator('[data-ui="gallery.videoReview.backgroundInspector"]')).toBeVisible();
  const zoomGroup = scope.getByRole('group', {
    name: label('gallery.videoReview.backgroundZoom'),
    exact: true,
  });
  if (await zoomGroup.count()) {
    await zoomGroup.getByRole('button', { name: label(targetKey), exact: true }).click();
  } else {
    await scope
      .getByRole('button', { name: label('gallery.videoReview.backgroundZoom'), exact: true })
      .and(scope.locator('[aria-haspopup="listbox"]'))
      .click();
    await page.getByRole('option', { name: label(targetKey), exact: true }).click();
  }
  await expectBackgroundZoomTarget(scope, label, targetKey);
}

async function sampleStageEdgeColor(page: Page, dialog: Locator) {
  const stage = dialog.locator('[data-ui="gallery.videoReview.stage"]');
  const shot = await stage.screenshot();
  return page.evaluate(async (encoded) => {
    const bitmap = await createImageBitmap(
      new Blob([Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0))], {
        type: 'image/png',
      })
    );
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    return Array.from(context.getImageData(4, Math.floor(canvas.height / 2), 1, 1).data).slice(
      0,
      3
    );
  }, shot.toString('base64'));
}

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  const theme = viewport.name === '1920x900' ? 'light' : 'dark';
  const locale = viewport.name === '1920x900' ? 'en' : 'ru';

  test(`base Style tabs, short-height scroll and wide inspector layout (${viewport.name})`, async ({
    page,
  }, info) => {
    const host = await startHostServer();
    try {
      const { dialog, label } = await openAdvancedReview(page, host.origin, {
        ...viewport.size,
        locale,
        theme,
      });
      await dialog
        .locator('[data-review-header-track="source"] [data-review-track-select]')
        .click();
      await dialog
        .getByRole('tab', { name: label('videoEditor.sidebar.inspectorGroupStyle'), exact: true })
        .click();
      const styleInspector = dialog.locator('[data-ui="gallery.videoReview.sourceStyleInspector"]');
      await expect(styleInspector).toBeVisible();
      const bgTab = styleInspector.getByRole('tab', {
        name: label('gallery.videoReview.background'),
        exact: true,
      });
      const headerTab = styleInspector.getByRole('tab', {
        name: label('gallery.videoReview.styleHeader'),
        exact: true,
      });
      const filterTab = styleInspector.getByRole('tab', {
        name: label('videoEditor.sidebar.sourceFiltersEnabled'),
        exact: true,
      });
      await expect(bgTab).toHaveAttribute('aria-selected', 'true');
      await expect(headerTab).toBeVisible();
      await expect(filterTab).toBeVisible();

      await chooseSolidBackground(page, styleInspector, label, '#2266CCFF', '16');
      await headerTab.click();
      await expect(headerTab).toHaveAttribute('aria-selected', 'true');
      const browserButton = styleInspector.getByRole('button', {
        name: label('windowHeader.browser'),
        exact: true,
      });
      if (await browserButton.count()) await browserButton.click();
      else {
        await styleInspector
          .getByRole('button', { name: label('windowHeader.type'), exact: true })
          .click();
        await page
          .getByRole('option', { name: label('windowHeader.browser'), exact: true })
          .click();
      }
      const titleField = styleInspector.getByRole('textbox', {
        name: label('windowHeader.tabTitle'),
        exact: true,
      });
      await titleField.scrollIntoViewIfNeeded();
      await expect(titleField).toBeInViewport();
      await titleField.fill('Base Header');
      await titleField.press('Tab');

      await filterTab.click();
      await expect(filterTab).toHaveAttribute('aria-selected', 'true');
      await styleInspector
        .getByRole('button', { name: label('videoEditor.sidebar.sourceFiltersAdd'), exact: true })
        .click();
      const drawer = dialog.locator('[data-ui="gallery.videoReview.presetDrawer"]');
      await expect(drawer).toBeVisible();
      await drawer
        .getByRole('button', {
          name: label('videoEditor.sidebar.sourceFiltersAddBloom'),
          exact: true,
        })
        .dblclick();
      await expect(drawer).toBeHidden();
      await expect(
        styleInspector.getByRole('button', {
          name: label('videoEditor.sidebar.sourceFiltersBloom'),
          exact: true,
        })
      ).toBeVisible();

      const panel = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
      if (viewport.name === '1920x900') {
        const resize = panel.locator('[data-review-panel-resize="inspector"]');
        await resize.press('End');
        await expect
          .poll(() => panel.evaluate((node) => node.scrollWidth - node.clientWidth))
          .toBeLessThanOrEqual(1);
        await bgTab.click();
        await expect(
          styleInspector.locator('[data-ui="gallery.videoReview.backgroundInspector"]')
        ).toBeVisible();
      } else {
        await page.setViewportSize({ width: 1180, height: viewport.size.height });
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
          .toBe(true);
        await page.setViewportSize(viewport.size);
      }

      await page.screenshot({
        path: info.outputPath(`base-style-${viewport.name}.png`),
        fullPage: false,
      });
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });

  test(`+Style authoring, independent per-interval vs base appearance, Undo/Redo and reopen (${viewport.name})`, async ({
    page,
  }, info) => {
    const host = await startHostServer();
    try {
      const { dialog, label, button } = await openAdvancedReview(page, host.origin, {
        ...viewport.size,
        locale,
        theme,
      });

      // Configure a distinct blue base background with no header and no filter.
      await dialog
        .locator('[data-review-header-track="source"] [data-review-track-select]')
        .click();
      await dialog
        .getByRole('tab', { name: label('videoEditor.sidebar.inspectorGroupStyle'), exact: true })
        .click();
      const baseStyleInspector = dialog.locator(
        '[data-ui="gallery.videoReview.sourceStyleInspector"]'
      );
      await chooseSolidBackground(page, baseStyleInspector, label, '#1E55CCFF', '18');

      // Add a Style interval at 2.0s from the source toolbar.
      await seekRuler(page, dialog, 2);
      const addStyle = dialog.locator('[data-ui="gallery.videoReview.sourceStyleAdd"]');
      await expect(addStyle).toBeEnabled();
      await addStyle.click();

      const styleBlocks = dialog.locator('[data-ui="gallery.videoReview.sourceStyleBlock"]');
      await expect(styleBlocks).toHaveCount(1);
      await expect(styleBlocks.first().locator('button[aria-pressed="true"]')).toHaveCount(1);

      const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
      await expect(inspector.locator('header h2')).toHaveText(
        label('gallery.videoReview.overlayStyle')
      );
      await expect(inspector.locator('header svg.lucide-palette')).toHaveCount(1);

      const selectedStyle = inspector.locator(
        '[data-ui="gallery.videoReview.selectedSourceStyle"]'
      );
      await expect(selectedStyle).toBeVisible();
      await chooseSolidBackground(page, selectedStyle, label, '#CC2222FF', '18');

      await selectedStyle
        .getByRole('tab', { name: label('gallery.videoReview.styleHeader'), exact: true })
        .click();
      const browserButton = selectedStyle.getByRole('button', {
        name: label('windowHeader.browser'),
        exact: true,
      });
      if (await browserButton.count()) await browserButton.click();
      else {
        await selectedStyle
          .getByRole('button', { name: label('windowHeader.type'), exact: true })
          .click();
        await page
          .getByRole('option', { name: label('windowHeader.browser'), exact: true })
          .click();
      }
      const intervalTitle = selectedStyle.getByRole('textbox', {
        name: label('windowHeader.tabTitle'),
        exact: true,
      });
      await intervalTitle.fill('Interval Window');
      await intervalTitle.press('Tab');

      // Open Filter preset drawer for selected Style, then verify exiting to base closes it cleanly.
      await selectedStyle
        .getByRole('tab', { name: label('videoEditor.sidebar.sourceFiltersEnabled'), exact: true })
        .click();
      await selectedStyle
        .getByRole('button', { name: label('videoEditor.sidebar.sourceFiltersAdd'), exact: true })
        .click();
      const drawer = dialog.locator('[data-ui="gallery.videoReview.presetDrawer"]');
      await expect(drawer).toBeVisible();
      await dialog
        .locator('[data-review-header-track="source"] [data-review-track-select]')
        .click();
      await expect(drawer).toBeHidden();

      // Re-select the Style block and add a Sepia filter.
      await styleBlocks.first().locator('button[aria-pressed]').click();
      await selectedStyle
        .getByRole('tab', { name: label('videoEditor.sidebar.sourceFiltersEnabled'), exact: true })
        .click();
      await selectedStyle
        .getByRole('button', { name: label('videoEditor.sidebar.sourceFiltersAdd'), exact: true })
        .click();
      await drawer
        .getByRole('button', {
          name: label('videoEditor.sidebar.sourceFiltersAddSepia'),
          exact: true,
        })
        .dblclick();
      await expect(drawer).toBeHidden();
      await expect(
        selectedStyle.getByRole('button', {
          name: label('videoEditor.sidebar.sourceFiltersSepia'),
          exact: true,
        })
      ).toBeVisible();

      // Compare rendered stage edge pixels inside [2, 4) (red) vs outside at 0.5s (blue).
      await seekRuler(page, dialog, 2.5);
      await expect
        .poll(async () => {
          const [r, , b] = await sampleStageEdgeColor(page, dialog);
          return r! - b!;
        })
        .toBeGreaterThan(80);
      await page.screenshot({
        path: info.outputPath(`selected-style-inside-${viewport.name}.png`),
        fullPage: false,
      });

      await seekRuler(page, dialog, 0.5);
      await expect
        .poll(async () => {
          const [r, , b] = await sampleStageEdgeColor(page, dialog);
          return b! - r!;
        })
        .toBeGreaterThan(80);
      await page.screenshot({
        path: info.outputPath(`selected-style-outside-${viewport.name}.png`),
        fullPage: false,
      });

      // Undo removes the last filter step, Redo restores it.
      await styleBlocks.first().locator('button[aria-pressed]').click();
      await selectedStyle
        .getByRole('tab', { name: label('videoEditor.sidebar.sourceFiltersEnabled'), exact: true })
        .click();
      await button('gallery.videoReview.undo').click();
      await expect(
        selectedStyle.getByRole('button', {
          name: label('videoEditor.sidebar.sourceFiltersSepia'),
          exact: true,
        })
      ).toHaveCount(0);
      await button('gallery.videoReview.redo').click();
      await expect(
        selectedStyle.getByRole('button', {
          name: label('videoEditor.sidebar.sourceFiltersSepia'),
          exact: true,
        })
      ).toBeVisible();

      // Capture the authoritative saved project identity, wait for persistence, close, and reopen the same project.
      const projectId = () => new URL(page.url()).searchParams.get('mediaId');
      await expect.poll(projectId).toMatch(/^recording:quick-project:/);
      const savedProjectId = projectId()!;
      await expect
        .poll(async () => {
          const workspace = await readNativeReviewWorkspace(page, savedProjectId);
          if (!workspace) return false;
          const doc = replayReviewHistory(
            workspace.history,
            workspace.cursor,
            workspace.source,
            reviewAdvancedContentBaseline(workspace.advanced)
          );
          return (
            doc.advancedContent.sourceStyles?.length === 1 &&
            (doc.advancedContent.sourceStyles[0]?.sourceFilters?.filters.length ?? 0) === 1
          );
        })
        .toBe(true);

      await dialog.locator('[data-ui="gallery.videoReview.moreActions"]').click();
      await page
        .getByRole('menuitem', { name: label('common.actions.close'), exact: true })
        .click();
      await expect(dialog).toBeHidden();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const previewInspector = page.locator('[data-ui="gallery.preview.inspector"]');
      const savedProjectChoice = previewInspector.getByTitle('beta-v1.webm');
      await expect(savedProjectChoice).toBeVisible();
      await savedProjectChoice.click();
      await expect(dialog).toBeVisible();
      await expect.poll(projectId).toBe(savedProjectId);
      await expect(styleBlocks).toHaveCount(1);
      await styleBlocks.first().locator('button[aria-pressed]').click();
      await expect(
        selectedStyle.locator('[data-ui="shared.ui.color-selector.value-trigger"]').first()
      ).toContainText('#CC2222');
      await selectedStyle
        .getByRole('tab', { name: label('gallery.videoReview.styleHeader'), exact: true })
        .click();
      await expect(
        selectedStyle.getByRole('textbox', { name: label('windowHeader.tabTitle'), exact: true })
      ).toHaveValue('Interval Window');
      await selectedStyle
        .getByRole('tab', { name: label('videoEditor.sidebar.sourceFiltersEnabled'), exact: true })
        .click();
      await expect(
        selectedStyle.getByRole('button', {
          name: label('videoEditor.sidebar.sourceFiltersSepia'),
          exact: true,
        })
      ).toBeVisible();
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });

  test(`drag/resize selected Style, peer collisions and coexistence with Cut/Speed/Freeze/Transition (${viewport.name})`, async ({
    page,
  }, info) => {
    const host = await startHostServer();
    try {
      const { dialog, label, button } = await openAdvancedReview(page, host.origin, {
        ...viewport.size,
        locale,
        theme,
      });

      const lane = dialog.locator('[data-ui="gallery.videoReview.sourceLane"]');
      const plane = dialog.locator('[data-ui="gallery.videoReview.timePlane"]');
      const addStyle = dialog.locator('[data-ui="gallery.videoReview.sourceStyleAdd"]');
      const styleBlocks = lane.locator('[data-ui="gallery.videoReview.sourceStyleBlock"]');

      // Seed Cut [5, 6.5], Speed [7, 8.5], Freeze at 9.5, and Transition at 11.
      await selectRulerRange(page, dialog, 5, 6.5);
      await button('gallery.videoReview.cutMode').click();
      await selectRulerRange(page, dialog, 7, 8.5);
      await button('gallery.videoReview.speedMode').click();
      await seekRuler(page, dialog, 9.5);
      await button('gallery.videoReview.freezeFrame').click();
      await seekRuler(page, dialog, 11);
      await button('gallery.videoReview.transitionMode').click();

      // Add Style A at 1.0s and Style B at 4.0s (overlapping Cut [5, 6.5]).
      await seekRuler(page, dialog, 1);
      await addStyle.click();
      await seekRuler(page, dialog, 4);
      await addStyle.click();
      await expect(styleBlocks).toHaveCount(2);

      const styleAKey = await styleBlocks.nth(0).getAttribute('data-review-removal-key');
      const styleBKey = await styleBlocks.nth(1).getAttribute('data-review-removal-key');
      expect(styleAKey).toMatch(/^source-style:/);
      expect(styleBKey).toMatch(/^source-style:/);
      expect(styleAKey).not.toBe(styleBKey);
      const styleA = lane.locator(
        `[data-ui="gallery.videoReview.sourceStyleBlock"][data-review-removal-key="${styleAKey}"]`
      );
      const styleB = lane.locator(
        `[data-ui="gallery.videoReview.sourceStyleBlock"][data-review-removal-key="${styleBKey}"]`
      );
      await expect(styleB).toHaveAttribute('data-cut-suppressed', 'true');

      const startOf = async (block: Locator) =>
        Number(await block.getAttribute('data-review-snap-start'));
      const endOf = async (block: Locator) =>
        Number(await block.getAttribute('data-review-snap-end'));
      const styleAInitialLength = (await endOf(styleA)) - (await startOf(styleA));
      const styleBStart = await startOf(styleB);
      const styleBEnd = await endOf(styleB);
      const duration = Number(await plane.getAttribute('aria-valuemax'));

      const dragStyleBySeconds = async (block: Locator, deltaSeconds: number) => {
        await block.scrollIntoViewIfNeeded();
        const blockBox = (await block.boundingBox())!;
        const currentLaneBox = (await lane.boundingBox())!;
        const deltaPx = (currentLaneBox.width * deltaSeconds) / duration;
        await page.keyboard.down('Alt');
        try {
          await page.mouse.move(blockBox.x + blockBox.width / 2, blockBox.y + blockBox.height / 2);
          await page.mouse.down();
          await page.mouse.move(
            blockBox.x + blockBox.width / 2 + deltaPx,
            blockBox.y + blockBox.height / 2,
            { steps: 10 }
          );
          await page.mouse.up();
        } finally {
          await page.keyboard.up('Alt');
        }
      };

      // Drag Style A rightwards into Style B's occupied range: must clamp flush against Style B without resizing.
      await dragStyleBySeconds(styleA, 3.2);

      await expect.poll(() => endOf(styleA)).toBeLessThanOrEqual(styleBStart + 0.02);
      await expect
        .poll(async () => (await endOf(styleA)) - (await startOf(styleA)))
        .toBeCloseTo(styleAInitialLength, 1);

      // Keyboard-resize Style A's start edge leftwards and verify Undo restores it.
      const beforeResizeStart = await startOf(styleA);
      await styleA
        .getByRole('button', { name: label('gallery.videoReview.resizeStart'), exact: true })
        .press('Shift+ArrowLeft');
      await expect.poll(() => startOf(styleA)).toBeLessThan(beforeResizeStart - 0.5);
      await button('gallery.videoReview.undo').click();
      await expect.poll(() => startOf(styleA)).toBeCloseTo(beforeResizeStart, 2);

      // Drag the same Style A rightwards all the way past Style B into a free gap, then verify Undo restores it.
      const beforeJumpStart = await startOf(styleA);
      const beforeJumpEnd = await endOf(styleA);
      await dragStyleBySeconds(styleA, styleBEnd + 1 - beforeJumpStart);

      await expect(styleBlocks).toHaveCount(2);
      await expect.poll(() => startOf(styleA)).toBeGreaterThan(styleBEnd + 0.5);
      await expect
        .poll(async () => (await endOf(styleA)) - (await startOf(styleA)))
        .toBeCloseTo(styleAInitialLength, 1);
      await expect.poll(() => startOf(styleB)).toBeCloseTo(styleBStart, 2);
      await expect.poll(() => endOf(styleB)).toBeCloseTo(styleBEnd, 2);
      const afterJumpRightStart = await startOf(styleA);
      const afterJumpRightEnd = await endOf(styleA);

      await button('gallery.videoReview.undo').click();
      await expect.poll(() => startOf(styleA)).toBeCloseTo(beforeJumpStart, 2);
      await expect.poll(() => endOf(styleA)).toBeCloseTo(beforeJumpEnd, 2);
      await expect.poll(() => startOf(styleB)).toBeCloseTo(styleBStart, 2);
      await expect.poll(() => endOf(styleB)).toBeCloseTo(styleBEnd, 2);

      // Redo back past Style B, drag Style A leftwards back past Style B into the free far-left slot, and verify Undo.
      await button('gallery.videoReview.redo').click();
      await expect.poll(() => startOf(styleA)).toBeCloseTo(afterJumpRightStart, 2);
      await expect.poll(() => endOf(styleA)).toBeCloseTo(afterJumpRightEnd, 2);

      await dragStyleBySeconds(styleA, 0.5 - afterJumpRightStart);
      await expect(styleBlocks).toHaveCount(2);
      await expect.poll(() => endOf(styleA)).toBeLessThanOrEqual(styleBStart + 0.02);
      await expect.poll(() => startOf(styleA)).toBeLessThan(1.5);
      await expect
        .poll(async () => (await endOf(styleA)) - (await startOf(styleA)))
        .toBeCloseTo(styleAInitialLength, 1);
      await expect.poll(() => startOf(styleB)).toBeCloseTo(styleBStart, 2);
      await expect.poll(() => endOf(styleB)).toBeCloseTo(styleBEnd, 2);

      await button('gallery.videoReview.undo').click();
      await expect.poll(() => startOf(styleA)).toBeCloseTo(afterJumpRightStart, 2);
      await expect.poll(() => endOf(styleA)).toBeCloseTo(afterJumpRightEnd, 2);
      await expect.poll(() => startOf(styleB)).toBeCloseTo(styleBStart, 2);
      await expect.poll(() => endOf(styleB)).toBeCloseTo(styleBEnd, 2);

      await page.screenshot({
        path: info.outputPath(`style-coexistence-collision-${viewport.name}.png`),
        fullPage: false,
      });
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

test('Focus + content/viewport text across Style padding/header border and exported frame comparison (1920x900)', async ({
  page,
}, info) => {
  test.setTimeout(180_000);
  const host = await startHostServer();
  try {
    const { dialog, label, button } = await openAdvancedReview(page, host.origin, {
      width: 1920,
      height: 900,
      locale: 'en',
      theme: 'dark',
    });
    const stage = dialog.locator('[data-ui="gallery.videoReview.stage"]');

    // Configure base Style: blue solid background, padding 8, Content zoom target, no header.
    await dialog.locator('[data-review-header-track="source"] [data-review-track-select]').click();
    await dialog
      .getByRole('tab', { name: label('videoEditor.sidebar.inspectorGroupStyle'), exact: true })
      .click();
    const baseStyleInspector = dialog.locator(
      '[data-ui="gallery.videoReview.sourceStyleInspector"]'
    );
    await chooseSolidBackground(page, baseStyleInspector, label, '#1E55CCFF', '8');
    await expectBackgroundZoomTarget(
      baseStyleInspector,
      label,
      'gallery.videoReview.backgroundZoomWindow'
    );
    await chooseBackgroundZoomTarget(
      page,
      baseStyleInspector,
      label,
      'gallery.videoReview.backgroundZoomContent'
    );

    // Author a Style interval at [2, 4) with red background, larger local padding (28), and a Browser header.
    await seekRuler(page, dialog, 2);
    await dialog.locator('[data-ui="gallery.videoReview.sourceStyleAdd"]').click();
    const selectedStyle = dialog.locator('[data-ui="gallery.videoReview.selectedSourceStyle"]');
    await expect(selectedStyle).toBeVisible();
    await expectBackgroundZoomTarget(
      selectedStyle,
      label,
      'gallery.videoReview.backgroundZoomContent'
    );
    await chooseSolidBackground(page, selectedStyle, label, '#CC2222FF', '28');
    await expectBackgroundZoomTarget(
      selectedStyle,
      label,
      'gallery.videoReview.backgroundZoomContent'
    );
    await selectedStyle
      .getByRole('tab', { name: label('gallery.videoReview.styleHeader'), exact: true })
      .click();
    const browserButton = selectedStyle.getByRole('button', {
      name: label('windowHeader.browser'),
      exact: true,
    });
    if (await browserButton.count()) await browserButton.click();
    else {
      await selectedStyle
        .getByRole('button', { name: label('windowHeader.type'), exact: true })
        .click();
      await page.getByRole('option', { name: label('windowHeader.browser'), exact: true }).click();
    }
    const localHeaderTitle = selectedStyle.getByRole('textbox', {
      name: label('windowHeader.tabTitle'),
      exact: true,
    });
    await localHeaderTitle.fill('Local Style Header');
    await localHeaderTitle.press('Tab');

    // Add Focus (Zoom) over [1, 3) spanning the Style start border at 2.0s.
    await seekRuler(page, dialog, 1);
    await addReviewFocus(page, 'en');

    // Add two native text annotations over [1, ...): first content-attached, second viewport-attached.
    await dialog
      .locator('[data-review-header-track="annotationEffects"] [data-review-track-select]')
      .click();
    const annotationLane = dialog.locator('[data-ui="gallery.videoReview.annotationEffectsLane"]');
    const annotationClips = annotationLane.locator('[data-annotation-effect-id]');
    const textInspector = dialog.locator('[data-ui="gallery.videoReview.annotationTextInspector"]');

    const addTextClip = async (
      text: string,
      attachmentKey:
        | 'gallery.videoReview.annotationContentAttachment'
        | 'gallery.videoReview.annotationViewportAttachment',
      expectedCount: number
    ) => {
      await seekRuler(page, dialog, 1);
      await button('gallery.videoReview.annotationTextAdd').click();
      await expect(annotationClips).toHaveCount(expectedCount);
      await expect(textInspector).toBeVisible();
      const selectedClip = annotationLane.locator(
        '[data-annotation-effect-id][aria-pressed="true"]'
      );
      await expect(selectedClip).toHaveCount(1);
      const id = await selectedClip.getAttribute('data-annotation-effect-id');
      if (!id) throw new Error(`Missing data-annotation-effect-id for text clip "${text}"`);
      const clip = annotationLane.locator(`[data-annotation-effect-id="${id}"]`);

      const textTab = textInspector.getByRole('tab', {
        name: label('gallery.videoReview.annotationText'),
        exact: true,
      });
      if ((await textTab.getAttribute('aria-selected')) !== 'true') {
        await textTab.click();
      }
      const textField = textInspector.getByRole('textbox', {
        name: label('gallery.videoReview.annotationText'),
        exact: true,
      });
      await expect(textField).toHaveValue(label('gallery.videoReview.annotationTextStarter'));
      await textField.fill(text);
      await textField.press('Tab');
      await expect(clip).toContainText(text);

      const start = Number(await clip.getAttribute('data-review-snap-start'));
      const end = Number(await clip.getAttribute('data-review-snap-end'));
      expect(start).toBeLessThanOrEqual(1.5);
      expect(end).toBeGreaterThan(2.5);

      const placementTab = textInspector.getByRole('tab', {
        name: label('gallery.videoReview.annotationPlacement'),
        exact: true,
      });
      await placementTab.click();
      const attachmentTrigger = textInspector.getByRole('button', {
        name: label('gallery.videoReview.annotationAttachment'),
        exact: true,
      });
      await expect(attachmentTrigger).toBeVisible();
      if ((await attachmentTrigger.textContent())?.trim() !== label(attachmentKey)) {
        await attachmentTrigger.click();
        await page.getByRole('option', { name: label(attachmentKey), exact: true }).click();
      }
      await expect(attachmentTrigger).toHaveText(label(attachmentKey));
      return { id, clip };
    };

    const contentText = await addTextClip(
      'Content Pin',
      'gallery.videoReview.annotationContentAttachment',
      1
    );
    const viewportText = await addTextClip(
      'Viewport Pin',
      'gallery.videoReview.annotationViewportAttachment',
      2
    );
    expect(contentText.id).not.toBe(viewportText.id);

    const measureTextOverlay = async (
      clip: Locator,
      time: number,
      expectedEdge: 'blue' | 'red'
    ) => {
      await seekRuler(page, dialog, time);
      await expect
        .poll(async () => {
          const [r, , b] = await sampleStageEdgeColor(page, dialog);
          return expectedEdge === 'red' ? r! - b! : b! - r!;
        })
        .toBeGreaterThan(80);
      await clip.click();
      await expect(clip).toHaveAttribute('aria-pressed', 'true');
      const overlay = dialog.locator('[data-ui="gallery.videoReview.annotationTextOverlay"]');
      await expect(overlay).toBeVisible();
      const handle = overlay.getByRole('button', {
        name: label('gallery.videoReview.annotationTextMove'),
        exact: true,
      });
      await expect(handle).toBeVisible();
      const [viewBox, overlayBox, box, stageBox] = await Promise.all([
        overlay.getAttribute('viewBox'),
        overlay.boundingBox(),
        handle.boundingBox(),
        stage.boundingBox(),
      ]);
      if (!viewBox || !overlayBox || !box || !stageBox) {
        throw new Error('Missing text overlay geometry');
      }
      const viewBoxParts = viewBox.trim().split(' ');
      expect(viewBoxParts).toHaveLength(4);
      const [originX, originY, viewBoxWidth, viewBoxHeight] = viewBoxParts.map((part) =>
        part.length > 0 ? Number(part) : Number.NaN
      );
      expect(Number.isFinite(originX)).toBe(true);
      expect(Number.isFinite(originY)).toBe(true);
      expect(Number.isFinite(viewBoxWidth)).toBe(true);
      expect(Number.isFinite(viewBoxHeight)).toBe(true);
      expect(originX).toBe(0);
      expect(originY).toBe(0);
      expect(viewBoxWidth).toBeGreaterThan(0);
      expect(viewBoxHeight).toBeGreaterThan(0);
      return { viewBox, overlayBox, box, stageBox };
    };

    // Compare outside Style (1.5s) vs inside Style (2.5s), both on the steady Focus zoom plateau.
    const viewportOutside = await measureTextOverlay(viewportText.clip, 1.5, 'blue');
    const viewportInside = await measureTextOverlay(viewportText.clip, 2.5, 'red');
    expect(viewportInside.viewBox).toBe(viewportOutside.viewBox);
    expect(
      Math.abs(viewportInside.overlayBox.x - viewportOutside.overlayBox.x)
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(viewportInside.overlayBox.y - viewportOutside.overlayBox.y)
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(viewportInside.overlayBox.width - viewportOutside.overlayBox.width)
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(viewportInside.overlayBox.height - viewportOutside.overlayBox.height)
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(viewportInside.stageBox.width - viewportOutside.stageBox.width)
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(viewportInside.stageBox.height - viewportOutside.stageBox.height)
    ).toBeLessThanOrEqual(1);
    expect(Math.abs(viewportInside.box.x - viewportOutside.box.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(viewportInside.box.y - viewportOutside.box.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(viewportInside.box.width - viewportOutside.box.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(viewportInside.box.height - viewportOutside.box.height)).toBeLessThanOrEqual(1);

    const contentOutside = await measureTextOverlay(contentText.clip, 1.5, 'blue');
    await page.screenshot({
      path: info.outputPath('style-focus-text-outside-1920x900.png'),
      fullPage: false,
    });
    const contentInside = await measureTextOverlay(contentText.clip, 2.5, 'red');
    await page.screenshot({
      path: info.outputPath('style-focus-text-inside-1920x900.png'),
      fullPage: false,
    });
    expect(contentInside.viewBox).toBe(contentOutside.viewBox);
    expect(contentInside.viewBox).toBe(viewportOutside.viewBox);
    expect(Math.abs(contentInside.overlayBox.x - contentOutside.overlayBox.x)).toBeLessThanOrEqual(
      1
    );
    expect(Math.abs(contentInside.overlayBox.y - contentOutside.overlayBox.y)).toBeLessThanOrEqual(
      1
    );
    expect(
      Math.abs(contentInside.overlayBox.width - contentOutside.overlayBox.width)
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(contentInside.overlayBox.height - contentOutside.overlayBox.height)
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(contentInside.stageBox.width - contentOutside.stageBox.width)
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(contentInside.stageBox.height - contentOutside.stageBox.height)
    ).toBeLessThanOrEqual(1);
    // Larger local padding (8 -> 28) + Browser header inside fixed output must shrink the content-attached text plane.
    expect(contentInside.box.width).toBeLessThan(contentOutside.box.width - 2);
    expect(contentInside.box.height).toBeLessThan(contentOutside.box.height - 2);

    // Export video and verify fixed output dimensions plus inside-vs-outside Style rendered frames.
    const downloading = page.waitForEvent('download');
    await clickReviewExport(button, 'gallery.videoReview.downloadVideo');
    const download = await downloading;
    const exportPath = info.outputPath('style-focus-text-export.webm');
    await download.saveAs(exportPath);
    expect(await download.failure()).toBeNull();
    const encoded = (await readFile(exportPath)).toString('base64');
    const decoded = await webcamVideoPixels(page, encoded, [
      { time: 0.5, x: 0.03, y: 0.5 },
      { time: 2.5, x: 0.03, y: 0.5 },
      { time: 3.5, x: 0.03, y: 0.5 },
    ]);
    expect(decoded.width).toBe(160);
    expect(decoded.height).toBe(90);
    expect(viewportOutside.viewBox).toBe(`0 0 ${decoded.width} ${decoded.height}`);
    expect(decoded.duration).toBeGreaterThan(11.5);
    expect(decoded.duration).toBeLessThan(12.5);
    const [outsideBase, insideFocusStyle, insideStyle] = decoded.pixels;
    expect(outsideBase![2]! - outsideBase![0]!).toBeGreaterThan(80);
    expect(insideFocusStyle![0]! - insideFocusStyle![2]!).toBeGreaterThan(80);
    expect(insideStyle![0]! - insideStyle![2]!).toBeGreaterThan(80);
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

test('selected Style imported PNG background renders inside interval and plain base outside (1920x900)', async ({
  page,
}, info) => {
  const host = await startHostServer();
  try {
    const { dialog, label } = await openAdvancedReview(page, host.origin, {
      width: 1920,
      height: 900,
      locale: 'en',
      theme: 'dark',
    });

    // Capture the plain-base stage edge color at 0.5s before authoring any local Style.
    await seekRuler(page, dialog, 0.5);
    const plainBaseEdge = await sampleStageEdgeColor(page, dialog);
    expect(plainBaseEdge[1]! - Math.max(plainBaseEdge[0]!, plainBaseEdge[2]!)).toBeLessThan(40);

    // Encode a genuine high-contrast solid green PNG in the browser for strict byte-only admission.
    const pngBuffer = Buffer.from(
      await page.evaluate(async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 64;
        const context = canvas.getContext('2d')!;
        context.fillStyle = '#18D828';
        context.fillRect(0, 0, canvas.width, canvas.height);
        const blob = await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob(
            (result) => (result ? resolve(result) : reject(new Error('PNG encode failed'))),
            'image/png'
          )
        );
        return Array.from(new Uint8Array(await blob.arrayBuffer()));
      })
    );

    // Author a Source Style interval at [2, 4) and upload the PNG background through the real picker.
    await seekRuler(page, dialog, 2);
    const addStyle = dialog.locator('[data-ui="gallery.videoReview.sourceStyleAdd"]');
    await expect(addStyle).toBeEnabled();
    await addStyle.click();

    const selectedStyle = dialog.locator('[data-ui="gallery.videoReview.selectedSourceStyle"]');
    await expect(selectedStyle).toBeVisible();
    const imageKind = selectedStyle.getByRole('button', {
      name: label('gallery.videoReview.backgroundImage'),
      exact: true,
    });
    if (await imageKind.count()) {
      await imageKind.click();
    } else {
      await selectedStyle
        .getByRole('button', { name: label('gallery.videoReview.background'), exact: true })
        .and(selectedStyle.locator('[aria-haspopup="listbox"]'))
        .click();
      await page
        .getByRole('option', { name: label('gallery.videoReview.backgroundImage'), exact: true })
        .click();
    }

    const picker = selectedStyle.locator('[data-ui="background.image.picker"]');
    await expect(picker).toBeVisible();
    await picker.locator('input[type="file"]').setInputFiles({
      name: 'style-bg-green.png',
      mimeType: 'image/png',
      buffer: pngBuffer,
    });

    const padding = selectedStyle.getByRole('textbox', {
      name: label('gallery.videoReview.backgroundPadding'),
      exact: true,
    });
    await expect(padding).toBeVisible();
    await expect(selectedStyle.getByRole('alert')).toHaveCount(0);
    await padding.fill('24');
    await padding.press('Enter');

    // Inside [2, 4), the stage edge must render the imported green PNG background.
    await seekRuler(page, dialog, 2.5);
    await expect
      .poll(async () => {
        const [r, g, b] = await sampleStageEdgeColor(page, dialog);
        return g! - Math.max(r!, b!);
      })
      .toBeGreaterThan(100);
    await page.screenshot({
      path: info.outputPath('selected-style-png-background-inside-1920x900.png'),
      fullPage: false,
    });

    // Outside [2, 4), the stage edge must return to the plain base appearance.
    await seekRuler(page, dialog, 0.5);
    await expect
      .poll(async () => {
        const edge = await sampleStageEdgeColor(page, dialog);
        const greenLead = edge[1]! - Math.max(edge[0]!, edge[2]!);
        const maxDelta = Math.max(
          Math.abs(edge[0]! - plainBaseEdge[0]!),
          Math.abs(edge[1]! - plainBaseEdge[1]!),
          Math.abs(edge[2]! - plainBaseEdge[2]!)
        );
        return greenLead < 40 && maxDelta <= 16;
      })
      .toBe(true);
    await page.screenshot({
      path: info.outputPath('selected-style-png-background-outside-1920x900.png'),
      fullPage: false,
    });
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});
