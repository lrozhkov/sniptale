import { mkdir } from 'node:fs/promises';
import { CONTENT_APP_CONTAINER_ID, CONTENT_ROOT_ID } from '@sniptale/ui/branding';
import { translate } from '../support/catalog-fixture';
import { test, expect, resolveExtensionServiceWorkerUrl } from '../support/extension-fixture';
import {
  captureDesignSystemScreenshot,
  checkLocalPalettes,
  expectFloatingPreviewContained,
  expectThemeSurfaceToggle,
} from './extension-smoke.helpers';
import { verifyPopupStartupLifecycle } from './extension-smoke.popup-startup';

const SETTINGS_AI_NAV_LABEL = translate('settings.navigation.aiConnections', 'ru');
const SETTINGS_AI_PROMPTS_NAV_LABEL = translate('settings.navigation.aiPrompts', 'ru');
const SETTINGS_AI_PROVIDERS_TITLE = translate('settings.aiProviders.providersTitle', 'ru');
const SETTINGS_AI_MODELS_TITLE = translate('settings.aiProviders.modelsTitle', 'ru');
const SETTINGS_AI_SAVED_PROMPTS_LABEL = translate('templates.section.savedLabel', 'ru');
const POPUP_HARNESS_PATH = '/tooling/test/harness/popup.html';
const POPUP_HOME_TAB_LABEL = translate('popup.tabs.home', 'ru');
const POPUP_EXPORT_TAB_LABEL = translate('popup.tabs.export', 'ru');

const builtExtensionPages = [
  {
    name: 'popup',
    path: '/apps/extension/src/popup/index.html',
    selector: '[data-ui="popup.app.root"]',
    viewport: { width: 420, height: 760 },
  },
  {
    name: 'settings',
    path: '/apps/extension/src/settings/index.html',
    selector: '[data-ui="settings.page.root"]',
    viewport: { width: 1440, height: 1100 },
  },
  {
    name: 'gallery',
    path: '/apps/extension/src/gallery/index.html',
    selector: '[data-ui="gallery.page.root"]',
    viewport: { width: 1440, height: 1100 },
  },
  {
    name: 'editor',
    path: '/apps/extension/src/editor/index.html',
    selector: '[data-ui="editor.page.root"]',
    viewport: { width: 1600, height: 1100 },
  },
  {
    name: 'video-editor',
    path: '/apps/extension/src/video-editor/index.html',
    selector: '[data-ui="editor.start"]',
    viewport: { width: 1600, height: 1100 },
  },
  {
    name: 'scenario-editor',
    path: '/apps/extension/src/scenario-editor/index.html',
    selector: 'main.guide-page',
    viewport: { width: 1600, height: 1100 },
  },
] as const;

async function expectBuiltSurfaceLayout(
  page: import('@playwright/test').Page,
  selector: string,
  viewport: { width: number; height: number }
): Promise<void> {
  const root = page.locator(selector).first();
  await expect(root).toBeVisible();
  const bounds = await root.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds?.width ?? 0).toBeGreaterThanOrEqual(Math.min(380, viewport.width * 0.9));
  expect(bounds?.height ?? 0).toBeGreaterThanOrEqual(Math.min(540, viewport.height * 0.9));
  await expect
    .poll(() => page.evaluate(() => document.styleSheets.length))
    .toBeGreaterThanOrEqual(1);
}

test('background service worker boots', async ({ context, extensionId }) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/apps/extension/src/popup/index.html`, {
    waitUntil: 'domcontentloaded',
  });
  const serviceWorkerUrl = await resolveExtensionServiceWorkerUrl(context);
  await expect(serviceWorkerUrl).toContain(extensionId);
  await page.close();
});

for (const extensionPage of builtExtensionPages) {
  test(`built ${extensionPage.name} UI loads with owned layout`, async ({
    context,
    extensionId,
  }, testInfo) => {
    const page = await context.newPage();
    await page.setViewportSize(extensionPage.viewport);
    await page.goto(`chrome-extension://${extensionId}${extensionPage.path}`, {
      waitUntil: 'domcontentloaded',
    });
    await expect(page).toHaveURL(
      (url) =>
        url.protocol === 'chrome-extension:' &&
        url.host === extensionId &&
        url.pathname === extensionPage.path
    );
    if (extensionPage.name === 'scenario-editor') {
      const startPage = page.locator('[data-ui="editor.start"]');
      await startPage.getByRole('button').first().click();
      await expect(startPage).toBeHidden();
    }
    await expectBuiltSurfaceLayout(page, extensionPage.selector, extensionPage.viewport);
    if (extensionPage.name === 'video-editor') {
      await expect(page.locator('[data-ui="editor.start.actions"] button')).toHaveCount(2);
      await expect(page.locator('[data-ui="gallery.videoReview.dialog"]')).toHaveCount(0);
    }
    if (extensionPage.name === 'settings') {
      const layout = page.locator('[data-ui="settings.page.layout"]');
      const layoutBox = await layout.boundingBox();
      expect(layoutBox?.x ?? 0).toBeGreaterThanOrEqual(24);
      expect(await layout.evaluate((element) => getComputedStyle(element).paddingInlineStart)).toBe(
        '32px'
      );
    }
    await mkdir(testInfo.outputDir, { recursive: true });
    await page.screenshot({
      fullPage: false,
      path: testInfo.outputPath(`built-${extensionPage.name}.png`),
    });
    await page.close();
  });
}

test('image editor docks history below the top toolbar at HD and scrolls below it', async ({
  page,
  hostOrigin,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${hostOrigin}/tooling/test/harness/editor.html`, {
    waitUntil: 'domcontentloaded',
  });
  await expect(page.locator('[data-ui="editor.floating.document-bar"]')).toBeVisible();
  await expect(page.locator('[data-ui="editor.page.open-loading"]')).toBeHidden();

  const measure = () =>
    page.evaluate(() => {
      const bounds = (name: string) => {
        const element = document.querySelector(`[data-ui="${name}"]`);
        if (!element) throw new Error(`Missing editor toolbar group: ${name}`);
        const rect = element.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      };
      return {
        documentBar: bounds('editor.floating.document-bar'),
        rail: bounds('editor.floating.tool-rail'),
        history: bounds('editor.floating.tool-rail.history'),
        view: bounds('editor.floating.view-controls'),
        documentWidth: document.documentElement.scrollWidth,
        viewportWidth: document.documentElement.clientWidth,
      };
    });

  const hd = await measure();
  expect(hd.documentBar.right).toBeLessThan(hd.rail.left);
  expect(hd.rail.right).toBeLessThan(hd.view.left);
  expect(hd.view.right).toBeLessThanOrEqual(1280);
  expect(Math.max(hd.documentBar.top, hd.rail.top, hd.view.top)).toBeLessThan(16);
  expect(hd.history.left).toBe(12);
  expect(hd.history.right).toBeLessThan(hd.rail.left);
  expect(hd.history.bottom).toBe(708);
  expect(hd.documentWidth).toBe(1280);

  await page.locator('[data-ui="editor.floating.tool-rail.history.reset"]').click();
  const historyChoices = page.locator(
    '[data-ui="editor.floating.tool-rail.history.reset-choices"]'
  );
  await expect(historyChoices).toBeVisible();
  const choicesBounds = await historyChoices.boundingBox();
  expect(choicesBounds).not.toBeNull();
  expect(choicesBounds!.y + choicesBounds!.height).toBeLessThan(hd.history.top);
  await page.keyboard.press('Escape');

  await page.setViewportSize({ width: 1600, height: 720 });
  const wide = await measure();
  expect(wide.rail.right).toBeLessThan(wide.history.left);
  expect(wide.history.top).toBeLessThan(16);

  await page.setViewportSize({ width: 700, height: 720 });
  const narrow = await measure();
  expect(narrow.documentWidth).toBe(1280);
  expect(narrow.viewportWidth).toBe(700);
  for (const group of ['documentBar', 'rail', 'history', 'view'] as const) {
    expect(narrow[group]).toEqual(hd[group]);
  }
  await expect(page.locator('[data-ui="editor.floating.document-bar.save-button"]')).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.scrollLeft = 580;
  });
  expect(await page.evaluate(() => document.documentElement.scrollLeft)).toBe(580);

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => {
    document.documentElement.scrollLeft = 0;
  });
  await page.locator('[data-ui="content.toolbar.future-frame-style"]').click();
  await expect(page.locator('[data-ui="content.toolbar.future-frame-callout"]')).toBeVisible();
  const expanded = await measure();
  expect((expanded.rail.left + expanded.rail.right) / 2).toBeCloseTo(640, 0);
  expect(expanded.documentBar.right).toBeLessThan(expanded.rail.left);
  expect(expanded.rail.right).toBeLessThan(expanded.view.left);
  expect(expanded.documentWidth).toBe(1280);
});

test('content runtime is not injected before explicit site access', async ({
  page,
  hostOrigin,
}) => {
  await page.goto(`${hostOrigin}/fixtures/host-page.html`);
  await expect(page.getByTestId('host-page-title')).toBeVisible();
  await expect(page.locator(`#${CONTENT_ROOT_ID}`)).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(
        ({ appContainerId, contentRootId }) => {
          const root = document.getElementById(contentRootId);
          return Boolean(root?.shadowRoot?.getElementById(appContainerId));
        },
        { appContainerId: CONTENT_APP_CONTAINER_ID, contentRootId: CONTENT_ROOT_ID }
      )
    )
    .toBe(false);
});

const extensionPages = [
  {
    name: 'settings',
    path: '/tooling/test/harness/settings.html',
    selector: '[data-ui="settings.page.root"]',
    viewport: { width: 1440, height: 1100 },
  },
  {
    name: 'gallery',
    path: '/tooling/test/harness/gallery.html',
    selector: '[data-ui="gallery.page.root"]',
    viewport: { width: 1440, height: 1100 },
  },
  {
    name: 'editor',
    path: '/tooling/test/harness/editor.html',
    selector: '[data-ui="editor.page.root"]',
    viewport: { width: 1600, height: 1100 },
  },
] as const;

test('popup page renders an active or loading popup surface', async ({ page, hostOrigin }) => {
  await page.setViewportSize({ width: 420, height: 760 });
  await page.goto(`${hostOrigin}${POPUP_HARNESS_PATH}`, { waitUntil: 'domcontentloaded' });

  const popupSurface = page
    .locator('[data-ui="popup.app.root"], [data-ui="popup.app.loading"]')
    .first();
  await expect(popupSurface).toBeVisible();
});

test('popup video tab renders a non-default setup state and captures screenshot', async ({
  page,
  extensionId,
}, testInfo) => {
  await page.setViewportSize({ width: 420, height: 860 });
  await page.goto(`chrome-extension://${extensionId}/apps/extension/src/popup/index.html`);
  await page.locator('[data-ui="popup.app.tabs"] button[data-page="video"]').click();
  await expect(page.locator('[data-ui="popup.video-setup.start-recording-button"]')).toBeVisible();
  await expect(page.locator('[data-ui="popup.video-setup.video-editor-button"]')).toHaveCount(0);

  await mkdir(testInfo.outputDir, { recursive: true });
  await page.screenshot({
    path: testInfo.outputPath('popup-video-setup.png'),
    fullPage: false,
  });
});

test('popup home and export tabs render and capture screenshots', async ({
  page,
  hostOrigin,
}, testInfo) => {
  await page.setViewportSize({ width: 420, height: 860 });
  await page.goto(`${hostOrigin}${POPUP_HARNESS_PATH}`, { waitUntil: 'domcontentloaded' });
  await page.locator('[data-ui="popup.app.root"]').waitFor({ state: 'visible' });

  const homeTab = page.getByRole('button', { name: POPUP_HOME_TAB_LABEL, exact: true });
  await homeTab.click();
  await expect(homeTab).toHaveAttribute('data-active', 'true');
  await expect(page.locator('[data-ui="popup.app.content"]')).not.toBeEmpty();

  await mkdir(testInfo.outputDir, { recursive: true });
  await page.screenshot({
    path: testInfo.outputPath('popup-home.png'),
    fullPage: true,
  });

  await page.getByRole('button', { name: POPUP_EXPORT_TAB_LABEL, exact: true }).click();
  await expect(page.locator('[data-ui="popup.export.export-button"]')).toBeVisible();

  await page.screenshot({
    path: testInfo.outputPath('popup-export.png'),
    fullPage: true,
  });
});

test('built popup restores the correct first tab and never empties content on cold route changes', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  const popupUrl = `chrome-extension://${extensionId}/apps/extension/src/popup/index.html`;
  await page.goto(popupUrl, { waitUntil: 'domcontentloaded' });
  await page.locator('[data-ui="popup.app.root"]').waitFor({ state: 'visible' });
  await page.evaluate(async () => {
    await chrome.storage.local.set({
      sniptale_popup_startup: { selection: 'remember-last', lastPage: 'video' },
    });
  });

  await page.addInitScript(() => {
    const probe = { activeTabIndexes: [] as number[] };
    Object.assign(window, { __sniptalePopupRouteProbe: probe });
    const sample = () => {
      const buttons = Array.from(
        document.querySelectorAll<HTMLButtonElement>('button[data-active]')
      );
      const activeIndex = buttons.findIndex((button) => button.dataset['active'] === 'true');
      if (activeIndex >= 0 && probe.activeTabIndexes.at(-1) !== activeIndex) {
        probe.activeTabIndexes.push(activeIndex);
      }
    };
    new MutationObserver(sample).observe(document, {
      attributes: true,
      childList: true,
      subtree: true,
      attributeFilter: ['data-active'],
    });
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('[data-ui="popup.video-setup.start-recording-button"]')).toBeVisible();

  const firstActiveTabIndexes = await page.evaluate(
    () =>
      (
        window as typeof window & {
          __sniptalePopupRouteProbe: { activeTabIndexes: number[] };
        }
      ).__sniptalePopupRouteProbe.activeTabIndexes
  );
  expect(firstActiveTabIndexes).toEqual([1]);

  await page.evaluate(() => {
    const content = document.querySelector('[data-ui="popup.app.content"]');
    if (!content) throw new Error('Popup content container is unavailable');
    const probe = { empty: false };
    Object.assign(window, { __sniptalePopupContentProbe: probe });
    const sample = () => {
      if (content.childElementCount === 0) probe.empty = true;
    };
    new MutationObserver(sample).observe(content, { childList: true, subtree: false });
    sample();
  });

  const topTabs = page.locator('[data-ui="popup.app.tabs"]');
  await topTabs.locator('button[data-page="screenshots"]').click();
  await expect(topTabs.locator('button[data-page="screenshots"]')).toHaveAttribute(
    'data-active',
    'true'
  );
  await topTabs.locator('button[data-page="video"]').click();
  await expect(page.locator('[data-ui="popup.video-setup.start-recording-button"]')).toBeVisible();
  await topTabs.locator('button[data-page="export"]').click();
  await expect(page.locator('[data-ui="popup.export.export-button"]')).toBeVisible();

  const observedEmptyContent = await page.evaluate(
    () =>
      (
        window as typeof window & {
          __sniptalePopupContentProbe: { empty: boolean };
        }
      ).__sniptalePopupContentProbe.empty
  );
  expect(observedEmptyContent).toBe(false);
  await page.close();
});

test('built popup paints the saved-theme canvas without a startup loader', async ({
  context,
  extensionId,
}, testInfo) => {
  await verifyPopupStartupLifecycle(context, extensionId, testInfo);
});
for (const extensionPage of extensionPages) {
  test(`${extensionPage.name} page renders and captures screenshot`, async ({
    page,
    hostOrigin,
  }, testInfo) => {
    await page.setViewportSize(extensionPage.viewport);
    await page.goto(`${hostOrigin}${extensionPage.path}`, { waitUntil: 'domcontentloaded' });
    await page.locator(extensionPage.selector).first().waitFor({ state: 'visible' });

    await mkdir(testInfo.outputDir, { recursive: true });
    await page.screenshot({
      fullPage: true,
      path: testInfo.outputPath(`${extensionPage.name}.png`),
    });

    await expect(page.locator(extensionPage.selector).first()).toBeVisible();
  });
}

test('settings AI sections render provider, model, and prompt template surfaces', async ({
  page,
  hostOrigin,
}) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(`${hostOrigin}/tooling/test/harness/settings.html`, {
    waitUntil: 'domcontentloaded',
  });
  await page.locator('[data-ui="settings.page.root"]').waitFor({ state: 'visible' });

  await page.getByRole('button', { name: SETTINGS_AI_NAV_LABEL, exact: true }).click();

  const settingsContent = page.locator('[data-ui="settings.page.content"]');
  await expect(settingsContent.getByText(SETTINGS_AI_NAV_LABEL, { exact: true })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: SETTINGS_AI_PROVIDERS_TITLE, exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: SETTINGS_AI_MODELS_TITLE, exact: true })
  ).toBeVisible();

  await page.getByRole('button', { name: SETTINGS_AI_PROMPTS_NAV_LABEL, exact: true }).click();
  await expect(
    settingsContent.getByText(SETTINGS_AI_PROMPTS_NAV_LABEL, { exact: true })
  ).toBeVisible();
  await expect(
    settingsContent.getByRole('region', { name: SETTINGS_AI_SAVED_PROMPTS_LABEL, exact: true })
  ).toBeVisible();
});

test('settings subpage navigation seals the header edge while content scrolls', async ({
  page,
  hostOrigin,
}) => {
  await page.setViewportSize({ width: 1100, height: 650 });
  await page.goto(`${hostOrigin}/tooling/test/harness/settings.html`, {
    waitUntil: 'domcontentloaded',
  });
  await page.getByRole('button', { name: 'Файлы и хранилище', exact: true }).click();
  const nav = page.locator('[data-ui="settings.subpage-tabs"]');
  await expect(nav).toBeVisible();
  await page.waitForTimeout(300);
  const geometry = () =>
    page.evaluate(() => {
      const header = document.querySelector('[data-ui="settings.page.header"]');
      const scroll = document.querySelector('[data-ui="settings.page.content-scroll"]');
      const tabs = document.querySelector('[data-ui="settings.subpage-tabs"]');
      const firstButton = tabs?.querySelector('button');
      if (!header || !scroll || !tabs || !firstButton) throw new Error('Settings tabs missing');
      return {
        backgroundColor: getComputedStyle(tabs).backgroundColor,
        backgroundImage: getComputedStyle(tabs).backgroundImage,
        buttonTop: firstButton.getBoundingClientRect().top,
        headerBottom: header.getBoundingClientRect().bottom,
        navLeft: tabs.getBoundingClientRect().left,
        navRight: tabs.getBoundingClientRect().right,
        navTop: tabs.getBoundingClientRect().top,
        coversHeaderBand:
          document.elementFromPoint(
            tabs.getBoundingClientRect().left + 100,
            header.getBoundingClientRect().bottom + 8
          ) === tabs,
        scrollLeft: scroll.getBoundingClientRect().left,
        scrollRight: scroll.getBoundingClientRect().right,
        scrollbarGutter: scroll.offsetWidth - scroll.clientWidth,
      };
    });
  const initial = await geometry();
  await page.locator('[data-ui="settings.page.content-scroll"]').evaluate((element) => {
    element.scrollTop = 400;
  });
  const scrolled = await geometry();
  expect(scrolled.navTop).toBeCloseTo(initial.headerBottom, 0);
  expect(scrolled.backgroundColor).toMatch(/^rgb\(/u);
  expect(scrolled.backgroundImage).toContain('linear-gradient');
  expect(scrolled.coversHeaderBand).toBe(true);
  expect(scrolled.navLeft).toBeLessThanOrEqual(scrolled.scrollLeft + 1);
  expect(scrolled.navRight).toBeGreaterThanOrEqual(
    scrolled.scrollRight - scrolled.scrollbarGutter - 1
  );
  expect(scrolled.buttonTop).toBeCloseTo(initial.buttonTop, 0);
});

test('settings wrapped subpage tabs keep keyboard focus below the sticky surface', async ({
  page,
  hostOrigin,
}) => {
  await page.setViewportSize({ width: 420, height: 600 });
  await page.goto(`${hostOrigin}/tooling/test/harness/settings.html?section=annotations`, {
    waitUntil: 'domcontentloaded',
  });
  const nav = page.locator('[data-ui="settings.subpage-tabs"]').first();
  await expect(nav).toBeVisible();
  await page.waitForTimeout(300);
  await nav.locator('button').last().focus();
  for (let index = 0; index < 4; index += 1) await page.keyboard.press('Tab');
  const focusTop = await page.evaluate(() => document.activeElement?.getBoundingClientRect().top);
  const navBottom = (await nav.boundingBox())?.y ?? 0;
  const navHeight = (await nav.boundingBox())?.height ?? 0;
  expect(focusTop).toBeGreaterThanOrEqual(navBottom + navHeight - 1);
});

test('design-system page keeps theme ownership local and contains floating previews', async ({
  context,
  extensionId,
}, testInfo) => {
  const page = await context.newPage();
  await page.setViewportSize({ width: 1600, height: 1400 });
  await page.goto(`chrome-extension://${extensionId}/apps/extension/src/design-system/index.html`, {
    waitUntil: 'domcontentloaded',
  });
  await page.locator('[data-ui="design-system.page.root"]').waitFor({ state: 'visible' });
  await expectThemeSurfaceToggle(page);

  await page.locator('input[type="search"]').fill('product.ui.toast');
  const toastCard = page.locator('article', { hasText: 'product.ui.toast' });
  const countdownContainer = toastCard.locator('.sniptale-countdown-toast-container');
  const previewFrame = countdownContainer.locator(
    'xpath=ancestor::*[@data-ui="design-system.preview-frame"]'
  );

  await expect(toastCard).toBeVisible();
  await expect(previewFrame).toBeVisible();
  await expect(countdownContainer).toBeVisible();
  await expectFloatingPreviewContained(countdownContainer);
  await captureDesignSystemScreenshot(page, testInfo);
});

test('design-system preview applies all eight palettes without saving', async ({
  page,
  extensionId,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 560 });
  const url =
    'chrome-extension://' + extensionId + '/apps/extension/src/design-system/index.html#tokens';
  await page.goto(url);
  await page.locator('[data-ui="design-system.page.root"]').waitFor();
  await page.evaluate(async () => chrome.storage.local.set({ 'sniptale-locale-preference': 'ru' }));
  await page.reload();
  const readGlobal = () =>
    page.evaluate(async () => {
      const names = ['sniptale-theme-preference', 'sniptale-interface-palettes'];
      return {
        stored: await chrome.storage.local.get(names),
        paint: names.map((name) => localStorage.getItem(name)),
        roots: [document.documentElement, document.body].map((node) => [
          node.dataset['theme'],
          node.style.cssText,
        ]),
      };
    });
  const surface = page.locator('[data-ui="design-system.theme-surface"]');
  await expect(surface.locator('[data-ui="design-system.palette-preview"]')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const before = await readGlobal();
  await checkLocalPalettes(page, info);
  expect(await readGlobal()).toEqual(before);
});
