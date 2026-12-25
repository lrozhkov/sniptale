import { expect, type Page } from '@playwright/test';

/** Enter the other workspace through the actual project menu. Tour-only projects start there. */
export async function switchScenarioMode(page: Page, mode: 'tour' | 'guide') {
  const editor = page.locator('.guide-page[data-project-mode]');
  await expect(editor).toBeVisible();
  if ((await editor.getAttribute('data-project-mode')) === mode) return;
  await editor.locator('[data-primary-menu]').click();
  const name =
    mode === 'tour'
      ? /^(Switch to tour|Перейти к туру)$/
      : /^(Switch to guide|Перейти к руководству)$/;
  await page.getByRole('menuitem', { name }).click();
  await expect(editor).toHaveAttribute('data-project-mode', mode);
}

/** Open the project media drawer through the primary menu. */
export async function openProjectMedia(page: Page) {
  await page.locator('[data-primary-menu]').click();
  await page.getByRole('menuitem', { name: /^(Материалы проекта|Project media)$/ }).click();
}
