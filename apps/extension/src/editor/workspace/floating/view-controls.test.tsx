// @vitest-environment jsdom

import { act } from 'react';
import { CommandPressScope } from '@sniptale/ui/control-language/press';
import type { ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createFloatingFocusOwner,
  FLOATING_FOCUS_RESTORATION_ATTRIBUTE,
} from '@sniptale/ui/floating-interactions/focus-owner';
import { FloatingFocusOwnerProvider } from '../../../composition/frame-annotation-controls/popover/hooks';
import { CompactCommandField, type CompactCommand } from '../../inspector/compact';
import { EditorFloatingViewControls } from './view-controls';
import { EditorTopChromeLayoutProvider } from './top-chrome-layout';

const mocks = vi.hoisted(() => ({
  gridCommands: vi.fn<() => CompactCommand[]>(() => [
    { id: 'grid-toggle', title: 'Grid', trigger: 'G', active: false, onClick: vi.fn() },
  ]),
  onApply: vi.fn(async () => undefined),
  saveWorkspaceColorAsDefault: vi.fn(),
  updateWorkspace: vi.fn(),
  setShowOutsideCanvas: vi.fn(),
  viewportPreview: vi.fn(() => <div data-ui="mock.viewport-preview" />),
  zoomIn: vi.fn(),
  zoomOut: vi.fn(),
  zoomToFit: vi.fn(),
  resetZoom: vi.fn(),
  embed: { mode: 'scenario' as 'scenario' | 'standalone', onApply: vi.fn(async () => undefined) },
  store: { magnetEnabled: false, showOutsideCanvas: false },
}));

vi.mock('../../application/controller-context', () => ({
  EditorControllerProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useEditorController: () => ({
    resetZoom: mocks.resetZoom,
    zoomIn: mocks.zoomIn,
    zoomOut: mocks.zoomOut,
    zoomToFit: mocks.zoomToFit,
  }),
  useOptionalEditorController: () => null,
}));
vi.mock('../../application/embed-context/context', () => ({
  EditorEmbedProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useEditorEmbedContext: () => mocks.embed,
}));
vi.mock('../../state/useEditorStore', () => ({
  useEditorStore: (
    selector: (state: {
      updateWorkspace: unknown;
      workspace: unknown;
      showOutsideCanvas: boolean;
      setShowOutsideCanvas: unknown;
    }) => unknown
  ) =>
    selector({
      updateWorkspace: mocks.updateWorkspace,
      workspace: { magnetEnabled: mocks.store.magnetEnabled },
      showOutsideCanvas: mocks.store.showOutsideCanvas,
      setShowOutsideCanvas: mocks.setShowOutsideCanvas,
    }),
}));
vi.mock('../../inspector/compact/inspector/workspace-sections', () => ({
  buildGridCompactCommands: mocks.gridCommands,
  buildMetaCompactCommands: vi.fn(() => []),
  buildSelectionActionCommands: vi.fn(() => []),
  buildWorkspaceCompactCommands: vi.fn(() => []),
}));
vi.mock('../viewport-preview', () => ({ EditorViewportPreview: mocks.viewportPreview }));

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function renderControls(
  hasImage = true,
  overrides: Partial<ComponentProps<typeof EditorFloatingViewControls>> = {},
  managedByTopChrome = false,
  scoped = false
) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  act(() => {
    const rawControls = (
      <EditorFloatingViewControls
        {...({
          documentController: {
            applyWorkspaceColor: vi.fn(),
            gridColorPalette: ['#94a3b8'],
            recentColors: [],
            saveWorkspaceColorAsDefault: mocks.saveWorkspaceColorAsDefault,
            updateWorkspace: mocks.updateWorkspace,
            workspace: {
              backgroundColor: '#f2f4f7',
              gridColor: '#94a3b8',
              gridEnabled: overrides.gridEnabled ?? false,
              gridSize: 24,
              gridSnapEnabled: false,
              magnetEnabled: false,
            },
            workspaceBackgroundPalette: ['#f2f4f7', '#111827'],
            workspaceColorError: null,
            workspaceColorMatchesDefault: true,
            workspaceDefaultSavePending: false,
          },
          gridEnabled: false,
          hasImage,
          history: { canRedo: false, canUndo: false, index: 0, size: 1 },
          inspectorMeta: { subtitle: '', title: '' },
          onBeforeSelectionAwareAction: vi.fn(),
          zoomPercent: 125,
        } as any)}
        {...overrides}
      />
    );
    const controls = scoped ? (
      <CommandPressScope value={true}>{rawControls}</CommandPressScope>
    ) : (
      rawControls
    );
    root?.render(
      managedByTopChrome ? (
        <EditorTopChromeLayoutProvider edgeInsetRight={0} hasImage={hasImage}>
          {controls}
        </EditorTopChromeLayoutProvider>
      ) : (
        controls
      )
    );
  });
}

function click(dataUi: string) {
  const button = container?.querySelector<HTMLButtonElement>(`[data-ui="${dataUi}"]`);
  expect(button).not.toBeNull();
  act(() => button?.click());
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.clearAllMocks();
  mocks.embed.mode = 'scenario';
  mocks.embed.onApply = mocks.onApply;
  mocks.store.magnetEnabled = false;
  mocks.store.showOutsideCanvas = false;
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

it('opens combined workspace and grid settings and the map below the top-right toolbar', () => {
  renderControls();

  click('editor.floating.view-controls.workspace');
  expect(
    container?.querySelector('[data-ui="editor.floating.view-controls.stack"]')?.className
  ).toContain('z-50');
  expect(
    container?.querySelector('[data-ui="editor.floating.view-controls.stack"]')?.className
  ).not.toContain('max-[720px]:top-[4.75rem]');
  expect(
    container?.querySelector('[data-ui="editor.floating.view-controls.popover.workspace"]')
  ).not.toBeNull();
  expect(container?.textContent).toContain('#F2F4F7');
  expect(container?.textContent).toContain('Grid');
  const workspacePopover = container?.querySelector(
    '[data-ui="editor.floating.view-controls.popover.workspace"]'
  );
  expect(
    workspacePopover?.querySelector('[data-ui="shared.ui.color-selector.picker-trigger"]')
  ).not.toBeNull();
  expect(workspacePopover?.querySelector('.sniptale-glass-color-palette')).toBeNull();

  click('editor.floating.view-controls.map');
  expect(container?.querySelector('[data-ui="mock.viewport-preview"]')).not.toBeNull();
  expect(mocks.viewportPreview).toHaveBeenCalledWith(
    expect.objectContaining({ forceOpen: true, maxWidth: 112, variant: 'embedded' }),
    undefined
  );
});

it('routes direct view toolbar actions through existing controller and store handlers', () => {
  renderControls();

  click('editor.floating.view-controls.magnet');
  click('editor.floating.view-controls.zoom-out');
  click('editor.floating.view-controls.zoom-in');
  click('editor.floating.view-controls.zoom');

  expect(mocks.updateWorkspace).toHaveBeenCalledWith({ magnetEnabled: true });
  expect(mocks.zoomOut).toHaveBeenCalledOnce();
  expect(mocks.zoomIn).toHaveBeenCalledOnce();
  expect(mocks.resetZoom).toHaveBeenCalledOnce();
  expect(
    container?.querySelector('[data-ui="editor.floating.view-controls.popover.zoom"]')
  ).toBeNull();
});

it('places the outside-shapes toggle before magnet with the same active treatment', () => {
  renderControls(true, {}, false, true);
  const outside = container?.querySelector<HTMLButtonElement>(
    '[data-ui="editor.floating.view-controls.show-outside-canvas"]'
  );
  const magnet = container?.querySelector<HTMLButtonElement>(
    '[data-ui="editor.floating.view-controls.magnet"]'
  );
  expect(outside?.getAttribute('aria-pressed')).toBe('false');
  expect(outside?.className).not.toContain('sniptale-glass-toolbar-button--active');
  expect(outside?.nextElementSibling).toBe(magnet);
  for (const button of [outside, magnet]) {
    expect(button?.dataset['commandProperty']).toBe('true');
    expect(button?.hasAttribute('data-command-chrome')).toBe(false);
  }
  expect(outside?.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  click('editor.floating.view-controls.show-outside-canvas');
  expect(mocks.setShowOutsideCanvas).toHaveBeenCalledWith(true);

  act(() => root?.unmount());
  root = null;
  container?.remove();
  mocks.store.showOutsideCanvas = true;
  mocks.store.magnetEnabled = true;
  renderControls(true, {}, false, true);
  const enabled = container?.querySelector<HTMLButtonElement>(
    '[data-ui="editor.floating.view-controls.show-outside-canvas"]'
  );
  expect(enabled?.getAttribute('aria-pressed')).toBe('true');
  expect(enabled?.className).not.toContain('sniptale-glass-toolbar-button--active');
  expect(enabled?.dataset['commandProperty']).toBe('true');
  expect(enabled?.dataset['active']).toBe('true');
  const activeMagnet = container?.querySelector<HTMLButtonElement>(
    '[data-ui="editor.floating.view-controls.magnet"]'
  );
  expect(activeMagnet?.dataset['commandProperty']).toBe('true');
  expect(activeMagnet?.dataset['active']).toBe('true');
  expect(activeMagnet?.hasAttribute('data-command-chrome')).toBe(false);
  expect(enabled?.querySelector('svg')?.classList.toString()).not.toContain(
    'text-[var(--sniptale-color-accent)]'
  );
  click('editor.floating.view-controls.show-outside-canvas');
  expect(mocks.setShowOutsideCanvas).toHaveBeenLastCalledWith(false);
});

it('moves outside-shapes and magnet into workspace settings on narrow screens without duplication', () => {
  const originalWidth = window.innerWidth;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 900 });
  try {
    renderControls();
    expect(
      container?.querySelector('[data-ui="editor.floating.view-controls.show-outside-canvas"]')
    ).toBeNull();
    expect(container?.querySelector('[data-ui="editor.floating.view-controls.magnet"]')).toBeNull();

    click('editor.floating.view-controls.workspace');
    const popover = container?.querySelector(
      '[data-ui="editor.floating.view-controls.popover.workspace"]'
    );
    expect(popover).not.toBeNull();
    const outsideChoices = popover?.querySelectorAll<HTMLButtonElement>(
      '[data-ui="editor.workspace.show-outside-canvas"] button[role="radio"]'
    );
    expect(outsideChoices).toHaveLength(2);
    expect(outsideChoices?.[0]?.getAttribute('aria-checked')).toBe('true');
    act(() => outsideChoices?.[1]?.click());
    expect(mocks.setShowOutsideCanvas).toHaveBeenCalledWith(true);

    const magnetOn = popover?.querySelectorAll<HTMLButtonElement>(
      '[data-ui="editor.workspace.magnet"] button[role="radio"]'
    )?.[1];
    expect(magnetOn).not.toBeNull();
    act(() => magnetOn?.click());
    expect(mocks.updateWorkspace).toHaveBeenCalledWith({ magnetEnabled: true });
  } finally {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
  }
});

it('uses the zoom percent button as fit-to-window at 100 percent', () => {
  renderControls(true, { zoomPercent: 100 });

  click('editor.floating.view-controls.zoom');

  expect(mocks.zoomToFit).toHaveBeenCalledOnce();
  expect(mocks.resetZoom).not.toHaveBeenCalled();
});

it('disables document-required controls without an image and dismisses transient popovers outside', () => {
  renderControls(false);

  expect(
    container?.querySelector<HTMLButtonElement>(
      '[data-ui="editor.floating.view-controls.show-outside-canvas"]'
    )?.disabled
  ).toBe(true);

  expect(
    container?.querySelector<HTMLButtonElement>(
      '[data-ui="editor.floating.view-controls.workspace"]'
    )?.disabled
  ).toBe(true);
  expect(container?.textContent).not.toContain('applyToScenario');

  act(() => root?.unmount());
  root = null;
  container?.remove();
  renderControls(true);
  click('editor.floating.view-controls.workspace');
  expect(
    container?.querySelector('[data-ui="editor.floating.view-controls.popover.workspace"]')
  ).not.toBeNull();

  act(() => {
    document.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, composed: true }));
  });

  expect(
    container?.querySelector('[data-ui="editor.floating.view-controls.popover.workspace"]')
  ).toBeNull();
});

it('keeps the map popover open on outside clicks until the map button toggles it closed', () => {
  renderControls(true);

  click('editor.floating.view-controls.map');
  expect(
    container?.querySelector('[data-ui="editor.floating.view-controls.popover.map"]')
  ).not.toBeNull();

  act(() => {
    document.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, composed: true }));
  });
  expect(
    container?.querySelector('[data-ui="editor.floating.view-controls.popover.map"]')
  ).not.toBeNull();

  click('editor.floating.view-controls.map');
  expect(
    container?.querySelector('[data-ui="editor.floating.view-controls.popover.map"]')
  ).toBeNull();
});

it('keeps inside clicks open, toggles combined settings closed, and omits scenario action outside embeds', () => {
  mocks.embed.mode = 'standalone';
  mocks.store.magnetEnabled = true;
  mocks.gridCommands.mockReturnValueOnce([
    {
      id: 'grid-size',
      title: 'Grid size',
      trigger: 'G',
      content: (
        <CompactCommandField label="Grid size" value="24px">
          <div data-ui="grid-size-row">Grid size row</div>
        </CompactCommandField>
      ),
    },
  ] satisfies CompactCommand[]);
  renderControls(true, { gridEnabled: true });

  expect(container?.textContent).not.toContain('applyToScenario');
  expect(
    container?.querySelector('[data-ui="editor.floating.view-controls.magnet"]')
  ).not.toBeNull();

  click('editor.floating.view-controls.workspace');
  const popover = container?.querySelector(
    '[data-ui="editor.floating.view-controls.popover.workspace"]'
  );
  expect(popover).not.toBeNull();
  expect(popover?.textContent).toContain('Grid size row');
  expect(popover?.textContent).not.toContain('24px');
  act(() => {
    popover?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, composed: true }));
  });
  expect(
    container?.querySelector('[data-ui="editor.floating.view-controls.popover.workspace"]')
  ).not.toBeNull();

  click('editor.floating.view-controls.workspace');
  expect(
    container?.querySelector('[data-ui="editor.floating.view-controls.popover.workspace"]')
  ).toBeNull();
});

it('does not render the combined panel just because grid mode is enabled', () => {
  renderControls(true, { gridEnabled: true } as Partial<
    ComponentProps<typeof EditorFloatingViewControls>
  >);

  expect(
    container?.querySelector('[data-ui="editor.floating.view-controls.popover.workspace"]')
  ).toBeNull();
  expect(container?.querySelector('[data-ui="editor.floating.view-controls.grid"]')).toBeNull();
});

it('restores focus to the combined launcher when Escape closes the panel', () => {
  renderControls();
  click('editor.floating.view-controls.workspace');
  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(
    container?.querySelector('[data-ui="editor.floating.view-controls.popover.workspace"]')
  ).toBeNull();
  expect(document.activeElement).toBe(
    container?.querySelector('[data-ui="editor.floating.view-controls.workspace"]')
  );
});

it('does not steal focus to trigger on outside pointerdown and supports toolbar arrow nav', () => {
  const focusOwner = createFloatingFocusOwner({
    getModalityRoot: () => document.documentElement,
  });
  const unbind = focusOwner.bind();
  const outside = document.createElement('button');
  document.body.appendChild(outside);

  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      <FloatingFocusOwnerProvider focusOwner={focusOwner}>
        <EditorFloatingViewControls
          {...({
            documentController: {
              applyWorkspaceColor: vi.fn(),
              gridColorPalette: ['#94a3b8'],
              recentColors: [],
              saveWorkspaceColorAsDefault: mocks.saveWorkspaceColorAsDefault,
              updateWorkspace: mocks.updateWorkspace,
              workspace: {
                backgroundColor: '#f2f4f7',
                gridColor: '#94a3b8',
                gridEnabled: false,
                gridSize: 24,
                gridSnapEnabled: false,
                magnetEnabled: false,
              },
              workspaceBackgroundPalette: ['#f2f4f7', '#111827'],
              workspaceColorError: null,
              workspaceColorMatchesDefault: true,
              workspaceDefaultSavePending: false,
            },
            gridEnabled: false,
            hasImage: true,
            history: { canRedo: false, canUndo: false, index: 0, size: 1 },
            inspectorMeta: { subtitle: '', title: '' },
            onBeforeSelectionAwareAction: vi.fn(),
            zoomPercent: 125,
          } as any)}
        />
      </FloatingFocusOwnerProvider>
    );
  });

  const toolbar = container.querySelector<HTMLElement>('[data-ui="editor.floating.view-controls"]');
  expect(toolbar?.getAttribute('role')).toBe('toolbar');

  const workspaceBtn = container.querySelector<HTMLButtonElement>(
    '[data-ui="editor.floating.view-controls.workspace"]'
  )!;
  const outsideCanvasBtn = container.querySelector<HTMLButtonElement>(
    '[data-ui="editor.floating.view-controls.show-outside-canvas"]'
  )!;
  workspaceBtn.focus();
  act(() => {
    workspaceBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  });
  expect(document.activeElement).toBe(outsideCanvasBtn);

  click('editor.floating.view-controls.workspace');
  outside.focus();
  act(() => {
    outside.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, composed: true }));
  });
  expect(
    container.querySelector('[data-ui="editor.floating.view-controls.popover.workspace"]')
  ).toBeNull();
  expect(document.activeElement).toBe(outside);

  document.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, composed: true }));
  click('editor.floating.view-controls.workspace');
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(document.activeElement).toBe(workspaceBtn);
  expect(workspaceBtn.getAttribute(FLOATING_FOCUS_RESTORATION_ATTRIBUTE)).toBe('pointer');

  outside.remove();
  unbind();
});

function measuredRail(dataUi: string) {
  const rail = document.createElement('div');
  rail.dataset['ui'] = dataUi;
  document.body.appendChild(rail);
  return rail;
}

function findViewToolbar() {
  const toolbar = container?.querySelector<HTMLElement>(
    '[data-ui="editor.floating.view-controls"]'
  );
  if (!toolbar) throw new Error('Expected view toolbar');
  return toolbar;
}

function hasInlineViewControls() {
  return Boolean(container?.querySelector('[data-ui="editor.floating.view-controls.magnet"]'));
}

function createViewResizeObserver() {
  const entries: Array<{
    callback: ResizeObserverCallback;
    observe: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  }> = [];
  vi.stubGlobal(
    'ResizeObserver',
    vi.fn(function Observer(this: unknown, callback: ResizeObserverCallback) {
      const entry = { callback, observe: vi.fn(), disconnect: vi.fn() };
      entries.push(entry);
      Object.assign(this as object, entry);
    })
  );
  return entries;
}

it('measures standalone toolbar space, accounts for top history, and resists layout oscillation', () => {
  const originalWidth = window.innerWidth;
  const tools = measuredRail('editor.floating.tool-rail');
  const history = measuredRail('editor.floating.tool-rail.history');
  let historyTop = 100;
  let historyRight = 1350;
  const observers = createViewResizeObserver();
  const bounds = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLElement) {
      if (this === tools) return new DOMRect(380, 12, 620, 44);
      if (this === history) return new DOMRect(historyRight - 180, historyTop, 180, 44);
      if (this.dataset['ui'] === 'editor.floating.view-controls') {
        const width = this.querySelector('[data-ui="editor.floating.view-controls.magnet"]')
          ? 320
          : 236;
        return new DOMRect(1588 - width, 12, width, 44);
      }
      return new DOMRect();
    });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1600 });
  try {
    renderControls();
    const toolbar = findViewToolbar();
    const owner = observers.find((entry) =>
      entry.observe.mock.calls.some(([target]) => target === toolbar)
    );
    if (!owner) throw new Error('Expected toolbar observer');
    expect(owner.observe).toHaveBeenCalledWith(tools);
    const update = () => act(() => owner.callback([], {} as ResizeObserver));
    expect(hasInlineViewControls()).toBe(true);
    expect(toolbar.style.getPropertyValue('--editor-view-toolbar-width')).toBe('320px');

    click('editor.floating.view-controls.workspace');
    const panel = container?.querySelector(
      '[data-ui="editor.floating.view-controls.popover.workspace"]'
    );
    expect(panel).not.toBeNull();

    // A history rail on the same row occupies otherwise available space.
    historyTop = 12;
    update();
    expect(hasInlineViewControls()).toBe(false);
    expect(container?.querySelector('[data-ui="editor.workspace.magnet"]')).not.toBeNull();
    expect(
      container?.querySelector('[data-ui="editor.floating.view-controls.popover.workspace"]')
    ).toBe(panel);
    update();
    expect(toolbar.style.getPropertyValue('--editor-view-toolbar-width')).toBe('236px');

    // An expanded toolbar would fit by only a few pixels. Do not expand and oscillate.
    historyRight = 1260;
    update();
    expect(hasInlineViewControls()).toBe(false);

    historyTop = 100;
    act(() => window.dispatchEvent(new Event('resize')));
    expect(hasInlineViewControls()).toBe(true);
    expect(container?.querySelector('[data-ui="editor.workspace.magnet"]')).toBeNull();
    expect(
      container?.querySelector('[data-ui="editor.floating.view-controls.popover.workspace"]')
    ).toBe(panel);

    act(() => root?.unmount());
    root = null;
    expect(owner.disconnect).toHaveBeenCalledOnce();
  } finally {
    bounds.mockRestore();
    history.remove();
    tools.remove();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
  }
});

it('uses the standalone viewport fallback without a tool rail or ResizeObserver', () => {
  const originalWidth = window.innerWidth;
  vi.stubGlobal('ResizeObserver', undefined);
  const remove = vi.spyOn(window, 'removeEventListener');
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 900 });
  try {
    renderControls();
    expect(hasInlineViewControls()).toBe(false);
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 });
    act(() => window.dispatchEvent(new Event('resize')));
    expect(hasInlineViewControls()).toBe(true);
    expect(findViewToolbar().style.getPropertyValue('--editor-view-toolbar-width')).toBe(
      'min(18rem,calc(100vw-1.5rem))'
    );
    act(() => root?.unmount());
    root = null;
    expect(remove).toHaveBeenCalledWith('resize', expect.any(Function));
  } finally {
    remove.mockRestore();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
  }
});

it('adopts provider width and responsive controls without creating a second toolbar observer', () => {
  const originalWidth = window.innerWidth;
  const tools = measuredRail('editor.floating.tool-rail');
  const observers = createViewResizeObserver();
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.push(callback);
    return frames.length;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const bounds = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLElement) {
      if (this === tools) return new DOMRect(300, 12, 620, 44);
      if (this.dataset['ui'] === 'editor.floating.view-controls') {
        const width = this.querySelector('[data-ui="editor.floating.view-controls.magnet"]')
          ? 320
          : 236;
        return new DOMRect(window.innerWidth - 12 - width, 12, width, 44);
      }
      return new DOMRect();
    });
  const resize = (width: number) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    act(() => {
      window.dispatchEvent(new Event('resize'));
      for (const callback of frames.splice(0)) callback(0);
    });
  };
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1904 });
  try {
    renderControls(true, {}, true);
    const toolbar = findViewToolbar();
    const owners = observers.filter((entry) =>
      entry.observe.mock.calls.some(([target]) => target === toolbar)
    );
    expect(owners).toHaveLength(1);
    expect(owners[0]?.observe).toHaveBeenCalledWith(tools);
    expect(hasInlineViewControls()).toBe(true);
    expect(toolbar.style.getPropertyValue('--editor-view-toolbar-width')).toBe('320px');

    click('editor.floating.view-controls.workspace');
    const panel = container?.querySelector(
      '[data-ui="editor.floating.view-controls.popover.workspace"]'
    );
    resize(900);
    expect(hasInlineViewControls()).toBe(false);
    expect(container?.querySelector('[data-ui="editor.workspace.magnet"]')).not.toBeNull();
    resize(900);
    expect(toolbar.style.getPropertyValue('--editor-view-toolbar-width')).toBe('236px');
    expect(
      container?.querySelector('[data-ui="editor.floating.view-controls.popover.workspace"]')
    ).toBe(panel);

    resize(1904);
    expect(hasInlineViewControls()).toBe(true);
    expect(container?.querySelector('[data-ui="editor.workspace.magnet"]')).toBeNull();
    expect(
      container?.querySelector('[data-ui="editor.floating.view-controls.popover.workspace"]')
    ).toBe(panel);
    act(() => root?.unmount());
    root = null;
    expect(owners[0]?.disconnect).toHaveBeenCalledOnce();
  } finally {
    bounds.mockRestore();
    tools.remove();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
  }
});
