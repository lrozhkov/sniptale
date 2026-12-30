import { expect, test } from '@playwright/test';
import { EDITOR_HARNESS_PATH } from '../extension-critical.helpers';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { startHostServer } from '../support/host-server';

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(
    `expanded image inspector toolbar fits at ${viewport.name}`,
    { tag: '@bench-windows' },
    async ({ page }, info) => {
      const host = await startHostServer();
      try {
        await page.setViewportSize(viewport.size);
        const locale = viewport.name === '1280x560' ? 'ru' : 'en';
        const theme = locale === 'ru' ? 'light' : 'dark';
        await page.addInitScript(
          ({ locale, theme }) => {
            localStorage.setItem('sniptale-locale-preference', locale);
            const canvas = document.createElement('canvas');
            canvas.width = 320;
            canvas.height = 180;
            window.__sniptaleHarnessBootstrap = {
              storage: {
                'sniptale-locale-preference': locale,
                'sniptale-theme-preference': theme,
              },
              editorBootstrapPayload: { dataUrl: canvas.toDataURL(), title: 'Inspector toolbar' },
            };
          },
          { locale, theme }
        );
        const ui = (value: string) => page.locator(`[data-ui="${value}"]`);
        const canvasSize = ui('editor.floating.layers.mode.canvas-size');
        const panel = ui('editor.floating.layers-panel');
        const toolbar = panel.getByRole('toolbar');
        const collapse = ui('editor.floating.layers.collapse-button');
        await page.goto(`${host.origin}${EDITOR_HARNESS_PATH}?theme=${theme}`);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await expect
          .poll(() =>
            page.evaluate(() => window.__sniptaleEditorHarness?.getCanvasObjects().length ?? 0)
          )
          .toBeGreaterThan(0);
        if (await ui('editor.floating.layers-collapsed-toolbar').isVisible()) {
          await ui('editor.floating.layers.mode.layers').click();
        }
        const buttons = toolbar.getByRole('button');
        await expect(buttons).toHaveCount(10);
        await page.screenshot({
          path: info.outputPath('expanded-inspector.png'),
          fullPage: false,
          animations: 'disabled',
        });
        const fit = await toolbar.evaluate((node) => {
          const toolbarBounds = node.getBoundingClientRect();
          const buttons = [...node.querySelectorAll('button')];
          const first = buttons[0]!.getBoundingClientRect();
          const last = buttons.at(-1)!.getBoundingClientRect();
          return {
            leftInset: first.left - toolbarBounds.left,
            rightInset: toolbarBounds.right - last.right,
            topInset: first.top - toolbarBounds.top,
            horizontalOverflow: [node, ...node.querySelectorAll('div')].some(
              (element) => element.scrollWidth > element.clientWidth
            ),
            allButtonsFit: buttons.every((button) => {
              const bounds = button.getBoundingClientRect();
              return (
                bounds.width >= 32 &&
                bounds.height >= 32 &&
                bounds.left >= toolbarBounds.left - 1 &&
                bounds.right <= toolbarBounds.right + 1 &&
                Math.abs(bounds.top - first.top) <= 1
              );
            }),
          };
        });
        expect(fit).toEqual({
          leftInset: 6,
          rightInset: 6,
          topInset: 8,
          horizontalOverflow: false,
          allButtonsFit: true,
        });

        await ui('editor.floating.layers.mode.image-size').focus();
        await page.keyboard.press('ArrowRight');
        await expect(canvasSize).toBeFocused();
        await canvasSize.press('Enter');
        await expect(canvasSize).toHaveAttribute('aria-pressed', 'true');
        await collapse.click();
        await expect(panel).toBeHidden();
        await canvasSize.click();
        await expect(panel).toBeVisible();
        await expect(canvasSize).toHaveAttribute('aria-pressed', 'true');

        if (viewport.name === '1280x560') {
          const workspace = page.locator('.sniptale-image-page');
          for (const width of [1279, 721, 720, 719]) {
            await page.setViewportSize({ width, height: viewport.size.height });
            await expect
              .poll(() => workspace.evaluate((node) => node.scrollWidth - node.clientWidth))
              .toBe(0);
            await expect(collapse).toBeInViewport({ ratio: 1 });
            await expect(canvasSize).toBeInViewport({ ratio: 1 });
          }
        }
      } finally {
        await new Promise<void>((resolve, reject) =>
          host.server.close((error) => (error ? reject(error) : resolve()))
        );
      }
    }
  );
}
