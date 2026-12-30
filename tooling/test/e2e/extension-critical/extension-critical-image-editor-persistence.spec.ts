import { expect, type Page } from '@playwright/test';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import { translate } from '../support/catalog-fixture';
import { test } from '../support/extension-fixture';
import { installBrowserLocaleBeforeNavigation } from '../../support/browser-preferences';
import {
  applyHarnessBootstrap,
  getRuntimeMessagesByType,
  EDITOR_HARNESS_PATH,
  E2E_RUNTIME_SUCCESS_API_BEHAVIOR,
  GALLERY_HARNESS_PATH,
} from '../extension-critical.helpers';
import { createExactBrowserFrameHarnessPayload } from '../../harness/editor/scenarios/browser-frame-exact';

const EVIDENCE_DIR = '/tmp';

async function configureRussianEditor(
  page: Page,
  bootstrap: Parameters<typeof applyHarnessBootstrap>[1] = {}
) {
  await applyHarnessBootstrap(page, {
    ...bootstrap,
    storage: { ...bootstrap.storage, 'sniptale-locale-preference': 'ru' },
  });
  await installBrowserLocaleBeforeNavigation(page, 'ru');
}

// Opening a Library original alone must not create a workspace.
async function expectUneditedOriginal(page: Page, assetId: string) {
  await expect
    .poll(() =>
      page.evaluate(() => window.__sniptaleEditorHarness?.getInteractionState().historyReady)
    )
    .toBe(true);
  expect(await readImageWorkspaceRevision(page, assetId)).toBeNull();
}

function editorHarnessUrl(hostOrigin: string, assetId: string): string {
  return `${hostOrigin}${EDITOR_HARNESS_PATH}?assetId=${assetId}`;
}

async function seedImageAssetBootstrap(
  page: Page,
  asset: { id: string; filename: string; createdAt: number }
) {
  await page.addInitScript((value) => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    const context = canvas.getContext('2d');
    if (context) {
      context.fillStyle = '#2f5fd0';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = '#f4c542';
      context.fillRect(40, 40, 120, 70);
      context.fillStyle = '#ffffff';
      context.fillRect(200, 110, 80, 40);
    }
    const dataUrl = canvas.toDataURL('image/png');
    const binary = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    const blob = new Blob([bytes], { type: 'image/png' });
    window.__sniptaleHarnessBootstrap = {
      ...(window.__sniptaleHarnessBootstrap ?? {}),
      editorDispatchBootstrapPayload: false,
      mediaLibrary: [
        {
          entry: {
            id: value.id,
            kind: 'screenshot',
            source: { kind: 'screenshot' },
            filename: value.filename,
            originalFilename: value.filename,
            createdAt: value.createdAt,
            updatedAt: value.createdAt,
            size: blob.size,
            mimeType: 'image/png',
            width: 320,
            height: 180,
            duration: null,
            sourceUrl: 'https://example.com/two-tab-source',
            sourceTitle: 'Two-tab persistence seed',
            sourceFavicon: null,
            tags: ['e2e'],
            lifecycle: {
              savedAt: value.createdAt,
              storageClass: 'library',
              updatedAt: value.createdAt,
            },
            blob,
          },
        },
      ],
      // A shared worker may still have the previous test's workspace and history.
      preserveMediaLibrary: false,
    };
  }, asset);
}

async function preserveMediaLibraryBootstrap(page: Page) {
  await page.addInitScript(() => {
    window.__sniptaleHarnessBootstrap = {
      ...(window.__sniptaleHarnessBootstrap ?? {}),
      editorDispatchBootstrapPayload: false,
      preserveMediaLibrary: true,
    };
  });
}

async function waitForEditorReady(page: Page) {
  await page.locator('[data-ui="editor.page.root"]').waitFor({ state: 'visible' });
  await expect
    .poll(async () => {
      return page.evaluate(() => window.__sniptaleEditorHarness?.getCanvasObjects().length ?? 0);
    })
    .toBeGreaterThan(0);
}

async function readImageWorkspaceRecord(
  page: Page,
  aggregateId: string
): Promise<{
  canvasWidth: number | null;
  canvasHeight: number | null;
  browserFrameTitle: string | null;
  revision: number | null;
  displayName: string | null;
  sourceName: string | null;
  sourceTitle: string | null;
}> {
  return page.evaluate(async (id) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('sniptale-db');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const record = await new Promise<Record<string, unknown> | undefined>((resolve, reject) => {
        const request = db
          .transaction('image_workspaces', 'readonly')
          .objectStore('image_workspaces')
          .get(id);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const workspaceDocument = record?.['document'] as Record<string, unknown> | undefined;
      const browserFrame = workspaceDocument?.['browserFrame'] as
        | Record<string, unknown>
        | undefined;
      return {
        canvasWidth:
          typeof workspaceDocument?.['canvasWidth'] === 'number'
            ? workspaceDocument['canvasWidth']
            : null,
        canvasHeight:
          typeof workspaceDocument?.['canvasHeight'] === 'number'
            ? workspaceDocument['canvasHeight']
            : null,
        displayName:
          typeof workspaceDocument?.['displayName'] === 'string'
            ? workspaceDocument['displayName']
            : null,
        sourceName:
          typeof workspaceDocument?.['sourceName'] === 'string'
            ? workspaceDocument['sourceName']
            : null,
        sourceTitle: typeof record?.['sourceTitle'] === 'string' ? record['sourceTitle'] : null,
        browserFrameTitle:
          typeof browserFrame?.['title'] === 'string' ? browserFrame['title'] : null,
        revision: typeof record?.['revision'] === 'number' ? record['revision'] : null,
      };
    } finally {
      db.close();
    }
  }, aggregateId);
}

async function readImageWorkspaceRevision(page: Page, aggregateId: string): Promise<number | null> {
  return (await readImageWorkspaceRecord(page, aggregateId)).revision;
}

async function verifySaveErrorPopover(page: Page) {
  const trigger = page.locator('[data-ui="autosave-control"] button');
  const popup = page.getByRole('dialog', { name: 'Не удалось сохранить изменения', exact: true });
  const toolbar = page.locator('[data-ui="editor.floating.document-bar"]');
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(popup).toBeVisible();
  await expect(popup).toContainText('Сохраните свои правки отдельной копией');
  const expandedBar = await toolbar.boundingBox();
  const expandedPopup = await popup.boundingBox();
  expect(expandedPopup!.width).toBeGreaterThan(0);
  await expect(popup).toBeInViewport();
  await popup.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await expect(popup).toHaveCount(0);
  expect((await toolbar.boundingBox())!.height).toBe(expandedBar!.height);
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(popup).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page.setViewportSize({ width: 740, height: 600 });
  await expect(popup).toBeInViewport();
  const narrow = await popup.boundingBox();
  expect(narrow!.x).toBeGreaterThanOrEqual(0);
  expect(narrow!.x + narrow!.width).toBeLessThanOrEqual(740);
  await popup.evaluate(async (node) => {
    await Promise.all(node.getAnimations().map((animation) => animation.finished));
  });
  await page.screenshot({ path: `${EVIDENCE_DIR}/editor-save-error-narrow.png` });
  await page.evaluate(async () => {
    await chrome.storage.local.set({ 'sniptale-theme-preference': 'dark' });
  });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(popup.getByRole('button', { name: 'Сохранить копию', exact: true })).toHaveCSS(
    'color',
    'rgb(235, 238, 247)' // --sniptale-palette-dark-text on primary commands
  );
  await page.screenshot({ path: `${EVIDENCE_DIR}/editor-save-error-dark.png` });
}

test('same image in two tabs rejects the stale publication and keeps the winner', async ({
  context,
  hostOrigin,
}, testInfo) => {
  const assetId = 'e2e-two-tab-image';
  const createdAt = Date.now();

  const pageA = await context.newPage();
  await configureRussianEditor(pageA);
  await seedImageAssetBootstrap(pageA, { id: assetId, filename: 'two-tab.png', createdAt });
  await pageA.goto(editorHarnessUrl(hostOrigin, assetId), { waitUntil: 'domcontentloaded' });
  await waitForEditorReady(pageA);
  await expectUneditedOriginal(pageA, assetId);
  await pageA.evaluate(() => window.__sniptaleEditorHarness!.applyBrowserFrameMutation());
  await expect.poll(() => readImageWorkspaceRevision(pageA, assetId)).toBe(1);
  await expect(
    pageA.getByRole('button', { name: 'Автосохранение: Сохранено', exact: true })
  ).toBeVisible();
  const pageB = await context.newPage();
  await configureRussianEditor(pageB);
  await preserveMediaLibraryBootstrap(pageB);
  await pageB.goto(editorHarnessUrl(hostOrigin, assetId), { waitUntil: 'domcontentloaded' });
  await waitForEditorReady(pageB);
  await expect(
    pageB.getByRole('button', { name: 'Автосохранение: Сохранено', exact: true })
  ).toBeVisible();
  expect(await readImageWorkspaceRevision(pageB, assetId)).toBe(1);

  await pageB.evaluate(() => window.__sniptaleEditorHarness?.applyBrowserFrameMutation());
  await expect(
    pageB.getByRole('button', { name: 'Автосохранение: Сохранено', exact: true })
  ).toBeVisible();
  await expect.poll(() => readImageWorkspaceRevision(pageB, assetId)).toBe(2);

  await pageA.evaluate(() => window.__sniptaleEditorHarness?.applyBrowserFrameMutation());
  await expect(
    pageA.locator('[data-ui="autosave-control"] button[aria-expanded="true"]')
  ).toBeVisible();
  expect(await readImageWorkspaceRevision(pageA, assetId)).toBe(2);

  await verifySaveErrorPopover(pageA);

  const staleScreenshot = testInfo.outputPath('two-tab-stale-rejected.png');
  await pageA.screenshot({ path: staleScreenshot });
  await pageA.screenshot({ path: `${EVIDENCE_DIR}/sniptale-e2e-two-tab-stale.png` });

  const galleryPage = await context.newPage();
  await preserveMediaLibraryBootstrap(galleryPage);
  await galleryPage.goto(`${hostOrigin}${GALLERY_HARNESS_PATH}`, {
    waitUntil: 'domcontentloaded',
  });
  // Admission must settle out of the "Checking storage" busy state into real content.
  await galleryPage.locator('[data-ui="gallery.page.root"]').waitFor({ state: 'visible' });
  await expect(galleryPage.locator('main[aria-busy="true"]')).toHaveCount(0);
  await expect(galleryPage.locator('[data-ui="gallery.content.surface"]')).toBeVisible();
  await galleryPage.screenshot({ path: `${EVIDENCE_DIR}/sniptale-e2e-gallery-settled.png` });

  const persistedBeforeReopen = await readImageWorkspaceRecord(pageA, assetId);
  expect(persistedBeforeReopen.browserFrameTitle).toContain('change-');

  const pageReopen = await context.newPage();
  await configureRussianEditor(pageReopen);
  await preserveMediaLibraryBootstrap(pageReopen);
  await pageReopen.goto(editorHarnessUrl(hostOrigin, assetId), { waitUntil: 'domcontentloaded' });
  await waitForEditorReady(pageReopen);
  await expect(
    pageReopen.getByRole('button', { name: 'Автосохранение: Сохранено', exact: true })
  ).toBeVisible();
  expect(await readImageWorkspaceRevision(pageReopen, assetId)).toBe(2);
  // The reopened editor must show the winner's persisted document state, not a
  // fresh bootstrap: the live browser-frame title matches the stored record.
  await pageReopen.locator('[data-ui="editor.floating.layers.mode.browser-frame"]').click();
  await expect(
    pageReopen.getByRole('textbox', { name: translate('windowHeader.tabTitle', 'ru'), exact: true })
  ).toHaveValue(persistedBeforeReopen.browserFrameTitle ?? '');
  await pageReopen.screenshot({ path: `${EVIDENCE_DIR}/sniptale-e2e-reopen-latest.png` });

  await pageA.close();
  await pageB.close();
  await galleryPage.close();
  await pageReopen.close();
});

test('floating inspector shows focused rail content with styled grouped sections', async ({
  context,
  hostOrigin,
}, testInfo) => {
  const assetId = 'e2e-inspector-css-image';
  const createdAt = Date.now();

  const page = await context.newPage();
  await configureRussianEditor(page);
  await seedImageAssetBootstrap(page, { id: assetId, filename: 'inspector.png', createdAt });
  await page.goto(editorHarnessUrl(hostOrigin, assetId), { waitUntil: 'domcontentloaded' });
  await waitForEditorReady(page);

  await page.locator('[data-ui="editor.floating.layers.mode.image-size"]').click();

  // The selected rail category renders only its own section — no sibling
  // navigation or disclosure headers for the other document categories.
  const imageSizeSection = page.locator('[data-section="image-size"]');
  await expect(imageSizeSection).toBeVisible();
  await expect(
    imageSizeSection.locator('[data-ui="editor.inspector.section-heading"]')
  ).toHaveCount(1);
  await expect(page.locator('[data-section="browser-frame"]')).toHaveCount(0);
  await expect(page.locator('[data-section="meta"]')).toHaveCount(0);
  await expect(page.locator('[data-section="canvas-size"]')).toHaveCount(0);
  const fields = imageSizeSection.locator('[data-ui="shared.ui.compact-inspector.select-field"]');
  await expect
    .poll(async () =>
      fields.evaluateAll((nodes) =>
        nodes.every((node) => {
          const style = getComputedStyle(node);
          return style.borderTopWidth === '0px' && style.backgroundColor === 'rgba(0, 0, 0, 0)';
        })
      )
    )
    .toBe(true);
  await page.screenshot({ path: `${EVIDENCE_DIR}/sniptale-e2e-inspector-focused.png` });
  await page.screenshot({ path: testInfo.outputPath('inspector-focused-image-size.png') });

  // Disclosure styling still applies where disclosures exist: the frame rail's
  // grouped scene sections keep open and closed states.
  await page.locator('[data-ui="editor.floating.layers.mode.frame"]').click();
  const disclosures = page.locator('[data-ui="editor.inspector.disclosure"]');
  await expect(disclosures).toHaveCount(0);
  await page
    .locator('[data-ui="editor.frame.background-mode"]')
    .getByRole('button', {
      name: translate('editor.compact.frameBackgroundModeColor', 'ru'),
      exact: true,
    })
    .click();
  await expect(disclosures.first()).toBeVisible();
  await disclosures.first().locator('summary').first().click();
  await expect.poll(async () => disclosures.count()).toBeGreaterThanOrEqual(2);

  const loadedRules = await page.evaluate(() => {
    const texts: string[] = [];
    const collect = (rules: CSSRuleList) => {
      for (const rule of rules) {
        texts.push(rule.cssText);
        const nested = (rule as CSSGroupingRule).cssRules;
        if (nested) collect(nested);
      }
    };
    for (const sheet of document.styleSheets) {
      collect(sheet.cssRules);
    }
    return {
      disclosureSummaryRule: texts.some(
        (text) =>
          text.includes('sniptale-disclosure') && text.includes('summary') && text.includes('flex')
      ),
      markerRule: texts.some(
        (text) =>
          text.includes('sniptale-disclosure') &&
          text.includes('-webkit-details-marker') &&
          text.includes('none')
      ),
      selectMenuRule: texts.some((text) => text.includes('sniptale-inspector-select-menu')),
    };
  });
  expect(loadedRules).toEqual({
    disclosureSummaryRule: true,
    markerRule: true,
    selectMenuRule: true,
  });

  const disclosureStyles = await page.evaluate(() => {
    const details = [...document.querySelectorAll('[data-ui="editor.inspector.disclosure"]')];
    return details.map((detail) => {
      const summary = detail.querySelector('summary');
      if (!summary) return null;
      const computed = getComputedStyle(summary);
      return {
        display: computed.display,
        listStyleType: computed.listStyleType,
        open: (detail as HTMLDetailsElement).open,
      };
    });
  });

  const summaries = disclosureStyles.flatMap((style) => (style ? [style] : []));
  expect(summaries.length).toBeGreaterThanOrEqual(2);
  for (const summary of summaries) {
    expect(summary.display).toBe('flex');
    expect(summary.listStyleType).toBe('none');
  }
  expect(summaries.some((summary) => summary.open)).toBe(true);
  expect(summaries.some((summary) => !summary.open)).toBe(true);

  await page.screenshot({ path: `${EVIDENCE_DIR}/sniptale-e2e-inspector-open-closed.png` });
  await page.screenshot({ path: testInfo.outputPath('inspector-disclosure-open-closed.png') });

  await page.setViewportSize({ width: 740, height: 600 });
  await expect(disclosures.first()).toBeVisible();
  const constrainedStyles = await page.evaluate(() => {
    const details = [...document.querySelectorAll('[data-ui="editor.inspector.disclosure"]')];
    const summary = details[0]?.querySelector('summary');
    return summary ? getComputedStyle(summary).display : null;
  });
  expect(constrainedStyles).toBe('flex');
  await page.screenshot({ path: `${EVIDENCE_DIR}/sniptale-e2e-inspector-constrained.png` });
  await page.screenshot({ path: testInfo.outputPath('inspector-disclosure-constrained.png') });

  await page.locator('[data-ui="editor.floating.layers.mode.image-size"]').click();
  await expect(imageSizeSection).toBeVisible();
  await expect(page.locator('[data-section="browser-frame"]')).toHaveCount(0);
  await page.screenshot({ path: `${EVIDENCE_DIR}/sniptale-e2e-inspector-focused-constrained.png` });
  await page.close();
});

test('draft document controls leave the frame tool reachable at desktop and narrow widths', async ({
  context,
  hostOrigin,
}) => {
  const page = await context.newPage();
  await configureRussianEditor(page);
  await page.goto(`${hostOrigin}${EDITOR_HARNESS_PATH}`);
  await waitForEditorReady(page);
  for (const width of [1440, 1280, 740]) {
    await page.setViewportSize({ width, height: 900 });
    const frameTool = page.getByRole('button', { name: 'Рамка', exact: true }).first();
    await frameTool.click({ timeout: 3000 });
    await expect(frameTool).toBeVisible();
  }
  await page.close();
});

test('autosave presentation does not finish an active frame drag', async ({ page, hostOrigin }) => {
  await page.setViewportSize({ width: 1680, height: 1200 });
  await applyHarnessBootstrap(page, {
    apiBehavior: E2E_RUNTIME_SUCCESS_API_BEHAVIOR,
    editorAutoApplyBrowserFrame: true,
    editorBootstrapPayload: createExactBrowserFrameHarnessPayload(),
  });
  await page.goto(`${hostOrigin}${EDITOR_HARNESS_PATH}`, { waitUntil: 'domcontentloaded' });
  await waitForEditorReady(page);
  await page.locator('[data-ui="content.toolbar.future-frame-style"]').click();

  const plane = await page.locator('[data-ui="editor.frame-annotation-plane"]').boundingBox();
  expect(plane).not.toBeNull();
  const start = { x: plane!.x + plane!.width / 2 - 70, y: plane!.y + plane!.height / 2 - 40 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 140, start.y + 80, { steps: 4 });
  await page.mouse.up();

  const frame = page
    .locator('[data-frame-id]')
    .filter({ has: page.locator('.sniptale-interactive-frame-fill') })
    .first();
  await expect(frame).toBeVisible();
  const initial = await frame.boundingBox();
  expect(initial).not.toBeNull();
  const from = { x: initial!.x + initial!.width / 2, y: initial!.y + initial!.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 20, from.y + 10);
  const firstMove = await frame.boundingBox();
  expect(firstMove).not.toBeNull();

  await page.waitForTimeout(1500);
  await page.mouse.move(from.x + 80, from.y + 35, { steps: 3 });
  const secondMove = await frame.boundingBox();
  await page.mouse.up();
  expect(secondMove).not.toBeNull();
  expect(secondMove!.x - firstMove!.x).toBeGreaterThan(30);
});

test('inspector numeric and paint controls retain shared hover, focus and Escape behavior', async ({
  context,
  hostOrigin,
}, info) => {
  const page = await context.newPage();
  await configureRussianEditor(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${hostOrigin}${EDITOR_HARNESS_PATH}`);
  await waitForEditorReady(page);
  await page.locator('[data-ui="editor.floating.layers.mode.frame"]').click();
  const framePanel = page.locator('[data-ui="editor.frame-panel"]');
  const kinds = framePanel.locator('[data-ui="editor.frame.background-mode"]');
  const colorLabel = translate('editor.compact.frameBackgroundModeColor', 'ru');
  const modeDropdown = kinds.locator('button[aria-haspopup="listbox"]');
  if (await modeDropdown.count()) {
    await modeDropdown.click();
    await page.getByRole('option', { name: colorLabel, exact: true }).click();
    await expect(modeDropdown).toHaveAttribute('aria-expanded', 'false');
  } else {
    const colorMode = kinds.getByRole('button', { name: colorLabel, exact: true });
    await colorMode.click();
    await expect(colorMode).toHaveAttribute('aria-pressed', 'true');
  }
  await expect(framePanel.locator('[data-ui="editor.frame.source-basics"]')).toBeVisible();
  await expect(framePanel.locator('[data-ui="editor.frame.source-glow"]')).toBeVisible();
  // The scroll surface owns the insets around the full-width background control.
  const panelBounds = await page
    .locator('[data-ui="editor.floating.inspector-scroll"]')
    .boundingBox();
  const kindsBounds = await kinds.boundingBox();
  expect(panelBounds).not.toBeNull();
  expect(kindsBounds).not.toBeNull();
  const leftInset = kindsBounds!.x - panelBounds!.x;
  const rightInset = panelBounds!.x + panelBounds!.width - kindsBounds!.x - kindsBounds!.width;
  expect(leftInset).toBeGreaterThanOrEqual(8);
  expect(Math.abs(leftInset - rightInset)).toBeLessThanOrEqual(2);
  await page.screenshot({
    path: info.outputPath('editor-frame-background-panel.png'),
    fullPage: false,
  });
  const actions = framePanel.locator(':scope > [data-ui="editor.frame.actions"]');
  await actions.scrollIntoViewIfNeeded();
  await expect(actions.getByRole('button')).toBeVisible();
  const field = framePanel.getByRole('textbox', { name: 'Скругление углов', exact: true });
  const row = framePanel.locator('[data-ui="shared.ui.compact-inspector.numeric-row"]').filter({
    has: page.getByRole('textbox', { name: 'Скругление углов', exact: true }),
  });
  await row.scrollIntoViewIfNeeded();
  await page.mouse.move(0, 0);
  // Radius is an exact stepper. Its hover feedback and the shadow range share the focus edge.
  const shell = row.locator('[data-ui="shared.ui.compact-inspector.numeric-value-field"]');
  await expect(row).toHaveAttribute('data-appearance', 'surface');
  await expect(shell).toHaveAttribute('data-stepper-placement', 'sides');
  const idleBorder = await shell.evaluate((el) => getComputedStyle(el).borderTopColor);
  await field.hover();
  await expect(field).toHaveCSS('cursor', 'ew-resize');
  await expect(shell).not.toHaveCSS('border-top-color', idleBorder);
  const hoverBorder = await shell.evaluate((el) => getComputedStyle(el).borderTopColor);
  const shadow = framePanel.locator('[data-ui="editor.frame.source-glow"]');
  const range = shadow.getByRole('slider');
  const disclosure = shadow.locator('details');
  if (!(await disclosure.evaluate((node) => node.hasAttribute('open')))) {
    await expect(range).toBeHidden();
    await disclosure.locator('summary').click();
  }
  await expect(range).toBeVisible();
  await expect(range).toHaveAttribute('min', '0');
  await expect(range).toHaveAttribute('max', '100');
  await range.hover();
  await expect(range).toHaveCSS('cursor', 'ew-resize');
  await expect(shadow.locator('[data-ui="shared.ui.compact-inspector.numeric-dial"]')).toHaveCSS(
    'border-top-color',
    hoverBorder
  );
  await page.screenshot({
    path: info.outputPath('editor-shared-range-hover.png'),
    fullPage: false,
  });
  await disclosure.locator('summary').click();
  await expect(range).toBeHidden();
  await field.focus();
  await expect(shell).toHaveAttribute('data-focus-appearance', 'accent-box');
  await expect(shell).toHaveCSS('border-top-color', hoverBorder);
  await expect(shell).toHaveCSS('border-radius', '6px');
  // Shared numeric inputs retain the browser's native text-input cursor.
  await expect(field).toHaveCSS('cursor', 'auto');
  await field.fill('7');
  await field.press('Enter');
  await expect(field).toHaveValue('7');
  await field.fill('9');
  await field.press('Escape');
  await expect(field).toHaveValue('7');
  await field.focus();
  await page.screenshot({
    path: info.outputPath('editor-shared-input-focus.png'),
    fullPage: false,
  });
  const trigger = framePanel.locator('[data-ui="shared.ui.paint-selector.trigger"]').first();
  await trigger.click();
  await expect(page.locator('[data-ui="shared.ui.paint-selector.popup"]')).toBeVisible();
  await page.screenshot({
    path: info.outputPath('editor-shared-paint-picker.png'),
    fullPage: false,
  });
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-ui="shared.ui.paint-selector.popup"]')).toHaveCount(0);
  await expect(trigger).toBeFocused();
  const border = framePanel.locator('[data-ui="editor.frame.source-border"]');
  const advanced = border.locator('[data-ui="editor.inspector.disclosure"]');
  await expect(advanced).toHaveCount(1);
  const summary = advanced.locator('summary');
  if (await advanced.evaluate((element) => element.hasAttribute('open'))) await summary.click();
  const style = advanced.getByRole('button', {
    name: translate('highlighter.editor.styleLabel', 'ru'),
    exact: true,
  });
  await expect(style).toBeHidden();
  await summary.click();
  await expect(advanced).toHaveAttribute('open', '');
  await expect(style).toBeVisible();
  await expect(
    advanced.locator('[data-ui="shared.ui.color-selector.picker-trigger"]')
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath('editor-frame-border-advanced.png'),
    fullPage: false,
  });
  await page.close();
});

for (const variant of [
  { locale: 'ru', theme: 'light' },
  { locale: 'en', theme: 'dark' },
] as const) {
  test(`image caption history drives save filenames (${variant.locale}, ${variant.theme})`, async ({
    context,
    hostOrigin,
  }) => {
    const page = await context.newPage();
    const assetId = `e2e-caption-history-${variant.locale}`;
    await applyHarnessBootstrap(page, {
      storage: {
        'sniptale-locale-preference': variant.locale,
        'sniptale-theme-preference': variant.theme,
      },
    });
    await installBrowserLocaleBeforeNavigation(page, variant.locale);
    await seedImageAssetBootstrap(page, {
      id: assetId,
      filename: 'source-original.png',
      createdAt: Date.now(),
    });
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(editorHarnessUrl(hostOrigin, assetId));
    await waitForEditorReady(page);
    const title = page.locator('[data-ui="editor.floating.document-bar.title"]');
    const oldTitle = (await title.textContent())!.trim();
    await expect(
      page.locator('[data-ui="editor.floating.layers.mode.browser-frame"]')
    ).toHaveAttribute('title', variant.locale === 'ru' ? 'Шапка окна' : 'Window header');
    const rename = page.getByRole('textbox', {
      name: translate('editor.page.renameImage', variant.locale),
      exact: true,
    });
    await title.click();
    await rename.fill('  Схема.png  ');
    await rename.press('Enter');
    await expect(rename).toHaveCount(0);
    await expect(title).toContainText('Схема.png');
    await expect(title).toBeFocused();
    // Enter restores keyboard focus. A mouse click followed by Escape restores quiet focus.
    await expect(title).not.toHaveCSS('outline-style', 'none');
    await title.click();
    await expect(rename).toBeFocused();
    await rename.press('Escape');
    await expect(title).toBeFocused();
    await expect(title).toHaveCSS('outline-style', 'none');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(title).toBeFocused();
    await expect(title).not.toHaveCSS('outline-style', 'none');
    await expect
      .poll(async () => (await readImageWorkspaceRecord(page, assetId)).displayName)
      .toBe('Схема.png');
    const sourceName = (await readImageWorkspaceRecord(page, assetId)).sourceName;
    const undo = page.locator('[data-ui="editor.floating.tool-rail.history.undo"]');
    const redo = page.locator('[data-ui="editor.floating.tool-rail.history.redo"]');
    await undo.click();
    await expect(title).toContainText(oldTitle);
    await expect
      .poll(async () => (await readImageWorkspaceRecord(page, assetId)).sourceTitle)
      .toBe(oldTitle);
    await expect(undo).toBeDisabled();
    await redo.click();
    await expect(title).toContainText('Схема.png');
    await page.evaluate(() => window.__sniptaleEditorHarness?.applyBrowserFrameMutation());
    await undo.click();
    await expect(title).toContainText('Схема.png');
    await undo.click();
    await expect(title).toContainText(oldTitle);
    await redo.click();
    await redo.click();
    await expect(title).toContainText('Схема.png');
    for (const [control, actionType] of [
      ['save-button', 'download_default'],
      ['save-as-button', 'ask_system'],
    ]) {
      const before = (await getRuntimeMessagesByType(page, MessageType.EXECUTE_SAVE)).length;
      await page.locator(`[data-ui="editor.floating.document-bar.${control}"]`).click();
      await expect
        .poll(async () => (await getRuntimeMessagesByType(page, MessageType.EXECUTE_SAVE)).length)
        .toBe(before + 1);
      const message = (await getRuntimeMessagesByType(page, MessageType.EXECUTE_SAVE)).at(-1)!;
      expect(message.actionType).toBe(actionType);
      expect(message).toHaveProperty('filename', expect.stringMatching(/^Схема\.(png|jpg|webp)$/u));
    }
    await expect
      .poll(async () => (await readImageWorkspaceRecord(page, assetId)).sourceTitle)
      .toBe('Схема.png');
    expect((await readImageWorkspaceRecord(page, assetId)).sourceName).toBe(sourceName);
    const reopened = await context.newPage();
    await applyHarnessBootstrap(reopened, {
      preserveMediaLibrary: true,
      storage: {
        'sniptale-locale-preference': variant.locale,
        'sniptale-theme-preference': variant.theme,
      },
    });
    await installBrowserLocaleBeforeNavigation(reopened, variant.locale);
    await preserveMediaLibraryBootstrap(reopened);
    await reopened.setViewportSize({ width: 1280, height: 720 });
    await reopened.goto(editorHarnessUrl(hostOrigin, assetId));
    await waitForEditorReady(reopened);
    await expect(reopened.locator('[data-ui="editor.floating.document-bar.title"]')).toContainText(
      'Схема.png'
    );
    expect((await readImageWorkspaceRecord(reopened, assetId)).sourceTitle).toBe('Схема.png');
    await reopened.close();
    await page.close();
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`frame padding hover includes the label-value gap in ${theme}`, async ({
    page,
    hostOrigin,
  }, info) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(`${hostOrigin}${EDITOR_HARNESS_PATH}`);
    await waitForEditorReady(page);
    await page.locator('[data-ui="editor.floating.layers.mode.frame"]').click();
    await page
      .locator('[data-ui="editor.frame.background-mode"]')
      .getByRole('button')
      .nth(1)
      .click();
    const fields = page.locator('[data-ui="editor.frame.padding-fields"]');
    const row = fields.locator('.sniptale-parameter-row').first();
    const input = row.getByRole('textbox');
    const label = row.locator('.sniptale-parameter-name');
    await row.scrollIntoViewIfNeeded();
    const labelBox = (await label.boundingBox())!;
    const inputBox = (await input.boundingBox())!;
    await page.mouse.move(
      (labelBox.x + labelBox.width + inputBox.x) / 2,
      inputBox.y + inputBox.height / 2
    );
    await input.hover();
    await expect(fields.locator('[data-ui="editor.frame.padding-slider"]')).toHaveCount(0);
    await expect(fields.locator('input[type="range"]')).toHaveCount(0);
    await expect(fields.getByRole('slider', { includeHidden: true })).toHaveCount(0);
    await expect(
      row.locator('[data-ui="shared.ui.compact-inspector.numeric-stepper"]')
    ).toBeVisible();
    await input.fill('48');
    await input.press('Enter');
    await expect(input).toHaveValue('48');
    await input.fill('72');
    await input.press('Escape');
    await expect(input).toHaveValue('48');
    await page.screenshot({ path: info.outputPath('padding-hover-gap.png') });
  });
}

test('managed background follows canvas expansion and history', async ({
  page,
  context,
  hostOrigin,
}) => {
  const assetId = 'e2e-managed-background-resize';
  await configureRussianEditor(page);
  await seedImageAssetBootstrap(page, {
    id: assetId,
    filename: 'background-resize.png',
    createdAt: Date.now(),
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(editorHarnessUrl(hostOrigin, assetId));
  await waitForEditorReady(page);
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 24;
    canvas.height = 24;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#2864c8';
    context.fillRect(0, 0, 24, 24);
    return canvas.toDataURL('image/png').split(',')[1]!;
  });
  await page.locator('[data-ui="editor.floating.layers.mode.frame"]').click();
  await page
    .locator('input[type="file"][accept="image/*"]')
    .last()
    .setInputFiles({
      name: 'background.png',
      mimeType: 'image/png',
      buffer: Buffer.from(image, 'base64'),
    });
  const frame = page.locator('[data-ui="editor.frame-panel"]');
  // Preset thumbnails are independent of the uploaded image. The panel applies edits immediately.
  const picker = frame.locator('[data-ui="background.image.picker"]');
  await expect(picker).toBeVisible();
  await expect(picker.locator('img').first()).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const source = window.__sniptaleEditorHarness!.exportDocument().frame.backgroundImageData;
        if (!source) return null;
        const uploaded = new Image();
        uploaded.src = source;
        await uploaded.decode();
        const context = document.createElement('canvas').getContext('2d')!;
        context.drawImage(uploaded, 0, 0);
        return [...context.getImageData(12, 12, 1, 1).data];
      })
    )
    .toEqual([40, 100, 200, 255]);
  await expect(frame.locator('[data-ui="editor.frame.actions"] button')).toBeEnabled();
  const background = () =>
    page.evaluate(() =>
      window.__sniptaleEditorHarness
        ?.getCanvasObjects()
        .find((object) => object.sniptaleType === 'background')
    );
  await expect.poll(background).toBeTruthy();
  const before = (await background())!;
  const sourceBefore = await page.evaluate(() =>
    window.__sniptaleEditorHarness
      ?.getCanvasObjects()
      .find((object) => object.sniptaleType !== 'background' && object.type === 'image')
  );
  expect(sourceBefore).toBeTruthy();
  await page.locator('[data-ui="editor.floating.layers.mode.canvas-size"]').click();
  await page
    .locator('[data-ui="shared.ui.compact-inspector.segmented-row"] button:nth-child(2)')
    .click();
  const dimensions = page.locator('[data-size-panel-dimensions] input');
  await dimensions.nth(0).fill('800');
  await dimensions.nth(0).press('Tab');
  await dimensions.nth(1).fill('600');
  await dimensions.nth(1).press('Tab');
  const resizeActions = page.locator('[data-ui="editor.resize.actions"]');
  await resizeActions
    .getByRole('button', {
      name: translate('editor.compact.applyExpandCanvas', 'ru'),
      exact: true,
    })
    .click();
  await expect
    .poll(async () => Number((await background())?.scaledWidth))
    .toBeGreaterThanOrEqual(800);
  await expect
    .poll(async () => Number((await background())?.scaledHeight))
    .toBeGreaterThanOrEqual(600);
  const sourceAfter = await page.evaluate(() =>
    window.__sniptaleEditorHarness
      ?.getCanvasObjects()
      .find((object) => object.sniptaleType !== 'background' && object.type === 'image')
  );
  expect(sourceAfter?.scaledWidth).toBe(sourceBefore?.scaledWidth);
  expect(sourceAfter?.scaledHeight).toBe(sourceBefore?.scaledHeight);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await background())?.scaledWidth).toBe(before.scaledWidth);
  await page.keyboard.press('Control+Shift+z');
  await expect
    .poll(async () => Number((await background())?.scaledWidth))
    .toBeGreaterThanOrEqual(800);
  await page.locator('[data-ui="editor.floating.layers.mode.canvas-size"]').click();
  await page
    .locator('[data-ui="shared.ui.compact-inspector.segmented-row"] button:first-child')
    .click();
  await dimensions.nth(0).fill('400');
  await dimensions.nth(0).press('Tab');
  await dimensions.nth(1).fill('300');
  await dimensions.nth(1).press('Tab');
  await resizeActions
    .getByRole('button', {
      name: translate('editor.compact.applyCropCanvas', 'ru'),
      exact: true,
    })
    .click();
  await expect.poll(async () => Number((await background())?.scaledWidth)).toBe(400);
  await expect
    .poll(async () => (await readImageWorkspaceRecord(page, assetId)).canvasWidth)
    .toBe(400);
  expect((await readImageWorkspaceRecord(page, assetId)).canvasHeight).toBe(300);
  const reopened = await context.newPage();
  await preserveMediaLibraryBootstrap(reopened);
  await reopened.goto(editorHarnessUrl(hostOrigin, assetId));
  await waitForEditorReady(reopened);
  await expect
    .poll(() =>
      reopened.evaluate(
        () =>
          window.__sniptaleEditorHarness
            ?.getCanvasObjects()
            .find((object) => object.sniptaleType === 'background')?.scaledWidth
      )
    )
    .toBe(400);
  await reopened.close();
});

for (const theme of ['light', 'dark'] as const) {
  test(`empty frame comment survives repeated style selection before typing in ${theme}`, async ({
    page,
    hostOrigin,
  }) => {
    await page.setViewportSize({ width: 1680, height: 1000 });
    await page.emulateMedia({ colorScheme: theme });
    await configureRussianEditor(page, { storage: { 'sniptale-theme-preference': theme } });
    await page.goto(`${hostOrigin}${EDITOR_HARNESS_PATH}`);
    await waitForEditorReady(page);
    await page.locator('[data-ui="content.toolbar.future-frame-style"]').click();
    const plane = await page.locator('[data-ui="editor.frame-annotation-plane"]').boundingBox();
    const start = { x: plane!.x + plane!.width / 2 - 80, y: plane!.y + plane!.height / 2 - 50 };
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 160, start.y + 100, { steps: 4 });
    await page.mouse.up();
    // Opening the selected frame's comment settings also creates the first comment.
    await page
      .locator('.sniptale-action-toolbar')
      .getByRole('button', {
        name: translate('content.interactiveFrame.calloutSettings', 'ru'),
        exact: true,
      })
      .click();
    const editable = page.locator('.sniptale-callout [contenteditable="true"]');
    const picker = page.locator('[data-ui="content.toolbar.future-callout-popover"]');
    await expect(editable).toBeVisible();
    for (const name of ['Редакционная цитата', 'Неоновый терминал']) {
      await picker.getByRole('button', { name, exact: false }).first().click();
      await expect(picker.getByRole('button', { name, exact: false }).first()).toHaveClass(
        /sniptale-glass-preset-item--active/
      );
      await expect(editable).toBeVisible();
      await expect(editable).toHaveText('');
    }
    await editable.fill('Comment after choosing style');
    await picker
      .getByRole('button', { name: /Редакционная цитата/ })
      .first()
      .click();
    await expect(editable).toHaveText('Comment after choosing style');
    await editable.click();
    await page.keyboard.press('Enter');
    await expect(page.locator('.sniptale-callout')).toContainText('Comment after choosing style');
    await expect(editable).toHaveCount(0);
    await page.locator('.sniptale-callout [contenteditable]').click();
    await expect(editable).toBeVisible();
    await editable.fill('');
    await page.locator('[data-ui="editor.floating.document-bar.save-button"]').focus();
    await expect(page.locator('.sniptale-callout')).toHaveCount(0);
  });
}

for (const effect of ['Рамка', 'Фокус']) {
  test(`canvas drag releases toolbar focus before deleting ${effect}`, async ({
    page,
    hostOrigin,
  }) => {
    await page.setViewportSize({ width: 1680, height: 1000 });
    await configureRussianEditor(page, { apiBehavior: E2E_RUNTIME_SUCCESS_API_BEHAVIOR });
    await page.goto(`${hostOrigin}${EDITOR_HARNESS_PATH}`);
    await waitForEditorReady(page);
    const tool = page.locator('[data-ui="content.toolbar.future-frame-style"]');
    if (effect === 'Фокус') {
      await page.locator('[data-ui="content.toolbar.future-frame-style.menu"]').click();
      await page.getByRole('button', { name: 'Фокус', exact: true }).click();
      await page.keyboard.press('Escape');
    }
    await expect(tool).toHaveAttribute('title', effect);
    const objectCount = () =>
      page.evaluate(() => window.__sniptaleEditorHarness?.getCanvasObjects().length ?? 0);
    const initialCount = await objectCount();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      // Selecting a different effect already activates the drawing tool.
      if ((await tool.getAttribute('aria-pressed')) !== 'true') await tool.click();
      await expect(tool).toHaveAttribute('aria-pressed', 'true');
      const plane = await page.locator('[data-ui="editor.frame-annotation-plane"]').boundingBox();
      const start = { x: plane!.x + plane!.width / 2 - 80, y: plane!.y + plane!.height / 2 - 50 };
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(start.x + 160, start.y + 100, { steps: 4 });
      await page.mouse.up();
      await expect.poll(objectCount).toBe(initialCount + 1);
      expect(await tool.evaluate((button) => button.ownerDocument.activeElement === button)).toBe(
        false
      );
      await page.keyboard.press('Delete');
      await expect.poll(objectCount).toBe(initialCount);
      expect(await tool.evaluate((button) => button.ownerDocument.activeElement === button)).toBe(
        false
      );
    }
    await tool.focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(tool).toBeFocused();
    expect(await tool.evaluate((button) => button.matches(':focus-visible'))).toBe(true);
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`long arrow gesture defers autosave until release in ${theme}`, async ({
    page,
    context,
    hostOrigin,
  }, testInfo) => {
    const assetId = `e2e-held-arrow-${theme}`;
    await configureRussianEditor(page);
    await page.setViewportSize({ width: 1680, height: 1000 });
    await seedImageAssetBootstrap(page, {
      id: assetId,
      filename: 'held-arrow.png',
      createdAt: Date.now(),
    });
    await page.goto(editorHarnessUrl(hostOrigin, assetId));
    await waitForEditorReady(page);
    await page.evaluate(
      async ({ theme, apiBehavior }) => {
        await chrome.storage.local.set({ 'sniptale-theme-preference': theme });
        window.__sniptaleHarness?.setApiBehavior(apiBehavior);
      },
      { theme, apiBehavior: E2E_RUNTIME_SUCCESS_API_BEHAVIOR }
    );
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expectUneditedOriginal(page, assetId);
    await page.locator('[data-ui="content.toolbar.future-frame-style"]').click();
    const plane = await page.locator('[data-ui="editor.frame-annotation-plane"]').boundingBox();
    const start = { x: plane!.x + plane!.width / 2 - 80, y: plane!.y + plane!.height / 2 - 50 };
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 160, start.y + 100, { steps: 4 });
    await page.mouse.up();
    // The frame itself establishes the saved state before the next gesture starts.
    await expect.poll(() => readImageWorkspaceRevision(page, assetId)).toBe(1);
    await page.locator('[data-ui="editor.floating.tool-rail.arrow"]').click();
    await page.mouse.move(start.x, start.y + 120);
    await page.mouse.down();
    await page.mouse.move(start.x + 100, start.y + 150, { steps: 4 });
    const rendersBeforeHold = (
      await getRuntimeMessagesByType(page, MessageType.FRAME_ANNOTATION_RASTERIZE)
    ).length;
    await page.waitForTimeout(7_000);
    expect(
      (await getRuntimeMessagesByType(page, MessageType.FRAME_ANNOTATION_RASTERIZE)).length
    ).toBe(rendersBeforeHold);
    expect(await readImageWorkspaceRevision(page, assetId)).toBe(1);
    await expect(
      page.getByRole('dialog', { name: 'Не удалось сохранить изменения', exact: true })
    ).toHaveCount(0);
    const moveStarted = performance.now();
    await page.mouse.move(start.x + 220, start.y + 170, { steps: 4 });
    await testInfo.attach('held-arrow-input-timing', {
      body: JSON.stringify({
        theme,
        fourStepMoveMs: performance.now() - moveStarted,
        heldMs: 7_000,
        backgroundRendersDuringHold: 0,
      }),
      contentType: 'application/json',
    });
    await page.mouse.up();
    await expect.poll(() => readImageWorkspaceRevision(page, assetId)).toBeGreaterThan(1);
    const committedCount = await page.evaluate(
      () => window.__sniptaleEditorHarness?.getCanvasObjects().length ?? 0
    );
    expect(committedCount).toBeGreaterThanOrEqual(3);
    await page.locator('[data-ui="editor.floating.document-bar.menu-button"]').click();
    await page.locator('[data-ui="editor.floating.document-bar.close-file-button"]').click();
    await page
      .locator(
        '[data-ui="editor.floating.document-bar.close-confirm"] [data-confirm-action="true"]'
      )
      .click();
    await expect
      .poll(() =>
        page.evaluate(() => window.__sniptaleEditorHarness?.getCanvasObjects().length ?? 0)
      )
      .toBe(0);
    const reopened = await context.newPage();
    await preserveMediaLibraryBootstrap(reopened);
    await reopened.goto(editorHarnessUrl(hostOrigin, assetId));
    await waitForEditorReady(reopened);
    await expect
      .poll(() =>
        reopened.evaluate(() => window.__sniptaleEditorHarness?.getCanvasObjects().length ?? 0)
      )
      .toBe(committedCount);
    await expect(reopened.locator('[data-ui="editor.page.open-loading"]')).toHaveCount(0);
    await reopened.locator('[data-ui="editor.floating.document-bar.menu-button"]').click();
    await reopened.locator('[data-ui="editor.floating.document-bar.close-file-button"]').click();
    await reopened
      .locator(
        '[data-ui="editor.floating.document-bar.close-confirm"] [data-confirm-action="true"]'
      )
      .click();
    await expect
      .poll(() =>
        reopened.evaluate(() => window.__sniptaleEditorHarness?.getCanvasObjects().length ?? 0)
      )
      .toBe(0);
    await reopened.close();
  });
}

test('image layer mask reopens with the same accepted Library pixels and its undo history', async ({
  context,
  hostOrigin,
}) => {
  const assetId = 'e2e-masked-library-image';
  const page = await context.newPage();
  await seedImageAssetBootstrap(page, {
    id: assetId,
    filename: 'masked.png',
    createdAt: Date.now(),
  });
  await page.goto(editorHarnessUrl(hostOrigin, assetId));
  await waitForEditorReady(page);
  await page.waitForFunction(
    () => window.__sniptaleEditorHarness?.getInteractionState().historyReady
  );
  await page.evaluate(async () => {
    const h = window.__sniptaleEditorHarness!;
    const doc = h.exportDocument();
    const scene: { objects: Record<string, unknown>[] } = JSON.parse(doc.canvasJson);
    const source = scene.objects.find((o) => o['sniptaleType'] === 'source-image')!;
    source['sniptaleLayerMask'] = {
      kind: 'vector',
      version: 1,
      enabled: false,
      linked: true,
      inverted: false,
      feather: 0,
      shape: {
        id: 'half',
        name: 'Half',
        kind: 'rectangle',
        width: 160,
        height: 180,
        skewX: 0,
        matrix: [1, 0, 0, 1, 80, 90],
        style: { stroke: '#000', fill: null, opacity: 1, strokeWidth: 1, shadow: null },
      },
    };
    await h.loadDocument({ ...doc, version: 6, canvasJson: JSON.stringify(scene) });
    h.clearSelection();
  });
  const result = (owner: Page) =>
    owner.evaluate(async () => {
      const h = window.__sniptaleEditorHarness!;
      const image = new Image();
      image.src = await h.renderImage();
      await image.decode();
      const g = document.createElement('canvas').getContext('2d')!;
      g.canvas.width = image.width;
      g.canvas.height = image.height;
      g.drawImage(image, 0, 0);
      const pixel = (x: number) => [...g.getImageData(x, 70, 1, 1).data];
      return { version: h.exportDocument().version, left: pixel(75), right: pixel(220) };
    });
  const original = await result(page);
  await page.locator('[data-ui="editor.floating.layers.mode.layers"]').click();
  const thumbnail = page.locator('[data-ui="editor.mask.thumbnail"]');
  await thumbnail.click({ button: 'right' });
  await page.locator('[data-ui="editor.mask.toggle"]').click();
  const accepted = await result(page);
  expect(accepted.version).toBe(6);
  expect(accepted.left).toEqual(original.left);
  expect(accepted.right).not.toEqual(original.right);
  const stored = () =>
    page.evaluate(async (id) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('sniptale-db');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const read = <T>(store: string, key: IDBValidKey) =>
          new Promise<T | undefined>((resolve, reject) => {
            const request = db.transaction(store, 'readonly').objectStore(store).get(key);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
        const row = await read<{
          revision: number;
          document: { version: number };
          history?: { requiresDocumentVersion?: number };
        }>('image_workspaces', id);
        const preview = await read<{ presentationRevision: number; previewBlob?: Blob }>(
          'aggregate_presentations',
          ['image', id]
        );
        if (!row || !preview?.previewBlob || preview.presentationRevision !== row.revision)
          return null;
        const image = await createImageBitmap(preview.previewBlob);
        try {
          const g = document.createElement('canvas').getContext('2d')!;
          g.canvas.width = image.width;
          g.canvas.height = image.height;
          g.drawImage(image, 0, 0);
          const pixel = (x: number) => [...g.getImageData(x, 70, 1, 1).data];
          return {
            version: row.document.version,
            requires: row.history?.requiresDocumentVersion,
            left: pixel(75),
            right: pixel(220),
          };
        } finally {
          image.close();
        }
      } finally {
        db.close();
      }
    }, assetId);
  await expect
    .poll(stored, { timeout: 12000 })
    .toEqual({ version: 7, requires: 6, left: accepted.left, right: accepted.right });
  const reopened = await context.newPage();
  await preserveMediaLibraryBootstrap(reopened);
  await reopened.goto(editorHarnessUrl(hostOrigin, assetId));
  await waitForEditorReady(reopened);
  await expect.poll(() => result(reopened)).toEqual(accepted);
  await reopened.locator('[data-ui="editor.floating.tool-rail.history.undo"]').click();
  await expect.poll(() => result(reopened)).toEqual(original);
  await reopened.close();
  await page.close();
});
