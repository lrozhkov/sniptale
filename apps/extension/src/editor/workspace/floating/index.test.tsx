// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  createFloatingFocusOwner,
  type FloatingFocusOwner,
} from '@sniptale/ui/floating-interactions/focus-owner';
import {
  FloatingFocusOwnerProvider,
  useFloatingFocusOwner,
} from '../../../composition/frame-annotation-controls/popover/hooks';
import { useEditorVectorLibrarySession } from '../../application/vector-elements/context';

type FloatingToolRailProps = {
  activeTool?: string;
  leftDrawerOpen?: boolean;
  onActivateTool: (tool: string) => void;
  onToggleActiveToolOptions?: (tool: string) => void;
};

type FloatingLeftDrawerProps = {
  mode?: string;
  onClose: () => void;
};

type FloatingRightStackProps = {
  documentController?: unknown;
  layersCollapsed: boolean;
  layersPreferenceError: string | null;
  onCollapseLayers: () => void;
  onExpandLayers: () => void;
};

const mocks = vi.hoisted(() => ({
  documentBar: vi.fn(() => <div data-ui="mock.document-bar" />),
  leftDrawer: vi.fn((_props: FloatingLeftDrawerProps) => <div data-ui="mock.left-drawer" />),
  overlays: vi.fn(() => <div data-ui="mock.overlays" />),
  rightStack: vi.fn((_props: FloatingRightStackProps) => <div data-ui="mock.right-stack" />),
  toolProperties: vi.fn(() => <div data-ui="mock.tool-properties" />),
  toolRail: vi.fn((_props: FloatingToolRailProps) => <div data-ui="mock.tool-rail" />),
  layersPreference: { collapsed: false, error: null as string | null },
  routeOverride: null as null | {
    leftDrawer: 'shape' | null;
  },
  useInspectorController: vi.fn(() => ({
    id: 'document-controller',
    inspector: 'tool',
    selection: { hasSelection: false },
    setInspector: vi.fn(),
  })),
  useToolbarController: vi.fn(),
  viewControls: vi.fn(() => <div data-ui="mock.view-controls" />),
}));

vi.mock('./routes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./routes')>();
  return {
    ...actual,
    resolveFloatingSurfaceRoute: (args: Parameters<typeof actual.resolveFloatingSurfaceRoute>[0]) =>
      mocks.routeOverride ?? actual.resolveFloatingSurfaceRoute(args),
  };
});

vi.mock('../toolbar/use-controller', () => ({
  useEditorToolbarController: mocks.useToolbarController,
}));
vi.mock('../../inspector/sidebar-controller', () => ({
  resolveSidebarShapeTool: vi.fn((tool: string) => tool),
  useEditorInspectorSidebarController: mocks.useInspectorController,
}));
vi.mock('./document-bar', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./document-bar')>()),
  EditorFloatingDocumentBar: mocks.documentBar,
  ImageDocumentOperationsProvider: ({ children }: { children: React.ReactNode }) => children,
  EditorFloatingDocumentController: undefined,
}));
vi.mock('./left-drawer', () => ({
  EditorFloatingLeftDrawer: mocks.leftDrawer,
}));
vi.mock('./overlays', () => ({
  EditorFloatingWorkspaceOverlaysController: undefined,
  EditorFloatingWorkspaceOverlays: mocks.overlays,
}));
vi.mock('./right-stack', () => ({
  EditorFloatingRightStack: mocks.rightStack,
}));
vi.mock('./tool-rail', () => ({
  EditorFloatingToolRail: mocks.toolRail,
}));
vi.mock('./tool-properties-rail', () => ({
  EditorFloatingToolPropertiesRail: mocks.toolProperties,
}));
vi.mock('./view-controls', () => ({
  EditorFloatingViewControls: mocks.viewControls,
}));
vi.mock('./preferences', () => ({
  useFloatingLayersPreferenceState: () => ({
    layersCollapsed: mocks.layersPreference.collapsed,
    layersHeight: null,
    layersPreferenceError: mocks.layersPreference.error,
    setLayersCollapsed: (collapsed: boolean) => {
      mocks.layersPreference.collapsed = collapsed;
    },
    setLayersHeight: vi.fn(),
  }),
}));

import { EditorFloatingWorkspace } from '.';

function createToolbarProps() {
  return {
    activeTool: 'select',
    hasImage: true,
    onActivateTool: vi.fn(),
  };
}

function assertDefined<T>(value: T | undefined): asserts value is T {
  expect(value).toBeDefined();
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.layersPreference.collapsed = false;
  mocks.layersPreference.error = null;
  mocks.routeOverride = null;
  mocks.useToolbarController.mockReturnValue(createToolbarProps());
});

it('restores dismissed drawer and drawing-option state across active tool changes', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mocks.routeOverride = { leftDrawer: 'shape' };
  mocks.useToolbarController.mockReturnValue({
    ...createToolbarProps(),
    activeTool: 'shape',
  });

  await act(async () => root.render(<EditorFloatingWorkspace hasImage />));
  const drawerProps = mocks.leftDrawer.mock.lastCall?.[0];
  const railProps = mocks.toolRail.mock.lastCall?.[0];
  assertDefined(drawerProps);
  assertDefined(railProps);

  await act(async () => {
    drawerProps.onClose();
    railProps.onToggleActiveToolOptions?.('pencil');
  });

  mocks.routeOverride = { leftDrawer: null };
  mocks.useToolbarController.mockReturnValue({
    ...createToolbarProps(),
    activeTool: 'select',
  });
  await act(async () => root.render(<EditorFloatingWorkspace hasImage />));

  await act(async () => root.unmount());
  container.remove();
});

it('renders document bar, tool rail, view controls, overlays, and right stack for loaded images', () => {
  const markup = renderToStaticMarkup(<EditorFloatingWorkspace hasImage />);

  expect(markup).toContain('editor.floating-workspace');
  expect(markup).toContain('mock.document-bar');
  expect(markup).toContain('mock.tool-rail');
  expect(markup).toContain('mock.view-controls');
  expect(markup).toContain('mock.overlays');
  expect(markup).toContain('mock.right-stack');
  expect(markup).toContain('mock.tool-properties');
  expect(mocks.useToolbarController).toHaveBeenCalledWith(true);
  expect(mocks.useInspectorController).toHaveBeenCalledWith(true);
  expect(mocks.documentBar).toHaveBeenCalledWith(
    expect.objectContaining({
      documentController: expect.objectContaining({ id: 'document-controller' }),
    }),
    undefined
  );
  expect(mocks.toolRail).toHaveBeenCalledWith(
    expect.objectContaining({ activeTool: 'select' }),
    undefined
  );
  const railProps = mocks.toolRail.mock.lastCall?.[0];
  assertDefined(railProps);
  railProps.onActivateTool('rectangle');
  expect(mocks.useToolbarController.mock.results[0]?.value.onActivateTool).toHaveBeenCalledWith(
    'rectangle'
  );
  expect(mocks.viewControls).toHaveBeenCalledOnce();
  expect(mocks.rightStack).toHaveBeenCalledWith(
    expect.objectContaining({
      documentController: expect.objectContaining({ id: 'document-controller' }),
      layersCollapsed: false,
      layersPreferenceError: null,
      onCollapseLayers: expect.any(Function),
      onExpandLayers: expect.any(Function),
    }),
    undefined
  );
});

it('contains wheel gestures inside floating chrome instead of forwarding them to the canvas viewport', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const documentWheel = vi.fn();
  document.addEventListener('wheel', documentWheel);

  await act(async () => root.render(<EditorFloatingWorkspace hasImage />));
  const documentBar = container.querySelector<HTMLElement>('[data-ui="mock.document-bar"]');
  expect(documentBar).not.toBeNull();

  documentBar?.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 120 }));

  expect(documentWheel).not.toHaveBeenCalled();
  document.removeEventListener('wheel', documentWheel);
  await act(async () => root.unmount());
  container.remove();
});

it('passes floating layers preference errors to the right stack inline surface', () => {
  mocks.layersPreference.error = 'Could not save the layers panel state.';

  renderToStaticMarkup(<EditorFloatingWorkspace hasImage />);

  expect(mocks.rightStack).toHaveBeenCalledWith(
    expect.objectContaining({
      layersPreferenceError: 'Could not save the layers panel state.',
    }),
    undefined
  );
});

it('shows only the image intake surface while the editor has no image', () => {
  const markup = renderToStaticMarkup(<EditorFloatingWorkspace hasImage={false} />);

  expect(markup).not.toContain('mock.document-bar');
  expect(markup).not.toContain('mock.tool-rail');
  expect(markup).not.toContain('mock.overlays');
  expect(markup).not.toContain('mock.view-controls');
  expect(markup).not.toContain('mock.right-stack');
  expect(mocks.useToolbarController).toHaveBeenCalledWith(false);
  expect(mocks.useInspectorController).toHaveBeenCalledWith(false);
});

it('keeps the retained shape catalog drawer suspended for the shared shape tool', () => {
  mocks.useToolbarController.mockReturnValue({
    ...createToolbarProps(),
    activeTool: 'shape',
  });
  const markup = renderToStaticMarkup(<EditorFloatingWorkspace hasImage />);

  expect(markup).not.toContain('mock.left-drawer');
  expect(mocks.leftDrawer).not.toHaveBeenCalled();
  expect(mocks.toolRail).toHaveBeenCalledWith(
    expect.objectContaining({ leftDrawerOpen: false }),
    undefined
  );
});

it('does not mount a canvas toolbar for a selected image layer', () => {
  mocks.useToolbarController.mockReturnValue({
    ...createToolbarProps(),
    activeTool: 'shape',
  });
  mocks.useInspectorController.mockReturnValue({
    id: 'document-controller',
    inspector: 'tool',
    selection: { hasSelection: true },
    setInspector: vi.fn(),
  });

  const markup = renderToStaticMarkup(<EditorFloatingWorkspace hasImage />);

  expect(markup).not.toContain('mock.left-drawer');
  expect(markup).not.toContain('mock.canvas-toolbar');
  expect(mocks.leftDrawer).not.toHaveBeenCalled();
});

it('keeps settings inspectors inside the right-stack layers surface', () => {
  mocks.useInspectorController.mockReturnValue({
    id: 'document-controller',
    inspector: 'frame',
    selection: { hasSelection: false },
    setInspector: vi.fn(),
  });
  const markup = renderToStaticMarkup(<EditorFloatingWorkspace hasImage />);

  expect(markup).toContain('mock.right-stack');
  expect(mocks.rightStack).toHaveBeenCalledWith(
    expect.objectContaining({
      documentController: expect.objectContaining({ id: 'document-controller' }),
    }),
    undefined
  );
});

it('collapses and expands the floating layers surface through loaded surface callbacks', () => {
  renderToStaticMarkup(<EditorFloatingWorkspace hasImage />);

  const expandedStackProps = mocks.rightStack.mock.lastCall?.[0];
  assertDefined(expandedStackProps);
  expect(expandedStackProps.layersCollapsed).toBe(false);

  expandedStackProps.onCollapseLayers();
  renderToStaticMarkup(<EditorFloatingWorkspace hasImage />);
  expect(mocks.rightStack.mock.lastCall?.[0].layersCollapsed).toBe(true);

  expandedStackProps.onExpandLayers();
  renderToStaticMarkup(<EditorFloatingWorkspace hasImage />);
  expect(mocks.rightStack.mock.lastCall?.[0].layersCollapsed).toBe(false);
});

it('retains one library session across surface changes and disposes it only with the workspace', async () => {
  const sessions: ReturnType<typeof useEditorVectorLibrarySession>[] = [];
  function LibraryProbe() {
    sessions.push(useEditorVectorLibrarySession());
    return <div data-ui="mock.library-probe" />;
  }
  mocks.toolRail.mockImplementation(() => <LibraryProbe />);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<EditorFloatingWorkspace hasImage />));
  const session = sessions[0];
  assertDefined(session);
  const dispose = vi.spyOn(session, 'dispose');
  mocks.useToolbarController.mockReturnValue({ ...createToolbarProps(), activeTool: 'shape' });
  mocks.useInspectorController.mockReturnValue({
    id: 'document-controller',
    inspector: 'elements',
    selection: { hasSelection: false },
    setInspector: vi.fn(),
  });
  await act(async () => root.render(<EditorFloatingWorkspace hasImage />));
  await act(async () => root.render(<EditorFloatingWorkspace hasImage={false} />));
  await act(async () => root.render(<EditorFloatingWorkspace hasImage />));
  expect(sessions.every((current) => current === session)).toBe(true);
  expect(dispose).not.toHaveBeenCalled();
  await act(async () => root.unmount());
  expect(dispose).toHaveBeenCalledOnce();
  const reopened = createRoot(container);
  await act(async () => reopened.render(<EditorFloatingWorkspace hasImage />));
  expect(sessions.at(-1)).not.toBe(session);
  await act(async () => reopened.unmount());
  container.remove();
});

it('inherits the ancestor floating focus owner provided by the editor shell', async () => {
  const focusOwner = createFloatingFocusOwner({
    getModalityRoot: () => document.documentElement,
  });
  let observedOwner: FloatingFocusOwner | null = null;
  function FocusProbe() {
    observedOwner = useFloatingFocusOwner();
    return <div data-ui="mock.focus-probe" />;
  }
  mocks.toolRail.mockImplementation(() => <FocusProbe />);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <FloatingFocusOwnerProvider focusOwner={focusOwner}>
        <EditorFloatingWorkspace hasImage />
      </FloatingFocusOwnerProvider>
    )
  );
  expect(observedOwner).toBe(focusOwner);
  await act(async () => root.unmount());
  container.remove();
});
