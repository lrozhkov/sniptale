// @vitest-environment jsdom

import { act } from 'react';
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
  overrides: Partial<ComponentProps<typeof EditorFloatingViewControls>> = {}
) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  act(() => {
    root?.render(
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
  renderControls();
  const outside = container?.querySelector<HTMLButtonElement>(
    '[data-ui="editor.floating.view-controls.show-outside-canvas"]'
  );
  const magnet = container?.querySelector<HTMLButtonElement>(
    '[data-ui="editor.floating.view-controls.magnet"]'
  );
  expect(outside?.getAttribute('aria-pressed')).toBe('false');
  expect(outside?.className).not.toContain('sniptale-glass-toolbar-button--active');
  expect(outside?.nextElementSibling).toBe(magnet);
  expect(outside?.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  click('editor.floating.view-controls.show-outside-canvas');
  expect(mocks.setShowOutsideCanvas).toHaveBeenCalledWith(true);

  act(() => root?.unmount());
  root = null;
  container?.remove();
  mocks.store.showOutsideCanvas = true;
  renderControls();
  const enabled = container?.querySelector<HTMLButtonElement>(
    '[data-ui="editor.floating.view-controls.show-outside-canvas"]'
  );
  expect(enabled?.getAttribute('aria-pressed')).toBe('true');
  expect(enabled?.className).not.toContain('sniptale-glass-toolbar-button--active');
  expect(enabled?.querySelector('svg')?.classList.toString()).toContain(
    'text-[var(--sniptale-color-accent)]'
  );
  click('editor.floating.view-controls.show-outside-canvas');
  expect(mocks.setShowOutsideCanvas).toHaveBeenLastCalledWith(false);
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
