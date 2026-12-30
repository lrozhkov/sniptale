import { expect, test } from '@playwright/test';
import { WORKSPACE_BACKGROUND_PALETTE } from '../../../../apps/extension/src/editor/inspector/sidebar-shared/data';
import { translate } from '../support/catalog-fixture';
import { applyHarnessBootstrap, EDITOR_HARNESS_PATH } from '../extension-critical.helpers';
import { startHostServer } from '../support/host-server';

for (const variant of [
  { locale: 'ru', theme: 'light' },
  { locale: 'en', theme: 'dark' },
] as const) {
  test(`image inspector retains edits and compact workspace at HD (${variant.locale}/${variant.theme})`, async ({
    page,
  }, testInfo) => {
    const host = await startHostServer();
    try {
      await page.setViewportSize({ width: 1280, height: 720 });
      await applyHarnessBootstrap(page, {
        storage: {
          'sniptale-locale-preference': variant.locale,
          'sniptale-theme-preference': variant.theme,
        },
      });
      await page.addInitScript(
        (locale) => localStorage.setItem('sniptale-locale-preference', locale),
        variant.locale
      );
      await page.addInitScript(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 320;
        canvas.height = 180;
        const context = canvas.getContext('2d')!;
        context.fillStyle = '#2f5fd0';
        context.fillRect(0, 0, 320, 180);
        context.fillStyle = '#f4c542';
        context.fillRect(40, 40, 120, 70);
        window.__sniptaleHarnessBootstrap = {
          ...window.__sniptaleHarnessBootstrap,
          editorBootstrapPayload: {
            dataUrl: canvas.toDataURL('image/png'),
            title: 'Inspector proof',
            url: 'https://example.com/inspector',
          },
        };
      });
      await page.goto(`${host.origin}${EDITOR_HARNESS_PATH}?theme=${variant.theme}`);
      await expect
        .poll(() =>
          page.evaluate(() => window.__sniptaleEditorHarness?.getCanvasObjects().length ?? 0)
        )
        .toBeGreaterThan(0);
      const ui = (value: string) => page.locator(`[data-ui="${value}"]`);
      const label = (key: Parameters<typeof translate>[0]) => translate(key, variant.locale);
      await ui('editor.floating.layers.mode.layers').click();
      await page
        .getByRole('button', { name: label('editor.toolbar.unlockLayer'), exact: true })
        .click();
      await page
        .getByRole('button', { name: label('editor.runtime.sourceImage'), exact: true })
        .hover();
      const longName = 'LayerWithoutSpaces'.repeat(12);
      await page.getByText(label('editor.runtime.sourceImage'), { exact: true }).dblclick();
      const nameInput = page.locator('input:focus');
      await nameInput.fill(longName);
      await nameInput.press('Enter');
      await page.getByText(longName, { exact: true }).hover();
      await ui('editor.layers.image-settings').first().click();
      await page
        .getByRole('button', {
          name: label('editor.toolbar.layerEffectsTransformations'),
          exact: true,
        })
        .click();
      const parameters = ui('editor.floating.layer-effects-panel');
      const name = ui('editor.floating.layer-effects-panel.name');
      await expect(name).toBeVisible();
      await expect(name).toHaveText(longName);
      await expect(name).toHaveAttribute('title', longName);
      expect(await name.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
      const back = ui('editor.floating.layer-effects-panel.back');
      const [nameBox, backBox] = await Promise.all([name.boundingBox(), back.boundingBox()]);
      expect(nameBox!.x).toBeGreaterThanOrEqual(backBox!.x + backBox!.width);
      expect(
        Math.abs(nameBox!.y + nameBox!.height / 2 - backBox!.y - backBox!.height / 2)
      ).toBeLessThanOrEqual(1);
      await expect(
        parameters.getByText(label('editor.layerEffects.selectedLayer'), { exact: true })
      ).toBeHidden();
      await expect(
        parameters.locator('[data-section="transformations"] summary svg.lucide-move')
      ).toHaveCount(0);
      for (const key of [
        'editor.layerEffects.rotateLeft',
        'editor.layerEffects.rotateRight',
      ] as const) {
        await parameters.getByRole('button', { name: label(key), exact: true }).click();
        await expect(parameters).toBeVisible();
      }
      await page.screenshot({
        path: testInfo.outputPath('image-transform-inspector.png'),
        fullPage: false,
      });
      await ui('editor.floating.layer-effects-panel.back').click();
      await expect(parameters).toBeHidden();
      await ui('editor.floating.view-controls.workspace').click();
      const workspace = ui('editor.floating.view-controls.popover.workspace');
      const gridGroup = workspace.getByRole('radiogroup', {
        name: label('editor.compact.showGrid'),
        exact: true,
      });
      const gridOff = gridGroup.getByRole('radio', {
        name: label('shared.ui.stateChoice.off'),
        exact: true,
      });
      const gridOn = gridGroup.getByRole('radio', {
        name: label('shared.ui.stateChoice.on'),
        exact: true,
      });
      const size = workspace.getByRole('slider', {
        name: label('shared.ui.numericSliderLabel').replace(
          '{field}',
          label('editor.compact.gridSize')
        ),
        exact: true,
      });
      await expect(gridOff).toHaveAttribute('aria-checked', 'true');
      await expect(gridOn).toHaveAttribute('aria-checked', 'false');
      await expect(size).toHaveCount(0);
      const snapGroup = workspace.getByRole('radiogroup', {
        name: label('editor.compact.enableGridSnap'),
        exact: true,
      });
      const snapOff = snapGroup.getByRole('radio', {
        name: label('shared.ui.stateChoice.off'),
        exact: true,
      });
      const snapOn = snapGroup.getByRole('radio', {
        name: label('shared.ui.stateChoice.on'),
        exact: true,
      });
      await expect(snapGroup).toBeVisible();
      await expect(snapOff).toHaveAttribute('aria-checked', 'true');
      await expect(snapOn).toHaveAttribute('aria-checked', 'false');
      const row = ui('editor.workspace.background-default-row');
      await expect(
        row.getByRole('button', {
          name: label('editor.compact.workspaceResetColor'),
          exact: true,
        })
      ).toHaveCount(0);
      const colorField = row.locator('[data-ui="shared.ui.compact-inspector.color-field"]');
      const valueTrigger = row.locator('[data-ui="shared.ui.color-selector.value-trigger"]');
      const colorTrigger = row.locator('[data-ui="shared.ui.color-selector.picker-trigger"]');
      const rowBox = (await row.boundingBox())!;
      const fieldBox = (await colorField.boundingBox())!;
      const valueBox = (await valueTrigger.boundingBox())!;
      const swatchBox = (await colorTrigger.boundingBox())!;
      // Labels can grow with locale and font; value and swatch targets must fit without overlapping.
      for (const box of [fieldBox, valueBox, swatchBox]) {
        expect(box.x).toBeGreaterThanOrEqual(rowBox.x - 1);
        expect(box.x + box.width).toBeLessThanOrEqual(rowBox.x + rowBox.width + 1);
        expect(box.y).toBeGreaterThanOrEqual(rowBox.y - 1);
        expect(box.y + box.height).toBeLessThanOrEqual(rowBox.y + rowBox.height + 1);
      }
      expect(swatchBox.x + swatchBox.width).toBeLessThanOrEqual(valueBox.x + 1);
      const picker = ui('shared.ui.color-selector.picker');
      for (let index = 0; index < WORKSPACE_BACKGROUND_PALETTE.length; index += 1) {
        await colorTrigger.click();
        const swatches = picker.locator(
          '[data-ui="shared.ui.color-selector.picker-palette"] button'
        );
        await expect(swatches).toHaveCount(10);
        await swatches.nth(index).focus();
        await swatches.nth(index).press('Enter');
        await expect(swatches.nth(index)).toHaveAttribute('aria-pressed', 'true');
        await picker
          .getByRole('button', { name: label('shared.ui.colorSelectorApply'), exact: true })
          .click();
        await expect
          .poll(async () => (await colorTrigger.getAttribute('title'))?.toLowerCase())
          .toContain(WORKSPACE_BACKGROUND_PALETTE[index]!.slice(1).toLowerCase());
      }
      await colorTrigger.click();
      await expect(
        picker.getByRole('button', {
          name: label('editor.compact.workspaceResetColor'),
          exact: true,
        })
      ).toBeVisible();
      await picker
        .getByRole('textbox', { name: label('shared.ui.colorSelectorHex'), exact: true })
        .fill('#123456');
      await expect(
        picker.locator(
          '[data-ui="shared.ui.color-selector.picker-palette"] button[aria-pressed="true"]'
        )
      ).toHaveCount(0);
      await picker
        .getByRole('button', { name: label('shared.ui.colorSelectorApply'), exact: true })
        .click();
      await colorTrigger.click();
      await expect(
        picker.getByRole('textbox', { name: label('shared.ui.colorSelectorHex'), exact: true })
      ).toHaveValue('#123456');
      await picker
        .getByRole('button', { name: label('shared.ui.colorSelectorCancel'), exact: true })
        .click();
      await gridOn.click();
      await expect(gridOn).toHaveAttribute('aria-checked', 'true');
      await expect(size).toBeVisible();
      const sizeEditor = workspace.getByRole('textbox', {
        name: label('editor.compact.gridSize'),
        exact: true,
      });
      await sizeEditor.click();
      await sizeEditor.fill('42');
      await sizeEditor.press('Enter');
      await expect(size).toHaveValue('42');
      await snapOn.click();
      await expect(snapOn).toHaveAttribute('aria-checked', 'true');
      await gridOff.click();
      await expect(gridOff).toHaveAttribute('aria-checked', 'true');
      await expect(size).toHaveValue('42');
      await expect(snapGroup).toBeVisible();
      await expect(snapOn).toHaveAttribute('aria-checked', 'true');
      await expect(gridOff).toBeFocused();
      await gridOn.click();
      await expect(size).toHaveValue('42');
      const surface = workspace.locator('.editor-inspector-surface');
      expect(await surface.evaluate((node) => node.scrollHeight <= node.clientHeight)).toBe(true);
      expect(
        (await workspace.boundingBox())!.y + (await workspace.boundingBox())!.height
      ).toBeLessThanOrEqual(720);
      await ui('editor.floating.view-controls.workspace').click();
      await ui('editor.floating.view-controls.workspace').click();
      await expect(size).toHaveValue('42');
      await expect(snapOn).toHaveAttribute('aria-checked', 'true');
      await ui('editor.floating.view-controls.workspace').click();
      await ui('editor.floating.layers.mode.frame').click();
      const kinds = ui('editor.frame.background-mode');
      const colorLabel = label('editor.compact.frameBackgroundModeColor');
      const dropdown = kinds.locator('button[aria-haspopup="listbox"]');
      if (await dropdown.count()) {
        await dropdown.click();
        await page.getByRole('option', { name: colorLabel, exact: true }).click();
        await expect(dropdown).toHaveAttribute('aria-expanded', 'false');
      } else {
        const color = kinds.getByRole('button', { name: colorLabel, exact: true });
        await color.click();
        await expect(color).toHaveAttribute('aria-pressed', 'true');
      }
      const padding = ui('editor.frame.padding-fields');
      const group = ui('shared.linked-padding-fields');
      const paddingRow = group.locator('.sniptale-parameter-row').first();
      await paddingRow.hover();
      await expect(ui('editor.frame.padding-slider')).toHaveCount(0);
      await expect(padding.locator('input[type="range"]')).toHaveCount(0);
      await expect(padding.getByRole('slider', { includeHidden: true })).toHaveCount(0);
      await expect(paddingRow.locator('[data-stepper-placement="sides"]')).toBeVisible();
      await group.locator('[data-padding-link="all"]').click();
      await expect(padding.locator('input[type="range"]')).toHaveCount(0);
      await group.locator('[data-padding-link="vertical"]').click();
      const verticalAxis = group.locator('[data-padding-axis="vertical"]');
      const verticalFields = verticalAxis.locator(
        '[data-ui="shared.ui.compact-inspector.numeric-value-field"]'
      );
      await expect(verticalFields).toHaveCount(2);
      await verticalFields.first().hover();
      await expect(padding.locator('input[type="range"]')).toHaveCount(0);
      const firstBox = (await verticalFields.first().boundingBox())!;
      const secondBox = (await verticalFields.last().boundingBox())!;
      const axisLinkBox = (await verticalAxis
        .locator('[data-padding-link="vertical"]')
        .boundingBox())!;
      const firstCenter = firstBox.y + firstBox.height / 2;
      const secondCenter = secondBox.y + secondBox.height / 2;
      const axisLinkCenter = axisLinkBox.y + axisLinkBox.height / 2;
      expect(axisLinkCenter).toBeGreaterThan(firstCenter);
      expect(axisLinkCenter).toBeLessThan(secondCenter);
      expect(Math.abs(axisLinkCenter - (firstCenter + secondCenter) / 2)).toBeLessThanOrEqual(1.5);
      expect(
        Math.abs(firstBox.x + firstBox.width - (secondBox.x + secondBox.width))
      ).toBeLessThanOrEqual(1);
      await group.locator('[data-padding-link="all"]').click();
      await group.locator('input[type="text"]').focus();
      await expect(padding.locator('input[type="range"]')).toHaveCount(0);
      await expect(group.locator('[data-padding-link="all"]')).toHaveCSS('border-top-width', '0px');
      await page.screenshot({
        path: testInfo.outputPath('image-inspector-HD.png'),
        fullPage: false,
      });
    } finally {
      await new Promise<void>((resolve, reject) =>
        host.server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
}

for (const locale of ['en', 'ru'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    test(
      `workspace color stays inline ${locale} ${theme}`,
      { tag: '@bench-windows' },
      async ({ page }, info) => {
        const host = await startHostServer();
        try {
          await page.setViewportSize({ width: 1280, height: 560 });
          await applyHarnessBootstrap(page, {
            storage: {
              'sniptale-locale-preference': locale,
              'sniptale-theme-preference': theme,
            },
          });
          await page.addInitScript((locale) => {
            localStorage.setItem('sniptale-locale-preference', locale);
            const canvas = document.createElement('canvas');
            canvas.width = 320;
            canvas.height = 180;
            window.__sniptaleHarnessBootstrap = {
              ...window.__sniptaleHarnessBootstrap,
              editorBootstrapPayload: { dataUrl: canvas.toDataURL(), title: 'Color row' },
            };
          }, locale);
          await page.goto(`${host.origin}${EDITOR_HARNESS_PATH}?theme=${theme}`);
          const ui = (value: string) => page.locator(`[data-ui="${value}"]`);
          await ui('editor.floating.view-controls.workspace').click();
          const row = ui('editor.workspace.background-default-row');
          const trigger = row.locator('[data-ui="shared.ui.color-selector.picker-trigger"]');
          for (const viewport of [
            { width: 1280, height: 560 },
            { width: 1920, height: 900 },
          ]) {
            await page.setViewportSize(viewport);
            await expect(trigger).toBeVisible();
            const name = (await row.locator('.sniptale-parameter-name').boundingBox())!;
            const swatch = (await trigger.boundingBox())!;
            expect(
              Math.abs(name.y + name.height / 2 - (swatch.y + swatch.height / 2))
            ).toBeLessThanOrEqual(4);
            expect(name.x + name.width).toBeLessThanOrEqual(swatch.x + 1);
            const label = row.locator('.sniptale-parameter-name > span:first-child');
            expect(await label.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
            expect(await row.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
            await page.screenshot({
              path: info.outputPath(`workspace-${viewport.width}.png`),
              fullPage: false,
            });
          }
          await trigger.click();
          const picker = ui('shared.ui.color-selector.picker');
          await expect(picker).toBeVisible();
          await picker
            .getByRole('button', {
              name: translate('shared.ui.colorSelectorCancel', locale),
              exact: true,
            })
            .click();
          await expect(picker).toHaveCount(0);
        } finally {
          await new Promise<void>((resolve, reject) =>
            host.server.close((error) => (error ? reject(error) : resolve()))
          );
        }
      }
    );
  }
}
