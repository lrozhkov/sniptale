import { expect, type Page } from '@playwright/test';

/** All four floating bars may reflow to different rows; no viewport overflow or two-axis intersection is valid. */
export async function expectImageEditorToolbarGeometry(page: Page): Promise<void> {
  const barIds = [
    'editor.floating.document-bar.surface',
    'editor.floating.tool-rail',
    'editor.floating.view-controls',
    'editor.floating.tool-rail.history',
  ];
  await expect
    .poll(() =>
      page.evaluate((ids) => {
        const failures: string[] = [];
        const bars = ids.flatMap((id) => {
          const rect = document.querySelector('[data-ui="' + id + '"]')?.getBoundingClientRect();
          if (!rect || rect.width === 0 || rect.height === 0) {
            failures.push(id + ' missing or empty');
            return [];
          }
          if (
            rect.left < -1 ||
            rect.top < -1 ||
            rect.right > window.innerWidth + 1 ||
            rect.bottom > window.innerHeight + 1
          ) {
            failures.push(id + ' outside viewport');
          }
          return [{ id, rect }];
        });
        for (let index = 0; index < bars.length; index += 1) {
          const first = bars[index]!;
          for (const second of bars.slice(index + 1)) {
            const overlapX =
              Math.min(first.rect.right, second.rect.right) -
              Math.max(first.rect.left, second.rect.left);
            const overlapY =
              Math.min(first.rect.bottom, second.rect.bottom) -
              Math.max(first.rect.top, second.rect.top);
            if (overlapX > 1 && overlapY > 1) {
              failures.push(first.id + ' overlaps ' + second.id);
            }
          }
        }
        return failures;
      }, barIds)
    )
    .toEqual([]);
}
