import { expect } from '@playwright/test';
import { test } from '../support/extension-fixture';
import { openVisualHarness, createPageIssueCollector } from './scenario-editor-visual.helpers';
import { switchScenarioMode } from './scenario-mode';

test('tour header collapses labels in priority order and keeps commands on one row', async ({
  page,
  hostOrigin,
}, testInfo) => {
  const issues = createPageIssueCollector(page);
  await openVisualHarness(page, hostOrigin, 'dark', 'ru', { width: 1920, height: 900 }, 'compare', {
    tourFixture: '1',
  });
  await switchScenarioMode(page, 'tour');
  const header = page.locator('.guide-page-header');
  await expect(header.locator('.tour-header-controls')).toBeVisible();
  for (const width of [1920, 1600, 1440, 1280, 1920]) {
    await page.setViewportSize({ width, height: width === 1280 ? 560 : 900 });
    await expect
      .poll(() => header.evaluate((node) => node.scrollWidth <= node.clientWidth))
      .toBe(true);
    await expect(header).not.toHaveAttribute('data-wrapped');
    const metrics = await header.evaluate((node) => {
      const actions = [...node.querySelectorAll<HTMLElement>('[data-header-collapse]')].sort(
        (a, b) => Number(a.dataset['headerCollapse']) - Number(b.dataset['headerCollapse'])
      );
      return {
        hidden: actions.map((button) => button.hasAttribute('data-icon-only')),
        centers: [...node.querySelectorAll<HTMLElement>('.sniptale-glass-toolbar-button')]
          .filter((button) => button.getClientRects().length > 0)
          .map((button) => {
            const { top, height } = button.getBoundingClientRect();
            return top + height / 2;
          }),
      };
    });
    expect(Math.max(...metrics.centers) - Math.min(...metrics.centers)).toBeLessThanOrEqual(1);
    let visible = false;
    for (const hidden of metrics.hidden) {
      if (!hidden) visible = true;
      if (visible) expect(hidden).toBe(false);
    }
    if (width === 1280) {
      expect(metrics.hidden.some(Boolean)).toBe(true);
      for (const command of await header.locator('[data-header-collapse][data-icon-only]').all()) {
        await expect(command).toHaveAccessibleName(/\S/);
      }
      await page.screenshot({
        path: testInfo.outputPath('tour-header-one-row-minimum-center.png'),
        fullPage: false,
      });
    }
  }
  await page
    .locator('#guide-inspector-panel')
    .getByRole('button', { name: 'Закрыть', exact: true })
    .click();
  await page
    .locator('#guide-library-panel')
    .getByRole('button', { name: 'Закрыть', exact: true })
    .click();
  await expect.poll(() => header.locator('[data-header-collapse][data-icon-only]').count()).toBe(0);
  issues.assertClean();
});
