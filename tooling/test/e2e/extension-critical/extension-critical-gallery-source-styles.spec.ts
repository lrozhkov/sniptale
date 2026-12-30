import { readFile, writeFile } from 'node:fs/promises';
import {
  openGalleryPreviewBackgroundInspector,
  openGalleryStyleTrack,
} from '../support/inspector-utilities';
import { watchGraphicPositions, watchTitleInk } from '../support/preview-performance-graphics';
import { witnessPreviewGraphics } from '../support/preview-visible-frames';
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
  const sequence = page.locator(
    '[data-ui="gallery.videoReview.sequencePositionInspector"]:visible'
  );
  if (await sequence.isVisible()) {
    await sequence.locator('[role="tab"][aria-controls$="-sequence-layout"]').click();
    const outer = sequence.getByRole('textbox', {
      name: label('gallery.videoReview.sequenceOuterPadding'),
      exact: true,
    });
    if (!(await outer.isVisible())) {
      await sequence
        .getByText(label('gallery.videoReview.sequenceSpacing'), { exact: true })
        .click();
    }
    await outer.fill(paddingValue);
    await outer.press('Enter');
    await sequence.locator('[role="tab"][aria-controls$="-sequence-background"]').click();
    return;
  }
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

async function setStyleFamilyMode(
  page: Page,
  scope: Locator,
  label: (key: Parameters<typeof translate>[0]) => string,
  family: 'background' | 'windowHeader' | 'sourceFilters',
  mode: 'inherit' | 'custom'
) {
  const targetKey =
    mode === 'inherit'
      ? 'gallery.videoReview.styleModeTrackDefault'
      : 'gallery.videoReview.styleModeCustom';
  const modeContainer = scope.locator(`[data-style-family-mode="${family}"]`);
  await expect(modeContainer).toBeVisible();
  const modeGroup = modeContainer.getByRole('group', {
    name: label('gallery.videoReview.styleFamilyMode'),
    exact: true,
  });
  if (await modeGroup.count()) {
    const modeButton = modeGroup.getByRole('button', { name: label(targetKey), exact: true });
    if ((await modeButton.getAttribute('aria-pressed')) !== 'true') {
      await modeButton.click();
    }
    await expect(modeButton).toHaveAttribute('aria-pressed', 'true');
    return;
  }
  const selectTrigger = modeContainer
    .getByRole('button', { name: label('gallery.videoReview.styleFamilyMode'), exact: true })
    .and(modeContainer.locator('[aria-haspopup="listbox"]'));
  if ((await selectTrigger.textContent())?.trim() !== label(targetKey)) {
    await selectTrigger.click();
    await page.getByRole('option', { name: label(targetKey), exact: true }).click();
  }
  await expect(selectTrigger).toHaveText(label(targetKey));
}

async function chooseStyleTransition(
  dialog: Locator,
  scope: Locator,
  label: (key: Parameters<typeof translate>[0]) => string,
  edge: 'enter' | 'exit',
  presetValue: string
) {
  const edgeContainer = scope.locator(`[data-ui="gallery.videoReview.styleTransition.${edge}"]`);
  await expect(edgeContainer).toBeVisible();
  const triggerKey =
    edge === 'enter'
      ? 'gallery.videoReview.styleTransitionEnter'
      : 'gallery.videoReview.styleTransitionExit';
  await edgeContainer.getByRole('button', { name: label(triggerKey), exact: true }).click();
  const drawer = dialog.locator('[data-ui="gallery.videoReview.presetDrawer"]');
  await expect(drawer).toBeVisible();
  await drawer.locator(`[data-preset-value="${presetValue}"]`).dblclick();
  await expect(drawer).toBeHidden();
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
      const background = await openGalleryPreviewBackgroundInspector(dialog);
      await chooseSolidBackground(page, background, label, '#2266CCFF', '16');
      const styleInspector = await openGalleryStyleTrack(dialog);
      const headerTab = styleInspector.getByRole('tab', {
        name: label('gallery.videoReview.styleHeader'),
        exact: true,
      });
      const filterTab = styleInspector.getByRole('tab', {
        name: label('videoEditor.sidebar.sourceFiltersEnabled'),
        exact: true,
      });
      await expect(headerTab).toBeVisible();
      await expect(filterTab).toBeVisible();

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
        await openGalleryPreviewBackgroundInspector(dialog);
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

  test(`authors Style independently of base appearance, with Undo/Redo and reopen (${viewport.name})`, async ({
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
      const baseStyleInspector = await openGalleryPreviewBackgroundInspector(dialog);
      await chooseSolidBackground(page, baseStyleInspector, label, '#1E55CCFF', '18');

      // Add a Style interval at 2.0s from the source toolbar.
      await openGalleryStyleTrack(dialog);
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
      await setStyleFamilyMode(page, selectedStyle, label, 'background', 'custom');
      await chooseSolidBackground(page, selectedStyle, label, '#CC2222FF', '18');

      await selectedStyle
        .getByRole('tab', { name: label('gallery.videoReview.styleHeader'), exact: true })
        .click();
      await setStyleFamilyMode(page, selectedStyle, label, 'windowHeader', 'custom');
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
      await setStyleFamilyMode(page, selectedStyle, label, 'sourceFilters', 'custom');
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
      await setStyleFamilyMode(page, selectedStyle, label, 'sourceFilters', 'custom');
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

  test(`drags and resizes Style around peer, Cut, Speed, Freeze and Transition intervals (${viewport.name})`, async ({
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

  test(`selected Style inherits live settings and restores both transitions (${viewport.name})`, async ({
    page,
  }, info) => {
    const host = await startHostServer();
    try {
      const { dialog, label, button } = await openAdvancedReview(page, host.origin, {
        ...viewport.size,
        locale,
        theme,
      });

      const baseStyleInspector = await openGalleryPreviewBackgroundInspector(dialog);
      await expect(baseStyleInspector.locator('[data-style-family-mode]')).toHaveCount(0);
      await expect(
        baseStyleInspector.getByRole('tab', {
          name: label('gallery.videoReview.styleTransitions'),
          exact: true,
        })
      ).toHaveCount(0);
      await chooseSolidBackground(page, baseStyleInspector, label, '#1E55CCFF', '18');

      // Add a new Style interval at 2.0s: all 3 appearance families default to Track default.
      await openGalleryStyleTrack(dialog);
      await seekRuler(page, dialog, 2);
      await dialog.locator('[data-ui="gallery.videoReview.sourceStyleAdd"]').click();
      const styleBlocks = dialog.locator('[data-ui="gallery.videoReview.sourceStyleBlock"]');
      await expect(styleBlocks).toHaveCount(1);

      const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
      const selectedStyle = inspector.locator(
        '[data-ui="gallery.videoReview.selectedSourceStyle"]'
      );
      await expect(selectedStyle).toBeVisible();
      await expect(
        selectedStyle.locator('[data-style-tab="background"] > fieldset:disabled')
      ).toHaveCount(1);

      // Update global base background to green: inheriting Style interval updates live on stage.
      await openGalleryPreviewBackgroundInspector(dialog);
      await chooseSolidBackground(page, baseStyleInspector, label, '#1EA844FF', '18');
      await seekRuler(page, dialog, 2.5);
      await expect
        .poll(async () => {
          const [r, g, b] = await sampleStageEdgeColor(page, dialog);
          return g! - Math.max(r!, b!);
        })
        .toBeGreaterThan(60);

      // Switch only Background on selected Style to Custom red; Header and Filter stay Track default.
      await styleBlocks.first().locator('button[aria-pressed]').click();
      await setStyleFamilyMode(page, selectedStyle, label, 'background', 'custom');
      await expect(
        selectedStyle.locator('[data-style-tab="background"] > fieldset:enabled')
      ).toHaveCount(1);
      await chooseSolidBackground(page, selectedStyle, label, '#CC2222FF', '18');
      await expect
        .poll(async () => {
          const [r, g] = await sampleStageEdgeColor(page, dialog);
          return r! - g!;
        })
        .toBeGreaterThan(80);

      // Verify Header and Filter remain inherited (disabled fieldsets) while Background is Custom.
      await selectedStyle
        .getByRole('tab', { name: label('gallery.videoReview.styleHeader'), exact: true })
        .click();
      await expect(
        selectedStyle.locator('[data-style-tab="header"] > fieldset:disabled')
      ).toHaveCount(1);
      await selectedStyle
        .getByRole('tab', { name: label('videoEditor.sidebar.sourceFiltersEnabled'), exact: true })
        .click();
      await expect(
        selectedStyle.getByRole('button', {
          name: label('videoEditor.sidebar.sourceFiltersAdd'),
          exact: true,
        })
      ).toBeDisabled();

      // Author independent Entry (Dissolve, 0.8s) and Exit (Fade through color, 0.6s) transitions.
      const transitionsTab = selectedStyle.getByRole('tab', {
        name: label('gallery.videoReview.styleTransitions'),
        exact: true,
      });
      await transitionsTab.click();
      const enterSection = selectedStyle.locator(
        '[data-ui="gallery.videoReview.styleTransition.enter"]'
      );
      const exitSection = selectedStyle.locator(
        '[data-ui="gallery.videoReview.styleTransition.exit"]'
      );
      await expect(
        enterSection.getByRole('textbox', {
          name: label('gallery.videoReview.zoomTransitionDuration'),
          exact: true,
        })
      ).toHaveCount(0);
      await expect(
        exitSection.getByRole('textbox', {
          name: label('gallery.videoReview.zoomTransitionDuration'),
          exact: true,
        })
      ).toHaveCount(0);

      await chooseStyleTransition(dialog, selectedStyle, label, 'enter', 'dissolve');
      const enterDuration = enterSection.getByRole('textbox', {
        name: label('gallery.videoReview.zoomTransitionDuration'),
        exact: true,
      });
      await expect(enterDuration).toBeVisible();
      await enterDuration.fill('0.8');
      await enterDuration.press('Enter');
      await expect(
        exitSection.getByRole('textbox', {
          name: label('gallery.videoReview.zoomTransitionDuration'),
          exact: true,
        })
      ).toHaveCount(0);

      await chooseStyleTransition(dialog, selectedStyle, label, 'exit', 'fade-black');
      const exitDuration = exitSection.getByRole('textbox', {
        name: label('gallery.videoReview.zoomTransitionDuration'),
        exact: true,
      });
      await expect(exitDuration).toBeVisible();
      await exitDuration.fill('0.6');
      await exitDuration.press('Enter');

      // Clearing Exit back to None preserves Entry; Undo restores Exit.
      await chooseStyleTransition(dialog, selectedStyle, label, 'exit', 'none');
      await expect(
        exitSection.getByRole('textbox', {
          name: label('gallery.videoReview.zoomTransitionDuration'),
          exact: true,
        })
      ).toHaveCount(0);
      await expect(enterDuration).toHaveValue('0.8');
      await button('gallery.videoReview.undo').click();
      await expect(exitDuration).toHaveValue('0.6');

      // Check narrow overflow (< 1280) and wide inspector layout without horizontal overflow.
      if (viewport.name === '1920x900') {
        const presentation = inspector.locator(
          '[data-ui="gallery.videoReview.inspectorPresentation"]'
        );
        await presentation.click();
        const groups = selectedStyle.locator(
          '[data-ui="gallery.videoReview.inspectorSections"][data-presentation="all"] > details'
        );
        await expect(groups).toHaveCount(4);
        const resize = inspector.locator('[data-review-panel-resize="inspector"]');
        const scroll = inspector.locator('.review-inspector-scroll');
        const contentWidth = () =>
          scroll.evaluate((node) => {
            const css = getComputedStyle(node);
            return node.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
          });
        for (const width of [523, 524, 525]) {
          for (
            let attempt = 0;
            attempt < 3 && Math.abs((await contentWidth()) - width) > 0.5;
            attempt++
          ) {
            const delta = (await contentWidth()) - width;
            const box = (await resize.boundingBox())!;
            const x = box.x + box.width / 2;
            const y = box.y + 20;
            await page.mouse.move(x, y);
            await page.mouse.down();
            await page.mouse.move(x + delta, y, { steps: 4 });
            await page.mouse.up();
          }
          await expect
            .poll(async () => Math.abs((await contentWidth()) - width))
            .toBeLessThanOrEqual(1);
          expect(await scroll.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
          const first = (await groups.nth(0).boundingBox())!;
          const second = (await groups.nth(1).boundingBox())!;
          if (width === 523) {
            expect(second.x).toBeCloseTo(first.x, 0);
            expect(second.y).toBeGreaterThan(first.y);
          } else {
            expect(second.y).toBeCloseTo(first.y, 0);
            expect(second.x).toBeGreaterThan(first.x + 100);
          }
          await page.screenshot({
            path: info.outputPath(`style-inspector-${width}.png`),
            fullPage: false,
          });
        }
        await presentation.click();
      } else {
        await page.setViewportSize({ width: 1180, height: viewport.size.height });
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
          .toBe(true);
        await page.setViewportSize(viewport.size);
      }

      await page.screenshot({
        path: info.outputPath(`selected-style-transitions-${viewport.name}.png`),
        fullPage: false,
      });

      // Wait for persistence, close, reopen, and confirm inheritance + Entry/Exit transitions restore.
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
          const style = doc.advancedContent.sourceStyles?.[0];
          return (
            style?.inherit?.background === undefined &&
            style?.inherit?.windowHeader === true &&
            style?.inherit?.sourceFilters === true &&
            style?.enter?.type === 'dissolve' &&
            style?.enter?.duration === 0.8 &&
            style?.exit?.type === 'fade-black' &&
            style?.exit?.duration === 0.6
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
      await previewInspector.getByTitle('beta-v1.webm').click();
      await expect(dialog).toBeVisible();
      await expect.poll(projectId).toBe(savedProjectId);
      await styleBlocks.first().locator('button[aria-pressed]').click();
      await selectedStyle
        .getByRole('tab', { name: label('gallery.videoReview.styleTransitions'), exact: true })
        .click();
      await expect(
        enterSection.getByRole('textbox', {
          name: label('gallery.videoReview.zoomTransitionDuration'),
          exact: true,
        })
      ).toHaveValue('0.8');
      await expect(
        exitSection.getByRole('textbox', {
          name: label('gallery.videoReview.zoomTransitionDuration'),
          exact: true,
        })
      ).toHaveValue('0.6');
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

test('exports Focus and content/viewport text across a Style padding and header edge (1920x900)', async ({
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
    const baseStyleInspector = await openGalleryPreviewBackgroundInspector(dialog);
    await chooseSolidBackground(page, baseStyleInspector, label, '#1E55CCFF', '8');
    await expectBackgroundZoomTarget(dialog, label, 'gallery.videoReview.backgroundZoomWindow');
    await chooseBackgroundZoomTarget(
      page,
      dialog,
      label,
      'gallery.videoReview.backgroundZoomContent'
    );

    // Author a Style interval at [2, 4) with red background, larger local padding (28), and a Browser header.
    await openGalleryStyleTrack(dialog);
    await seekRuler(page, dialog, 2);
    await dialog.locator('[data-ui="gallery.videoReview.sourceStyleAdd"]').click();
    const selectedStyle = dialog.locator('[data-ui="gallery.videoReview.selectedSourceStyle"]');
    await expect(selectedStyle).toBeVisible();
    await expectBackgroundZoomTarget(
      selectedStyle,
      label,
      'gallery.videoReview.backgroundZoomContent'
    );
    await setStyleFamilyMode(page, selectedStyle, label, 'background', 'custom');
    await chooseSolidBackground(page, selectedStyle, label, '#CC2222FF', '28');
    await expectBackgroundZoomTarget(
      selectedStyle,
      label,
      'gallery.videoReview.backgroundZoomContent'
    );
    await selectedStyle
      .getByRole('tab', { name: label('gallery.videoReview.styleHeader'), exact: true })
      .click();
    await setStyleFamilyMode(page, selectedStyle, label, 'windowHeader', 'custom');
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
    await setStyleFamilyMode(page, selectedStyle, label, 'background', 'custom');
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

test('selected Style Entry and Exit dissolve blend preview and exported frames (1920x900)', async ({
  page,
}, info) => {
  test.setTimeout(180_000);
  const host = await startHostServer();
  try {
    const { dialog, button } = await prepareStyleEdges(page, host.origin);
    for (const midpoint of [2.5, 3.75]) {
      await seekRuler(page, dialog, midpoint);
      await expect
        .poll(async () => {
          const [r, , b] = await sampleStageEdgeColor(page, dialog);
          return r! > 70 && b! > 70 && Math.abs(r! - b!) < 60;
        })
        .toBe(true);
    }

    const downloading = page.waitForEvent('download');
    await clickReviewExport(button, 'gallery.videoReview.downloadVideo');
    const download = await downloading;
    const exportPath = info.outputPath('style-transition-export.webm');
    await download.saveAs(exportPath);
    expect(await download.failure()).toBeNull();
    const encoded = (await readFile(exportPath)).toString('base64');
    const decoded = await webcamVideoPixels(page, encoded, [
      { time: 0.5, x: 0.03, y: 0.5 },
      { time: 2.5, x: 0.03, y: 0.5 },
      { time: 3.25, x: 0.03, y: 0.5 },
      { time: 3.75, x: 0.03, y: 0.5 },
      { time: 4.5, x: 0.03, y: 0.5 },
    ]);
    const [beforeBase, entryMidpoint, steadyStyle, exitMidpoint, afterBase] = decoded.pixels;
    // Before Style: blue base dominates.
    expect(beforeBase![2]! - beforeBase![0]!).toBeGreaterThan(80);
    for (const midpoint of [entryMidpoint, exitMidpoint]) {
      expect(Math.abs(midpoint![0]! - midpoint![2]!)).toBeLessThan(60);
      expect(midpoint![0]!).toBeGreaterThan(70);
      expect(midpoint![2]!).toBeGreaterThan(70);
    }
    // Steady interior of Style: red dominates.
    expect(steadyStyle![0]! - steadyStyle![2]!).toBeGreaterThan(80);
    expect(afterBase![2]! - afterBase![0]!).toBeGreaterThan(80);
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

test('viewport text stays visible at the midpoint of a Style color fade', async ({
  page,
}, info) => {
  const host = await startHostServer();
  try {
    const { dialog, label, button } = await openAdvancedReview(page, host.origin, {
      width: 1920,
      height: 900,
      locale: 'en',
      theme: 'dark',
    });
    await dialog
      .locator('[data-review-header-track="annotationEffects"] [data-review-track-select]')
      .click();
    await seekRuler(page, dialog, 1);
    await button('gallery.videoReview.annotationTextAdd').click();
    const textClip = dialog.locator('[data-annotation-effect-id][aria-pressed="true"]');
    await expect(textClip).toContainText(label('gallery.videoReview.annotationTextStarter'));
    expect(Number(await textClip.getAttribute('data-review-snap-end'))).toBeGreaterThan(2.5);

    await dialog.locator('[data-review-header-track="source"] [data-review-track-select]').click();
    await seekRuler(page, dialog, 2);
    await dialog.locator('[data-ui="gallery.videoReview.sourceStyleAdd"]').click();
    const selected = dialog.locator('[data-ui="gallery.videoReview.selectedSourceStyle"]');
    await selected
      .getByRole('tab', { name: label('gallery.videoReview.styleTransitions'), exact: true })
      .click();
    await chooseStyleTransition(dialog, selected, label, 'enter', 'fade-black');
    const duration = selected
      .locator('[data-ui="gallery.videoReview.styleTransition.enter"]')
      .getByRole('textbox', {
        name: label('gallery.videoReview.zoomTransitionDuration'),
        exact: true,
      });
    await duration.fill('1');
    await duration.press('Enter');

    await seekRuler(page, dialog, 2.5);
    await expect
      .poll(async () => Math.max(...(await sampleStageEdgeColor(page, dialog))))
      .toBeLessThan(20);

    const stage = dialog.locator('[data-ui="gallery.videoReview.stage"]');
    const shot = await stage.screenshot();
    const textPixels = await page.evaluate(async (encoded) => {
      const png = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([png], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      const { width, height } = canvas;
      const { data } = context.getImageData(width * 0.2, height * 0.3, width * 0.6, height * 0.4);
      let count = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (Math.min(data[i]!, data[i + 1]!, data[i + 2]!) >= 220) count++;
      }
      return count;
    }, shot.toString('base64'));
    await page.screenshot({
      path: info.outputPath('style-fade-viewport-text.png'),
      fullPage: false,
    });
    expect(textPixels).toBeGreaterThan(150);
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

test('an inherited Style keeps track filtering on a video-only Cut fade', async ({ page }) => {
  const host = await startHostServer();
  try {
    const { dialog, label, button } = await openAdvancedReview(page, host.origin, {
      width: 1920,
      height: 900,
      locale: 'en',
      theme: 'dark',
    });
    const drawer = dialog.locator('[data-ui="gallery.videoReview.presetDrawer"]');
    const baseStyle = await openGalleryStyleTrack(dialog);
    await baseStyle
      .getByRole('tab', { name: label('videoEditor.sidebar.sourceFiltersEnabled'), exact: true })
      .click();
    await baseStyle
      .getByRole('button', { name: label('videoEditor.sidebar.sourceFiltersAdd'), exact: true })
      .click();
    await drawer
      .getByRole('button', {
        name: label('videoEditor.sidebar.sourceFiltersAddMonochrome'),
        exact: true,
      })
      .dblclick();
    await expect(drawer).toBeHidden();

    await selectRulerRange(page, dialog, 3, 5);
    await button('gallery.videoReview.cutMode').click();
    await dialog
      .locator('[data-ui="gallery.videoReview.editBlock"]:not([data-edit-kind])')
      .getByRole('button', { name: /^Cut ·/ })
      .click();
    const settings = dialog.locator('[data-ui="gallery.videoReview.cutTransition"]');
    const cutLabel = label('gallery.videoReview.cutTransition');
    const preset = settings.getByRole('button', { name: cutLabel, exact: true });
    if (!(await preset.isVisible())) await dialog.getByRole('tab', { name: cutLabel }).click();
    await preset.click();
    await drawer.locator('[data-preset-value="fade-black"]').dblclick();
    await expect(drawer).toBeHidden();
    await settings.locator('[data-ui="shared.ui.color-selector.value-trigger"]').click();
    const color = settings.getByRole('textbox', {
      name: label('gallery.videoReview.cutTransitionColor'),
      exact: true,
    });
    await color.fill('#FF0000');
    await color.press('Enter');
    const scope = settings.getByRole('button', {
      name: label('gallery.videoReview.transitionScope'),
      exact: true,
    });
    await scope.click();
    await page
      .getByRole('option', {
        name: label('gallery.videoReview.transitionScopeVideo'),
        exact: true,
      })
      .click();
    const duration = settings.getByRole('textbox', {
      name: label('gallery.videoReview.zoomTransitionDuration'),
      exact: true,
    });
    await duration.fill('1');
    await duration.press('Enter');

    const atCut = async () => {
      await seekRuler(page, dialog, 3);
      return sampleStageEdgeColor(page, dialog);
    };
    const matchGrayFade = (rgb: number[]) =>
      Math.max(...rgb) - Math.min(...rgb) < 12 && rgb[0]! > 25 && rgb[0]! < 200;
    await expect.poll(async () => matchGrayFade(await atCut())).toBe(true);

    await dialog.locator('[data-review-header-track="source"] [data-review-track-select]').click();
    await seekRuler(page, dialog, 2);
    await dialog.locator('[data-ui="gallery.videoReview.sourceStyleAdd"]').click();
    await expect(
      dialog.locator('[data-ui="gallery.videoReview.selectedSourceStyle"]')
    ).toBeVisible();
    await expect.poll(async () => matchGrayFade(await atCut())).toBe(true);
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

async function prepareStyleEdges(page: Page, origin: string, size = { width: 1920, height: 900 }) {
  const { dialog, label, button } = await openAdvancedReview(page, origin, {
    ...size,
    locale: 'en',
    theme: 'dark',
  });

  // Base blue solid background.
  const baseStyleInspector = await openGalleryPreviewBackgroundInspector(dialog);
  await chooseSolidBackground(page, baseStyleInspector, label, '#1E55CCFF', '20');

  // Add Style interval at [2, 4) with Custom red solid background and 1.0s Entry dissolve.
  await openGalleryStyleTrack(dialog);
  await seekRuler(page, dialog, 2);
  await dialog.locator('[data-ui="gallery.videoReview.sourceStyleAdd"]').click();
  const selectedStyle = dialog.locator('[data-ui="gallery.videoReview.selectedSourceStyle"]');
  await expect(selectedStyle).toBeVisible();
  await setStyleFamilyMode(page, selectedStyle, label, 'background', 'custom');
  await chooseSolidBackground(page, selectedStyle, label, '#CC2222FF', '20');
  await selectedStyle
    .getByRole('tab', { name: label('gallery.videoReview.styleTransitions'), exact: true })
    .click();
  await chooseStyleTransition(dialog, selectedStyle, label, 'enter', 'dissolve');
  const enterDuration = selectedStyle
    .locator('[data-ui="gallery.videoReview.styleTransition.enter"]')
    .getByRole('textbox', {
      name: label('gallery.videoReview.zoomTransitionDuration'),
      exact: true,
    });
  await enterDuration.fill('1');
  await enterDuration.press('Enter');
  await chooseStyleTransition(dialog, selectedStyle, label, 'exit', 'dissolve');
  const exitDuration = selectedStyle
    .locator('[data-ui="gallery.videoReview.styleTransition.exit"]')
    .getByRole('textbox', {
      name: label('gallery.videoReview.zoomTransitionDuration'),
      exact: true,
    });
  await exitDuration.fill('0.5');
  await exitDuration.press('Enter');

  return { dialog, label, button };
}

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(`preview graphic selection and layout (${viewport.name})`, async ({ page }, info) => {
    const host = await startHostServer();
    try {
      await witnessPreviewGraphics(page);
      const { dialog, button, label } = await openAdvancedReview(page, host.origin, {
        ...viewport.size,
        locale: viewport.size.width === 1280 ? 'ru' : 'en',
        theme: 'dark',
      });
      const stage = dialog.locator('[data-ui="gallery.videoReview.stage"]');
      const bodies = stage.locator('[data-graphic-text]');
      const selected = dialog.locator('[data-annotation-effect-id][aria-pressed="true"]');
      await dialog
        .locator('[data-review-header-track="annotationEffects"] [data-review-track-select]')
        .click();
      await seekRuler(page, dialog, 1);
      await button('gallery.videoReview.annotationTextAdd').click();
      await expect(bodies).toHaveCount(1);
      await bodies.first().dblclick();
      const inline = stage.getByRole('textbox', {
        name: label('gallery.videoReview.graphicEditText'),
      });
      await expect(inline).toBeVisible();
      await inline.fill('Hello');
      await inline.press('Control+Enter');
      await expect(selected).toContainText('Hello');
      const center = async (item: Locator) => {
        const b = await item.boundingBox();
        if (!b) throw Error('Missing graphic');
        return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      };
      const move = async (from: { x: number; y: number }, x: number, y: number) => {
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(from.x + x, from.y + y, { steps: 5 });
        await page.mouse.up();
      };
      const base = await center(bodies.first());
      const box = (await stage.boundingBox())!;
      await page.keyboard.down('Alt');
      await move(base, box.width * 0.25, -box.height * 0.3);
      await page.keyboard.up('Alt');
      await expect(bodies).toHaveCount(2);
      await expect(selected).toHaveCount(1);
      await expect(selected).toHaveAttribute(
        'data-annotation-effect-id',
        (await bodies.last().getAttribute('data-graphic-text'))!
      );
      await bodies.first().click({ modifiers: ['Shift'] });
      await expect(selected).toHaveCount(2);
      await expect(button('gallery.videoReview.graphicAlignTop')).toBeVisible();
      await button('gallery.videoReview.graphicAlignTop').click();
      await expect
        .poll(async () =>
          Math.abs((await center(bodies.first())).y - (await center(bodies.last())).y)
        )
        .toBeLessThan(1);
      await page.screenshot({ path: info.outputPath('preview-layout.png'), fullPage: false });
      await move(await center(bodies.first()), -box.width * 0.13, 0);
      await expect.poll(async () => (await center(bodies.first())).x).toBeLessThan(base.x - 5);
      const moved = await center(bodies.first());
      await page.keyboard.press('Shift+ArrowDown');
      await expect
        .poll(async () => (await center(bodies.first())).y)
        .toBeGreaterThan(moved.y + 0.5);
      await page.keyboard.press('Control+d');
      await expect(bodies).toHaveCount(4);
      await expect(selected).toHaveCount(2);
      await page.keyboard.press('Delete');
      await expect(bodies).toHaveCount(2);
      await move({ x: box.x + 5, y: box.y + 5 }, box.width - 10, box.height - 10);
      await expect(selected).toHaveCount(2);
      await page.keyboard.press('Escape');
      await expect(selected).toHaveCount(0);
      await bodies.first().dblclick();
      await expect(inline).toBeVisible();
      await inline.fill('Discard');
      await inline.press('Escape');
      await expect(inline).toHaveCount(0);
      await expect(selected).toContainText('Hello');
      await move(await center(bodies.first()), -box.width * 0.25, 0);
      await move(await center(bodies.last()), box.width * 0.25, 0);
      await page.screenshot({ path: info.outputPath('preview-before-shape.png'), fullPage: false });
      const positions = await watchGraphicPositions(page, false);
      await button('gallery.videoReview.shapeAdd').click();
      await page.locator('[data-preset-value="ellipse"]').click();
      await dialog.locator('.review-preset-footer-apply').click();
      const ellipse = stage.locator('[data-shape-kind="ellipse"]');
      await expect(ellipse).toBeVisible();
      await ellipse.click();
      const positionLog = info.outputPath('preview-drag.json');
      await expect
        .poll(() => positions.evaluate((probe) => probe.start('[data-shape-kind="ellipse"]')))
        .toBe(true);
      const origin = await center(ellipse);
      await page.mouse.move(origin.x, origin.y);
      await page.keyboard.down('Control');
      await page.mouse.down();
      for (let i = 1; i <= 12; i++) {
        await page.mouse.move(origin.x + 4 * i, origin.y + 2 * i);
        await page.waitForTimeout(140);
      }
      await page.mouse.up();
      await page.keyboard.up('Control');
      await expect
        .poll(async () => Math.abs((await center(ellipse)).x - origin.x - 48))
        .toBeLessThan(1);
      await page.screenshot({ path: info.outputPath('preview-drag.png'), fullPage: false });
      const response = await positions.evaluate((probe) => probe.stop());
      await positions.dispose();
      await writeFile(positionLog, JSON.stringify(response, null, 2));
      await info.attach('graphic-response', { path: positionLog, contentType: 'application/json' });
      await page.keyboard.press('Control+a');
      await expect(selected).toHaveCount(3);
      await button('gallery.videoReview.graphicDistributeX').click();
      const edges = async () =>
        stage.locator('[data-graphic-text],[data-shape-id]').evaluateAll((nodes) =>
          nodes
            .map((node) => node.getBoundingClientRect())
            .sort((a, b) => a.left - b.left)
            .map((b) => [b.left, b.right] as const)
        );
      await expect
        .poll(async () => {
          const [left, middle, right] = await edges();
          return Math.abs(middle![0] - left![1] - (right![0] - middle![1]));
        })
        .toBeLessThan(1);
      await page.screenshot({ path: info.outputPath('preview-mixed.png'), fullPage: false });
      await dialog
        .locator(
          '[data-ui="gallery.videoReview.graphicLayoutInspector"] [data-selection-action="duplicate"]'
        )
        .click();
      await expect(ellipse).toHaveCount(2);
      await expect(bodies).toHaveCount(4);
      await page.keyboard.press('Control+z');
      await expect(ellipse).toHaveCount(1);
      await expect(bodies).toHaveCount(2);
      const start = await center(ellipse);
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(start.x + 24, start.y + 13, { steps: 60 });
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await expect.poll(async () => Math.abs((await center(ellipse)).x - start.x)).toBeLessThan(1);
      await move(start, 0, -box.height * 0.15);
      await ellipse.click({ button: 'right' });
      await expect(
        stage.getByText(label('gallery.videoReview.graphicLayersAtPoint'), { exact: true })
      ).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(
        stage.getByText(label('gallery.videoReview.graphicLayersAtPoint'), { exact: true })
      ).toHaveCount(0);
      const selection = stage.locator('[data-ui="gallery.videoReview.graphicSelection"]');
      await selection.focus();
      await page.keyboard.press('Control+a');
      await expect(selected).toHaveCount(3);
      const outline = stage.locator('[data-graphic-frame]');
      await expect(outline).toBeVisible();
      const corners = stage.locator('[data-graphic-grip]:not([data-graphic-grip="rotate"])');
      await expect(corners).toHaveCount(4);
      const bounds = await outline.boundingBox();
      const grip = await center(corners.first());
      const centerBefore = await center(outline);
      await move(grip, (centerBefore.x - grip.x) * 0.4, (centerBefore.y - grip.y) * 0.4);
      await expect
        .poll(async () => (await outline.boundingBox())!.width)
        .toBeLessThan(bounds!.width * 0.9);
      const readPoints = () =>
        outline.evaluate((node: SVGPolygonElement) =>
          Array.from(node.points, ({ x, y }) => ({ x, y }))
        );
      const baseline = await readPoints();
      const rotation = stage.locator('[data-graphic-grip="rotate"]');
      const rotateFrom = await center(rotation);
      const pivot = await center(outline);
      const angle = Math.PI / 12;
      const x = rotateFrom.x - pivot.x,
        y = rotateFrom.y - pivot.y;
      await page.keyboard.down('Shift');
      await move(
        rotateFrom,
        x * (Math.cos(angle) - 1) - y * Math.sin(angle),
        x * Math.sin(angle) + y * (Math.cos(angle) - 1)
      );
      await page.keyboard.up('Shift');
      await expect
        .poll(async () => {
          const [left, right] = await readPoints();
          return Math.atan2(right!.y - left!.y, right!.x - left!.x);
        })
        .toBeCloseTo(angle, 2);
      await page.keyboard.press('Control+z');
      await expect
        .poll(async () => {
          const points = await readPoints();
          return Math.max(
            ...points.map((point, index) =>
              Math.hypot(point.x - baseline[index]!.x, point.y - baseline[index]!.y)
            )
          );
        })
        .toBeLessThan(1);
      await selection.focus();
      await page.keyboard.press('Control+g');
      const grouped = dialog.locator('[data-annotation-effect-id][data-graphic-group]');
      await expect(grouped).toHaveCount(3);
      await expect(button('gallery.videoReview.graphicUngroup')).toBeVisible();
      await page.screenshot({ path: info.outputPath('preview-group.png'), fullPage: false });
      await page.keyboard.press('Escape');
      await expect(selected).toHaveCount(0);
      await ellipse.click();
      await expect(selected).toHaveCount(3);
      await page.keyboard.press('Enter');
      await expect(selected).toHaveCount(1);
      await expect(
        stage.getByRole('button', { name: label('gallery.videoReview.graphicExit') })
      ).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(selected).toHaveCount(3);
      await bodies.first().dblclick();
      await expect(inline).toBeVisible();
      await inline.fill('Inside');
      await inline.press('Control+Enter');
      await expect(selected).toHaveCount(1);
      await expect(selected).toContainText('Inside');
      await page.keyboard.press('Escape');
      await expect(selected).toHaveCount(3);
      await page.keyboard.press('Control+d');
      await expect(grouped).toHaveCount(6);
      await expect
        .poll(() =>
          grouped.evaluateAll(
            (nodes) => new Set(nodes.map((node) => node.getAttribute('data-graphic-group'))).size
          )
        )
        .toBe(2);
      await expect(selected).toHaveCount(3);
      await page.keyboard.press('Control+Shift+g');
      await expect(grouped).toHaveCount(3);
      await page.keyboard.press('Control+z');
      await expect(grouped).toHaveCount(6);
      await page.keyboard.press('Control+Shift+z');
      await expect(grouped).toHaveCount(3);
      expect(response.rows).toHaveLength(12);
      expect(response.rows.every((row) => row.frameAt !== undefined)).toBe(true);
      expect(response.finalMatch).toBe(true);
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(`held title transforms change the paused picture (${viewport.name})`, async ({
    page,
  }, info) => {
    const host = await startHostServer();
    try {
      await witnessPreviewGraphics(page);
      const { dialog, button, label } = await openAdvancedReview(page, host.origin, {
        ...viewport.size,
        locale: 'en',
        theme: 'dark',
      });
      const stage = dialog.locator('[data-ui="gallery.videoReview.stage"]');
      const layered = viewport.size.width === 1920;
      const headers = dialog.locator('[data-review-header-track="annotationEffects"]');
      const owner = await headers.first().getAttribute('data-review-header-owner');
      if (layered) {
        await dialog.locator('[data-ui="gallery.videoReview.trackControlsMore"]').click();
        await page
          .getByRole('menuitem', {
            name: label('gallery.videoReview.sequenceAddTrack'),
            exact: true,
          })
          .click();
        await expect(
          dialog.locator('[data-review-header-owner]:not([data-review-header-detail])')
        ).toHaveCount(2);
      }
      const header = owner
        ? headers.and(dialog.locator('[data-review-header-owner="' + owner + '"]'))
        : headers;
      await header.locator('[data-review-track-select]').click();
      await seekRuler(page, dialog, 1);
      await expect(stage.locator('canvas[data-preview-front="true"]')).toBeVisible();
      const probe = await watchTitleInk(page);
      const read = () => probe.evaluate((p) => p.read());
      const capture = (name: string) =>
        page.screenshot({ path: info.outputPath(name + '.png'), fullPage: false });
      const center = async (item: Locator) => {
        const b = await item.boundingBox();
        if (!b) throw Error('Missing graphic');
        return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      };
      try {
        await button('gallery.videoReview.annotationTextAdd').click();
        const body = stage.locator('[data-graphic-text]').first();
        await expect(body).toBeVisible();
        expect(
          await body.evaluate((node) => !!node.closest('[data-review-annotation-layer]'))
        ).toBe(layered);
        await body.dblclick();
        const inline = stage.getByRole('textbox', {
          name: label('gallery.videoReview.graphicEditText'),
        });
        await inline.fill('R7 TEST 42');
        await inline.press('Control+Enter');
        await expect(
          dialog.locator('[data-annotation-effect-id][aria-pressed="true"]')
        ).toContainText('R7 TEST 42');
        const corner = (i: number) => stage.locator('[data-handle="resize-' + i + '"]');
        const frameAngle = async () => {
          const a = await center(corner(0));
          const b = await center(corner(1));
          return (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
        };
        await expect.poll(async () => Math.abs((await read())?.angle ?? 90)).toBeLessThan(4);
        const initial = (await read())!;
        await capture('initial');
        const turn = async (group: boolean, angles: number[]) => {
          const pivot = await center(group ? stage.locator('[data-graphic-frame]') : body);
          const rotate = await center(
            stage.locator(group ? '[data-graphic-grip="rotate"]' : '[data-handle="rotate"]')
          );
          const x = rotate.x - pivot.x,
            y = rotate.y - pivot.y;
          await page.mouse.move(rotate.x, rotate.y);
          await page.keyboard.down('Shift');
          await page.mouse.down();
          for (const angle of angles) {
            const rad = (angle * Math.PI) / 180;
            await page.mouse.move(
              pivot.x + x * Math.cos(rad) - y * Math.sin(rad),
              pivot.y + x * Math.sin(rad) + y * Math.cos(rad)
            );
            if (!group)
              await expect.poll(async () => Math.abs((await frameAngle()) - angle)).toBeLessThan(1);
            // The dominant ink axis allows for the asymmetry of the glyphs and shadow.
            await expect
              .poll(async () => (await read())?.angle, { timeout: 2500 })
              .toBeCloseTo(angle, -1);
            const held = (await read())!;
            expect(held.thickness).toBeLessThan(initial.thickness * 1.5);
            await capture((group ? 'group-' : 'held-') + angle);
          }
          if (group) await page.keyboard.press('Escape');
          await page.mouse.up();
          await page.keyboard.up('Shift');
        };
        await turn(false, [15, 45, -30]);
        await expect.poll(async () => (await read())?.angle).toBeCloseTo(-30, -1);
        await capture('released');
        await page.keyboard.press('Control+z');
        await expect.poll(async () => (await read())?.angle).toBeCloseTo(0, -1);
        await expect.poll(async () => Math.abs(await frameAngle())).toBeLessThan(1);
        const resize = async () => {
          const fixed = await center(corner(0));
          const from = await center(corner(2));
          await page.mouse.move(from.x, from.y);
          await page.mouse.down();
          await page.mouse.move(
            fixed.x + (from.x - fixed.x) * 0.6,
            fixed.y + (from.y - fixed.y) * 0.6
          );
          const anchor = await center(corner(0));
          expect(Math.hypot(anchor.x - fixed.x, anchor.y - fixed.y)).toBeLessThan(2);
        };
        if (!layered) {
          await resize();
          await expect.poll(async () => (await read())?.length).toBeLessThan(initial.length * 0.8);
          await capture('scale');
          await page.keyboard.press('Escape');
          await page.mouse.up();
          await expect.poll(async () => (await read())?.length).toBeCloseTo(initial.length, 0);
        }
        const original = await center(body);
        await page.keyboard.down('Alt');
        await page.mouse.move(original.x, original.y);
        await page.mouse.down();
        await page.mouse.move(original.x + (await body.boundingBox())!.width * 1.12, original.y, {
          steps: 4,
        });
        await page.mouse.up();
        await page.keyboard.up('Alt');
        await expect(stage.locator('[data-graphic-text]')).toHaveCount(2);
        const selection = stage.locator('[data-ui="gallery.videoReview.graphicSelection"]');
        await selection.focus();
        await selection.press('Control+a');
        await expect(stage.locator('[data-graphic-frame]')).toBeVisible();
        await selection.press('Control+g');
        await expect(dialog.locator('[data-annotation-effect-id][data-graphic-group]')).toHaveCount(
          2
        );
        await expect.poll(async () => (await read())?.n).toBeGreaterThan(initial.n * 1.5);
        await turn(true, [15, 45, -30]);
        await expect.poll(async () => (await read())?.angle).toBeCloseTo(0, -1);
        if (!layered) {
          await selection.press('Enter');
          const both = (await read())!;
          await resize();
          await expect.poll(async () => (await read())?.n).toBeLessThan(both.n * 0.85);
          await capture('member');
          await page.keyboard.press('Escape');
          await page.mouse.up();
          await expect.poll(async () => (await read())?.n).toBe(both.n);
        }
        await capture('restored');
        if (!layered) {
          await button('gallery.videoReview.fragmentTool').click();
          await expect(stage.locator('[data-live-source="true"]')).toBeVisible();
          await button('gallery.videoReview.regionBox').click();
          const target = stage.locator('[data-live-source="false"] [data-focus-frame]');
          await expect(target).toBeVisible();
          await capture('live-before');
          const picture = () =>
            stage
              .locator('canvas[data-preview-front="true"]')
              .evaluate((node: HTMLCanvasElement) => {
                const ctx = new OffscreenCanvas(128, 72).getContext('2d')!;
                ctx.drawImage(node, 0, 0, 128, 72);
                return Array.from(ctx.getImageData(0, 0, 128, 72).data);
              });
          const clean = await picture();
          const changed = async () =>
            (await picture()).filter((value, i) => Math.abs(value - clean[i]!) > 60).length;
          const from = await center(target);
          await page.mouse.move(from.x, from.y);
          await page.mouse.down();
          await page.mouse.move(from.x, from.y + 48);
          await expect.poll(async () => (await center(target)).y).toBeCloseTo(from.y + 48, 0);
          await expect.poll(changed, { timeout: 2500 }).toBeGreaterThan(300);
          await capture('live-held');
          await page.keyboard.press('Escape');
          await page.mouse.up();
          await expect.poll(changed).toBe(0);
        }
      } finally {
        const result = await probe.evaluate((p) => p.stop());
        await writeFile(info.outputPath('ink.json'), JSON.stringify(result, null, 2));
        await probe.dispose();
      }
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}
