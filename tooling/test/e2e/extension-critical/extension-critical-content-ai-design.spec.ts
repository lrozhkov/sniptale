import { writeFile } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import {
  expect,
  test,
  type BrowserContext,
  type Locator,
  type Page,
  type TestInfo,
} from '@playwright/test';
import { translate } from '../support/catalog-fixture';
import type { AppLocale, TranslationKey } from '../../../../apps/extension/src/platform/i18n';
import { launchExtensionBrowser, closeExtensionBrowser } from '../support/extension-browser-launch';
import { startHostServer } from '../support/host-server';
import { openRealPopup, sendRuntimeMessage } from '../support/recording-action';

type Composition = { locale: AppLocale; theme: 'light' | 'dark' };
const sizes = [
  { width: 1280, height: 560 },
  { width: 1920, height: 900 },
];
const templateName = 'Synthetic reference template';
const templateText = 'Summarize only the selected synthetic reference data.';
const providerName = 'Synthetic loopback provider';
const modelName = 'Synthetic local text model — long reference name';
const promptText =
  'Review the synthetic inventory. Preserve valid selected data and the editable draft.';
const ui = (page: Page, id: string) => page.locator(`[data-ui="${id}"]`);
const tr = (c: Composition, key: TranslationKey) => translate(key, c.locale);
const drawerRoot = (page: Page) => ui(page, 'content.ai-drawer');
const named = (page: Page | Locator, c: Composition, key: TranslationKey) =>
  page.getByRole('button', { name: tr(c, key), exact: true });

test.use({ actionTimeout: 10_000 });
test.setTimeout(150_000);

async function capture(page: Page, info: TestInfo, name: string) {
  await expect(page.locator('.sniptale-toast')).toHaveCount(0);
  await drawerRoot(page).evaluate(async (drawer) => {
    await drawer.ownerDocument.fonts.ready;
    const animations = drawer.getAnimations({ subtree: true });
    await Promise.allSettled(
      animations
        .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime))
        .map((animation) => animation.finished)
    );
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    );
  });
  await page.screenshot({
    path: info.outputPath(`${name}.png`),
    fullPage: false,
    animations: 'disabled',
  });
}

async function configure(context: BrowserContext, extensionId: string, c: Composition) {
  const settings = await context.newPage();
  await settings.setViewportSize(sizes[0]!);
  try {
    await settings.goto(
      `chrome-extension://${extensionId}/apps/extension/src/settings/index.html` +
        '?section=interface-browser&view=interface'
    );
    const language = settings.locator('#settings-interface-language');
    await expect(language).toBeEnabled();
    await expect
      .poll(() =>
        settings.evaluate(
          async () =>
            typeof (await chrome.storage.local.get('sniptale-locale-preference'))[
              'sniptale-locale-preference'
            ]
        )
      )
      .toBe('string');
    await language.click();
    await settings
      .getByRole('option', {
        name: c.locale === 'en' ? 'English' : /^(Russian|Русский)$/u,
        exact: true,
      })
      .click();
    await expect
      .poll(() =>
        settings.evaluate(
          async () =>
            (await chrome.storage.local.get('sniptale-locale-preference'))[
              'sniptale-locale-preference'
            ]
        )
      )
      .toBe(c.locale);
    await settings.evaluate(async (theme) => {
      await chrome.storage.local.set({ 'sniptale-theme-preference': theme });
      localStorage.setItem('sniptale-theme-preference', theme);
    }, c.theme);
    await settings.goto(
      `chrome-extension://${extensionId}/apps/extension/src/settings/index.html?section=ai-prompts`
    );
    await named(settings, c, 'templates.section.addButton').click();
    await settings.locator('#template-name').fill(templateName);
    await settings.locator('#template-content').fill(templateText);
    await expect(settings.locator('#template-name')).toHaveValue(templateName);
    await expect(settings.locator('#template-content')).toHaveValue(templateText);
    await named(settings.getByRole('dialog'), c, 'common.actions.save').click();
    await expect(settings.getByRole('dialog')).toHaveCount(0);
    await expect(settings.getByText(templateName, { exact: true })).toBeVisible();
  } finally {
    await settings.close();
  }
}

async function admit(context: BrowserContext, extensionId: string, origin: string) {
  await context.route(`${origin}/`, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html>
    <html><head><title>Synthetic content AI reference</title></head><body>
    <main style="max-width:850px;margin:32px;font:18px/28px Georgia,serif;color:#24364b">
    <h1>Reference inventory</h1><p id="synthetic-paragraph">Selected reference paragraph contains apples and pears.</p>
    <table border="1" cellpadding="10"><thead><tr><th>Item</th><th>Quantity</th><th>Status</th></tr></thead>
    <tbody><tr><td>Apples</td><td>12</td><td>Available</td></tr><tr><td>Pears</td><td>8</td><td>Available</td></tr></tbody></table>
    </main></body></html>`,
    })
  );
  const page = await context.newPage();
  await page.setViewportSize(sizes[0]!);
  await page.goto(origin);
  const popup = await openRealPopup(context, extensionId);
  await popup.evaluate((host) => {
    const grant = document.createElement('button');
    grant.textContent = 'Grant synthetic AI origin';
    grant.onclick = async () => {
      grant.dataset['granted'] = String(
        await chrome.permissions.request({ origins: [`${host}/*`] })
      );
    };
    document.body.append(grant);
  }, origin);
  const grant = popup.getByRole('button', { name: 'Grant synthetic AI origin', exact: true });
  await grant.click();
  await expect(grant).toHaveAttribute('data-granted', 'true');
  const tabId = await popup.evaluate(async (url) => {
    const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === url);
    if (tab?.id === undefined) throw new Error('Synthetic AI source tab missing');
    return tab.id;
  }, page.url());
  await page.reload();
  expect(
    await sendRuntimeMessage(popup, {
      type: 'PAGE_ACCESS',
      operation: 'register-granted-site',
      tabId,
    })
  ).toMatchObject({ success: true, result: 'registered' });
  expect(
    await popup.evaluate(
      (id) =>
        chrome.tabs.sendMessage(id, {
          type: 'ENABLE_SCREENSHOT_MODE',
          workingMode: 'highlighter',
        }),
      tabId
    )
  ).toMatchObject({ success: true });
  await page.bringToFront();
  return { page, popup, tabId };
}

async function expectNoToolbarOverlap(page: Page, drawer: Locator) {
  const toolbar = ui(page, 'content.toolbar.root');
  const [drawerBox, toolbarBox] = await Promise.all([drawer.boundingBox(), toolbar.boundingBox()]);
  if (!drawerBox || !toolbarBox) throw new Error('Drawer or toolbar bounds missing');
  const horizontalOverlap =
    Math.min(drawerBox.x + drawerBox.width, toolbarBox.x + toolbarBox.width) -
    Math.max(drawerBox.x, toolbarBox.x);
  const verticalOverlap =
    Math.min(drawerBox.y + drawerBox.height, toolbarBox.y + toolbarBox.height) -
    Math.max(drawerBox.y, toolbarBox.y);
  expect(horizontalOverlap > 1 && verticalOverlap > 1).toBe(false);
}

async function expectDrawerClosedAndQuickEditRestored(page: Page) {
  await expect(drawerRoot(page)).toHaveCount(0);
  await expect(ui(page, 'content.toolbar.page-editing-mode.ai')).toHaveAttribute(
    'aria-pressed',
    'false'
  );
  await expect(ui(page, 'content.toolbar.page-editing-mode.block-selection')).toHaveAttribute(
    'aria-pressed',
    'true'
  );
}

async function enter(page: Page) {
  await ui(page, 'content.toolbar.mode-selector-button').click();
  await ui(page, 'content.toolbar.mode-option.quick-edit').click();
  await ui(page, 'content.toolbar.page-editing-mode.ai').click();
  await expect(drawerRoot(page)).toBeVisible();
  await expect(drawerRoot(page)).toHaveAttribute('aria-modal', 'false');
  await expect(ui(page, 'content.toolbar.page-editing-mode.ai')).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(drawerRoot(page).locator('.sniptale-ai-spoiler-toggle')).toHaveAttribute(
    'aria-expanded',
    'true'
  );
  await expectNoToolbarOverlap(page, drawerRoot(page));
}

type SyntheticEditablePayload = {
  i: string;
  f: Array<{ id: string; n: string; c: string; new: string }>;
  t: Array<{
    ttl: string;
    r: Array<{ id: string; d: Record<string, string>; new: Record<string, string> }>;
  }>;
};

function parseAllowlistedPayloadFromRequest(rawBody: string): SyntheticEditablePayload | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || !('messages' in parsed)) return null;
  const messages = (parsed as { messages?: unknown }).messages;
  if (!Array.isArray(messages)) return null;
  for (const entry of messages) {
    if (
      typeof entry !== 'object' ||
      entry === null ||
      !('role' in entry) ||
      entry.role !== 'user' ||
      !('content' in entry) ||
      typeof entry.content !== 'string'
    ) {
      continue;
    }
    const separatorIndex = entry.content.indexOf('\n\n### Instruction:\n');
    const jsonPart = separatorIndex >= 0 ? entry.content.slice(0, separatorIndex) : entry.content;
    try {
      const payload: unknown = JSON.parse(jsonPart);
      if (
        typeof payload === 'object' &&
        payload !== null &&
        'f' in payload &&
        Array.isArray(payload.f) &&
        't' in payload &&
        Array.isArray(payload.t)
      ) {
        return payload as SyntheticEditablePayload;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function buildSyntheticReviewResponse(payload: SyntheticEditablePayload): string {
  const fields = payload.f.map((field) => ({
    ...field,
    new: field.c.includes('Selected reference paragraph') ? 'Reviewed synthetic paragraph.' : '',
  }));
  const tables = payload.t.map((table) => ({
    ...table,
    r: table.r.map((row) => {
      const next: Record<string, string> = { ...row.new };
      if (row.d['Item'] === 'Apples' && Object.hasOwn(next, 'Quantity')) {
        next['Quantity'] = '15';
      }
      return { ...row, new: next };
    }),
  }));
  return JSON.stringify({ i: payload.i ?? '', f: fields, t: tables });
}

async function localProvider() {
  let received = 0;
  let validPayloads = 0;
  let mode: 'hold' | 'error' | 'review' = 'hold';
  const pending = new Set<ServerResponse>();
  const failureBody = JSON.stringify({ error: { message: 'Synthetic local provider failure' } });
  const fail = (response: ServerResponse) => {
    if (response.destroyed) return;
    response.writeHead(500, { 'content-type': 'application/json' });
    response.end(failureBody);
  };
  const respondReview = (response: ServerResponse, content: string) => {
    if (response.destroyed) return;
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(
      JSON.stringify({
        choices: [{ finish_reason: 'stop', message: { content } }],
      })
    );
  };
  const server = createServer((request, response) => {
    if (request.url !== '/v1/chat/completions' || request.method !== 'POST') {
      response.writeHead(404).end();
      return;
    }
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: unknown) => {
      if (typeof chunk !== 'string' || body.length > 128_000) {
        request.destroy();
        return;
      }
      body += chunk;
    });
    request.once('end', () => {
      received++;
      const payload = parseAllowlistedPayloadFromRequest(body);
      // Keep only counters and synthetic review output. Do not retain request bodies, headers, or credentials.
      body = '';
      if (payload) validPayloads++;
      if (mode === 'error') fail(response);
      else if (mode === 'review' && payload)
        respondReview(response, buildSyntheticReviewResponse(payload));
      else pending.add(response);
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Loopback provider address missing');
  return {
    origin: `http://127.0.0.1:${address.port}`,
    received: () => received,
    validPayloads: () => validPayloads,
    hold: () => {
      mode = 'hold';
    },
    error: () => {
      mode = 'error';
    },
    review: () => {
      mode = 'review';
    },
    release: async () => {
      await Promise.all(
        [...pending].map(
          (response) =>
            new Promise<void>((resolve) => {
              pending.delete(response);
              if (response.destroyed) return resolve();
              response.once('close', resolve);
              response.once('finish', resolve);
              fail(response);
            })
        )
      );
    },
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      );
    },
  };
}

async function interfaceFont(target: Locator) {
  const role = await target.evaluate(async (node) => {
    await node.ownerDocument.fonts.ready;
    const probe = node.ownerDocument.createElement('span');
    probe.style.fontFamily = 'var(--sniptale-font-interface)';
    node.append(probe);
    const family = getComputedStyle(probe).fontFamily;
    probe.remove();
    return family;
  });
  await expect(target).toHaveCSS('font-family', role);
  expect(
    await target.evaluate((node, family) => {
      const alias = family.split(',')[0]!.replaceAll(/["']/gu, '').trim();
      return Array.from(node.ownerDocument.fonts).some(
        (face) => face.family.replaceAll(/["']/gu, '') === alias && face.status === 'loaded'
      );
    }, role)
  ).toBe(true);
}

async function inViewport(page: Page, target: Locator) {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (!box) throw new Error('Visible modal control has no bounds');
  const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  expect(box.x).toBeGreaterThanOrEqual(-1);
  expect(box.y).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width).toBeLessThanOrEqual(size.width + 1);
  expect(box.y + box.height).toBeLessThanOrEqual(size.height + 1);
}

async function command(target: Locator) {
  await expect(target).toHaveCSS('height', '32px');
  await expect(target).toHaveCSS('border-radius', '4px');
  await expect(target).toHaveCSS('font-size', '13px');
  await expect(target).toHaveCSS('line-height', '18px');
  await expect(target).toHaveCSS('font-weight', '400');
}

async function geometry(page: Page, c: Composition) {
  const drawer = drawerRoot(page);
  await expect(drawer).toHaveAttribute('role', 'dialog');
  await expect(drawer).toHaveAttribute('aria-modal', 'false');
  const heading = drawer.getByText(tr(c, 'aiModal.title'), { exact: true });
  await expect(heading).toHaveCSS('font-size', '13px');
  await expect(heading).toHaveCSS('line-height', '18px');
  await expect(heading).toHaveCSS('font-weight', '500');
  await expect(drawer).toHaveCSS('border-radius', '6px');
  await interfaceFont(drawer);
  const alpha = await drawer.evaluate((node) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d')!;
    context.fillStyle = getComputedStyle(node).backgroundColor;
    context.fillRect(0, 0, 1, 1);
    return context.getImageData(0, 0, 1, 1).data[3];
  });
  expect.soft(alpha, 'Content AI drawer hides underlying page text').toBe(255);
  await expectNoToolbarOverlap(page, drawer);
  const [headerBox, dataBox, composerBox, footerBox] = await Promise.all([
    ui(page, 'content.ai-drawer.header').boundingBox(),
    ui(page, 'content.ai-drawer.data-region').boundingBox(),
    ui(page, 'content.ai-drawer.composer-region').boundingBox(),
    ui(page, 'content.ai-drawer.footer').boundingBox(),
  ]);
  if (!headerBox || !dataBox || !composerBox || !footerBox) {
    throw new Error('AI drawer layout regions missing bounds');
  }
  expect(headerBox.y).toBeLessThan(dataBox.y);
  expect(dataBox.y).toBeLessThan(composerBox.y);
  expect(composerBox.y).toBeLessThan(footerBox.y);

  const prompt = page.locator('#ai-prompt');
  const composerBoxEl = drawer.locator('.sniptale-ai-drawer-composer-box');
  const initialPrompt = await prompt.inputValue();
  await prompt.click();
  await prompt.fill(Array.from({ length: 24 }, (_, index) => `Prompt line ${index}`).join('\n'));
  expect(await prompt.evaluate((node) => getComputedStyle(node, '::-webkit-scrollbar').width)).toBe(
    '6px'
  );
  expect(
    await prompt.evaluate(
      (node) => getComputedStyle(node, '::-webkit-scrollbar-thumb').borderTopColor
    )
  ).toBe('rgba(0, 0, 0, 0)');
  await prompt.hover();
  await prompt.evaluate((node) => {
    node.scrollTop = 0;
  });
  await page.mouse.wheel(0, 100);
  await expect.poll(() => prompt.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  await prompt.fill(initialPrompt);
  const promptFrame = await composerBoxEl.evaluate((node) => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--sniptale-color-border-strong)';
    node.parentElement!.append(probe);
    const neutral = getComputedStyle(probe).color;
    probe.remove();
    return { neutral };
  });
  await expect.soft(composerBoxEl).toHaveCSS('border-color', promptFrame.neutral);
  await expect(drawer.locator('.sniptale-ai-modal-context-info')).toHaveCSS('font-size', '12px');
  await expect(drawer.locator('.sniptale-ai-modal-context-info')).toHaveCSS('line-height', '16px');
  await inViewport(page, drawer);
  expect(await drawer.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  expect(
    await drawer
      .locator('.sniptale-ai-drawer-inner')
      .evaluate((node) => node.scrollWidth <= node.clientWidth)
  ).toBe(true);
  expect(
    await ui(page, 'content.ai-drawer.data-region').evaluate(
      (node) => node.scrollWidth <= node.clientWidth
    )
  ).toBe(true);
  const promptAccessories = [
    ui(page, 'ai-modal.template-picker'),
    ui(page, 'content.ai-modal.prompt-voice-input'),
    drawer.locator('.sniptale-ai-modal-prompt-submit-hint'),
  ];
  const centers = await Promise.all(
    promptAccessories.map(async (target) => {
      const bounds = await target.boundingBox();
      if (!bounds) throw new Error('Prompt accessory has no bounds');
      return bounds.y + bounds.height / 2;
    })
  );
  expect.soft(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(1);
  for (const key of [
    'aiModal.openModelSettings',
    'aiModal.openPromptTemplatesSettings',
    'aiModal.cancelButton',
  ] as const) {
    await command(named(drawer, c, key));
    await inViewport(page, named(drawer, c, key));
  }
}

async function templates(page: Page, c: Composition, info: TestInfo) {
  const template = ui(page, 'ai-modal.template-picker').getByRole('button', {
    name: tr(c, 'aiModal.templatesLabel'),
    exact: true,
  });
  await template.click();
  const options = page.getByRole('option');
  const menu = page.locator('.sniptale-ai-modal-template-menu');
  await expect(menu).toBeVisible();
  await interfaceFont(menu);
  await inViewport(page, menu);
  await expect(menu.locator('.sniptale-select-value-label-menu').first()).toHaveCSS(
    'font-size',
    '13px'
  );
  await expect(menu.locator('.sniptale-select-option-description').first()).toHaveCSS(
    'font-size',
    '12px'
  );
  await expect(menu.locator('.sniptale-select-option-description').first()).toHaveCSS(
    'line-height',
    '16px'
  );
  const material = await menu.evaluate((node) => {
    const css = getComputedStyle(node);
    const description = node.querySelector('.sniptale-select-option-description');
    if (!description) throw new Error('Template description is unavailable');
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d')!;
    const color = (value: string) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = value;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data];
    };
    const luminance = (channels: number[]) =>
      channels
        .slice(0, 3)
        .map((channel) => {
          const value = channel / 255;
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        })
        .reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i]!, 0);
    const foreground = luminance(color(getComputedStyle(description).color));
    const panel = color(css.getPropertyValue('--sniptale-color-surface-panel'));
    const base = color(css.getPropertyValue('--sniptale-color-surface-canvas'));
    const backdrop = luminance(
      panel
        .slice(0, 3)
        .map((value, i) => (value * panel[3]!) / 255 + base[i]! * (1 - panel[3]! / 255))
    );
    return {
      backingAlpha: color(css.backgroundColor)[3],
      contrast: (Math.max(foreground, backdrop) + 0.05) / (Math.min(foreground, backdrop) + 0.05),
    };
  });
  expect.soft(material.backingAlpha, 'Menu backing must hide text underneath').toBe(255);
  expect
    .soft(material.contrast, 'Template descriptions must remain readable')
    .toBeGreaterThanOrEqual(4.5);
  await capture(page, info, 'template-menu');
  await page.keyboard.press('Escape');
  await expect(options).toHaveCount(0);
  await expect(drawerRoot(page)).toBeVisible();
  await expect(template).toBeFocused();
  await page.keyboard.press('Escape');
  await expectDrawerClosedAndQuickEditRestored(page);
  await enter(page);
  await template.click();
  await page.getByRole('option', { name: new RegExp(templateName) }).click();
  await expect(page.locator('#ai-prompt')).toHaveValue(templateText);
  await page.locator('#ai-prompt').fill(promptText);
  await expect(named(drawerRoot(page), c, 'aiModal.submitShortcutTitle')).toBeDisabled();
}

async function settingsFromModal(
  page: Page,
  context: BrowserContext,
  c: Composition,
  key: TranslationKey
) {
  await named(drawerRoot(page), c, key).click();
  const section = key === 'aiModal.openModelSettings' ? 'ai-connections' : 'ai-prompts';
  let opened: Page | undefined;
  await expect
    .poll(() => {
      opened = context.pages().find((candidate) => candidate.url().includes(`section=${section}`));
      return Boolean(opened);
    })
    .toBe(true);
  if (!opened) throw new Error('Settings navigation did not reveal its destination');
  return opened;
}

async function configureProvider(settings: Page, c: Composition, providerOrigin: string) {
  await expect(settings).toHaveURL(/section=ai-connections/u);
  await settings.evaluate((origin) => {
    const button = document.createElement('button');
    button.textContent = 'Grant synthetic loopback provider';
    button.style.cssText = 'position:fixed;right:8px;top:8px;z-index:2147483647';
    button.onclick = async () => {
      button.dataset['granted'] = String(
        await chrome.permissions.request({ origins: [`${origin}/*`] })
      );
    };
    document.body.append(button);
  }, providerOrigin);
  const grant = settings.getByRole('button', {
    name: 'Grant synthetic loopback provider',
    exact: true,
  });
  await grant.click();
  await expect(grant).toHaveAttribute('data-granted', 'true');
  await grant.evaluate((node) => node.remove());
  const providers = settings.getByRole('region', {
    name: tr(c, 'settings.aiProviders.providersTitle'),
    exact: true,
  });
  await named(providers, c, 'common.actions.add').click();
  const dialog = settings.getByRole('dialog');
  await dialog.locator('input').nth(0).fill(providerName);
  await dialog.locator('input').nth(1).fill(`${providerOrigin}/v1`);
  await dialog.locator('input[type=password]').fill('synthetic-test-only-key');
  await dialog
    .getByLabel(tr(c, 'settings.aiProviders.providerManagementLabel'), { exact: true })
    .click();
  await settings
    .getByRole('option', { name: tr(c, 'settings.aiProviders.providerModeManual'), exact: true })
    .click();
  await named(dialog, c, 'common.actions.add').scrollIntoViewIfNeeded();
  await named(dialog, c, 'common.actions.add').click();
  await expect(dialog).toHaveCount(0);
  await expect(providers).toContainText(providerName);
  const models = settings.getByRole('region', {
    name: tr(c, 'settings.aiProviders.modelsTitle'),
    exact: true,
  });
  await named(models, c, 'common.actions.add').click();
  await named(dialog, c, 'settings.aiProviders.modelProviderPlaceholder').click();
  await settings.getByRole('option', { name: providerName, exact: true }).click();
  await named(dialog, c, 'settings.aiProviders.modelManualEntry').click();
  await dialog
    .getByPlaceholder(tr(c, 'settings.aiProviders.modelNamePlaceholder'), { exact: true })
    .fill(modelName);
  await dialog
    .getByPlaceholder(tr(c, 'settings.aiProviders.modelCodePlaceholder'), { exact: true })
    .fill('synthetic-text-model');
  await named(dialog, c, 'common.actions.add').scrollIntoViewIfNeeded();
  await named(dialog, c, 'common.actions.add').click();
  await expect(dialog).toHaveCount(0);
  await expect(models).toContainText(modelName);
}

async function models(
  page: Page,
  context: BrowserContext,
  c: Composition,
  origin: string,
  info: TestInfo
) {
  const settings = await settingsFromModal(page, context, c, 'aiModal.openModelSettings');
  await configureProvider(settings, c, origin);
  await settings.close();
  await page.bringToFront();
  if (c.locale === 'en' && c.theme === 'light') {
    await page.evaluate(() => {
      for (const type of ['mousedown', 'click']) {
        window.addEventListener(
          type,
          (event) => {
            if (
              !event.isTrusted ||
              !event.composedPath().some((target) => target instanceof HTMLButtonElement)
            )
              return;
            event.preventDefault();
            event.stopImmediatePropagation();
          },
          true
        );
      }
    });
  }
  await named(drawerRoot(page), c, 'aiModal.closeTitle').click();
  await expectDrawerClosedAndQuickEditRestored(page);
  await enter(page);
  await expect(page.locator('#ai-prompt')).toHaveValue(promptText);
  const trigger = page.locator('.sniptale-ai-model-selector-trigger');
  await trigger.click();
  const search = page.getByRole('textbox', {
    name: tr(c, 'aiModal.modelSearchPlaceholder'),
    exact: true,
  });
  await search.fill('unmatched-model-query');
  await expect(page.getByText(tr(c, 'aiModal.modelsNotFound'), { exact: true })).toBeVisible();
  await page
    .getByRole('button', {
      name: tr(c, 'shared.ui.clearField').replace(
        '{field}',
        tr(c, 'aiModal.modelSearchPlaceholder')
      ),
      exact: true,
    })
    .click();
  await expect(search).toHaveValue('');
  await expect(search).toBeFocused();
  const menu = drawerRoot(page).locator('.sniptale-dropdown-menu');
  await expect(menu).toHaveCSS('border-radius', '4px');
  await expect(search).toHaveCSS('border-radius', '4px');
  const providerLabel = menu.getByText(providerName, { exact: true });
  await expect(providerLabel).toHaveCSS('font-size', '12px');
  await expect(providerLabel).toHaveCSS('line-height', '16px');
  await expect(providerLabel).toHaveCSS('text-transform', 'none');
  await capture(page, info, 'model-menu');
  const bounds = (await menu.boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width + 1);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height + 1);
  await page.keyboard.press('Escape');
  await expect(search).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(drawerRoot(page)).toBeVisible();
  await page.keyboard.press('Tab');
  const settingsButton = named(drawerRoot(page), c, 'aiModal.openModelSettings');
  await expect(settingsButton).toBeFocused();
  await expect(settingsButton).toHaveCSS('outline-width', '2px');
  await expect(settingsButton).toHaveCSS('outline-style', 'solid');
  await trigger.click();
  await page.getByRole('button', { name: modelName, exact: true }).click();
  await expect(trigger).toContainText(modelName);
  // A model alone is not sufficient: the user must explicitly select editable data.
  await expect(named(drawerRoot(page), c, 'aiModal.submitShortcutTitle')).toBeDisabled();
}

async function resizeDrawer(page: Page, c: Composition) {
  const drawer = drawerRoot(page);
  const handle = ui(page, 'content.ai-drawer.resize');
  await expect(handle).toHaveAttribute('role', 'separator');
  await expect(handle).toHaveAttribute('aria-orientation', 'vertical');
  await expect(handle).toHaveAttribute('aria-label', tr(c, 'aiModal.resizeDrawer'));
  const before = await drawer.boundingBox();
  const grip = await handle.boundingBox();
  if (!before || !grip) throw new Error('AI drawer resize handle bounds missing');
  const startX = grip.x + grip.width / 2;
  const startY = grip.y + grip.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX - 64, startY, { steps: 6 });
  await page.mouse.up();
  const widened = await drawer.boundingBox();
  if (!widened) throw new Error('AI drawer bounds missing after widening');
  expect(widened.width).toBeGreaterThan(before.width + 40);
  await expect
    .poll(async () => Number(await handle.getAttribute('aria-valuenow')))
    .toBeGreaterThan(Math.round(before.width) + 30);
  await inViewport(page, drawer);
  await expectNoToolbarOverlap(page, drawer);
  const widenedGrip = await handle.boundingBox();
  if (!widenedGrip) throw new Error('AI drawer resize handle missing after widening');
  const widenedX = widenedGrip.x + widenedGrip.width / 2;
  await page.mouse.move(widenedX, startY);
  await page.mouse.down();
  await page.mouse.move(widenedX + 64, startY, { steps: 6 });
  await page.mouse.up();
  const restored = await drawer.boundingBox();
  if (!restored) throw new Error('AI drawer bounds missing after restoring width');
  expect(Math.abs(restored.width - before.width)).toBeLessThanOrEqual(8);
  await inViewport(page, drawer);
  await expectNoToolbarOverlap(page, drawer);
}

async function dataControls(page: Page, c: Composition, info: TestInfo) {
  const drawer = drawerRoot(page);
  const spoiler = drawer.locator('.sniptale-ai-spoiler-toggle');
  if ((await spoiler.getAttribute('aria-expanded')) !== 'true') await spoiler.click();
  const section = drawer
    .locator('.sniptale-tree-row')
    .filter({ has: page.locator('.sniptale-expand-btn') })
    .first();
  const sectionBox = await section.boundingBox();
  expect(sectionBox?.height).toBeLessThanOrEqual(34);
  const treeCheck = section.locator('input[type="checkbox"]');
  await expect(treeCheck).toHaveCSS('width', '16px');
  await expect(treeCheck).toHaveCSS('height', '16px');
  const expandBox = await section.locator('.sniptale-expand-btn').boundingBox();
  expect(expandBox?.height).toBeLessThanOrEqual(24);

  const search = drawer.getByRole('searchbox', {
    name: tr(c, 'aiModal.searchDataLabel'),
    exact: true,
  });
  const searchFrame = search.locator('..');
  await expect(searchFrame).toHaveCSS('height', '32px');
  const placeholderColor = () =>
    search.evaluate((node) => getComputedStyle(node, '::placeholder').color);
  await search.hover();
  await expect(search).not.toBeFocused();
  const idlePlaceholder = await placeholderColor();
  expect(idlePlaceholder).not.toBe('rgba(0, 0, 0, 0)');
  await search.click();
  expect.soft(await placeholderColor()).toBe('rgba(0, 0, 0, 0)');
  const neutralBorder = await searchFrame.evaluate((node) => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--sniptale-color-field-focus)';
    node.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  await expect(searchFrame).toHaveCSS('border-color', neutralBorder);
  await search.fill('unmatched-search-value');
  await expect(drawer.locator('.sniptale-tree-row-field')).toHaveCount(0);
  await expect(ui(page, 'ai-modal.data-empty-filter')).toBeVisible();
  await search.fill('Apples');
  await expect(drawer.locator('.sniptale-tree-row-field').first()).toBeVisible();
  await expect(search).toHaveCSS('font-size', '13px');
  await expect(search).toHaveCSS('line-height', '18px');
  await expect.soft(search).toHaveCSS('font-weight', '400', { timeout: 500 });
  const clear = named(drawer, c, 'aiModal.clearSearchLabel');
  await expect(clear).toHaveCSS('height', '24px');
  await expect(clear.locator('svg')).toHaveCSS('width', '14px');
  await capture(page, info, 'data-filter');
  await named(drawer, c, 'aiModal.clearSearchLabel').click();
  await expect(search).toHaveValue('');
  await expect(search).toBeFocused();
  await expect(spoiler).toHaveAttribute('aria-expanded', 'true');
  expect.soft(await placeholderColor()).toBe('rgba(0, 0, 0, 0)');
  const selectedOnly = drawer.locator('.sniptale-ai-data-selected-filter');
  await selectedOnly.click();
  await expect(selectedOnly).toHaveAttribute('aria-pressed', 'true');
  await expect(search).not.toBeFocused();
  expect(await placeholderColor()).toBe(idlePlaceholder);
  await selectedOnly.click();
  await expect(selectedOnly).toHaveAttribute('aria-pressed', 'false');
  const expand = drawer.getByRole('button', {
    name: tr(c, 'aiModal.expandAllButton'),
    exact: true,
  });
  if (await expand.count()) await expand.click();
  const checkbox = drawer.locator('.sniptale-tree-row-field input[type=checkbox]').first();
  const checked = await checkbox.isChecked();
  await checkbox.setChecked(!checked);
  await checkbox.setChecked(checked);
  await drawer
    .locator('.sniptale-tree-row-field')
    .filter({ hasText: 'Selected reference paragraph' })
    .getByRole('checkbox')
    .check();
  await drawer
    .locator('.sniptale-tree-row-table')
    .filter({ hasText: 'Apples' })
    .first()
    .getByRole('checkbox')
    .check();
  await expect(named(drawer, c, 'aiModal.submitShortcutTitle')).toBeEnabled();
  const jsonDisclosure = ui(page, 'ai-modal.json-disclosure');
  const jsonSummary = jsonDisclosure.locator(':scope > summary');
  await expect(jsonDisclosure).toBeVisible();
  if ((await jsonDisclosure.getAttribute('open')) !== null) await jsonSummary.click();
  await expect(jsonDisclosure).not.toHaveAttribute('open', '');
  await expect(jsonSummary).toContainText(tr(c, 'aiModal.showJsonButton'));
  await jsonSummary.click();
  await expect(jsonDisclosure).toHaveAttribute('open', '');
  await expect(jsonSummary).toContainText(tr(c, 'aiModal.hideJsonButton'));
  const json = drawer.locator('.sniptale-json-preview');
  await expect(json).toBeVisible();
  expect(await json.evaluate((node) => getComputedStyle(node).fontFamily)).toContain('monospace');
  await expect(json).toHaveCSS('user-select', 'text');
  const original = await json.innerText();
  expect(original).toContain('Selected reference paragraph');
  const tokenContrasts = await json.evaluate((node) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d')!;
    const parse = (value: string) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = value;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data];
    };
    const luminance = (channels: number[]) =>
      channels
        .slice(0, 3)
        .map((channel) => {
          const value = channel / 255;
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        })
        .reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i]!, 0);
    let background = parse(
      getComputedStyle(node).getPropertyValue('--sniptale-color-surface-canvas')
    );
    const ancestors: Element[] = [];
    for (let ancestor: Element | null = node; ancestor; ancestor = ancestor.parentElement)
      ancestors.unshift(ancestor);
    for (const ancestor of ancestors) {
      const next = parse(getComputedStyle(ancestor).backgroundColor);
      background = next
        .slice(0, 3)
        .map((value, i) => (value * next[3]!) / 255 + background[i]! * (1 - next[3]! / 255));
    }
    const backdrop = luminance(background);
    return [
      ...new Set([...node.querySelectorAll('span')].map((token) => getComputedStyle(token).color)),
    ].map((color) => {
      const foreground = luminance(parse(color));
      return {
        color,
        ratio: (Math.max(foreground, backdrop) + 0.05) / (Math.min(foreground, backdrop) + 0.05),
      };
    });
  });
  expect
    .soft(
      tokenContrasts.filter(({ ratio }) => ratio < 4.5),
      'JSON preview text contrast'
    )
    .toEqual([]);
  await named(drawer, c, 'aiModal.copyButton').click();
  await expect(named(drawer, c, 'aiModal.copied')).toBeVisible();
  await resizeDrawer(page, c);
  await expect(json).toHaveText(original);
  return original;
}

async function waitingAndRecovery(
  page: Page,
  c: Composition,
  provider: Awaited<ReturnType<typeof localProvider>>,
  info: TestInfo
) {
  const drawer = drawerRoot(page);
  const prompt = page.locator('#ai-prompt');
  const json = drawer.locator('.sniptale-json-preview');
  const selected = await json.innerText();
  const sourceText = await page.locator('#synthetic-paragraph').innerText();
  const applesQty = page.locator('tbody tr').first().locator('td').nth(1);
  const originalQty = await applesQty.innerText();
  const submit = named(drawer, c, 'aiModal.submitShortcutTitle');
  const footer = ui(page, 'content.ai-drawer.footer');
  const footerBefore = await footer.boundingBox();
  if (!footerBefore) throw new Error('AI drawer footer bounds missing before submit');
  const before = provider.received();
  await expect(submit).toBeEnabled();
  await prompt.press('Control+Enter');
  await expect.poll(provider.received).toBe(before + 1);
  await expect.poll(provider.validPayloads).toBe(before + 1);
  await expect(ui(page, 'ai-modal.loading-state')).toBeVisible();
  await expect(prompt).toBeDisabled();
  await expect(named(drawer, c, 'aiModal.cancelButton')).toBeDisabled();
  await expect(ui(page, 'content.ai-drawer.close')).toBeDisabled();
  const stop = ui(page, 'content.ai-drawer.stop');
  await expect(stop).toHaveText(tr(c, 'aiModal.waitingCancelButton'));
  await command(stop);
  await inViewport(page, stop);
  const footerDuring = await footer.boundingBox();
  if (!footerDuring) throw new Error('AI drawer footer bounds missing during loading');
  expect(Math.abs(footerDuring.height - footerBefore.height)).toBeLessThanOrEqual(2);
  expect(Math.abs(footerDuring.y - footerBefore.y)).toBeLessThanOrEqual(2);
  await capture(page, info, 'waiting-cancel');
  await stop.click();
  await expect(ui(page, 'ai-modal.loading-state')).toHaveCount(0);
  await expect(prompt).toHaveValue(promptText);
  await expect(json).toHaveText(selected);
  await provider.release();
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )
  );
  await expect(page.locator('.sniptale-toast-error')).toHaveCount(0);
  await expect(page.locator('#synthetic-paragraph')).toHaveText(sourceText);
  await expect(applesQty).toHaveText(originalQty);
  await expect(prompt).toHaveValue(promptText);
  provider.error();
  for (const attempt of [1, 2]) {
    const count = provider.received();
    await submit.click();
    await expect.poll(provider.received).toBeGreaterThan(count);
    await expect(page.locator('.sniptale-toast-error')).toBeVisible({ timeout: 20_000 });
    await expect(ui(page, 'ai-modal.loading-state')).toHaveCount(0);
    await expect(prompt).toHaveValue(promptText);
    await expect(json).toHaveText(selected);
    await expect(submit).toBeEnabled();
    await page.screenshot({
      path: info.outputPath(`provider-error-${attempt}.png`),
      fullPage: false,
      animations: 'disabled',
    });
    await expect(page.locator('.sniptale-toast-error')).toHaveCount(0);
  }
  provider.review();
  const beforeReview = provider.received();
  await submit.click();
  await expect.poll(provider.received).toBe(beforeReview + 1);
  const review = ui(page, 'content.ai-drawer.review');
  await expect(review).toBeVisible();
  await expect(ui(page, 'content.ai-drawer.data-region')).toBeHidden();
  await expect(ui(page, 'content.ai-drawer.composer-region')).toBeHidden();
  await expect(page.locator('#synthetic-paragraph')).toHaveText(sourceText);
  await expect(applesQty).toHaveText(originalQty);
  const reviewItems = ui(page, 'content.ai-drawer.review-item');
  await expect(reviewItems).toHaveCount(2);
  const applyButton = ui(page, 'content.ai-drawer.review-apply');
  await expect(applyButton).toBeEnabled();
  await expect(applyButton).toHaveText(tr(c, 'aiModal.reviewApplyButton').replace('{count}', '2'));
  await ui(page, 'content.ai-drawer.review-select-none').click();
  await expect(applyButton).toBeDisabled();
  await ui(page, 'content.ai-drawer.review-select-all').click();
  await expect(applyButton).toBeEnabled();
  await ui(page, 'content.ai-drawer.review-back').click();
  await expect(review).toHaveCount(0);
  await expect(prompt).toBeFocused();
  await expect(prompt).toHaveValue(promptText);
  await expect(page.locator('#synthetic-paragraph')).toHaveText(sourceText);
  await expect(applesQty).toHaveText(originalQty);

  const beforeSelective = provider.received();
  await submit.click();
  await expect.poll(provider.received).toBe(beforeSelective + 1);
  await expect(review).toBeVisible();
  await expect(reviewItems).toHaveCount(2);
  await reviewItems
    .filter({ hasText: 'Selected reference paragraph' })
    .getByRole('checkbox')
    .uncheck();
  await expect(applyButton).toBeEnabled();
  await expect(applyButton).toHaveText(tr(c, 'aiModal.reviewApplyButton').replace('{count}', '1'));
  await inViewport(page, applyButton);
  await capture(page, info, 'review-before-apply');
  await applyButton.click();
  await expectDrawerClosedAndQuickEditRestored(page);
  await expect(applesQty).toHaveText('15');
  await expect(page.locator('#synthetic-paragraph')).toHaveText(sourceText);
  await ui(page, 'content.toolbar.history-undo-button').click();
  await expect(applesQty).toHaveText(originalQty);
  expect(provider.validPayloads()).toBe(provider.received());
}

async function compositions(
  page: Page,
  popup: Page,
  tabId: number,
  c: Composition,
  info: TestInfo
) {
  const search = drawerRoot(page).getByRole('searchbox', {
    name: tr(c, 'aiModal.searchDataLabel'),
    exact: true,
  });
  for (const size of sizes) {
    await page.setViewportSize(size);
    await geometry(page, c);
    await inViewport(page, search);
    await inViewport(page, named(drawerRoot(page), c, 'aiModal.submitShortcutTitle'));
    await capture(page, info, `data-json-${size.width}x${size.height}`);
  }
  if (c.locale === 'ru' && c.theme === 'dark') {
    await page.setViewportSize({ width: 960, height: 560 });
    await geometry(page, c);
    await inViewport(page, search);
    await capture(page, info, 'data-json-960x560');
    await popup.evaluate((id) => chrome.tabs.setZoom(id, 1.25), tabId);
    expect(await popup.evaluate((id) => chrome.tabs.getZoom(id), tabId)).toBe(1.25);
    await inViewport(page, named(drawerRoot(page), c, 'aiModal.cancelButton'));
    await expectNoToolbarOverlap(page, drawerRoot(page));
    await capture(page, info, 'browser-zoom-125');
    await popup.evaluate((id) => chrome.tabs.setZoom(id, 1), tabId);
  }
  await page.setViewportSize(sizes[0]!);
}

for (const locale of ['ru', 'en'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    const c = { locale, theme };
    test(`content AI ${locale} ${theme} native composition`, async ({}, info) => {
      const host = await startHostServer();
      const provider = await localProvider();
      let launched: Awaited<ReturnType<typeof launchExtensionBrowser>> | undefined;
      let page: Page | undefined;
      const externalRequests: string[] = [];
      try {
        launched = await launchExtensionBrowser({ viewport: sizes[0]! });
        launched.context.setDefaultTimeout(10_000);
        launched.context.on('request', (request) => {
          const url = request.url();
          if (
            !url.startsWith(host.origin) &&
            !url.startsWith(provider.origin) &&
            !url.startsWith('chrome-extension://') &&
            !url.startsWith('data:') &&
            !url.startsWith('blob:') &&
            !url.startsWith('about:')
          ) {
            externalRequests.push(url);
          }
        });
        await configure(launched.context, launched.extensionId, c);
        const opened = await admit(launched.context, launched.extensionId, host.origin);
        page = opened.page;
        const authored = await page.locator('#synthetic-paragraph').evaluate((node) => {
          const css = getComputedStyle(node);
          return {
            family: css.fontFamily,
            size: css.fontSize,
            line: css.lineHeight,
            text: node.textContent,
          };
        });
        await enter(page);
        await capture(page, info, 'initial-modal');
        await geometry(page, c);
        await templates(page, c, info);
        await models(page, launched.context, c, provider.origin, info);
        await dataControls(page, c, info);
        await compositions(page, opened.popup, opened.tabId, c, info);
        if (locale === 'en' && theme === 'light') await waitingAndRecovery(page, c, provider, info);
        else {
          await named(drawerRoot(page), c, 'aiModal.cancelButton').click();
          await expectDrawerClosedAndQuickEditRestored(page);
        }
        expect(externalRequests).toEqual([]);
        expect(
          await page.locator('#synthetic-paragraph').evaluate((node) => {
            const css = getComputedStyle(node);
            return {
              family: css.fontFamily,
              size: css.fontSize,
              line: css.lineHeight,
              text: node.textContent,
            };
          })
        ).toEqual(authored);
      } catch (error) {
        if (page && !page.isClosed()) {
          await page.screenshot({
            path: info.outputPath('failure-ui.png'),
            fullPage: false,
            animations: 'disabled',
          });
          await writeFile(
            info.outputPath('visible-state.json'),
            JSON.stringify(
              {
                drawerVisible: await drawerRoot(page).isVisible(),
                prompt: await page
                  .locator('#ai-prompt')
                  .inputValue()
                  .catch(() => null),
                requests: provider.received(),
              },
              null,
              2
            )
          );
        }
        throw error;
      } finally {
        if (launched) await closeExtensionBrowser(launched, { removeUserDataDir: true });
        await provider.close();
        await new Promise<void>((resolve, reject) =>
          host.server.close((error) => (error ? reject(error) : resolve()))
        );
      }
    });
  }
}
