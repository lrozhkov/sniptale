import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../support/extension-fixture';
import { chooseInspectorValue } from '../support/inspector-utilities';
import { openVisualHarness } from './scenario-editor-visual.helpers';

async function expectNeutralSelection(check: Locator) {
  await expect(check).toBeChecked();
  await expect(check).toHaveCSS('width', '16px');
  const { accent, foreground } = await check.evaluate((node) => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--sniptale-color-text-primary)';
    node.parentElement!.append(probe);
    const foreground = getComputedStyle(probe).color;
    probe.remove();
    return { accent: getComputedStyle(node).accentColor, foreground };
  });
  expect(accent).toBe(foreground);
}

for (const theme of ['light', 'dark'] as const) {
  test(`previews explicit AI changes and undoes a partial application in ${theme}`, async ({
    page,
    hostOrigin,
  }, testInfo) => {
    await openVisualHarness(page, hostOrigin, theme, 'en', { width: 1280, height: 560 });
    await page.evaluate(() => {
      const original = chrome.runtime.sendMessage.bind(chrome.runtime);
      const requests: unknown[] = [];
      Reflect.set(window, 'guideAiRequests', requests);
      Reflect.set(chrome.runtime, 'sendMessage', async (message: unknown) => {
        if (!message || typeof message !== 'object' || !('type' in message))
          throw new Error('Invalid message');
        if ('operation' in message) {
          if (
            message.type === 'AI_SETTINGS_QUERY' &&
            message.operation === 'read-scenario-selection'
          )
            return { success: true, scenarioSelection: null };
          if (
            message.type === 'AI_SETTINGS_MUTATION' &&
            (message.operation === 'remember-scenario-selection' ||
              message.operation === 'refresh-managed-catalogs')
          )
            return { success: true };
        }
        if (message.type === 'AI_SETTINGS_QUERY')
          return {
            success: true,
            modelSelection: {
              chromeAiEnabled: false,
              globalSystemPrompt: '',
              providers: [
                {
                  id: '10000000-0000-4000-8000-000000000002',
                  name: 'Test provider',
                  createdAt: 1,
                  connectionType: 'openai-compatible',
                  destinationKind: 'external',
                  hasStoredApiKey: true,
                },
              ],
              models: [
                {
                  id: '10000000-0000-4000-8000-000000000001',
                  providerId: '10000000-0000-4000-8000-000000000002',
                  modelCode: 'test',
                  displayName: 'Test model',
                },
              ],
            },
          };
        if (message.type === 'REQUEST_LLM_SESSION') return { success: true, token: 'test-token' };
        if (message.type === 'PROCESS_SCENARIO_EDITOR_WITH_LLM') {
          requests.push(message);
          return new Promise((resolve) =>
            Reflect.set(window, 'releaseGuideAi', () =>
              resolve({
                success: true,
                operations: [
                  { type: 'setStepTitle', stepId: 'compare', title: 'Suggested title' },
                  {
                    type: 'setStepParameters',
                    stepId: 'compare',
                    parameters: { showNumber: false },
                  },
                  {
                    type: 'setText',
                    stepId: 'compare',
                    blockId: 'description',
                    text: 'Suggested description',
                  },
                ],
              })
            )
          );
        }
        return original(message);
      });
    });
    const trigger = page.getByRole('button', { name: 'AI assistance', exact: true });
    await trigger.click();
    const inspector = page.locator('[data-ui="scenario-editor.ai-inspector"]');
    await expect(inspector).toBeFocused();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(inspector.locator('.guide-ai-scope-summary')).toHaveText('Compare two images');
    await page.locator('.guide-outline').getByRole('link', { name: 'Text-only step' }).click();
    await expect(inspector.locator('.guide-ai-scope-summary')).toHaveText('Compare two images');
    await inspector.getByRole('button', { name: 'Use current selection', exact: true }).click();
    await expect(inspector.locator('.guide-ai-scope-summary')).toHaveText('Text-only step');
    await expect(inspector.getByText('Test provider / Test model', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => Reflect.get(window, 'guideAiRequests'))).toEqual([]);
    await chooseInspectorValue(
      page,
      inspector.locator('.guide-inspector-group-body'),
      'Selection scope',
      'Choose steps'
    );
    await expect(inspector.getByText('Introduction', { exact: true })).toBeVisible();
    await inspector.getByRole('button', { name: 'Clear selection', exact: true }).click();
    await inspector.getByRole('searchbox', { name: 'Find a step or section' }).fill('Text-only');
    await inspector.getByRole('button', { name: 'Select visible', exact: true }).click();
    await expect(inspector.getByText('Selected 1 of 2', { exact: true })).toBeVisible();
    await testInfo.attach(`ai-step-selection-${theme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await chooseInspectorValue(
      page,
      inspector.locator('.guide-inspector-group-body'),
      'Selection scope',
      'Entire guide'
    );
    await expect(inspector.getByText('Selected 2 of 2', { exact: true })).toBeVisible();
    await chooseInspectorValue(
      page,
      inspector.locator('.guide-inspector-group-body'),
      'Selection scope',
      'Choose steps'
    );
    await expect(
      inspector.getByRole('checkbox', { name: 'Text-only step', exact: true })
    ).toBeChecked();
    await expect(
      inspector.getByRole('checkbox', { name: 'Compare two images', exact: true })
    ).not.toBeChecked();
    await chooseInspectorValue(
      page,
      inspector.locator('.guide-inspector-group-body'),
      'Selection scope',
      'Entire guide'
    );
    await inspector
      .getByRole('button', { name: 'Test provider / Test model', exact: true })
      .click();
    const modelSearch = inspector.locator('input[type="text"]');
    await modelSearch.fill('unmatched-model-filter');
    await expect(inspector.getByRole('option', { name: 'Test model', exact: true })).toHaveCount(0);
    await inspector.getByRole('button', { name: 'Clear Search model...', exact: true }).click();
    await expect(modelSearch).toHaveValue('');
    await expect(modelSearch).toBeFocused();
    await expect(inspector.getByRole('option', { name: 'Test model', exact: true })).toBeVisible();
    await inspector.locator('input[type="text"]').press('Escape');
    await expect(inspector).toBeVisible();
    await expect(
      inspector.getByRole('button', { name: 'Test provider / Test model', exact: true })
    ).toBeFocused();
    await inspector.locator('textarea').focus();

    await expect(inspector.locator('textarea')).toBeFocused();
    const prompts = inspector.locator('.guide-ai-prompt-templates');
    await expect(prompts.getByRole('button', { name: 'Replace names', exact: true })).toHaveCount(
      0
    );
    const templates = prompts.getByRole('button', { name: /^Templates(?:$|: )/ });
    await expect(page.getByRole('option', { name: /^Shorten/ })).toBeHidden();
    await templates.click();
    await page.getByRole('option', { name: /^Shorten/ }).click();
    await expect(inspector.locator('textarea')).toHaveValue(/shorten|Shorten/);
    const field = await inspector.locator('textarea').boundingBox();
    const mic = await inspector.locator('[data-ui="scenario.voice-input"]').boundingBox();
    expect(field).not.toBeNull();
    expect(mic).not.toBeNull();
    const frame = (await inspector.locator('.guide-ai-prompt-input').boundingBox())!;
    const templateBounds = (await templates.boundingBox())!;
    expect(templateBounds.x).toBeGreaterThanOrEqual(frame.x);
    expect(templateBounds.x + templateBounds.width).toBeLessThan(mic!.x);
    expect(templateBounds.y).toBeGreaterThanOrEqual(field!.y + field!.height);
    expect(templateBounds.y + templateBounds.height).toBeLessThanOrEqual(frame.y + frame.height);
    expect(mic!.y).toBeGreaterThanOrEqual(field!.y + field!.height);
    expect(mic!.y + mic!.height).toBeLessThanOrEqual(frame.y + frame.height);
    const prompt = inspector.locator('.guide-ai-prompt-input textarea');
    await expect(prompt).toHaveCSS('outline-style', 'none');
    const acceptedPrompt = await prompt.inputValue();
    expect(
      await inspector.locator('[data-ui="scenario.voice-input"]').evaluate((node) => {
        const box = node.getBoundingClientRect();
        return node.contains(
          document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
        );
      })
    ).toBe(true);

    await inspector.locator('.guide-ai-prompt-input .guide-voice-field').hover();
    const clearHit = await inspector
      .locator('.guide-ai-prompt-input .sniptale-field-clear')
      .evaluate((node) => {
        const box = node.getBoundingClientRect();
        const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        const style = getComputedStyle(node);
        const parent = node.parentElement!;
        const textarea = parent.querySelector('textarea')!;
        return {
          owned: node.contains(top),
          top: top?.outerHTML.slice(0, 180),
          box: box.toJSON(),
          position: style.position,
          z: style.zIndex,
          pointer: style.pointerEvents,
          parent: parent.className,
          fieldZ: getComputedStyle(textarea).zIndex,
        };
      });
    expect(clearHit.owned, JSON.stringify(clearHit)).toBe(true);
    await inspector.locator('.guide-ai-prompt-input .sniptale-field-clear').click();
    await expect(prompt).toHaveValue('');
    await expect(prompt).toBeFocused();
    const clearedMic = (await inspector.locator('[data-ui="scenario.voice-input"]').boundingBox())!;
    expect(Math.abs(clearedMic.x - mic!.x)).toBeLessThanOrEqual(1);
    await prompt.fill(acceptedPrompt);

    await page.screenshot({
      path: testInfo.outputPath(`ai-instruction-${theme}.png`),
      fullPage: false,
    });
    await inspector.getByRole('button', { name: 'Get suggestions', exact: true }).click();
    await expect(inspector.locator('[aria-busy="true"]')).toBeVisible();
    await expect(inspector.locator('.guide-ai-pending svg')).toBeVisible();
    await expect(inspector.locator('textarea')).toBeDisabled();
    await expect(inspector.locator('.guide-ai-prompt-templates button').first()).toBeDisabled();
    await page.evaluate(() => Reflect.get(window, 'releaseGuideAi')());
    await expect(inspector.getByText('Suggested title', { exact: true })).toBeVisible();
    await inspector.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(inspector).toBeHidden();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await expect(inspector.getByText('Suggested title', { exact: true })).toBeVisible();
    const requests = await page.evaluate(() => Reflect.get(window, 'guideAiRequests'));
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      attachments: [],
      scope: { stepIds: ['compare', 'text-only'], blockIds: [] },
    });
    expect(requests[0].projectSnapshotJson).not.toMatch(/example.png|assetId/);
    await inspector.getByRole('checkbox', { name: /^Include change 1:/u }).click();
    await expectNeutralSelection(inspector.getByRole('checkbox', { name: /^Include change 2:/u }));
    await testInfo.attach(`ai-preview-${theme}`, {
      body: await page.screenshot({ path: testInfo.outputPath(`ai-preview-${theme}.png`) }),
      contentType: 'image/png',
    });
    await inspector.getByRole('button', { name: /^Apply selected \(/u }).click();
    await expect(inspector).toHaveCount(0);
    await expect(page.locator('article#compare')).toContainText('Suggested description');
    await expect(page.locator('article#compare')).toContainText('Compare two images');
    await expect(page.locator('article#compare img')).toHaveCount(2);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.locator('article#compare')).toContainText(
      'Two images belong to this one step.'
    );
    await expect(page.locator('article#compare')).not.toContainText('Suggested description');
    await trigger.click();
    await inspector.press('Escape');
    await expect(trigger).toBeFocused();
    await page.evaluate(() => {
      const original = chrome.runtime.sendMessage.bind(chrome.runtime);
      Reflect.set(chrome.runtime, 'sendMessage', async (message: unknown) => {
        if (
          message &&
          typeof message === 'object' &&
          'type' in message &&
          message.type === 'PROCESS_SCENARIO_EDITOR_WITH_LLM'
        ) {
          return {
            success: true,
            operations: [
              {
                type: 'replaceStructure',
                items: [
                  {
                    kind: 'section',
                    id: 'ai-section',
                    title: 'AI section',
                    paragraphs: [],
                    numbering: { restartAt: 1 },
                  },
                  {
                    kind: 'step',
                    id: 'compare',
                    title: 'Rebuilt guide',
                    showNumber: true,
                    layout: 'stacked',
                    styleOverrides: {},
                    blocks: [
                      {
                        kind: 'note',
                        id: 'ai-note',
                        tone: 'warning',
                        paragraphs: [
                          {
                            runs: [
                              {
                                text: 'Verify the result offline.',
                                bold: false,
                                italic: false,
                                href: null,
                              },
                            ],
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          };
        }
        return original(message);
      });
    });
    await trigger.click();
    await chooseInspectorValue(
      page,
      inspector.locator('.guide-inspector-group-body'),
      'Selection scope',
      'Entire guide'
    );
    await inspector.getByRole('button', { name: 'Get suggestions', exact: true }).click();
    await expect(inspector.getByText('Rebuilt guide', { exact: true })).toBeVisible();
    await expect(inspector.getByText('Verify the result offline.', { exact: true })).toBeVisible();
    await inspector.getByRole('button', { name: /^Apply selected \(/u }).scrollIntoViewIfNeeded();
    await expect(inspector.getByRole('button', { name: /^Apply selected \(/u })).toBeInViewport({
      ratio: 1,
    });
    await testInfo.attach(`ai-structure-${theme}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await inspector.getByRole('button', { name: /^Apply selected \(/u }).click();
    await expect(page.locator('article#compare')).toContainText('Rebuilt guide');
    await expect(page.locator('article#text-only')).toHaveCount(0);
    await expect(page.locator('section#ai-section')).toContainText('AI section');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.locator('article#compare img')).toHaveCount(2);
    await expect(page.locator('article#text-only')).toBeAttached();
    await expect(page.locator('section#ai-section')).toHaveCount(0);
  });
}

for (const [theme, viewport] of [
  ['light', { width: 1280, height: 560 }],
  ['dark', { width: 1920, height: 900 }],
] as const) {
  test(`scenario AI instruction scrolls and clears in ${theme}`, async ({
    page,
    hostOrigin,
  }, info) => {
    await openVisualHarness(page, hostOrigin, theme, 'ru', viewport);
    const trigger = page.getByRole('button', { name: 'Помощь AI', exact: true });
    await trigger.click();
    const inspector = page.locator('[data-ui="scenario-editor.ai-inspector"]');
    const field = inspector.locator('.guide-ai-prompt-input textarea');
    await expect(field).toHaveCSS('font-size', '13px');
    await expect(field).toHaveCSS(
      'font-family',
      await inspector.evaluate((n) =>
        getComputedStyle(n).getPropertyValue('--sniptale-control-font-family').trim()
      )
    );
    await expect(field).toHaveCSS('font-weight', '400');
    await field.fill(Array.from({ length: 24 }, (_, line) => `Строка ${line + 1}`).join('\n'));
    await field.hover();
    const scrollbar = await field.evaluate((node) => ({
      corner: getComputedStyle(node, '::-webkit-scrollbar-corner').backgroundColor,
      cursor: getComputedStyle(node, '::-webkit-scrollbar-thumb').cursor,
      width: getComputedStyle(node, '::-webkit-scrollbar').width,
      scrolls: node.scrollHeight > node.clientHeight,
    }));
    expect(scrollbar).toEqual({
      corner: 'rgba(0, 0, 0, 0)',
      cursor: 'default',
      width: '6px',
      scrolls: true,
    });
    await field.evaluate((node) => {
      node.scrollTop = 0;
    });
    await page.mouse.wheel(0, 100);
    await expect.poll(() => field.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
    const editor = (await field.boundingBox())!;
    const templates = (await inspector.locator('.guide-ai-prompt-templates').boundingBox())!;
    expect(editor.y + editor.height).toBeLessThanOrEqual(templates.y);
    await inspector
      .getByRole('button', { name: 'Получить предложения', exact: true })
      .scrollIntoViewIfNeeded();
    await expect(
      inspector.getByRole('button', { name: 'Получить предложения', exact: true })
    ).toBeInViewport();
    await page.screenshot({ path: info.outputPath('instruction-overflow.png'), fullPage: false });
    await inspector.locator('.guide-ai-prompt-input .sniptale-field-clear').click();
    await expect(field).toHaveValue('');
    await expect(field).toBeFocused();
    await inspector
      .getByRole('button', { name: 'Назад к инспектору', exact: true })
      .press('Escape');
    await expect(inspector).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`Russian step picker fits compact view and supports keyboard selection in ${theme}`, async ({
    page,
    hostOrigin,
  }, testInfo) => {
    await openVisualHarness(page, hostOrigin, theme, 'ru', { width: 1280, height: 560 });
    await page.getByRole('button', { name: 'Помощь AI', exact: true }).click();
    const inspector = page.locator('[data-ui="scenario-editor.ai-inspector"]');
    const scope = inspector
      .locator('.guide-inspector-group-body')
      .getByRole('button', { name: 'Область обработки', exact: true });
    const scopeHeading = inspector.getByRole('heading', { name: 'Область обработки', exact: true });
    const headingBox = (await scopeHeading.boundingBox())!;
    const scopeBox = (await scope.boundingBox())!;
    expect(scopeBox.y - headingBox.y - headingBox.height).toBeLessThanOrEqual(20);
    await chooseInspectorValue(
      page,
      inspector.locator('.guide-inspector-group-body'),
      'Область обработки',
      'Выбрать шаги'
    );
    const search = inspector.getByPlaceholder('Найти шаг или раздел', { exact: true });
    await expect(search).toHaveAccessibleName('Найти шаг или раздел');
    await expect(search).not.toHaveAttribute('spellcheck');
    await search.hover();
    const frame = search.locator('..');
    await expect(frame).toHaveCSS('border-top-width', '1px');
    await expect(frame).toHaveCSS('height', '32px');
    await expect(search).toHaveCSS('border-top-width', '0px');
    const second = inspector.getByRole('checkbox', { name: 'Text-only step', exact: true });
    await second.focus();
    await second.press('Space');
    await expectNeutralSelection(second);
    await expect(inspector.getByText('Выбрано 2 из 2', { exact: true })).toBeVisible();
    const width = (await frame.boundingBox())!.width;
    await search.fill('Compare');
    await expect(second).toHaveCount(0);
    await expect(inspector.getByText('Выбрано 2 из 2', { exact: true })).toBeVisible();
    const clear = frame.locator('.sniptale-field-clear');
    await expect(clear).toHaveCSS('width', '24px');
    expect(Math.abs((await frame.boundingBox())!.width - width)).toBeLessThanOrEqual(1);
    await clear.click();
    await expect(search).toBeFocused();
    await expect(search).toHaveValue('');
    await expect(second).toBeChecked();
    await inspector
      .getByRole('button', { name: 'Получить предложения', exact: true })
      .scrollIntoViewIfNeeded();
    await expect(
      inspector.getByRole('button', { name: 'Получить предложения', exact: true })
    ).toBeInViewport({ ratio: 1 });
    const overflow = await inspector.evaluate((node) => node.scrollWidth > node.clientWidth);
    expect(overflow).toBe(false);
    const images = inspector.getByRole('button', { name: 'Кадры изображений (2)', exact: true });
    await expect(images).toBeDisabled();
    await expect(images).toHaveAttribute('aria-pressed', 'false');
    await expect(inspector.locator('.guide-ai-body > section').first()).toHaveCSS(
      'border-top-width',
      '0px'
    );
    await page.screenshot({
      path: testInfo.outputPath(`ai-step-selection-ru-${theme}.png`),
      fullPage: false,
    });
  });
}

async function installLargeModelCatalog(page: Page) {
  await page.evaluate(() => {
    const original = chrome.runtime.sendMessage.bind(chrome.runtime);
    Reflect.set(chrome.runtime, 'sendMessage', async (message: unknown) => {
      if (!message || typeof message !== 'object' || !('type' in message))
        throw new Error('Invalid message');
      if ('operation' in message) {
        if (message.type === 'AI_SETTINGS_QUERY' && message.operation === 'read-scenario-selection')
          return { success: true, scenarioSelection: null };
        if (
          message.type === 'AI_SETTINGS_MUTATION' &&
          (message.operation === 'remember-scenario-selection' ||
            message.operation === 'refresh-managed-catalogs')
        )
          return { success: true };
      }
      if (message.type !== 'AI_SETTINGS_QUERY') return original(message);
      const providerId = '20000000-0000-4000-8000-000000000002';
      const models = Array.from({ length: 80 }, (_, index) => ({
        id: `10000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
        providerId,
        modelCode: `model-${index}`,
        displayName: `Model ${index + 1} — A long descriptive name for an instruction and reasoning model`,
      }));
      return {
        success: true,
        modelSelection: {
          chromeAiEnabled: false,
          globalSystemPrompt: '',
          providers: [
            {
              id: providerId,
              name: 'A long user-defined provider name for a local model catalog',
              createdAt: 1,
              connectionType: 'openai-compatible',
              destinationKind: 'external',
              hasStoredApiKey: true,
            },
          ],
          models,
        },
      };
    });
  });
}

for (const locale of ['ru', 'en'] as const)
  for (const theme of ['light', 'dark'] as const)
    for (const size of [
      { width: 1280, height: 560 },
      { width: 1920, height: 900 },
    ])
      test(`model catalog bounded ${locale} ${theme} ${size.width}`, async ({
        page,
        hostOrigin,
      }, info) => {
        await openVisualHarness(page, hostOrigin, theme, locale, size);
        await installLargeModelCatalog(page);
        await page
          .getByRole('button', {
            name: locale === 'en' ? 'AI assistance' : 'Помощь AI',
            exact: true,
          })
          .click();
        const inspector = page.locator('[data-ui="scenario-editor.ai-inspector"]');
        const trigger = inspector.locator('.sniptale-ai-model-selector-trigger');
        await trigger.click();
        const menu = inspector.locator('.sniptale-dropdown-menu');
        const search = menu.locator('input');
        await expect(search).toBeFocused();
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: info.outputPath('model-catalog.png'), fullPage: false });
        const bounds = (await menu.boundingBox())!;
        expect(bounds.y).toBeGreaterThanOrEqual(0);
        expect(bounds.x).toBeGreaterThanOrEqual(0);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(size.width + 1);
        expect(bounds.y + bounds.height).toBeLessThanOrEqual(size.height + 1);
        expect(
          await inspector.evaluate((node) => node.scrollWidth - node.clientWidth)
        ).toBeLessThanOrEqual(1);
        const options = menu.getByRole('option', { name: /^Model /u });
        await expect(options).toHaveCount(80);
        const first = (await options.nth(0).boundingBox())!;
        const next = (await options.nth(1).boundingBox())!;
        expect(next.y - first.y - first.height).toBeGreaterThanOrEqual(1.5);
        await options.nth(1).hover();
        const list = menu.locator('.overflow-y-auto');
        expect(
          await list.evaluate((node) => node.scrollHeight - node.clientHeight)
        ).toBeGreaterThan(0);
        await list.hover();
        await page.mouse.wheel(0, 10000);
        await expect(options.last()).toBeInViewport({ ratio: 1 });
        await expect(search).toBeInViewport({ ratio: 1 });
        await search.fill('no-such-model');
        await expect(options).toHaveCount(0);
        const clear = menu.locator('button').filter({ has: page.locator('svg.lucide-x') });
        await clear.click();
        await expect(search).toHaveValue('');
        await expect(search).toBeFocused();
        await expect(options).toHaveCount(80);
        await search.fill('Model 80');
        await search.press('Tab');
        await expect(menu).toHaveCount(0);
        await expect(trigger).not.toBeFocused();
        await trigger.click();
        await search.fill('Model 80');
        await expect(search).toBeFocused();
        await expect(options.first()).toBeVisible();
        await search.press('Enter');
        await expect(menu).toHaveCount(0);
        await expect(trigger).toContainText('Model 80');
        await expect(trigger).toBeFocused();
        await trigger.click();
        await search.press('Escape');
        await expect(trigger).toBeFocused();
        await expect(inspector).toBeVisible();
        await trigger.click();
        if (locale === 'en' && theme === 'light' && size.width === 1280) {
          for (const width of [1281, 1280, 1279, 1100]) {
            await page.setViewportSize({ width, height: 560 });
            await trigger.scrollIntoViewIfNeeded();
            if (!(await menu.isVisible())) await trigger.click();
            await expect
              .poll(async () => {
                const box = (await menu.boundingBox())!;
                return (
                  box.x >= -1 &&
                  box.y >= -1 &&
                  box.x + box.width <= width + 1 &&
                  box.y + box.height <= 561
                );
              })
              .toBe(true);
            await page.screenshot({
              path: info.outputPath(`model-catalog-${width}.png`),
              fullPage: false,
            });
          }
          await page.setViewportSize(size);
        }
        await inspector
          .getByRole('heading', { name: /AI assistance|Помощь AI/u, exact: true })
          .click();
        await expect(menu).toHaveCount(0);
        await expect(trigger).toContainText('Model 80');
      });
