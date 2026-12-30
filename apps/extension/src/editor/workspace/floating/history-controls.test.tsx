// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { translate } from '../../../platform/i18n';
import { EditorFloatingToolHistoryControls } from './history-controls';

const mocks = vi.hoisted(() => ({
  layout: null as null | {
    historyPlacement: 'top' | 'bottom-left';
    toolRailPlacement: 'centered' | 'shifted' | 'second-row';
  },
  clearSelection: vi.fn(),
  undo: vi.fn(async () => undefined),
  redo: vi.fn(async () => undefined),
  resetToOriginal: vi.fn(async () => undefined),
  getRasterRuntime: vi.fn(),
}));

vi.mock('./top-chrome-layout', () => ({
  useEditorTopChromeLayout: () => mocks.layout,
}));
vi.mock('../../application/controller-context', () => ({
  useEditorController: () => ({
    clearSelection: mocks.clearSelection,
    undo: mocks.undo,
    redo: mocks.redo,
    resetToOriginal: mocks.resetToOriginal,
    getRasterRuntime: mocks.getRasterRuntime,
  }),
}));
vi.mock('../../state/useEditorStore', () => ({
  useEditorStore: (select: (state: { sessionId: string }) => unknown) =>
    select({ sessionId: 'image-1' }),
}));
vi.mock('../../runtime/async-actions', () => ({
  fireAndReportEditorAction: (_label: string, action: () => Promise<void>) => void action(),
  runAndReportEditorAction: (_label: string, action: () => Promise<void>) => action(),
}));
vi.mock('../../workflows/restore-original-image', () => ({
  restoreOriginalEditorImage: vi.fn(),
}));

let root: Root;
let host: HTMLDivElement;
const onBeforeSelectionAwareAction = vi.fn();

function query(id: string): HTMLButtonElement {
  const node = host.querySelector<HTMLButtonElement>('[data-ui="' + id + '"]');
  if (!node) throw new Error('Missing history control: ' + id);
  return node;
}

const HISTORY = 'editor.floating.tool-rail.history';

function render(
  overrides: Partial<React.ComponentProps<typeof EditorFloatingToolHistoryControls>> = {}
) {
  act(() =>
    root.render(
      <EditorFloatingToolHistoryControls
        hasImage
        history={{ canUndo: true, canRedo: true, index: 2 }}
        autosaveControl={<button data-ui="test.autosave">Autosave</button>}
        onBeforeSelectionAwareAction={onBeforeSelectionAwareAction}
        {...overrides}
      />
    )
  );
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.clearAllMocks();
  mocks.layout = null;
  mocks.getRasterRuntime.mockReturnValue(undefined);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it('shows platform commands only for available history actions', () => {
  render();
  const undo = query(HISTORY + '.undo');
  const redo = query(HISTORY + '.redo');
  expect(undo.getAttribute('aria-keyshortcuts')).toBe('Control+Z');
  expect(redo.getAttribute('aria-keyshortcuts')).toBe('Control+Shift+Z');
  expect(undo.dataset['hintDescription']).toBeUndefined();

  render({ history: { canUndo: false, canRedo: false, index: 0 } });
  expect(undo.hasAttribute('aria-keyshortcuts')).toBe(false);
  expect(redo.hasAttribute('aria-keyshortcuts')).toBe(false);
  expect(undo.title).toBe(translate('editor.toolbar.undo'));
  expect(undo.dataset['hintDescription']).toBe(translate('editor.toolbar.undoUnavailableReason'));
  expect(redo.dataset['hintDescription']).toBe(translate('editor.toolbar.redoUnavailableReason'));
});

it('projects the measured docking decisions without remounting the history or autosave controls', () => {
  render();
  const history = query(HISTORY);
  const autosave = query('test.autosave');
  expect(history.hasAttribute('data-layout-placement')).toBe(false);
  expect(history.className).toContain('max-[1639px]:!fixed');

  mocks.layout = { historyPlacement: 'top', toolRailPlacement: 'centered' };
  render();
  expect(query(HISTORY)).toBe(history);
  expect(history.dataset['layoutPlacement']).toBe('top');
  expect(history.className).toContain('absolute');
  expect(history.className).not.toContain('!fixed');

  mocks.layout = { historyPlacement: 'bottom-left', toolRailPlacement: 'centered' };
  render();
  expect(history.dataset['layoutPlacement']).toBe('bottom-left');
  expect(history.className).toContain('!fixed');
  expect(history.className).not.toContain('absolute');
  expect(query('test.autosave')).toBe(autosave);

  // A shifted or second-row tool rail cannot share its local absolute position.
  for (const toolRailPlacement of ['shifted', 'second-row'] as const) {
    mocks.layout = { historyPlacement: 'top', toolRailPlacement };
    render();
    expect(history.dataset['layoutPlacement']).toBe('bottom-left');
    expect(query(HISTORY)).toBe(history);
  }
});

it('runs enabled history actions and preserves raster editing selection', async () => {
  render();
  await act(async () => query(HISTORY + '.undo').click());
  expect(mocks.undo).toHaveBeenCalledOnce();
  expect(mocks.clearSelection).toHaveBeenCalledOnce();
  expect(onBeforeSelectionAwareAction).toHaveBeenCalledOnce();

  mocks.getRasterRuntime.mockReturnValue({ getSnapshot: () => ({ editing: true }) });
  await act(async () => query(HISTORY + '.redo').click());
  expect(mocks.redo).toHaveBeenCalledOnce();
  expect(mocks.clearSelection).toHaveBeenCalledOnce();
  expect(onBeforeSelectionAwareAction).toHaveBeenCalledOnce();

  render({ hasImage: false, history: { canUndo: false, canRedo: false, index: 0 } });
  for (const id of ['undo', 'redo', 'reset']) {
    expect(query(HISTORY + '.' + id).disabled).toBe(true);
  }
  await act(async () => query(HISTORY + '.undo').click());
  expect(mocks.undo).toHaveBeenCalledOnce();
});
