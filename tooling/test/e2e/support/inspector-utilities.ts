import { expect, type Locator, type Page } from '@playwright/test';

/** The Style lane has its own workspace when tracks belong to a sequence. */
export async function openGalleryStyleTrack(dialog: Locator) {
  const style = dialog
    .locator('[data-review-header-track="style"] [data-review-track-select]')
    .first();
  const source = dialog
    .locator('[data-review-header-track="source"] [data-review-track-select]')
    .first();
  await ((await style.isVisible()) ? style : source).click();
  const workspace = dialog.locator('[data-ui="gallery.videoReview.trackWorkspace"]:visible');
  await expect(workspace.locator('[role="tab"][aria-controls$="-header"]')).toBeVisible();
  return workspace;
}

export async function openGalleryProjectTab(
  dialog: Locator,
  id: 'canvas' | 'watermark' | 'presentation'
) {
  await dialog.locator('[data-ui="gallery.videoReview.previewSettings"]').first().click();
  await dialog.locator(`[role="tab"][aria-controls$="-project-${id}"]:visible`).click();
}

/** Background belongs to Composition for sequences, or to Canvas for standalone sources. */
export async function openGalleryPreviewBackgroundInspector(dialog: Locator) {
  const composition = dialog
    .locator('[data-review-header-track="composition"] [data-review-track-select]')
    .first();
  if (await composition.isVisible()) {
    await composition.click();
    await dialog.locator('[role="tab"][aria-controls$="-sequence-background"]:visible').click();
  } else {
    await openGalleryProjectTab(dialog, 'canvas');
  }
  const background = dialog.locator('[data-ui="gallery.videoReview.backgroundInspector"]:visible');
  await expect(background).toBeVisible();
  return background;
}

/** Use the timeline menu unless the export inspector is already visible. */
export async function openReviewExport(page: Page) {
  const section = page.locator('[data-ui="gallery.videoReview.exportSection"]');
  if (await section.isVisible()) return;
  await page.locator('[data-ui="gallery.videoReview.moreActions"]').click();
  await page.locator('[data-ui="gallery.videoReview.openExport"]').click();
  await expect(section).toBeVisible();
}

/** Enter the preview diagnostics group without closing a previously restored choice. */
export async function openPreviewDiagnostics(panel: Locator) {
  const details = panel
    .locator('details')
    .filter({ has: panel.page().locator('[data-ui="gallery.videoReview.previewHelp"]') })
    .last();
  await expect(details).toBeAttached();
  if (!(await details.evaluate((node: HTMLDetailsElement) => node.open))) {
    await details.locator(':scope > summary').click();
  }
  await expect(details).toHaveAttribute('open', '');
}

/** Operates the accepted property through its measured segments or dropdown presentation. */
export async function chooseInspectorValue(
  page: Page,
  owner: Locator,
  label: string,
  value: string
) {
  await page.evaluate(() => document.fonts.ready);
  const radios = owner.getByRole('radiogroup', { name: label, exact: true });
  if (await radios.count()) {
    await radios.getByRole('radio', { name: value, exact: true }).click();
    return;
  }
  const group = owner.getByRole('group', { name: label, exact: true });
  if (await group.count()) {
    await group.getByRole('button', { name: value, exact: true }).click();
    return;
  }
  await owner.getByRole('button', { name: label, exact: true }).click();
  await page.getByRole('option', { name: value, exact: true }).click();
}

/** Read the selected value even when a narrow inspector switches from segments to a menu. */
export async function expectInspectorValue(owner: Locator, label: string, value: string) {
  const group = owner.getByRole('group', { name: label, exact: true });
  const selected = group.getByRole('button', { name: value, pressed: true, exact: true });
  const menu = owner.getByRole('button', { name: label, exact: true }).filter({ hasText: value });
  await expect(selected.or(menu)).toBeVisible();
  await expect(selected.or(menu)).toHaveText(value);
}

/** Shared rendered contract for the inspector's non-editing icon actions. */
export async function checkInspectorUtility(
  page: Page,
  button: Locator,
  radius: '4px' | '6px' = '6px',
  colorRole: 'muted' | 'secondary' = 'muted',
  outlineWidth: '1px' | '2px' = '2px'
) {
  await page.mouse.move(0, 0);
  const muted = await button.evaluate((node, role) => {
    const probe = document.createElement('span');
    probe.style.color = `var(--sniptale-color-text-${role})`;
    node.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, colorRole);
  await expect(button).toHaveCSS('width', '28px');
  await expect(button).toHaveCSS('height', '28px');
  await expect(button).toHaveCSS('border-radius', radius);
  await expect(button).toHaveCSS('color', muted);
  await expect(button).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await button.hover();
  await expect(button).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
  await expect(button).not.toHaveCSS('color', muted);
  await page.mouse.down();
  await expect(button).toHaveCSS('transform', 'none');
  await page.mouse.move(0, 0);
  await page.mouse.up();
  await button.focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(button).toBeFocused();
  await expect(button).toHaveCSS('outline-style', 'solid');
  await expect(button).toHaveCSS('outline-width', outlineWidth);
  await button.evaluate((node: HTMLButtonElement) => node.blur());
}

/** Labels may wrap at words, but a value must not squeeze them into letter columns. */
export async function checkInspectorLabels(panel: Locator) {
  const cramped = () =>
    panel
      .locator(
        '[data-ui="shared.ui.compact-inspector.select-field"] > span:first-child, ' +
          '[data-ui="shared.ui.compact-inspector.color-field"] > span:first-child, ' +
          '.guide-inspector-panel span:has(+ [data-ui="shared.ui.compact-select"]), ' +
          '[data-ui="shared.ui.compact-select"] > button .truncate'
      )
      .evaluateAll((labels) =>
        labels
          .filter((label) => {
            if (!label.getClientRects().length) return false;
            const style = getComputedStyle(label);
            const context = document.createElement('canvas').getContext('2d')!;
            context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
            const longestWord = Math.max(
              ...(label.textContent ?? '')
                .split(/\s+/)
                .map((word) => context.measureText(word).width)
            );
            return label.getBoundingClientRect().width + 1 < longestWord;
          })
          .map((label) => label.textContent)
      );
  await expect.poll(cramped).toEqual([]);
}

/** Verifies bundled glyphs on the control's real text nodes, including native editor shadow DOM. */
export async function checkInspectorPaintedFont(page: Page, target: Locator, kind: string) {
  if (
    await target.evaluate(
      (node) => node.matches('input[type="range"]') && node.closest('.opacity-field') !== null
    )
  ) {
    target = target
      .locator('xpath=ancestor::*[contains(@class, "opacity-field")]')
      .locator('.opacity-value');
  }
  await target.scrollIntoViewIfNeeded();
  await target.evaluate(
    (node, value) => node.setAttribute('data-inspector-audit-font', value),
    kind
  );
  const session = await page.context().newCDPSession(page);
  try {
    await session.send('DOM.enable');
    await session.send('CSS.enable');
    const { root } = await session.send('DOM.getDocument');
    const { nodeId } = await session.send('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: `[data-inspector-audit-font="${kind}"]`,
    });
    let { fonts } = await session.send('CSS.getPlatformFontsForNode', { nodeId });
    if (kind === 'input' || fonts.length === 0) {
      const { node } = await session.send('DOM.describeNode', { nodeId, depth: -1, pierce: true });
      const textElements = (current: typeof node): number[] => {
        const ownsText =
          current.nodeType === 1 &&
          current.children?.some(
            (child) => child.nodeType === 3 && child.nodeValue.trim().length > 0
          );
        return [
          ...(ownsText ? [current.backendNodeId] : []),
          ...(current.children ?? []).flatMap(textElements),
          ...(current.shadowRoots ?? []).flatMap(textElements),
        ];
      };
      const backendNodeIds =
        kind === 'input'
          ? (node.shadowRoots ?? [])
              .filter((shadow) => shadow.shadowRootType === 'user-agent')
              .flatMap(textElements)
          : textElements(node);
      expect(
        backendNodeIds,
        'The inspected control must contain actual painted text'
      ).not.toHaveLength(0);
      const { nodeIds } = await session.send('DOM.pushNodesByBackendIdsToFrontend', {
        backendNodeIds,
      });
      expect(nodeIds.every((id) => id > 0)).toBe(true);
      const results = await Promise.all(
        nodeIds.map((id) => session.send('CSS.getPlatformFontsForNode', { nodeId: id }))
      );
      fonts = results.flatMap((result) => result.fonts);
    }
    const expectedFamily = kind === 'input' ? 'Golos Text VF' : 'Golos UI VF';
    expect(
      fonts.some(
        (font) => font.isCustomFont && font.familyName === expectedFamily && font.glyphCount > 0
      ),
      `${kind}: ${JSON.stringify(fonts)}`
    ).toBe(true);
  } finally {
    await session.detach();
    await target.evaluate((node) => node.removeAttribute('data-inspector-audit-font'));
  }
}

/** Verifies visible parameter controls have names and fit their owning rows. */
export async function checkInspectorParameterRows(panel: Locator) {
  const fields = panel
    .locator('.sniptale-parameter-row')
    .locator(
      'input:not([type="hidden"]), textarea, [role="switch"], [role="slider"], ' +
        '[data-ui="shared.ui.compact-select"] > button, [data-ui="shared.ui.compact-inspector.segmented-row"]'
    );
  const observations = await fields.evaluateAll((nodes) =>
    nodes
      .filter((node) => node.getClientRects().length > 0)
      .map((node) => {
        const row = node.closest('.sniptale-parameter-row')!;
        const bounds = node.getBoundingClientRect();
        const parent = row.getBoundingClientRect();
        const ids = node.getAttribute('aria-labelledby')?.split(/\s+/u) ?? [];
        const labels =
          node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement
            ? [...(node.labels ?? [])].map((label) => label.textContent ?? '').join(' ')
            : '';
        return {
          name:
            node.getAttribute('aria-label') ||
            ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ') ||
            labels,
          owner: row.getAttribute('data-ui'),
          left: bounds.left - parent.left,
          right: parent.right - bounds.right,
        };
      })
  );
  for (const field of observations) {
    expect(field.name.trim(), JSON.stringify(field)).not.toBe('');
    expect(field.left, JSON.stringify(field)).toBeGreaterThanOrEqual(-1);
    expect(field.right, JSON.stringify(field)).toBeGreaterThanOrEqual(-1);
  }
}
