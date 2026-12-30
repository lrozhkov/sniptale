import { expect } from '../support/extension-fixture';
import type { BrowserContext, Page } from '@playwright/test';

export async function openDesignReview(
  context: BrowserContext,
  extensionId: string,
  hostOrigin: string,
  viewport = { width: 1280, height: 720 }
) {
  const page = await context.newPage();
  await page.setViewportSize(viewport);
  await page.goto(hostOrigin);
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/apps/extension/src/popup/index.html`);
  const tabId = await popup.evaluate(async (origin) => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find((candidate) => candidate.url === `${origin}/`);
    if (tab?.id === undefined) throw new Error('Host tab not found');
    return tab.id;
  }, hostOrigin);
  await popup.evaluate((origin) => {
    const grant = document.createElement('button');
    grant.textContent = 'Grant test origin';
    grant.onclick = async () => {
      grant.dataset['granted'] = String(
        await chrome.permissions.request({ origins: [`${origin}/*`] })
      );
    };
    document.body.append(grant);
  }, hostOrigin);
  await popup.getByRole('button', { name: 'Grant test origin' }).click();
  await expect(popup.getByRole('button', { name: 'Grant test origin' })).toHaveAttribute(
    'data-granted',
    'true'
  );
  await page.reload();
  const registered = await popup.evaluate(
    async (targetTabId) =>
      chrome.runtime.sendMessage({
        type: 'PAGE_ACCESS',
        operation: 'register-granted-site',
        tabId: targetTabId,
        __sniptaleRuntimeFreshness: { issuedAtEpochMs: Date.now(), nonce: crypto.randomUUID() },
      }),
    tabId
  );
  expect(registered).toMatchObject({ success: true, result: 'registered' });
  const enabled = await popup.evaluate(
    async (targetTabId) =>
      chrome.tabs.sendMessage(targetTabId, {
        type: 'ENABLE_SCREENSHOT_MODE',
        workingMode: 'design-review',
      }),
    tabId
  );
  expect(enabled).toMatchObject({ success: true });
  await page.bringToFront();
  await page.evaluate(() => {
    const parent = document.createElement('section');
    parent.style.cssText = 'position:absolute;left:100px;top:300px;width:400px;height:240px';
    const target = document.createElement('button');
    target.id = 'measurement-target';
    target.textContent = 'Measure this';
    target.style.cssText = 'position:absolute;left:40px;top:50px;width:100px;height:40px';
    const sibling = document.createElement('div');
    sibling.textContent = 'Neighbor';
    sibling.style.cssText = 'position:absolute;left:200px;top:50px;width:100px;height:40px';
    parent.append(target, sibling);
    document.body.append(parent);
  });
  return { page, popup };
}

export async function restoreScenarioRecorderFixture(page: Page, _popup: Page): Promise<void> {
  await page.bringToFront();
  await page.locator('[data-ui="content.toolbar.scenario-panel-button"]').click();
  await expect(page.locator('[data-ui="content.scenario.sidebar"]')).toBeVisible();
}

type RecorderControl = 'search-input' | 'clear' | 'create-button' | 'project';

/** Inspect only the closed recorder menu through DevTools. All input uses the browser. */
export async function inspectRecorderControl(page: Page, control: RecorderControl) {
  const session = await page.context().newCDPSession(page);
  try {
    await session.send('DOM.enable');
    const { root } = await session.send('DOM.getDocument', { depth: -1, pierce: true });
    const prefix = 'content.scenario.sidebar.project-picker';
    const pending = [root];
    let host = pending.pop();
    while (host && !host.attributes?.includes(prefix)) {
      pending.push(...(host.children ?? []), ...(host.shadowRoots ?? []));
      host = pending.pop();
    }
    const picker = host?.shadowRoots?.find((shadow) => shadow.shadowRootType === 'closed');
    if (!picker) return null;
    const findControl = (selector: string) =>
      session.send('DOM.querySelector', { nodeId: picker.nodeId, selector });
    // The response inserts the navigation bar above the input and can move the click target.
    if (!(await findControl('[data-ui="library-picker.navigation"]')).nodeId) return null;
    const element = control === 'search-input' ? 'input' : 'button';
    const { nodeId } = await findControl(
      control === 'clear'
        ? 'button.sniptale-field-clear'
        : `${element}[data-ui="${prefix}.${control}"]`
    );
    if (!nodeId) return null;
    await session.send('DOM.scrollIntoViewIfNeeded', { nodeId });
    const { model } = await session.send('DOM.getBoxModel', { nodeId });
    const { attributes } = await session.send('DOM.getAttributes', { nodeId });
    const { nodes } = await session.send('Accessibility.getPartialAXTree', {
      nodeId,
      fetchRelatives: false,
    });
    const accessible = nodes[0];
    const style: Record<string, string> = {};
    if (control === 'create-button') {
      await session.send('CSS.enable');
      const { computedStyle } = await session.send('CSS.getComputedStyleForNode', { nodeId });
      for (const { name, value } of computedStyle) style[name] = value;
    }
    return {
      role: accessible?.role?.value,
      name: accessible?.name?.value,
      focused: accessible?.properties?.some(
        (property) => property.name === 'focused' && property.value.value === true
      ),
      value: accessible?.value?.value ?? '',
      title: attributes.includes('title') ? attributes[attributes.indexOf('title') + 1] : null,
      x: (model.border[0]! + model.border[4]!) / 2,
      y: (model.border[1]! + model.border[5]!) / 2,
      style,
    };
  } finally {
    await session.detach();
  }
}

export async function clickRecorderControl(
  page: Page,
  control: RecorderControl,
  name?: string | RegExp
) {
  let x = 0;
  let y = 0;
  await expect
    .poll(async () => {
      const current = await inspectRecorderControl(page, control);
      if (!current) return {};
      x = current.x;
      y = current.y;
      return { name: current.name, role: current.role };
    })
    .toMatchObject({
      role: control === 'search-input' ? 'textbox' : 'button',
      ...(name !== undefined && {
        name: name instanceof RegExp ? expect.stringMatching(name) : name,
      }),
    });
  await page.mouse.click(x, y);
}

export async function createRecorderProject(
  page: Page,
  name: string,
  label: string | RegExp = /Create project|Создать проект/u
) {
  await page.locator('[data-ui="content.scenario.sidebar.project-button"]').click();
  const picker = page.locator('[data-ui="content.scenario.sidebar.project-picker"]');
  await expect(picker).toBeVisible();
  expect(await picker.evaluate((host) => host.shadowRoot === null && !host.hasChildNodes())).toBe(
    true
  );
  await clickRecorderControl(page, 'search-input');
  await page.keyboard.insertText(name);
  await clickRecorderControl(page, 'create-button', label);
  await expect(picker).toHaveCount(0);
}
