import { expect, type Locator } from '@playwright/test';
import { openProjectMedia } from './scenario-mode';
import { SCENARIO_EDITOR_VISUAL_HARNESS_PATH } from '../extension-critical.helpers';
import { verifyGuideAppearance } from './scenario-editor-visual.appearance-steps';
import { test } from '../support/extension-fixture';
import { assertVisualAcceptance } from './scenario-editor-visual.assertions';
import {
  openScenarioOutput,
  stateOption,
  createPageIssueCollector,
  openVisualHarness,
  SCENARIO_VISUAL_THEMES,
  SCENARIO_VISUAL_LOCALES,
  SCENARIO_VISUAL_VIEWPORTS,
} from './scenario-editor-visual.helpers';
import {
  insertGuideBlock,
  openGuideImageLibrary,
  verifyImageImport,
  verifySavedVersionHistory,
  verifyResourceRetention,
  verifyImageEditorRoundtrip,
  verifyImageFraming,
  verifyIndependentProjectCopy,
  verifyGuideComposition,
  verifySaveAndReopen,
  verifyStepNavigation,
  verifyWorkspacePanelsAndFocus,
} from './scenario-editor-visual.state-steps';

test.setTimeout(180_000);

for (const theme of SCENARIO_VISUAL_THEMES)
  for (const locale of SCENARIO_VISUAL_LOCALES) {
    test(`local guide renders ordered blocks in ${theme} theme and ${locale} locale`, async ({
      page,
      hostOrigin,
    }, testInfo) => {
      const issues = createPageIssueCollector(page);
      for (const viewport of SCENARIO_VISUAL_VIEWPORTS) {
        await openVisualHarness(page, hostOrigin, theme, locale, viewport.size);
        await assertVisualAcceptance(page);
        await testInfo.attach(`guide-${theme}-${locale}-${viewport.name}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: 'image/png',
        });
        issues.assertClean();
      }
    });
  }

test('guide navigation and edits survive a real local save and reopen', async ({
  page,
  hostOrigin,
}) => {
  const issues = createPageIssueCollector(page);
  await openVisualHarness(page, hostOrigin, 'light', 'en', { width: 1280, height: 560 });
  await verifyStepNavigation(page);
  await verifySaveAndReopen(page);
  await assertVisualAcceptance(page);
  issues.assertClean();
});

test('workspace navigation preserves field focus and primary actions at enlarged text', async ({
  page,
  hostOrigin,
}) => {
  const issues = createPageIssueCollector(page);
  await openVisualHarness(page, hostOrigin, 'light', 'en', { width: 1280, height: 560 });
  await verifyWorkspacePanelsAndFocus(page);
  issues.assertClean();
});

test('project copies preserve unsaved content and images after deleting the original', async ({
  page,
  hostOrigin,
}) => {
  const issues = createPageIssueCollector(page);
  await openVisualHarness(page, hostOrigin, 'light', 'en', { width: 1280, height: 560 });
  await verifyIndependentProjectCopy(page);
  issues.assertClean();
});

test('guide blocks, sections and reversible structural edits survive saving and reopening', async ({
  page,
  hostOrigin,
}) => {
  const issues = createPageIssueCollector(page);
  await openVisualHarness(page, hostOrigin, 'light', 'en', { width: 1280, height: 900 });
  await verifyGuideComposition(page);
  issues.assertClean();
});

for (const theme of SCENARIO_VISUAL_THEMES) {
  test(`ordered local image import remains undoable in ${theme} theme`, async ({
    page,
    hostOrigin,
  }, testInfo) => {
    const issues = createPageIssueCollector(page);
    await openVisualHarness(page, hostOrigin, theme, 'en', { width: 1280, height: 900 });
    await verifyImageImport(page, testInfo);
    issues.assertClean();
  });
}

for (const theme of SCENARIO_VISUAL_THEMES) {
  test(`image geometry survives pointer editing and reopening in ${theme} theme`, async ({
    page,
    hostOrigin,
  }, testInfo) => {
    const issues = createPageIssueCollector(page);
    await openVisualHarness(page, hostOrigin, theme, 'en', { width: 1280, height: 560 });
    await verifyImageFraming(page, testInfo);
    issues.assertClean();
  });
}

for (const theme of SCENARIO_VISUAL_THEMES) {
  test(`image editor apply and cancel preserve a local guide through a real extension iframe in ${theme}`, async ({
    page,
    extensionId,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme: theme });
    const issues = createPageIssueCollector(page);
    await openVisualHarness(page, `chrome-extension://${extensionId}`, theme, 'en', {
      width: 1280,
      height: 900,
    });
    await verifyImageEditorRoundtrip(page, testInfo, () =>
      page.evaluate(() => chrome.downloads.search({}))
    );
    issues.assertClean();
  });
}

test('ordinary undo reopens previous saved states and publishes reversibly', async ({
  page,
  hostOrigin,
}, testInfo) => {
  const issues = createPageIssueCollector(page);
  await openVisualHarness(page, hostOrigin, 'light', 'en', { width: 1280, height: 900 });
  await verifySavedVersionHistory(page, testInfo);
  issues.assertClean();
});

for (const theme of SCENARIO_VISUAL_THEMES) {
  test(`guide layouts and default appearance preserve images in ${theme}`, async ({
    page,
    hostOrigin,
  }, testInfo) => {
    const issues = createPageIssueCollector(page);
    await openVisualHarness(page, hostOrigin, theme, 'en', { width: 1920, height: 900 });
    await verifyGuideAppearance(page, testInfo);
    issues.assertClean();
  });
}

test('panel headers close panels and transparent dividers resize the workspace', async ({
  page,
  hostOrigin,
}) => {
  await openVisualHarness(page, hostOrigin, 'light', 'en', { width: 1920, height: 900 });
  const header = page.locator('.guide-page-header');
  expect((await header.boundingBox())?.height).toBeLessThanOrEqual(52);
  expect((await page.locator('.guide-project-name').boundingBox())?.width).toBeLessThan(
    (await header.boundingBox())!.width
  );
  await expect(header.getByRole('button', { name: 'Outline', exact: true })).toHaveCount(0);
  await expect(header.getByRole('button', { name: 'Inspector', exact: true })).toHaveCount(0);
  await expect(page.locator('.guide-workspace-bar')).toHaveCount(0);
  await page.locator('article#compare').focus();
  await expect(page.locator('article#compare')).toHaveCSS('outline-width', '1px');
  const divider = page.getByRole('separator', { name: 'Outline', exact: true });
  await divider.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(divider).toHaveAttribute('aria-valuenow', '304');
  expect((await page.locator('#guide-library-panel').boundingBox())?.width).toBeCloseTo(304, 0);
  await page
    .locator('#guide-library-panel')
    .getByRole('button', { name: 'Close', exact: true })
    .click();
  await expect(page.locator('#guide-library-panel')).toBeHidden();
  await header.getByRole('button', { name: 'Outline', exact: true }).click();
  await expect(divider).toHaveAttribute('aria-valuenow', '304');
});

for (const theme of SCENARIO_VISUAL_THEMES) {
  test(`project menu stays compact and keyboard accessible in ${theme}`, async ({
    page,
    hostOrigin,
  }, testInfo) => {
    await openVisualHarness(page, hostOrigin, theme, 'en', { width: 1280, height: 560 });
    const trigger = page.locator('.guide-page-header .guide-action-menu-anchor button');
    await trigger.focus();
    await page.keyboard.press('ArrowDown');
    const menu = page.locator('.guide-action-menu');
    await expect(menu).toBeVisible();
    await expect(menu).toHaveAttribute('data-theme', theme);
    await expect(menu.getByRole('menuitem', { name: 'Export', exact: true })).toBeFocused();
    const box = await menu.boundingBox();
    expect(box?.width).toBeLessThanOrEqual(240);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(1280);
    await testInfo.attach(`project-menu-${theme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });
}

test('document text fits its content while wrapping and resizing', async ({
  page,
  hostOrigin,
}, testInfo) => {
  await openVisualHarness(page, hostOrigin, 'dark', 'en', { width: 1280, height: 560 });
  const title = page.locator('article#compare > header :is(input, textarea)');
  await title.fill(
    'A long step title that should wrap naturally across the document without hiding its ending'
  );
  await expect
    .poll(() => title.evaluate((field) => field.scrollWidth <= field.clientWidth + 1))
    .toBe(true);
  const body = page.locator('article#compare .guide-description');
  await body.fill('A detailed explanation stays visible in the document. '.repeat(35));
  await expect(body).toHaveCSS('outline-style', 'none');
  await expect
    .poll(() => body.evaluate((field) => field.scrollHeight <= field.clientHeight + 1))
    .toBe(true);
  await testInfo.attach('inline-text-narrow', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
  const narrowHeight = await body.evaluate((field) => field.clientHeight);
  await page.setViewportSize({ width: 1920, height: 900 });
  await expect.poll(() => body.evaluate((field) => field.clientHeight)).toBeLessThan(narrowHeight);
  await body.fill('Short explanation.');
  await expect.poll(() => body.evaluate((field) => field.clientHeight)).toBeLessThan(50);
  await expect(page.getByRole('status').first()).toHaveText('Saved');
});

test('document tools are contextual and leave image geometry unchanged', async ({
  page,
  hostOrigin,
}, testInfo) => {
  await openVisualHarness(page, hostOrigin, 'light', 'en', { width: 1280, height: 900 });
  await expect(page.locator('.guide-add-blocks')).toHaveCount(0);
  const image = page.locator('article#compare .guide-image-frame').first();
  const tools = page.locator('article#compare .guide-image-tools').first();
  await page.mouse.move(10, 10);
  await expect(tools).toHaveCSS('opacity', '0');
  const before = await image.boundingBox();
  await image.hover();
  await expect(tools).toHaveCSS('opacity', '1');
  expect(await image.boundingBox()).toEqual(before);
  const miniButton = tools.getByRole('button').first();
  await miniButton.hover();
  const buttonSurface = await miniButton.evaluate((button) => {
    const probe = document.createElement('span');
    probe.style.backgroundColor = 'var(--guide-tool-hover-surface)';
    button.append(probe);
    const color = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return color;
  });
  await expect(miniButton).toHaveCSS('background-color', buttonSurface);
  const insertion = page
    .locator('article#compare [data-insert-before="before"]')
    .locator('.guide-insert-anchor > button');
  await expect(insertion).toHaveCount(1);
  await insertion.focus();
  await expect(insertion.locator('..')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await testInfo.attach('direct-boundary-icons', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
  await page.keyboard.press('ArrowDown');
  await page
    .locator('.guide-action-menu--insert')
    .getByRole('button', { name: 'Heading', exact: true })
    .click();

  const heading = page.locator('article#compare .guide-block-heading');
  await expect(heading).toBeFocused();
  await expect(page.locator('article#compare .guide-block').nth(1)).toHaveAttribute(
    'data-kind',
    'heading'
  );
  await heading.fill('Inserted between text and image');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(heading).toHaveValue('');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(heading).toHaveCount(0);
  await page
    .locator('.guide-insertion-item[data-insert-before="compare"]')
    .locator('.guide-insert-anchor > button')
    .focus();
  await page.keyboard.press('ArrowDown');
  await page
    .locator('.guide-action-menu--insert')
    .getByRole('button', { name: 'Add step', exact: true })
    .click();

  const inserted = page.locator('article').first();
  await expect(inserted.locator('.guide-description')).toBeFocused();
  const insertedTitle = inserted.locator('.guide-step-title');
  await insertedTitle.fill('Inserted before the illustrated step');
  await expect(page.locator('article').first().locator('.guide-step-title')).toHaveValue(
    'Inserted before the illustrated step'
  );
  await expect(page.getByRole('status').first()).toHaveText('Saved');
  await page.mouse.move(10, 10);
  await testInfo.attach('contextual-document-tools', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('main article')).toHaveCount(2);
  await expect(page.getByRole('status').first()).toHaveText('Saved');
});

test('resources open in a wide drawer and return focus to their inspector', async ({
  page,
  hostOrigin,
}, testInfo) => {
  await openVisualHarness(page, hostOrigin, 'dark', 'en', { width: 1280, height: 900 });
  const library = page.locator('#guide-library-panel');
  await openProjectMedia(page);
  const materials = page.locator('#guide-project-materials');
  await expect(materials).toBeVisible();
  const trigger = await openGuideImageLibrary(page);
  const drawer = page.locator('#guide-resource-drawer');
  await expect(drawer).toBeVisible();
  const inspectorBox = (await page.locator('#guide-inspector-panel').boundingBox())!;
  const drawerBox = (await drawer.boundingBox())!;
  expect(drawerBox.width).toBeCloseTo(inspectorBox.width, 0);
  expect(drawerBox.x + drawerBox.width).toBeCloseTo(1280 - 8, 0);
  await expect(library.locator('.guide-inspector-heading h2')).toHaveText('Outline');
  await expect(library.locator('.guide-panel-heading button')).toHaveCount(1);
  await expect(drawer.getByRole('navigation', { name: 'Library sections' })).toBeVisible();
  await drawer.getByRole('button', { name: 'Library screenshot.png', exact: true }).click();
  const preview = drawer.locator('.guide-library-preview');
  await expect(preview.locator('img')).toBeVisible();
  const libraryBox = (await library.boundingBox())!;
  const previewBox = (await preview.boundingBox())!;
  expect(previewBox.x).toBeGreaterThanOrEqual(libraryBox.x + libraryBox.width);
  expect(previewBox.x + previewBox.width).toBeLessThanOrEqual(drawerBox.x);
  await page.setViewportSize({ width: 1280, height: 560 });
  const box = await drawer.boundingBox();
  expect(box?.x).toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(1280);
  await testInfo.attach('resources-drawer-narrow', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await testInfo.attach('resources-drawer-dark', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(materials).toHaveCount(0);
  await expect(page.locator('[data-primary-menu]')).toBeFocused();
});

test('workspace has three aligned surface headers and restores panels by section', async ({
  page,
  hostOrigin,
}) => {
  await openVisualHarness(page, hostOrigin, 'light', 'en', { width: 1440, height: 900 });
  await expect(page.locator('.guide-library-link')).toHaveCount(0);
  await expect(page.locator('.guide-center-panel > .guide-page-header')).toBeVisible();
  const headers = page.locator(
    [
      '#guide-library-panel > .guide-panel-heading',
      '.guide-center-panel > .guide-page-header',
      '.guide-workspace > .guide-inspector-panel > .guide-panel-heading',
    ].join(', ')
  );
  await expect(headers).toHaveCount(3);
  const boxes = await headers.evaluateAll((elements) =>
    elements.map((element) => ({
      top: element.getBoundingClientRect().top,
      height: element.getBoundingClientRect().height,
    }))
  );
  expect(new Set(boxes.map((box) => box.top)).size).toBe(1);
  expect(new Set(boxes.map((box) => box.height)).size).toBe(1);
  const center = page.locator('.guide-center-panel > .guide-page-header');
  await page
    .locator('#guide-library-panel')
    .getByRole('button', { name: 'Close', exact: true })
    .click();
  await expect(center.getByRole('button', { name: 'Outline', exact: true })).toBeVisible();
  await expect(center.getByRole('button', { name: 'Project media', exact: true })).toHaveCount(0);
  await center.getByRole('button', { name: 'Outline', exact: true }).click();
  await expect(page.locator('#guide-library-panel')).toBeVisible();
  await expect(page.locator('#guide-library-panel .guide-panel-heading button')).toHaveCount(1);
  await expect(center.getByRole('button', { name: 'Outline', exact: true })).toHaveCount(0);
  await page
    .locator('#guide-inspector-panel')
    .getByRole('button', { name: 'Close', exact: true })
    .click();
  await center.getByRole('button', { name: 'Inspector', exact: true }).click();
  await expect(center.getByRole('button', { name: 'Inspector', exact: true })).toHaveCount(0);
  const divider = page.getByRole('separator', { name: 'Outline', exact: true });
  await divider.hover();
  await expect(divider).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
});

test('inline text highlights its own rounded edge and hides empty placeholders on focus', async ({
  page,
  hostOrigin,
}) => {
  await openVisualHarness(page, hostOrigin, 'light', 'en', { width: 1440, height: 900 });
  const title = page.locator('article#compare .guide-step-title');
  await title.focus();
  await expect(title).toHaveCSS('outline-style', 'none');
  await expect(title).toHaveCSS('border-top-width', '1px');
  const colors = await title.evaluate((element) => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--sniptale-color-accent)';
    element.parentElement!.append(probe);
    const expected = getComputedStyle(probe).color;
    probe.remove();
    return {
      actual: getComputedStyle(element).borderTopColor,
      expected,
      radius: parseFloat(getComputedStyle(element).borderTopLeftRadius),
      placeholder: getComputedStyle(element, '::placeholder').opacity,
    };
  });
  expect(colors.actual).toBe(colors.expected);
  expect(colors.radius).toBeGreaterThan(0);
  expect(colors.placeholder).toBe('0');
  await title.blur();
  expect(
    await title.evaluate((element) => getComputedStyle(element, '::placeholder').opacity)
  ).toBe('1');
});

test('project title uses the center and history sits beside the outer menu', async ({
  page,
  hostOrigin,
}) => {
  await openVisualHarness(page, hostOrigin, 'light', 'en', { width: 1920, height: 900 });
  const header = page.locator('.guide-page-header');
  const title = header.locator('input');
  const before = (await title.boundingBox())!.width;
  await title.focus();
  expect(await title.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe('none');
  await expect.poll(async () => (await title.boundingBox())!.width).toBeGreaterThan(before);
  const menu = header.locator('.guide-action-menu-anchor');
  const redo = header.getByRole('button', { name: 'Redo', exact: true });
  expect((await menu.boundingBox())!.x).toBeGreaterThan((await redo.boundingBox())!.x);
  expect((await title.boundingBox())!.x + (await title.boundingBox())!.width).toBeLessThan(
    (await redo.boundingBox())!.x
  );
  const divider = page.getByRole('separator', { name: 'Outline', exact: true });
  expect(await divider.getAttribute('aria-valuenow')).toBe(
    await divider.getAttribute('aria-valuemax')
  );
});

for (const theme of SCENARIO_VISUAL_THEMES) {
  test(`empty image slots fill from a file and undo after reopening in ${theme}`, async ({
    page,
    hostOrigin,
  }, testInfo) => {
    await openVisualHarness(page, hostOrigin, theme, 'en', { width: 1280, height: 900 });
    const reopen = async () => {
      const url = new URL(page.url());
      url.pathname = SCENARIO_EDITOR_VISUAL_HARNESS_PATH;
      url.searchParams.set('theme', theme);
      url.searchParams.set('locale', 'en');
      await page.goto(url.toString(), { waitUntil: 'domcontentloaded' });
    };
    const step = page.locator('article#compare');
    const count = await step.locator('.guide-block').count();
    await insertGuideBlock(page, step, 'Image');
    const slot = step.locator('[data-kind="image-slot"]');
    await expect(slot.getByRole('button', { name: 'Upload image', exact: true })).toBeFocused();
    const id = await slot.getAttribute('data-block-id');
    await expect(page.getByRole('status').first()).toHaveText('Saved');
    await reopen();
    await expect(slot).toHaveCount(1);
    await slot.locator('input[type="file"]').setInputFiles({
      name: 'invalid.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from('<svg/>'),
    });
    await expect(slot.getByRole('alert')).toBeVisible();
    const encoded = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 90;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Canvas unavailable');
      context.fillStyle = '#2767a5';
      context.fillRect(0, 0, 160, 90);
      return canvas.toDataURL('image/png').split(',')[1]!;
    });
    await slot.locator('input[type="file"]').setInputFiles({
      name: 'slot.png',
      mimeType: 'image/png',
      buffer: Buffer.from(encoded, 'base64'),
    });
    await expect(slot).toHaveCount(0);
    const filled = step.locator(`[data-block-id="${id}"]`);
    await expect(filled).toHaveAttribute('data-kind', 'image');
    await expect(filled.locator('img')).toBeVisible();
    await expect(step.locator('.guide-block')).toHaveCount(count + 1);
    await expect(page.getByRole('status').first()).toHaveText('Saved');
    await reopen();
    await expect(filled.locator('img')).toBeVisible();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(slot).toHaveCount(1);
    await expect(page.getByRole('status').first()).toHaveText('Saved');
    await page.evaluate(() => document.fonts.ready);
    await expect
      .poll(() =>
        step
          .locator('img')
          .evaluateAll(
            (images) =>
              images.length === 2 &&
              images.every(
                (image) =>
                  image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0
              )
          )
      )
      .toBe(true);
    await slot.scrollIntoViewIfNeeded();
    await testInfo.attach(`empty-image-slot-${theme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(step.locator('.guide-block')).toHaveCount(count);
    await expect(page.getByRole('status').first()).toHaveText('Saved');
  });
}

test('image drops append, replace and fill slots with one Undo per gesture', async ({
  page,
  hostOrigin,
}) => {
  await openVisualHarness(
    page,
    hostOrigin,
    'light',
    'en',
    { width: 1440, height: 1000 },
    'compare',
    { distinctImages: '1' }
  );
  const materials = page.locator('#guide-project-materials');
  const openMaterials = async () => {
    await openProjectMedia(page);
    await expect(materials).toBeVisible();
  };
  const closeMaterials = async () => {
    await page.keyboard.press('Escape');
    await expect(materials).toHaveCount(0);
    await expect(page.locator('[data-primary-menu]')).toBeFocused();
  };
  await openMaterials();
  const resource = materials.locator('.guide-resource-main[title="before"]');
  const step = page.locator('article#compare');
  const count = await step.locator('.guide-block').count();
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  const dragMaterial = async (target: Locator) => {
    await target.scrollIntoViewIfNeeded();
    await resource.hover();
    await page.mouse.down();
    // Start the drag inside the drawer before hit-testing the document behind it.
    const source = await resource.boundingBox();
    await page.mouse.move(source!.x + 8, source!.y + 8, { steps: 4 });
    await expect(page.locator('.guide-catalog-backdrop')).toHaveCSS('pointer-events', 'none');
    await target.hover();
    await page.mouse.up();
    await expect(page.locator('.guide-catalog-backdrop')).toHaveCSS('pointer-events', 'auto');
  };
  await dragMaterial(step.locator('.guide-step-title'));
  await expect(step.locator('.guide-block')).toHaveCount(count + 1);
  await closeMaterials();
  await undo.click();
  await expect(step.locator('.guide-block')).toHaveCount(count);
  const image = step.locator('[data-kind="image"]').last();
  const id = await image.getAttribute('data-block-id');
  // Undo reopens the original blob with a fresh object URL.
  const readImage = () =>
    image.locator('img').evaluate(async (img) => {
      const response = await fetch((img as HTMLImageElement).src);
      return Array.from(new Uint8Array(await response.arrayBuffer()));
    });
  const original = await readImage();
  await openMaterials();
  const resourceSrc = (await resource.locator('img').getAttribute('src')) ?? '';
  expect(resourceSrc).toBeTruthy();
  await dragMaterial(image.locator('img'));
  await expect(step.locator('.guide-block')).toHaveCount(count);
  await expect(image).toHaveAttribute('data-block-id', id!);
  await expect(image.locator('img')).toHaveAttribute('src', resourceSrc);
  expect(await readImage()).not.toEqual(original);
  await closeMaterials();
  await undo.click();
  await expect.poll(readImage).toEqual(original);
  await insertGuideBlock(page, step, 'Image');
  const slot = step.locator('[data-kind="image-slot"]');
  const slotId = await slot.getAttribute('data-block-id');
  await openMaterials();
  await dragMaterial(slot.getByRole('button', { name: 'Upload image', exact: true }));
  await expect(slot).toHaveCount(0);
  await expect(step.locator(`[data-block-id="${slotId}"]`)).toHaveAttribute('data-kind', 'image');
  await closeMaterials();
  await undo.click();
  await expect(slot).toHaveCount(1);
  const transfer = await page.evaluateHandle(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 32;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas unavailable');
    context.fillStyle = '#2767a5';
    context.fillRect(0, 0, 32, 32);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (result) => (result ? resolve(result) : reject(new Error('No image'))),
        'image/png'
      )
    );
    const data = new DataTransfer();
    data.items.add(new File([blob], 'dropped.png', { type: 'image/png' }));
    return data;
  });
  await slot.dispatchEvent('drop', { dataTransfer: transfer });
  await expect(slot).toHaveCount(0);
  await expect(page.getByRole('status').first()).toHaveText('Saved');
  await undo.click();
  await expect(slot).toHaveCount(1);
  await undo.click();
  await expect(step.locator('.guide-block')).toHaveCount(count);
  await expect(page.getByRole('status').first()).toHaveText('Saved');
  await transfer.dispose();
});

for (const theme of SCENARIO_VISUAL_THEMES) {
  test(`image slot selects a library image in ${theme}`, async ({ page, hostOrigin }, testInfo) => {
    await openVisualHarness(page, hostOrigin, theme, 'en', { width: 1280, height: 900 });
    const step = page.locator('article#compare');
    const count = await step.locator('.guide-block').count();
    await insertGuideBlock(page, step, 'Image');
    const slot = step.locator('[data-kind="image-slot"]');
    const id = await slot.getAttribute('data-block-id');
    const trigger = slot.getByRole('button', { name: 'Image library', exact: true });
    await trigger.click();
    const drawer = page.locator('#guide-resource-drawer');
    await expect(drawer.getByRole('group', { name: 'Add images' })).toHaveCount(0);
    await drawer.getByRole('button', { name: 'Library screenshot.png', exact: true }).click();
    await expect(drawer.locator('.guide-library-preview img')).toBeVisible();
    await expect(
      drawer.getByRole('button', { name: 'Import selected', exact: true })
    ).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await testInfo.attach(`targeted-library-${theme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await drawer.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await drawer.getByRole('button', { name: 'Library screenshot.png', exact: true }).click();
    await drawer
      .getByRole('button', { name: 'Select item: Library screenshot.png', exact: true })
      .click();
    await drawer.getByRole('button', { name: 'Import selected', exact: true }).click();
    await expect(drawer).toHaveCount(0);
    await expect(step.locator(`[data-block-id="${id}"]`)).toHaveAttribute('data-kind', 'image');
    await expect(step.locator('.guide-block')).toHaveCount(count + 1);
    await expect(page.getByRole('status').first()).toHaveText('Saved');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(slot).toHaveCount(1);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(step.locator('.guide-block')).toHaveCount(count);
    await expect(page.getByRole('status').first()).toHaveText('Saved');
    const existing = step.locator('[data-block-id="before"]');
    const caption = await existing.locator('figcaption').textContent();
    await existing.hover();
    await existing.getByRole('button', { name: 'Replace image', exact: true }).click();
    await drawer.getByRole('textbox', { name: 'Search images' }).fill('missing image');
    await expect(drawer.locator('.guide-library-card')).toHaveCount(0);
    await drawer.getByRole('textbox', { name: 'Search images' }).fill('Library');
    await drawer.getByRole('button', { name: 'Library screenshot.png', exact: true }).click();
    await drawer
      .getByRole('button', { name: 'Select item: Library screenshot.png', exact: true })
      .click();
    await drawer.getByRole('button', { name: 'Import selected', exact: true }).click();
    await expect(drawer).toHaveCount(0);
    await expect(step.locator('.guide-block')).toHaveCount(count);
    await expect(existing.locator('figcaption')).toHaveText(caption ?? '');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByRole('status').first()).toHaveText('Saved');
  });
}

for (const theme of SCENARIO_VISUAL_THEMES) {
  test(`native library drag reaches the document and cancels cleanly in ${theme}`, async ({
    page,
    hostOrigin,
  }, testInfo) => {
    await openVisualHarness(page, hostOrigin, theme, 'en', { width: 1440, height: 1000 });
    const materials = page.locator('#guide-project-materials');
    const trigger = materials.locator(
      '.guide-image-upload-compact .guide-action-menu-anchor > button'
    );
    const drawer = page.locator('#guide-resource-drawer');
    const openLibrary = async () => {
      if (!(await materials.isVisible())) {
        await openProjectMedia(page);
        await expect(materials).toBeVisible();
      }
      await openGuideImageLibrary(page);
    };
    const closeMaterials = async () => {
      if (await materials.isVisible()) {
        await page.keyboard.press('Escape');
        await expect(materials).toHaveCount(0);
        await expect(page.locator('[data-primary-menu]')).toBeFocused();
      }
    };
    const card = drawer.getByRole('button', { name: 'Library screenshot.png', exact: true });
    const dragToDocument = async (target: Locator) => {
      await card.hover();
      // The target is covered until dragstart yields the modal's hit testing.
      await card.dragTo(target, { force: true });
    };
    const undo = page.getByRole('button', { name: 'Undo', exact: true });
    const empty = page.locator('article#text-only');
    const initial = await empty.locator('.guide-block').count();
    await empty.scrollIntoViewIfNeeded();
    await openLibrary();
    await dragToDocument(empty.locator('.guide-step-title'));
    await expect(drawer).toHaveCount(0);
    await expect(empty.locator('.guide-block')).toHaveCount(initial + 1);
    await expect(page.getByRole('status').first()).toHaveText('Saved');
    await closeMaterials();
    await undo.click();
    await expect(empty.locator('.guide-block')).toHaveCount(initial);
    const step = page.locator('article#compare');
    const count = await step.locator('.guide-block').count();
    const existing = step.locator('[data-block-id="before"]');
    const caption = await existing.locator('figcaption').textContent();
    await existing.scrollIntoViewIfNeeded();
    await openLibrary();
    await dragToDocument(existing.locator('img'));
    await expect(drawer).toHaveCount(0);
    await expect(step.locator('.guide-block')).toHaveCount(count);
    await expect(existing.locator('figcaption')).toHaveText(caption ?? '');
    await expect(page.getByRole('status').first()).toHaveText('Saved');
    await closeMaterials();
    await undo.click();
    await insertGuideBlock(page, step, 'Image');
    const slot = step.locator('[data-kind="image-slot"]');
    await slot.scrollIntoViewIfNeeded();
    await openLibrary();
    await dragToDocument(slot);
    await expect(drawer).toHaveCount(0);
    await expect(slot).toHaveCount(0);
    await expect(page.getByRole('status').first()).toHaveText('Saved');
    await closeMaterials();
    await undo.click();
    await expect(slot).toHaveCount(1);
    await undo.click();
    await expect(step.locator('.guide-block')).toHaveCount(count);
    await openLibrary();
    await card.hover();
    const point = await card.boundingBox();
    if (!point) throw new Error('Missing library card');
    await page.mouse.down();
    await page.mouse.move(point.x + point.width / 2 + 20, point.y + point.height / 2 + 20, {
      steps: 4,
    });
    await expect(page.locator('.guide-resource-dragging')).toHaveCount(1);
    await expect(card).toHaveCount(1);
    await testInfo.attach(`library-native-drag-${theme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(drawer).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(step.locator('.guide-block')).toHaveCount(count);
    await openLibrary();
    await dragToDocument(page.locator('.guide-page-header'));
    await expect(drawer).toHaveCount(0);
    await expect(step.locator('.guide-block')).toHaveCount(count);
    await expect(empty.locator('.guide-block')).toHaveCount(initial);
    await expect(page.getByRole('status').first()).toHaveText('Saved');
    await closeMaterials();
  });
}

for (const theme of SCENARIO_VISUAL_THEMES) {
  test(`block width supports columns, gestures and narrow layouts in ${theme}`, async ({
    page,
    hostOrigin,
  }, testInfo) => {
    await openVisualHarness(page, hostOrigin, theme, 'en', { width: 1920, height: 900 });
    const step = page.locator('article#compare');
    const first = step.locator('[data-block-id="before"]');
    const second = step.locator('[data-block-id="after"]');
    const control = first.locator('.guide-block-width');
    await first.scrollIntoViewIfNeeded();
    await control.focus();
    await page.keyboard.press('Enter');
    await second.locator('.guide-block-width').focus();
    await page.keyboard.press('Enter');
    await expect(first).toHaveAttribute('data-width', '50');
    await expect(second).toHaveAttribute('data-width', '50');
    const half = await first.boundingBox();
    const neighbor = await second.boundingBox();
    expect(half && neighbor && Math.abs(half.y - neighbor.y)).toBeLessThan(2);
    const firstWidth = await control.boundingBox();
    const secondGrip = await second.locator('.guide-block-grip').boundingBox();
    expect(firstWidth && secondGrip && firstWidth.x + firstWidth.width <= secondGrip.x).toBe(true);
    await first.hover();
    await expect(control).toHaveCSS('pointer-events', 'auto');
    await control.click();
    await expect(first).toHaveAttribute('data-width', '100');
    const full = await first.boundingBox();
    expect(full && half && full.width / half.width).toBeGreaterThan(1.9);
    await control.focus();
    await page.keyboard.press('ArrowLeft');
    await expect(first).toHaveAttribute('data-width', '99');
    await page.keyboard.press('Shift+ArrowLeft');
    await expect(first).toHaveAttribute('data-width', '89');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await expect(first).toHaveAttribute('data-width', '50');
    await page.setViewportSize({ width: 1280, height: 560 });
    const narrowFirst = await first.boundingBox();
    const narrowSecond = await second.boundingBox();
    expect(
      narrowFirst && narrowSecond && Math.abs(narrowFirst.width - narrowSecond.width)
    ).toBeLessThan(2);
    expect(narrowFirst && narrowSecond && Math.abs(narrowFirst.y - narrowSecond.y)).toBeLessThan(2);
    await testInfo.attach(`block-columns-${theme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await expect(page.getByRole('status').first()).toHaveText('Saved');
    await page.reload();
    await expect(first).toHaveAttribute('data-width', '50');
    await expect(second).toHaveAttribute('data-width', '50');
  });
}

for (const theme of SCENARIO_VISUAL_THEMES) {
  test(`block grip reorders with one Undo and cancels cleanly in ${theme}`, async ({
    page,
    hostOrigin,
  }, testInfo) => {
    await openVisualHarness(page, hostOrigin, theme, 'en', { width: 1920, height: 900 });
    const step = page.locator('article#compare');
    const blocks = step.locator('.guide-block');
    const order = () =>
      blocks.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-block-id')));
    const original = await order();
    const first = step.locator('[data-block-id="before"]');
    const last = step.locator('[data-block-id="after"]');
    const grip = first.locator('.guide-block-grip');
    const caption = await first.locator('figcaption').textContent();
    const width = await first.getAttribute('data-width');
    await grip.focus();
    await grip.hover();
    const start = await grip.boundingBox();
    if (!start) throw new Error('Missing reorder grip');
    const blockBox = await first.boundingBox();
    expect(blockBox && start.x + start.width <= blockBox.x).toBe(true);
    await page.mouse.down();
    await page.mouse.move(start.x + start.width / 2 + 20, start.y + start.height / 2 + 20, {
      steps: 4,
    });
    await last.evaluate((node) => node.scrollIntoView({ block: 'center' }));
    const target = await last.boundingBox();
    if (!target) throw new Error('Missing reorder target');
    await page.mouse.move(target.x + target.width / 2, target.y + target.height - 4, {
      steps: 8,
    });
    await expect(page.locator('.guide-block-drag-preview')).toBeVisible();
    await expect(page.locator('.guide-block-drag-preview button')).toHaveCount(0);
    expect(await last.evaluate((node) => getComputedStyle(node).cursor)).toBe('grabbing');
    expect(await grip.evaluate((node) => getComputedStyle(node).opacity)).toBe('0');
    await testInfo.attach(`block-drag-preview-${theme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await page.mouse.up();
    await expect(page.locator('.guide-block-drag-preview')).toHaveCount(0);
    await expect.poll(order).toEqual([...original.filter((id) => id !== 'before'), 'before']);
    await expect(first.locator('figcaption')).toHaveText(caption ?? '');
    await expect(first).toHaveAttribute('data-width', width!);
    await expect(page.getByRole('status').first()).toHaveText('Saved');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(order).toEqual(original);
    await grip.focus();
    await grip.hover();
    const point = await grip.boundingBox();
    if (!point) throw new Error('Missing block grip');
    await page.mouse.down();
    await page.mouse.move(point.x + point.width / 2 + 20, point.y + point.height / 2 + 20, {
      steps: 4,
    });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(page.locator('html')).not.toHaveAttribute('data-guide-reordering');
    await expect(step.locator('[data-reorder]')).toHaveCount(0);
    await expect.poll(order).toEqual(original);
    await grip.focus();
    await page.keyboard.press('ArrowDown');
    await expect.poll(order).toEqual([...original.filter((id) => id !== 'before'), 'before']);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(order).toEqual(original);
    await first.hover();
    const gripBox = await grip.boundingBox();
    const imageAction = await first.locator('.guide-image-tools > button').first().boundingBox();
    expect(gripBox && imageAction && gripBox.x + gripBox.width <= imageAction.x).toBe(true);
    await testInfo.attach(`block-grip-${theme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await expect(page.getByRole('status').first()).toHaveText('Saved');
  });
}

for (const theme of SCENARIO_VISUAL_THEMES) {
  test(`note callouts preserve tone, text and undo in ${theme}`, async ({
    page,
    hostOrigin,
  }, testInfo) => {
    await openVisualHarness(
      page,
      hostOrigin,
      theme,
      'en',
      { width: 1920, height: 900 },
      'text-only'
    );
    const step = page.locator('article#text-only');
    await insertGuideBlock(page, step, 'Note');
    const block = step
      .locator('.guide-block')
      .filter({ has: page.locator('.guide-note-callout') })
      .last();
    const id = await block.getAttribute('data-block-id');
    const note = block.locator('.guide-note-callout');
    const text = note.getByRole('textbox', { name: 'Note text', exact: true });
    await text.fill('Keep this information with the step.');
    const select = async (label: string) => {
      await note.getByRole('button', { name: 'Note type', exact: true }).click();
      await page
        .locator('.guide-action-menu')
        .getByRole('button', { name: label, exact: true })
        .click();
    };
    for (const [label, tone] of [
      ['Note', 'neutral'],
      ['Information', 'info'],
      ['Warning', 'warning'],
      ['Error', 'error'],
    ]) {
      await select(label!);
      await expect(note).toHaveAttribute('data-tone', tone!);
      await expect(text).toHaveValue('Keep this information with the step.');
      await testInfo.attach(`note-${theme}-${tone}`, {
        body: await block.screenshot(),
        contentType: 'image/png',
      });
    }
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(note).toHaveAttribute('data-tone', 'warning');
    await page.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect(note).toHaveAttribute('data-tone', 'error');
    await block.locator('.guide-block-width').focus();
    await page.keyboard.press('Enter');
    await expect(block).toHaveAttribute('data-width', '50');
    await expect(page.getByRole('status').first()).toHaveText('Saved');
    const url = new URL(page.url());
    url.pathname = SCENARIO_EDITOR_VISUAL_HARNESS_PATH;
    url.searchParams.set('theme', theme);
    url.searchParams.set('locale', 'en');
    url.searchParams.set('stepId', 'text-only');
    await page.goto(url.toString());
    const restored = page.locator(`[data-block-id="${id}"]`);
    await expect(restored).toHaveAttribute('data-width', '50');
    await expect(restored.locator('.guide-note-callout')).toHaveAttribute('data-tone', 'error');
    await expect(restored.locator('textarea')).toHaveValue('Keep this information with the step.');
    await restored.getByRole('button', { name: 'Note type', exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(restored.getByRole('button', { name: 'Note type', exact: true })).toBeFocused();
  });
}

test('history cleanup preserves two-tab undo resources until sessions close', async ({
  page,
  hostOrigin,
}) => {
  const issues = createPageIssueCollector(page);
  await openVisualHarness(page, hostOrigin, 'light', 'en', { width: 1280, height: 900 });
  await verifyResourceRetention(page);
  issues.assertClean();
});

for (const theme of SCENARIO_VISUAL_THEMES) {
  test(`external grips leave text clear and stay reachable across the hover gutter in ${theme}`, async ({
    page,
    hostOrigin,
  }, testInfo) => {
    await openVisualHarness(page, hostOrigin, theme, 'en', { width: 1280, height: 560 });
    const step = page.locator('article#text-only');
    for (const [command, kind] of [
      ['Text', 'text'],
      ['Heading', 'heading'],
      ['Note', 'note'],
    ] as const) {
      await insertGuideBlock(page, step, command);
      const block = step.locator(`.guide-block[data-kind="${kind}"]`).last();
      const field = block.getByRole('textbox').first();
      await field.fill(`Visible ${kind} content`);
      await field.blur();
      const inspector = page.locator('#guide-inspector-panel');
      if (await inspector.isVisible())
        await inspector.getByRole('button', { name: 'Close', exact: true }).click();
      await block.scrollIntoViewIfNeeded();
      await block.hover();
      const grip = block.locator('.guide-block-grip');
      await expect(grip).toHaveCSS('opacity', '1');
      const box = await block.boundingBox();
      const handle = await grip.boundingBox();
      if (!box || !handle) throw new Error('Missing block geometry');
      expect(handle.x + handle.width).toBeLessThanOrEqual(box.x);
      expect(handle.x).toBeGreaterThanOrEqual(0);
      const widthControl = block.locator('.guide-block-width');
      const widthBox = await widthControl.boundingBox();
      const actionBox = await block.locator('.guide-block-actions button').first().boundingBox();
      if (!widthBox || !actionBox) throw new Error('Missing block controls');
      expect(widthBox.x).toBeGreaterThanOrEqual(box.x + box.width);
      expect(widthBox.x + widthBox.width).toBeLessThanOrEqual(1280);
      expect(
        Math.abs(widthBox.y + widthBox.height / 2 - handle.y - handle.height / 2)
      ).toBeLessThan(1);
      expect(
        Math.abs(widthBox.y + widthBox.height / 2 - actionBox.y - actionBox.height / 2)
      ).toBeLessThan(1);
      expect(widthBox.width).toBe(widthBox.height);
      expect(await widthControl.evaluate((node) => getComputedStyle(node).borderRadius)).toBe(
        await grip.evaluate((node) => getComputedStyle(node).borderRadius)
      );
      await page.mouse.move((box.x + box.width + widthBox.x) / 2, widthBox.y + widthBox.height / 2);
      expect(await widthControl.evaluate((node) => getComputedStyle(node).opacity)).toBe('1');
      await widthControl.hover();
      expect(await widthControl.evaluate((node) => getComputedStyle(node).opacity)).toBe('1');
      await page.mouse.move((handle.x + handle.width + box.x) / 2, handle.y + handle.height / 2);
      expect(await grip.evaluate((node) => getComputedStyle(node).opacity)).toBe('1');
      await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
      expect(await grip.evaluate((node) => getComputedStyle(node).cursor)).toBe('grab');
      expect(await grip.evaluate((node) => getComputedStyle(node).opacity)).toBe('1');
    }
    await testInfo.attach(`external-grips-${theme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
}

for (const theme of SCENARIO_VISUAL_THEMES) {
  test(`dictation controls overlay prose beside block actions in ${theme}`, async ({
    page,
    hostOrigin,
  }, testInfo) => {
    const issues = createPageIssueCollector(page);
    await openVisualHarness(page, hostOrigin, theme, 'ru', { width: 1280, height: 560 });
    const field = page.locator('article#compare textarea.guide-description').first();
    await field.focus();
    const wrapper = field.locator('..');
    const microphone = wrapper.locator('[data-ui="scenario.voice-input"]');
    await expect(microphone).toBeVisible();
    await expect(microphone).toHaveAttribute('title', 'Начать голосовой ввод');
    await microphone.click({ trial: true, timeout: 5000 });
    const geometry = await field.evaluate((node) => {
      const control = node.parentElement!.querySelector('[data-ui="scenario.voice-input"]')!;
      const text = node.getBoundingClientRect();
      const mic = control.getBoundingClientRect();
      const actions = node
        .closest('.guide-block')!
        .querySelector('.guide-block-actions')!
        .getBoundingClientRect();
      return {
        paddingRight: parseFloat(getComputedStyle(node).paddingRight),
        paddingLeft: parseFloat(getComputedStyle(node).paddingLeft),
        contentTop: text.top,
        micTop: mic.top,
        micLeft: mic.left,
        micRight: mic.right,
        actionsLeft: actions.left,
      };
    });
    expect(geometry.paddingRight).toBe(geometry.paddingLeft);
    expect(geometry.micTop - geometry.contentTop).toBeLessThanOrEqual(6);
    expect(geometry.micRight).toBeLessThanOrEqual(geometry.actionsLeft);
    await expect(field).toBeFocused();
    await testInfo.attach(`dictation-${theme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await page.setViewportSize({ width: 1280, height: 560 });
    // Dismissing the inspector keeps the same overlay geometry at the supported minimum.
    await page.locator('.guide-inspector-panel .guide-panel-heading button').first().click();
    await field.focus();
    await microphone.click({ trial: true, timeout: 5000 });
    await expect
      .poll(() =>
        page.locator('.guide-workspace').evaluate((node) => node.scrollWidth <= node.clientWidth)
      )
      .toBe(true);
    issues.assertClean();
  });
}

for (const theme of SCENARIO_VISUAL_THEMES) {
  test(`unified library shows a large viewer and seeks a decoded frame before Play in ${theme}`, async ({
    page,
    hostOrigin,
  }, testInfo) => {
    const issues = createPageIssueCollector(page);
    await openVisualHarness(page, hostOrigin, theme, 'en', { width: 1280, height: 900 });
    test.setTimeout(45000);
    const url = new URL(page.url());
    url.searchParams.set('videoFixture', '1');
    await page.goto(url.toString());
    await openProjectMedia(page);
    const materials = page.locator('#guide-project-materials');
    await expect(materials).toBeVisible();
    await openGuideImageLibrary(page);
    const drawer = page.locator('#guide-resource-drawer');
    await expect(drawer.locator('input[type="file"]')).toHaveCount(0);
    await expect(
      drawer.locator('.guide-resource-modes,.guide-resource-drawer-heading')
    ).toHaveCount(0);
    await drawer.getByRole('button', { name: 'Library screenshot.png', exact: true }).click();
    await expect(drawer.locator('.guide-library-preview img')).toBeVisible();
    const list = drawer.locator('[data-ui="library-materials-list"]');
    await expect(list).toHaveAttribute('data-layout', 'grid');
    const preview = drawer.locator('.guide-library-preview');
    const libraryBounds = await page.locator('#guide-library-panel').boundingBox();
    const drawerBounds = await drawer.boundingBox();
    const listBounds = await list.boundingBox();
    const previewBounds = await preview.boundingBox();
    expect(
      libraryBounds && previewBounds && previewBounds.x >= libraryBounds.x + libraryBounds.width
    ).toBe(true);
    expect(
      drawerBounds && previewBounds && previewBounds.x + previewBounds.width <= drawerBounds.x
    ).toBe(true);
    expect(previewBounds?.height).toBeGreaterThan(listBounds?.height ?? 0);
    await drawer.getByRole('button', { name: 'Video', exact: true }).click();
    await drawer.getByRole('button', { name: 'Library motion.webm', exact: true }).click();
    const video = drawer.locator('video');
    await expect
      .poll(() =>
        video.evaluate(
          (node) => node.readyState >= 2 && Number.isFinite(node.duration) && node.duration > 1.2
        )
      )
      .toBe(true);
    expect(await video.evaluate((node) => node.paused)).toBe(true);
    const position = drawer.getByRole('spinbutton', { name: 'Source position', exact: true });
    await position.fill('1.2');
    await expect
      .poll(() =>
        video.evaluate(
          (node) => !node.seeking && node.readyState >= 2 && Math.abs(node.currentTime - 1.2) < 0.03
        )
      )
      .toBe(true);
    expect(await video.evaluate((node) => node.paused)).toBe(true);
    await expect(
      drawer.getByRole('button', { name: 'Add frame as step', exact: true })
    ).toBeEnabled();
    await page.setViewportSize({ width: 1280, height: 560 });
    await drawer
      .getByRole('button', { name: 'Add frame as step', exact: true })
      .click({ trial: true, timeout: 5000 });
    expect((await video.boundingBox())?.height).toBeGreaterThan(140);
    await testInfo.attach(`library-viewer-${theme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await drawer.getByRole('button', { name: 'Add frame as step', exact: true }).click();
    await expect(page.locator('main article')).toHaveCount(3);
    await drawer.getByRole('button', { name: 'Close', exact: true }).click();
    const captured = page.locator('main article').last().locator('img');
    await expect(captured).toBeVisible();
    await expect
      .poll(() =>
        captured.evaluate((image) => {
          if (!image.complete || !image.naturalWidth) return false;
          const canvas = document.createElement('canvas');
          canvas.width = 1;
          canvas.height = 1;
          const context = canvas.getContext('2d')!;
          context.drawImage(image, 0, 0, 1, 1);
          const pixels = context.getImageData(0, 0, 1, 1).data;
          return pixels[2]! > pixels[0]! + 100;
        })
      )
      .toBe(true);
    issues.assertClean();
  });
}

for (const theme of SCENARIO_VISUAL_THEMES) {
  test(`right inspector keeps Russian controls and document scope clear in ${theme}`, async ({
    page,
    hostOrigin,
  }, testInfo) => {
    await openVisualHarness(page, hostOrigin, theme, 'ru', { width: 1440, height: 900 });
    const inspector = page.locator('#guide-inspector-panel');
    const rightDivider = page.locator('.guide-panel-divider-right');
    await rightDivider.focus();
    for (let i = 0; i < 15; i++) await page.keyboard.press('ArrowRight');
    await expect(rightDivider).toHaveAttribute('aria-valuenow', '320');
    await page
      .locator('.guide-page-header')
      .getByRole('button', { name: 'Оформление', exact: true })
      .click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(
      inspector.getByRole('heading', { name: 'Всё руководство', exact: true })
    ).toBeVisible();
    await expect(inspector.locator('h2')).toHaveText('Всё руководство');
    const clipped = await inspector.evaluate((node) =>
      [...node.querySelectorAll('button span, .guide-inspector-choice > span')]
        .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.textContent)
    );
    expect(clipped).toEqual([]);
    await expect(inspector.locator('input[type="checkbox"]')).toHaveCount(0);
    await testInfo.attach(`inspector-document-${theme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await page.locator('article#compare .guide-step-title').click();
    await expect(inspector.locator('h2')).toHaveText('Compare two images');
    await inspector.getByRole('button', { name: 'Показать все настройки', exact: true }).click();
    await expect(inspector.getByRole('button', { name: 'Макет шага', exact: true })).toBeVisible();
    await stateOption(inspector, 'Новый отсчёт', true).click();
    const start = inspector.getByRole('textbox', { name: 'Начать с', exact: true });
    await start.fill('12');
    await start.press('Enter');
    await expect(start).toHaveValue('12');
    await testInfo.attach(`inspector-step-${theme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
}

for (const theme of SCENARIO_VISUAL_THEMES) {
  test(`block grip moves between steps and Undo restores the source in ${theme}`, async ({
    page,
    hostOrigin,
  }) => {
    await openVisualHarness(page, hostOrigin, theme, 'en', { width: 1920, height: 1600 });
    const source = page.locator('article#compare');
    const target = page.locator('article#text-only');
    const block = source.locator('.guide-block[data-block-id="description"]');
    await block.hover();
    const grip = block.locator('.guide-block-grip');
    await expect(grip).toHaveCSS('opacity', '1');
    const start = await grip.boundingBox();
    const end = await target.locator('.guide-empty-step').boundingBox();
    if (!start || !end) throw new Error('Missing drag endpoints');
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(end.x + end.width / 2, end.y + 8, { steps: 15 });
    await expect(target.locator('[data-reorder]')).toHaveCount(1);
    await page.mouse.up();
    await expect(target.locator('[data-block-id="description"]')).toHaveCount(1);
    await expect(source.locator('[data-block-id="description"]')).toHaveCount(0);
    await expect(page.locator('html')).not.toHaveAttribute('data-guide-reordering');
    await expect(page).toHaveURL(/stepId=text-only/);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(source.locator('[data-block-id="description"]')).toHaveCount(1);
    await expect(target.locator('[data-block-id="description"]')).toHaveCount(0);
  });
}

for (const theme of SCENARIO_VISUAL_THEMES) {
  test(`size magnets, text height and bounded crop remain undoable in ${theme}`, async ({
    page,
    hostOrigin,
  }, testInfo) => {
    await openVisualHarness(page, hostOrigin, theme, 'en', { width: 1920, height: 1400 });
    const reopenUrl = page.url();
    const issues = createPageIssueCollector(page);
    const step = page.locator('article#compare');
    const prose = step.locator('[data-block-id="description"]');
    await prose.scrollIntoViewIfNeeded();
    const magnet = page.getByRole('button', { name: 'Snap block sizes', exact: true });
    await expect(magnet).toHaveAttribute('aria-pressed', 'true');
    const width = prose.locator('.guide-block-width');
    await width.focus();
    const rect = await width.boundingBox();
    const basis = await prose
      .locator('..')
      .evaluate(
        (element) =>
          element.getBoundingClientRect().width + parseFloat(getComputedStyle(element).columnGap)
      );
    if (!rect) throw new Error('Missing width handle');
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - basis * 0.5 + 3, y, { steps: 12 });
    await expect(prose).toHaveAttribute('data-width', '50');
    await expect(prose).toHaveAttribute('data-size-snap', 'width');
    await testInfo.attach(`size-guide-${theme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await page.mouse.up();
    await expect(prose).not.toHaveAttribute('data-size-snap');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(prose).toHaveAttribute('data-width', '100');
    await magnet.click();
    await expect(magnet).toHaveAttribute('aria-pressed', 'false');
    await width.focus();
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - basis * 0.5 + 5, y, { steps: 12 });
    await expect(prose).not.toHaveAttribute('data-size-snap');
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(prose).toHaveAttribute('data-width', '100');
    const height = prose.locator('.guide-block-height');
    await height.focus();
    const grip = await height.boundingBox();
    const before = await prose.boundingBox();
    if (!grip || !before) throw new Error('Missing height handle');
    await page.mouse.move(grip.x + 12, grip.y + 12);
    await page.mouse.down();
    await page.mouse.move(grip.x + 12, grip.y + 112, { steps: 10 });
    const resized = await prose.boundingBox();
    expect(resized!.height - before.height).toBeGreaterThan(95);
    await page.mouse.up();
    const minHeight = await prose.evaluate((element) => getComputedStyle(element).minHeight);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(prose).toHaveCSS('min-height', '0px');
    await page.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect(prose).toHaveCSS('min-height', minHeight);
    await expect(page.getByRole('status').first()).toHaveText('Saved');
    await page.goto(reopenUrl);
    await expect(prose).toHaveCSS('min-height', minHeight);

    const figure = step.locator('[data-block-id="before"] figure');
    await figure.scrollIntoViewIfNeeded();
    await figure.hover();
    await figure.getByRole('button', { name: 'Frame and image', exact: true }).click();
    const lock = figure.getByRole('button', { name: 'Keep image inside frame', exact: true });
    await expect(lock).toBeEnabled();
    await lock.click();
    await expect(lock).toHaveAttribute('aria-pressed', 'true');
    const controls = page.locator('#guide-inspector-panel');
    await controls.getByRole('button', { name: 'Fill', exact: true }).click();
    const zoom = controls.getByRole('textbox', { name: 'Zoom, %', exact: true });
    await zoom.fill('200');
    await zoom.press('Enter');
    const frame = figure.locator('.guide-image-frame');
    await frame.scrollIntoViewIfNeeded();
    const frameRect = await frame.boundingBox();
    if (!frameRect) throw new Error('Missing frame');
    await page.mouse.move(frameRect.x + frameRect.width / 2, frameRect.y + frameRect.height / 2);
    await page.mouse.down();
    await page.mouse.move(frameRect.x + frameRect.width * 3, frameRect.y + frameRect.height * 3, {
      steps: 10,
    });
    await page.mouse.up();
    const edges = await figure.locator('img').evaluate((image: HTMLImageElement) => {
      const frame = image.parentElement!.getBoundingClientRect();
      const [x, y] = image.style.translate.split(' ').map(parseFloat);
      const scale = Number(image.style.scale);
      const fit = Math.max(frame.width / image.naturalWidth, frame.height / image.naturalHeight);
      return {
        x: Math.abs(x!) / 100,
        y: Math.abs(y!) / 100,
        limitX: ((image.naturalWidth * fit * scale) / frame.width - 1) / 2,
        limitY: ((image.naturalHeight * fit * scale) / frame.height - 1) / 2,
      };
    });
    expect(edges.x).toBeLessThanOrEqual(edges.limitX + 0.01);
    expect(edges.y).toBeLessThanOrEqual(edges.limitY + 0.01);
    await zoom.fill('100');
    await zoom.press('Enter');
    await expect(figure.locator('img')).toHaveCSS('translate', /^(0%|0px)( (0%|0px))?$/);
    await lock.click();
    await expect(lock).toHaveAttribute('aria-pressed', 'false');
    await frame.focus();
    await page.keyboard.press('ArrowRight');
    await expect(figure.locator('img')).not.toHaveCSS('translate', /^(0%|0px)( (0%|0px))?$/);
    issues.assertClean();
  });
}

for (const [theme, locale] of [
  ['light', 'en'],
  ['dark', 'ru'],
] as const) {
  test(`save feedback preserves header geometry and recovers in ${theme} ${locale}`, async ({
    page,
    hostOrigin,
  }) => {
    await openVisualHarness(page, hostOrigin, theme, locale, { width: 1280, height: 560 });
    const header = page.locator('.guide-page-header');
    const title = header.locator('.guide-project-name input');
    const feedback = page.locator('.guide-page-feedback');
    const autosave = header.locator('[data-ui="autosave-control"] button');
    const original = await header.boundingBox();
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name === 'scenario_projects')
          throw new DOMException('test quota', 'QuotaExceededError');
        return put.apply(this, args);
      };
      window.addEventListener(
        'b13-restore-store',
        () => {
          IDBObjectStore.prototype.put = put;
        },
        { once: true }
      );
    });
    try {
      await title.fill(locale === 'en' ? 'Recoverable guide edits' : 'Восстанавливаемые изменения');
      await title.press('Tab');
      await expect(feedback).toBeVisible();
      await expect(feedback).toHaveAttribute('data-status', 'failed');
      await expect(feedback.getByRole('alert')).toHaveCount(1);
      await expect(header.locator('.guide-page-feedback')).toHaveCount(0);
      await expect(autosave).toHaveAttribute('aria-expanded', 'false');
      const failed = await header.boundingBox();
      expect(failed?.y).toBe(original?.y);
      expect(failed?.height).toBe(original?.height);
      const retry = feedback.getByRole('button', {
        name: locale === 'en' ? 'Retry' : 'Повторить',
        exact: true,
      });
      await retry.click();
      await expect(feedback).toHaveAttribute('data-status', 'failed');
      await expect(feedback.getByRole('alert')).toHaveCount(1);
      for (const width of [1280, 1920]) {
        await page.setViewportSize({ width, height: width === 1920 ? 900 : 560 });
        const nameBox = await title.boundingBox();
        const actions = await header.locator('.guide-header-actions').boundingBox();
        expect(nameBox).not.toBeNull();
        expect(actions).not.toBeNull();
        expect(nameBox!.x + nameBox!.width).toBeLessThanOrEqual(actions!.x + 1);
        await expect(retry).toBeInViewport();
        await page.screenshot({ path: `.tmp/backlog7/b13-feedback-${theme}-${width}.png` });
      }
    } finally {
      await page.evaluate(() => window.dispatchEvent(new Event('b13-restore-store')));
    }
    await feedback
      .getByRole('button', { name: locale === 'en' ? 'Retry' : 'Повторить', exact: true })
      .click();
    await expect(feedback).toHaveCount(0);
    await expect(autosave).toHaveAttribute('aria-label', /Saved|Сохранено/u);
    // The editor updates history to its extension route. HTTP needs the harness runtime on reload.
    const reopen = new URL(page.url());
    reopen.pathname = SCENARIO_EDITOR_VISUAL_HARNESS_PATH;
    reopen.searchParams.set('skipSeed', '1');
    reopen.searchParams.set('locale', locale);
    reopen.searchParams.set('theme', theme);
    await page.goto(reopen.href);
    await expect(title).toHaveValue(
      locale === 'en' ? 'Recoverable guide edits' : 'Восстанавливаемые изменения'
    );
    await expect(feedback).toHaveCount(0);
  });
}

test('below HD the editor keeps its layout and scrolls horizontally to controls', async ({
  page,
  hostOrigin,
}) => {
  await openVisualHarness(page, hostOrigin, 'light', 'en', { width: 1280, height: 560 });
  const viewport = page.locator('.guide-editor-viewport');
  const surface = page.locator('.guide-page');
  const inspector = page.locator('#guide-inspector-panel');
  const widths = async () => ({
    surface: (await surface.boundingBox())!.width,
    inspector: (await inspector.boundingBox())!.width,
    center: (await page.locator('.guide-center-panel').boundingBox())!.width,
  });
  const hd = await widths();
  for (const width of [1281, 1280, 1279, 1024, 800]) {
    await page.setViewportSize({ width, height: 560 });
    if (width <= 1280) expect(await widths()).toEqual(hd);
    else expect((await widths()).surface).toBe(width);
    await expect(inspector).not.toHaveCSS('position', 'absolute');
    await expect(page.getByRole('separator', { name: 'Inspector', exact: true })).toBeVisible();
    await viewport.evaluate((node) => {
      node.scrollLeft = node.scrollWidth;
    });
    const scrollLeft = await viewport.evaluate((node) => node.scrollLeft);
    if (width < 1280) expect(scrollLeft).toBeGreaterThan(0);
    else expect(scrollLeft).toBe(0);
    const showAll = inspector.getByRole('button', { name: 'Show all settings', exact: true });
    await showAll.click();
    await inspector.getByRole('button', { name: 'Show settings sections', exact: true }).click();
    await viewport.evaluate((node) => {
      node.scrollLeft = 0;
    });
    expect(await viewport.evaluate((node) => node.scrollLeft)).toBe(0);
  }
  await page.setViewportSize({ width: 1280, height: 560 });
  await page.locator('.guide-page-header .guide-action-menu-anchor button').click();
  await page.getByRole('menuitem', { name: 'Delete project', exact: true }).click();
  const cancel = page.getByRole('alertdialog').getByRole('button', { name: 'Cancel', exact: true });
  await expect(cancel).toBeInViewport();
  await cancel.click();
  await page.screenshot({ path: '.tmp/backlog7/b14-minimum-viewport.png', fullPage: false });
  await page.setViewportSize({ width: 800, height: 560 });
  await openScenarioOutput(page, 'Export');
  await expect(page.locator('.guide-export-workspace')).toHaveCSS('min-width', '1280px');
  await viewport.evaluate((node) => {
    node.scrollLeft = node.scrollWidth;
  });
  await page.getByRole('button', { name: 'Print / PDF', exact: true }).click();
  await expect(page.locator('.guide-print')).toHaveCSS('min-width', '1280px');
  await page.emulateMedia({ media: 'print' });
  await expect(viewport).toHaveCSS('overflow', 'visible');
  await expect(page.locator('.guide-print')).toHaveCSS('min-width', '0px');
});
