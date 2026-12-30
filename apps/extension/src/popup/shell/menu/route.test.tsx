// @vitest-environment jsdom
import {
  loadPopupCatalogFixture,
  preparePopupTranslations,
} from '../../catalog-fixture.test-support';
vi.mock('../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadPopupCatalogFixture>[0]) =>
    loadPopupCatalogFixture(locale),
}));
beforeAll(preparePopupTranslations);

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MenuRoute } from './route';

const mocks = vi.hoisted(() => ({
  activeTabCapabilities: {
    screenshotMode: { reason: null as string | null },
    videoByMode: {
      SCREEN: { reason: null as string | null },
      TAB: { reason: null as string | null },
    },
  },
  openImageEditor: vi.fn(),
  openLibrary: vi.fn(),
  openScenarioEditor: vi.fn(),
  openScreenshotMode: vi.fn(),
  openVideoEditor: vi.fn(),
  triggerScreenshotCapture: vi.fn(),
  navigateToDescriptor: vi.fn(),
  pageAccessRuntime: {
    disabledReason: null as string | null,
    error: null as string | null,
    handleRequest: vi.fn(),
    loading: false,
    pendingOperation: null as null,
    status: null as null | {
      allSitesGranted: boolean;
      currentTabActive: boolean;
      currentTabId: number;
      currentTabOrigin: string;
      siteGranted: boolean;
      supported: boolean;
    },
  },
}));

vi.mock('../../../platform/i18n/popup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n/popup')>()),
  translate: (key: string) => key,
}));
vi.mock('../tab-access/capabilities', () => ({
  useActiveTabCapabilities: () => mocks.activeTabCapabilities,
}));
vi.mock('../runtime/page-access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../runtime/page-access')>()),
  usePopupPageAccessRuntime: () => mocks.pageAccessRuntime,
}));
vi.mock('../navigation/actions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../navigation/actions')>()),
  openGithubRepository: vi.fn(),
  openImageEditor: mocks.openImageEditor,
  openLibrary: mocks.openLibrary,
  openScenarioEditor: mocks.openScenarioEditor,
  openScreenshotMode: mocks.openScreenshotMode,
  openSettings: vi.fn(),
  openVideoEditor: mocks.openVideoEditor,
  triggerScreenshotCapture: mocks.triggerScreenshotCapture,
}));
vi.mock('../footer', () => ({ default: () => <footer data-testid="menu-footer" /> }));

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.activeTabCapabilities.screenshotMode.reason = null;
  mocks.activeTabCapabilities.videoByMode.SCREEN.reason = null;
  mocks.activeTabCapabilities.videoByMode.TAB.reason = null;
  mocks.pageAccessRuntime.disabledReason = null;
  mocks.pageAccessRuntime.error = null;
  mocks.pageAccessRuntime.status = null;
  mocks.openScreenshotMode.mockResolvedValue(undefined);
  mocks.triggerScreenshotCapture.mockResolvedValue(undefined);
  container = document.createElement('div');
  root = createRoot(container);
  document.body.appendChild(container);
});

it('replaces the primary capture cards with page-access controls when the tab is inactive', async () => {
  mocks.pageAccessRuntime.disabledReason = 'popup.home.pageAccessRequired';
  mocks.pageAccessRuntime.status = {
    allSitesGranted: false,
    currentTabActive: false,
    currentTabId: 1,
    currentTabOrigin: 'https://example.test',
    siteGranted: false,
    supported: true,
  };
  act(() => root.render(<MenuRoute navigateToDescriptor={mocks.navigateToDescriptor} />));

  expect(container.querySelector('[data-ui="popup.page-access.controls"]')).not.toBeNull();
  expect(container.textContent).not.toContain('popup.home.captureVisibleLabel');
  expect(container.textContent).toContain('popup.home.enableForTab');
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

it('runs canonical transient screenshot downloads without persisting quick actions', async () => {
  act(() => root.render(<MenuRoute navigateToDescriptor={mocks.navigateToDescriptor} />));

  await act(async () => {
    container
      .querySelector<HTMLButtonElement>('[data-popup-hint="popup.home.captureFullHint"]')
      ?.click();
  });

  const pending = container.querySelector<HTMLButtonElement>(
    '[data-popup-hint="popup.home.captureFullHint"]'
  )!;
  expect(pending.dataset['hintLabel']).toBe('popup.home.capturePendingLabel');
  expect(pending.textContent).toBe(pending.dataset['hintLabel']);
  expect(pending.hasAttribute('data-hint-description')).toBe(false);
  expect(
    container
      .querySelector('[data-popup-hint="popup.home.quickEditTabHint"]')
      ?.getAttribute('data-hint-description')
  ).toBe('popup.home.capturePendingLabel');

  expect(mocks.triggerScreenshotCapture).toHaveBeenCalledWith({
    screenshotMode: 'full',
    viewportPresetId: null,
    delay: null,
    afterCapture: 'download_default',
    imageFormat: null,
    imageQuality: null,
    exitAfterCapture: false,
  });
});

it('uses the shared screenshot icon set for visible, full-page, and selection capture', async () => {
  act(() => root.render(<MenuRoute navigateToDescriptor={mocks.navigateToDescriptor} />));

  expect(
    container
      .querySelector('[data-popup-hint="popup.home.captureVisibleHint"] svg')
      ?.getAttribute('class')
  ).toContain('lucide-app-window');
  expect(
    container
      .querySelector('[data-popup-hint="popup.home.captureFullHint"] svg')
      ?.getAttribute('class')
  ).toContain('lucide-unfold-vertical');
  expect(
    container
      .querySelector('[data-popup-hint="popup.home.captureSelectionHint"] svg')
      ?.getAttribute('class')
  ).toContain('lucide-crop');
  const captureButtons = [
    'popup.home.captureVisibleHint',
    'popup.home.captureFullHint',
    'popup.home.captureSelectionHint',
  ].map((title) => container.querySelector<HTMLButtonElement>(`[data-popup-hint="${title}"]`));
  expect(captureButtons.every((button) => button?.className.includes('group '))).toBe(true);
  for (const button of captureButtons) {
    expect(button?.dataset['hintLabel']).toBe(button?.textContent);
    expect(button?.dataset['hintDescription']).toBe(button?.dataset['popupHint']);
  }
  expect(
    captureButtons.every((button) =>
      button?.querySelector('svg')?.getAttribute('class')?.includes('group-hover:scale-110')
    )
  ).toBe(true);
  expect(
    captureButtons.every((button) => button?.querySelector('span')?.className.includes('scale-'))
  ).toBe(false);
});

it('wires the workspace, direct page tools and menu-only footer', async () => {
  act(() => root.render(<MenuRoute navigateToDescriptor={mocks.navigateToDescriptor} />));

  const clickLabel = (label: string) =>
    [...container.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes(label))
      ?.click();
  act(() => {
    clickLabel('popup.home.libraryLabel');
    clickLabel('popup.home.videoEditorLabel');
    clickLabel('popup.home.imageEditorLabel');
    clickLabel('popup.home.scenarioEditorLabel');
    clickLabel('content.toolbar.drawingLabel');
    clickLabel('content.toolbar.highlighterLabel');
    clickLabel('content.toolbar.quickEditLabel');
    clickLabel('content.toolbar.designReviewLabel');
  });

  expect(mocks.openLibrary).toHaveBeenCalledWith();
  expect(mocks.openVideoEditor).toHaveBeenCalledOnce();
  expect(mocks.openImageEditor).toHaveBeenCalledOnce();
  expect(mocks.openScenarioEditor).toHaveBeenCalledOnce();
  const apps = container.querySelectorAll('[data-ui="popup.menu.workspace"] button');
  expect(apps).toHaveLength(4);
  const icons = ['library', 'image-editor', 'video-editor', 'guides-tours'];
  apps.forEach((button, index) => {
    const icon = button.querySelector('svg');
    expect(icon?.classList.contains(`lucide-iris-${icons[index]}`)).toBe(true);
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
  });
  expect(mocks.openScreenshotMode.mock.calls).toEqual([
    ['drawing'],
    ['highlighter'],
    ['quick-edit'],
    ['design-review'],
  ]);
  expect(container.querySelector('[data-ui="popup.menu.workspace"]')?.textContent).toContain(
    'popup.home.workspaceTitle'
  );
  expect(container.querySelector('[data-ui="popup.menu.tools"]')?.textContent).toContain(
    'popup.home.toolsLabel'
  );
  const toolButtons = [
    container.querySelector<HTMLButtonElement>('[data-ui="popup.menu.tool-action.drawing"]'),
    container.querySelector<HTMLButtonElement>('[data-ui="popup.menu.tool-action.highlighter"]'),
    container.querySelector<HTMLButtonElement>('[data-ui="popup.menu.tool-action.quick-edit"]'),
    container.querySelector<HTMLButtonElement>('[data-ui="popup.menu.tool-action.design-review"]'),
  ];
  expect(toolButtons.every((button) => button !== null)).toBe(true);
  const quickScenario = container.querySelector<HTMLButtonElement>(
    '[data-popup-hint="popup.home.quickEditTabHint"]'
  );
  expect(toolButtons.every((button) => button?.className === quickScenario?.className)).toBe(true);
  expect(container.querySelector('[data-ui="popup.menu.tools"] .grid')?.className).toContain(
    'grid-cols-4'
  );
  expect(container.querySelector('[data-ui="popup.menu.workspace"] .grid')?.className).toContain(
    'grid-cols-4'
  );
  expect(container.querySelectorAll('[data-ui="popup.menu.workspace"] button')).toHaveLength(4);
  expect(
    [
      ...container.querySelectorAll<HTMLButtonElement>('[data-ui="popup.menu.workspace"] button'),
    ].map((button) => button.textContent)
  ).toEqual([
    'popup.home.libraryLabel',
    'popup.home.imageEditorLabel',
    'popup.home.videoEditorLabel',
    'popup.home.scenarioEditorLabel',
  ]);
  expect(container.querySelector('[data-ui="popup.menu.content"]')?.className).toContain(
    'justify-between'
  );
  for (const selector of ['[data-ui="popup.menu.tools"]', '[data-ui="popup.menu.workspace"]']) {
    expect(container.querySelector(selector)?.className).toContain('border-t');
    expect(container.querySelector(selector)?.className).toContain('pt-2');
  }
  expect(
    [
      ...container.querySelectorAll<HTMLButtonElement>('[data-ui="popup.menu.workspace"] button'),
    ].every((button) => button.className === quickScenario?.className)
  ).toBe(true);
  expect(toolButtons.every((button) => button?.className.includes('border-0'))).toBe(true);
  expect(
    toolButtons.every((button) =>
      button?.className.includes('hover:bg-[var(--sniptale-color-surface-hover)]')
    )
  ).toBe(true);
  expect(
    toolButtons.every((button) =>
      [...(button?.querySelectorAll('svg, span') ?? [])].every(
        (content) => !content.getAttribute('class')?.includes('group-hover:-translate-y-px')
      )
    )
  ).toBe(true);
  expect(
    toolButtons.every((button) =>
      button?.querySelector('svg')?.getAttribute('class')?.includes('group-hover:scale-110')
    )
  ).toBe(true);
  expect(container.querySelector('[data-testid="menu-footer"]')).not.toBeNull();
});

it('renders page tools as disabled when the active tab cannot run them', async () => {
  mocks.activeTabCapabilities.screenshotMode.reason = 'Page unavailable';
  act(() => root.render(<MenuRoute navigateToDescriptor={mocks.navigateToDescriptor} />));

  const buttons = [
    container.querySelector<HTMLButtonElement>('[data-ui="popup.menu.tool-action.drawing"]'),
    container.querySelector<HTMLButtonElement>('[data-ui="popup.menu.tool-action.highlighter"]'),
    container.querySelector<HTMLButtonElement>('[data-ui="popup.menu.tool-action.quick-edit"]'),
    container.querySelector<HTMLButtonElement>('[data-ui="popup.menu.tool-action.design-review"]'),
  ];
  expect(buttons.every((button) => button?.disabled)).toBe(true);
  for (const button of buttons) {
    expect(button?.dataset['hintLabel']).toBe(button?.textContent);
    expect(button?.dataset['hintDescription']).toBe('Page unavailable');
  }
  expect(buttons.every((button) => button?.className.includes('disabled:opacity-45'))).toBe(true);
  act(() => buttons.forEach((button) => button?.click()));
  expect(mocks.openScreenshotMode).not.toHaveBeenCalled();
});

it('runs the secondary capture scenarios in their displayed order', async () => {
  act(() => root.render(<MenuRoute navigateToDescriptor={mocks.navigateToDescriptor} />));

  const clickLabel = (label: string) =>
    [...container.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes(label))
      ?.click();

  await act(async () => clickLabel('popup.home.quickEditTabLabel'));
  expect(mocks.triggerScreenshotCapture).toHaveBeenLastCalledWith(
    expect.objectContaining({ screenshotMode: 'visible', afterCapture: 'edit' })
  );

  act(() => root.render(<></>));
  act(() => root.render(<MenuRoute navigateToDescriptor={mocks.navigateToDescriptor} />));
  mocks.triggerScreenshotCapture.mockClear();
  await act(async () => clickLabel('popup.home.quickCopyTabLabel'));
  expect(mocks.triggerScreenshotCapture).toHaveBeenLastCalledWith(
    expect.objectContaining({
      screenshotMode: 'visible',
      afterCapture: 'copy',
      imageFormat: 'png',
    })
  );

  act(() => root.render(<></>));
  act(() => root.render(<MenuRoute navigateToDescriptor={mocks.navigateToDescriptor} />));
  mocks.triggerScreenshotCapture.mockClear();
  await act(async () => clickLabel('popup.home.quickDesktopEditLabel'));
  expect(mocks.triggerScreenshotCapture).toHaveBeenLastCalledWith(
    expect.objectContaining({
      screenshotMode: 'desktop',
      afterCapture: 'edit',
      imageFormat: null,
    })
  );

  act(() => root.render(<></>));
  act(() => root.render(<MenuRoute navigateToDescriptor={mocks.navigateToDescriptor} />));
  act(() => clickLabel('popup.home.quickRecordTabLabel'));
  expect(mocks.navigateToDescriptor).toHaveBeenCalledWith({ page: 'video', videoMode: 'TAB' });

  const quickScenarioLabels = [
    'popup.home.quickEditTabLabel',
    'popup.home.quickCopyTabLabel',
    'popup.home.quickDesktopEditLabel',
    'popup.home.quickRecordTabLabel',
  ];
  const quickScenarioGrid = [...container.querySelectorAll('div')].find((element) =>
    element.className.includes('grid-cols-4')
  );
  expect(quickScenarioGrid).toBeDefined();
  expect(
    [...(quickScenarioGrid?.querySelectorAll('button') ?? [])].map((button) => button.textContent)
  ).toEqual(quickScenarioLabels);
  expect(
    [...(quickScenarioGrid?.querySelectorAll('button') ?? [])].every((button) =>
      button.className.includes('grid-rows-[18px_24px]')
    )
  ).toBe(true);
  expect(
    [...(quickScenarioGrid?.querySelectorAll('button span') ?? [])].every((label) =>
      label.className.includes('min-h-6')
    )
  ).toBe(true);
});

it('keeps window or screen capture available when only tab capture is blocked', async () => {
  mocks.activeTabCapabilities.screenshotMode.reason = 'Tab capture blocked';
  act(() => root.render(<MenuRoute navigateToDescriptor={mocks.navigateToDescriptor} />));

  const desktopButton = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent?.includes('popup.home.quickDesktopEditLabel')
  );
  const editTabButton = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent?.includes('popup.home.quickEditTabLabel')
  );
  expect(desktopButton?.disabled).toBe(false);
  expect(editTabButton?.disabled).toBe(true);
  expect(editTabButton?.dataset['hintLabel']).toBe('popup.home.quickEditTabLabel');
  expect(editTabButton?.dataset['hintDescription']).toBe('Tab capture blocked');
  expect(desktopButton?.dataset['hintDescription']).toBe('popup.home.quickDesktopEditHint');

  await act(async () => desktopButton?.click());
  expect(mocks.triggerScreenshotCapture).toHaveBeenCalledWith(
    expect.objectContaining({ screenshotMode: 'desktop', afterCapture: 'edit' })
  );
});

it('surfaces a rejected page-tool operation through the menu alert', async () => {
  mocks.openScreenshotMode.mockRejectedValue(new Error('Toolbar unavailable'));
  act(() => root.render(<MenuRoute navigateToDescriptor={mocks.navigateToDescriptor} />));

  const toolbarButton = container.querySelector<HTMLButtonElement>(
    '[data-ui="popup.menu.tool-action.drawing"]'
  );
  await act(async () => toolbarButton?.click());

  const alertText = container.querySelector('[role="alert"]')?.textContent;
  expect(alertText).toContain('Sniptale');
  expect(alertText).not.toContain('Toolbar unavailable');
});

it('starts Screen or Window with a three-second delay', async () => {
  act(() => root.render(<MenuRoute navigateToDescriptor={mocks.navigateToDescriptor} />));
  await act(async () => {
    container
      .querySelector<HTMLButtonElement>('[data-popup-hint="popup.home.quickDesktopEditHint"]')
      ?.click();
  });
  expect(mocks.triggerScreenshotCapture).toHaveBeenCalledWith(
    expect.objectContaining({ screenshotMode: 'desktop', delay: 3 })
  );
});

it('opens one video editor per attempt and lets the user retry a refused tab', async () => {
  const opening = Promise.withResolvers<void>();
  mocks.openVideoEditor.mockReturnValueOnce(opening.promise);
  act(() => root.render(<MenuRoute navigateToDescriptor={mocks.navigateToDescriptor} />));
  const editor = [...container.querySelectorAll('button')].find((button) =>
    button.textContent?.includes('popup.home.videoEditorLabel')
  )!;
  act(() => {
    editor.click();
    editor.click();
  });
  expect(mocks.openVideoEditor).toHaveBeenCalledOnce();
  await act(async () => opening.reject(new Error('Private browser detail')));
  const error = container.querySelector('[role="alert"]');
  expect(error).toBeTruthy();
  expect(error?.textContent).not.toContain('Private browser detail');
  await act(async () => editor.click());
  expect(mocks.openVideoEditor).toHaveBeenCalledTimes(2);
  expect(container.querySelector('[role="alert"]')).toBeNull();
});
