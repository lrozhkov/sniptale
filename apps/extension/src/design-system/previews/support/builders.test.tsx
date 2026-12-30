// @vitest-environment jsdom

import { act, type ReactNode, isValidElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { buildAnnotatableImageSurfaceSharedPreviews } from '../annotatable-image-surface/design-system';
import { buildCompactInspectorControlsSharedPreviews } from '../compact-inspector-controls/design-system';
import { buildEditorChromeSharedPreviews } from '../editor-chrome/design-system';
import { buildInspectorShellSharedPreviews } from '../inspector-shell/design-system';
import { buildPopupActionButtonSharedPreviews } from '../popup-shell/action-button/design-system';
import { buildPopupFooterSharedPreviews } from '../popup-shell/footer/preview';
import { buildPopupSelectSharedPreviews } from '../popup-shell/select/design-system';

import { prepareTranslations, type AppLocale } from '../../../platform/i18n';
import { catalogFixtureMessages } from '../../../platform/i18n/catalog-fixture.test-support';
vi.mock('../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: async (locale: AppLocale) => catalogFixtureMessages(locale),
}));

beforeAll(async () => {
  await prepareTranslations('design-system', 'en');
  await prepareTranslations('design-system', 'ru');
});

function expectPreviewShapes(
  previews: Array<{
    previewId: string;
    componentId: string;
    variantId: string;
    preview: React.ReactNode;
  }>,
  expectedPreviewIds: string[]
) {
  expect(previews.map((preview) => preview.previewId)).toEqual(expectedPreviewIds);
  expect(previews.every((preview) => isValidElement(preview.preview))).toBe(true);
}

function expectElementAt<T>(items: T[], index: number, label: string): T {
  const item = items[index];
  if (!item) {
    throw new Error(`Expected ${label}`);
  }

  return item;
}

function verifiesEditorChromePreviews() {
  const previews = buildEditorChromeSharedPreviews('en');

  expectPreviewShapes(previews, [
    'shared.ui.editor-chrome.toolbar',
    'shared.ui.editor-chrome.layer-actions',
    'shared.ui.editor-chrome.autosave',
    'shared.ui.editor-chrome.back',
  ]);
  expect(
    renderToStaticMarkup(expectElementAt(previews, 0, 'editor chrome toolbar preview').preview)
  ).toContain('design-system.editor-chrome.toolbar-preview');
  expect(
    renderToStaticMarkup(expectElementAt(previews, 1, 'editor chrome layer preview').preview)
  ).toContain('design-system.editor-chrome.layer-actions-preview');
}

function verifiesCompactInspectorControlsPreviews() {
  const previews = buildCompactInspectorControlsSharedPreviews('en');

  expectPreviewShapes(previews, [
    'shared.ui.compact-inspector-controls.searchable-select',
    'shared.ui.compact-inspector-controls.dimensions',
    'shared.ui.compact-inspector-controls.toolbar-values',
    'shared.ui.compact-inspector-controls.stepper',
    'shared.ui.compact-inspector-controls.slider-input',
    'shared.ui.compact-inspector-controls.segments',
    'shared.ui.compact-inspector-controls.alpha',
    'shared.ui.compact-inspector-controls.paint',
    'shared.ui.compact-inspector-controls.input',
    'shared.ui.compact-inspector-controls.text-field',
    'shared.ui.compact-inspector-controls.select',
    'shared.ui.compact-inspector-controls.select-field',
    'shared.ui.compact-inspector-controls.panel-header',
    'shared.ui.compact-inspector-controls.numeric-row',
    'shared.ui.compact-inspector-controls.check-row',
    'shared.ui.compact-inspector-controls.toggle-row',
    'shared.ui.compact-inspector-controls.toggle-grid',
    'shared.ui.compact-inspector-controls.preset-list',
    'shared.ui.compact-inspector-controls.curve',
    'shared.ui.compact-inspector-controls.reference-panel',
  ]);
}

function verifiesAnnotatableImageSurfacePreviews() {
  const previews = buildAnnotatableImageSurfaceSharedPreviews('ru');

  expectPreviewShapes(previews, [
    'shared.ui.annotatable-image-surface.surface',
    'shared.ui.annotatable-image-surface.toolbar',
  ]);
}

function verifiesInspectorShellPreviews() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const previews = buildInspectorShellSharedPreviews('en');

  expectPreviewShapes(previews, ['shared.ui.inspector-shell.collapsible-panel']);

  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);

  try {
    act(() => {
      root.render(expectElementAt(previews, 0, 'inspector shell collapsible preview').preview);
    });

    const summary = () =>
      host.querySelector('[data-ui="design-system.inspector-shell.workspace-summary"]')
        ?.textContent;
    const collapseButton = () =>
      host.querySelector<HTMLButtonElement>(
        '[data-ui="design-system.inspector-shell.collapse-action"]'
      );
    const expandButton = () =>
      host.querySelector<HTMLButtonElement>(
        '[data-ui="design-system.inspector-shell.expand-action"]'
      );
    const resetButton = () =>
      host.querySelector<HTMLButtonElement>(
        '[data-ui="design-system.inspector-shell.reset-action"]'
      );

    expect(summary()).toContain('Background & frame');
    expect(summary()).toContain('Mode: expanded');
    expect(resetButton()?.disabled).toBe(true);

    const layersButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Layers')
    );
    expect(layersButton).toBeTruthy();
    act(() => {
      layersButton?.click();
    });
    expect(summary()).toContain('Layers');
    expect(resetButton()?.disabled).toBe(false);

    const gridButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Alignment grid')
    );
    act(() => {
      gridButton?.click();
    });
    expect(summary()).toContain('Grid on');

    act(() => {
      collapseButton()?.click();
    });
    expect(summary()).toContain('Mode: compact rail');
    expect(
      host.querySelector('[data-ui="design-system.inspector-shell.compact-rail"]')
    ).not.toBeNull();
    expect(expandButton()?.getAttribute('aria-expanded')).toBe('false');

    const compactExportButton = host.querySelector<HTMLButtonElement>('button[title="Export"]');
    act(() => {
      compactExportButton?.click();
    });
    expect(summary()).toContain('Export');

    act(() => {
      resetButton()?.click();
    });
    expect(summary()).toContain('Background & frame');
    expect(summary()).toContain('Mode: expanded');
    expect(summary()).toContain('Grid off');
    expect(resetButton()?.disabled).toBe(true);
  } finally {
    act(() => {
      root.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
  }
}

function renderInDom(node: ReactNode, callback: (host: HTMLDivElement) => void) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);

  try {
    act(() => {
      root.render(node);
    });
    callback(host);
  } finally {
    act(() => {
      root.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
  }
}

function verifiesPopupActionButtonPreviews() {
  const previews = buildPopupActionButtonSharedPreviews('ru');

  expectPreviewShapes(previews, ['shared.ui.popup-action-button.actions']);

  renderInDom(expectElementAt(previews, 0, 'popup action button bar preview').preview, (host) => {
    const buttons = Array.from(
      host.querySelectorAll<HTMLButtonElement>('[data-ui="shared.ui.popup-action-button"]')
    );
    const feedback = () =>
      host.querySelector('[data-ui="design-system.popup-action-button.feedback"]')?.textContent;

    expect(buttons).toHaveLength(3);
    expect(buttons[2]?.querySelector('.sr-only')?.textContent).toBe('Отменить');
    expect(buttons[2]?.getAttribute('data-popup-hint')).toBe('Отменить');

    act(() => {
      buttons[0]?.click();
    });
    expect(feedback()).toContain('паузу');
    expect(buttons[0]?.textContent).toContain('Продолжить');

    act(() => {
      buttons[1]?.click();
    });
    expect(feedback()).toContain('Остановка');

    act(() => {
      buttons[2]?.click();
    });
    expect(feedback()).toContain('Отмена');
  });
}

function verifiesPopupFooterPreviews() {
  const previews = buildPopupFooterSharedPreviews('en');

  expectPreviewShapes(previews, [
    'shared.ui.popup-footer-action.actions',
    'shared.ui.popup-footer.default',
    'shared.ui.popup-footer.status',
  ]);

  renderInDom(expectElementAt(previews, 0, 'popup footer actions preview').preview, (host) => {
    const buttons = Array.from(
      host.querySelectorAll<HTMLButtonElement>('[data-ui="shared.ui.popup-footer-action"]')
    );
    const feedback = () =>
      host.querySelector('[data-ui="design-system.popup-footer-action.feedback"]')?.textContent;

    expect(buttons).toHaveLength(2);
    expect(buttons[1]?.querySelector('.sr-only')?.textContent).toBe('GitHub');
    expect(buttons[1]?.getAttribute('data-popup-hint')).toBe('GitHub');

    act(() => {
      buttons[0]?.click();
    });
    expect(feedback()).toContain('Extension settings');

    act(() => {
      buttons[1]?.click();
    });
    expect(feedback()).toContain('GitHub');
  });

  renderInDom(expectElementAt(previews, 1, 'default footer preview').preview, (host) => {
    const settingsButton = host.querySelector<HTMLButtonElement>(
      '[data-ui="popup.footer.settings-button"]'
    );
    const githubButton = host.querySelector<HTMLButtonElement>(
      '[data-ui="popup.footer.github-button"]'
    );
    const feedback = () =>
      host.querySelector('[data-ui="design-system.popup-footer.feedback"]')?.textContent;

    act(() => {
      settingsButton?.click();
    });
    expect(feedback()).toContain('Extension settings');

    act(() => {
      githubButton?.click();
    });
    expect(feedback()).toContain('GitHub');
  });

  expect(
    renderToStaticMarkup(expectElementAt(previews, 2, 'status footer preview').preview)
  ).toContain('role="status"');
}

function verifiesPopupSelectPreviews() {
  const previews = buildPopupSelectSharedPreviews('ru');

  expectPreviewShapes(previews, ['shared.ui.popup-select.default']);
  const markup = renderToStaticMarkup(expectElementAt(previews, 0, 'popup select preview').preview);
  expect(markup).toContain('shared.ui.popup-select');
  expect(markup).toContain('Закреплённые элементы');
  expect(markup).toContain('Один раз');
}

describe('shared design-system preview builders', () => {
  it(
    'builds localized AnnotatableImageSurface previews from shared preview ownership',
    verifiesAnnotatableImageSurfacePreviews
  );
  it(
    'builds localized EditorChrome previews from shared preview ownership',
    verifiesEditorChromePreviews
  );
  it(
    'builds localized CompactInspectorControls previews from shared preview ownership',
    verifiesCompactInspectorControlsPreviews
  );
  it(
    'builds localized InspectorShell previews from shared preview ownership',
    verifiesInspectorShellPreviews
  );
  it(
    'builds localized PopupActionButton previews from shared preview ownership',
    verifiesPopupActionButtonPreviews
  );
  it(
    'builds localized PopupFooter previews from shared preview ownership',
    verifiesPopupFooterPreviews
  );
  it(
    'builds localized PopupSelect previews from shared preview ownership',
    verifiesPopupSelectPreviews
  );
});
