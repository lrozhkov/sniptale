import type { Page } from '@playwright/test';
import { expect, test } from '../support/extension-fixture';
import { openDesignReview } from './extension-critical-page-toolbar.helpers';

const ui = (page: Page, id: string) => page.locator(`[data-ui="${id}"]`);
const total = 50;
const target = (page: Page, index: number) => page.locator(`#review-scale-${index}`);

async function addComment(page: Page, index: number): Promise<void> {
  const element = target(page, index);
  await element.scrollIntoViewIfNeeded();
  const box = await element.boundingBox();
  if (!box) throw new Error(`Review target ${index} is not visible`);
  // Review intentionally owns the page hit target; use an actual pointer click.
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const popover = ui(page, 'content.design-review.popover');
  const text = popover.getByRole('textbox', { name: /Element comment|Комментарий к элементу/u });
  await text.fill(`Scale fixture feedback ${index}.`);
  await text.press('Enter');
  await expect(popover).toBeHidden();
}

test.setTimeout(360_000);

test('Design Review remains interactive with 50 real comments and resets numbering', async ({
  context,
  extensionId,
  hostOrigin,
}, info) => {
  const { page, popup } = await openDesignReview(context, extensionId, hostOrigin, {
    width: 1280,
    height: 720,
  });
  try {
    await page.evaluate((count) => {
      const fixture = document.createElement('section');
      fixture.id = 'review-scale-fixture';
      fixture.style.cssText =
        'display:grid;grid-template-columns:repeat(4,1fr);gap:24px;margin:420px 60px 60px 430px;';
      for (let index = 1; index <= count + 1; index++) {
        const button = document.createElement('button');
        button.id = `review-scale-${index}`;
        button.textContent = `Review target ${index}`;
        button.style.cssText = 'width:100%;height:84px;font:16px sans-serif;';
        fixture.append(button);
      }
      document.body.append(fixture);
    }, total);

    const commentTool = ui(page, 'content.toolbar.review-tool.comment');
    if ((await commentTool.getAttribute('aria-pressed')) !== 'true') await commentTool.click();
    for (let index = 1; index <= total; index++) {
      await addComment(page, index);
    }

    await page.evaluate(() => scrollTo(0, 0));
    const panel = ui(page, 'content.design-review.feedback-panel');
    if (!(await panel.isVisible()))
      await ui(page, 'content.toolbar.design-review-panel-button').click();
    const count = ui(page, 'content.design-review.feedback-count');
    const rows = ui(page, 'content.design-review.feedback-item');
    const list = ui(page, 'content.design-review.feedback-list');
    await expect(count).toHaveText(String(total));
    await expect.poll(() => rows.count()).toBeLessThanOrEqual(25);
    expect(await rows.count()).toBeGreaterThan(0);

    // Performance metrics are renderer counters, not a wall-clock benchmark. A stable
    // page should not create dozens of layouts while no interaction is occurring.
    const cdp = await context.newCDPSession(page);
    try {
      await cdp.send('Performance.enable');
      await page.waitForTimeout(300);
      const before = await cdp.send('Performance.getMetrics');
      await page.waitForTimeout(2000);
      const after = await cdp.send('Performance.getMetrics');
      const counter = (metrics: typeof before.metrics, name: string) =>
        metrics.find((metric) => metric.name === name)?.value ?? 0;
      const layoutDelta =
        counter(after.metrics, 'LayoutCount') - counter(before.metrics, 'LayoutCount');
      const recalcDelta =
        counter(after.metrics, 'RecalcStyleCount') - counter(before.metrics, 'RecalcStyleCount');
      await info.attach('review-idle-counters.json', {
        body: JSON.stringify({ total, layoutDelta, recalcDelta }),
        contentType: 'application/json',
      });
      expect(layoutDelta).toBeLessThan(25);
      expect(recalcDelta).toBeLessThan(35);
    } finally {
      await cdp.detach();
    }

    // Scroll to the last row and back, then use search to reach an item irrespective
    // of which virtual window is currently mounted.
    await list.evaluate((element) => (element.scrollTop = element.scrollHeight));
    await expect(rows.last()).toContainText('Scale fixture feedback 50.');
    await list.evaluate((element) => (element.scrollTop = 0));
    await expect(rows.first()).toContainText('Scale fixture feedback 1.');
    await panel.getByRole('button', { name: /Find feedback|Найти замечание/u }).click();
    const search = panel.getByRole('textbox', { name: /Find feedback|Найти замечание/u });
    await search.fill('Scale fixture feedback 25.');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('Scale fixture feedback 25.');
    await rows.first().hover();
    await rows
      .first()
      .getByRole('button', { name: /Delete feedback|Удалить отзыв/u })
      .click();
    await expect(rows).toHaveCount(1);
    await ui(page, 'content.design-review.inline-delete-confirm').click();
    await expect(rows).toHaveCount(0);
    await panel.getByRole('button', { name: /Undo deletion|Отменить удаление/u }).click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('Scale fixture feedback 25.');
    await panel.getByRole('button', { name: /Close search|Закрыть поиск/u }).click();
    await expect(count).toHaveText(String(total));

    await ui(page, 'content.design-review.feedback-clear').click();
    const confirmation = page.getByRole('alertdialog');
    await expect(confirmation).toBeVisible();
    await expect(confirmation).toContainText(String(total));
    await confirmation
      .getByRole('button', { name: /Clear all feedback|Удалить все отзывы/u })
      .click();
    await expect(count).toHaveText('0');
    await expect(rows).toHaveCount(0);
    await expect(ui(page, 'content.annotation-marker')).toHaveCount(0);

    // A new comment after Clear All starts at #1, not the former high-water mark.
    await addComment(page, total + 1);
    await expect(count).toHaveText('1');
    await expect(rows.first()).toContainText('Scale fixture feedback 51.');
    await expect(rows.first()).toContainText('#1');
  } finally {
    await page.close();
    await popup.close();
  }
});
