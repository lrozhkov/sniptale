// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { EditorTool } from '../../../features/editor/document/types';
import {
  getFrameAnnotationCreationDefaults,
  getFrameAnnotationTemplateSources,
  resetFrameAnnotationCreationDefaultsForTesting,
  setFrameAnnotationCreationDefaults,
} from '../../frame-annotation/creation-defaults';
import { translate } from '../../../platform/i18n';
import type { FrameAnnotationStyleSettings } from '../../../composition/frame-annotation-controls/contracts';
import type { EditorToolbarContentProps } from '../toolbar/types';
import { EditorFloatingToolRail } from './tool-rail';

const controller = vi.hoisted(() => ({
  clearSelection: vi.fn(),
  getRasterRuntime: vi.fn<() => { getSnapshot(): { editing: boolean } } | null>(() => null),
  redo: vi.fn(async () => undefined),
  resetToOriginal: vi.fn(async () => undefined),
  undo: vi.fn(async () => undefined),
}));
const restoreOriginalEditorImage = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock('../../workflows/restore-original-image', () => ({ restoreOriginalEditorImage }));

vi.mock('../../application/controller-context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../application/controller-context')>()),
  useEditorController: () => controller,
}));
vi.mock('./document-autosave-status', () => ({
  DocumentAutosaveStatus: () => <button data-ui="autosave-control">Autosave</button>,
}));
vi.mock('../../../composition/frame-annotation-controls/frame/popover', () => ({
  FrameAnnotationCreationFramePopover: ({
    isOpen,
    onChange,
    settings,
  }: {
    isOpen: boolean;
    onChange: (settings: FrameAnnotationStyleSettings) => void;
    settings: FrameAnnotationStyleSettings;
  }) =>
    isOpen ? (
      <button
        data-ui="frame-annotation.creation.frame-popover"
        onClick={() => onChange({ ...settings, effectMode: 'focus' })}
      />
    ) : null,
}));

let container: HTMLDivElement | null = null;
let root: Root | null = null;
const originalAnnotationDefaults = getFrameAnnotationCreationDefaults();

function createProps(
  overrides: Partial<EditorToolbarContentProps> = {}
): EditorToolbarContentProps {
  return {
    activeTool: 'select',
    gridEnabled: false,
    hasImage: true,
    history: { canRedo: false, canUndo: false, index: 0, size: 1 },
    inspector: 'tool',
    inspectorCollapsed: false,
    inspectorMeta: {
      subtitle: 'Tool settings',
      title: 'Tool',
    },
    isToolButtonActive: (tool) => tool === 'select',
    isToolMode: true,
    viewportPreviewOpen: false,
    zoomPercent: 100,
    onActivateTool: vi.fn(),
    onBeforeSelectionAwareAction: vi.fn(),
    onCollapseInspector: vi.fn(),
    onExpandInspector: vi.fn(),
    onSetViewportPreviewOpenManually: vi.fn(),
    onToggleInspector: vi.fn(),
    ...overrides,
  };
}

function renderToolRail(
  props: EditorToolbarContentProps & {
    leftDrawerOpen?: boolean;
    onToggleActiveToolOptions?: (tool: EditorTool) => void;
  }
) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  act(() => {
    root?.render(<EditorFloatingToolRail {...props} />);
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.clearAllMocks();
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  resetFrameAnnotationCreationDefaultsForTesting();
  setFrameAnnotationCreationDefaults(originalAnnotationDefaults);
  vi.unstubAllGlobals();
});

it('renders cursor and drawing tools before the divided annotation group', () => {
  const props = createProps();
  renderToolRail(props);

  const actionIds = [
    ...(queryUi('editor.floating.tool-rail')?.querySelectorAll('button') ?? []),
  ].map((element) => element.getAttribute('data-ui'));

  expect(actionIds).toEqual([
    'editor.floating.tool-rail.select',
    'editor.floating.tool-rail.pencil',
    'editor.floating.tool-rail.marker',
    'editor.floating.tool-rail.text',
    'editor.floating.tool-rail.shape',
    'editor.floating.tool-rail.arrow',
    'editor.floating.tool-rail.blur',
    'editor.floating.tool-rail.simplify',
    'content.toolbar.future-frame-style',
    'shared.ui.content-toolbar-button',
    'shared.ui.content-toolbar-button',
    'content.toolbar.future-frame-style.menu',
    'content.toolbar.future-frame-callout',
    'content.toolbar.future-frame-callout.menu',
    'content.toolbar.future-frame-step-badge',
    'content.toolbar.future-frame-step-badge.menu',
  ]);
  expect(queryUi('editor.floating.tool-rail.crop')).toBeNull();
  expect(queryUi('editor.floating.tool-rail.frame')).toBeNull();
  expect(queryUi('editor.floating.tool-rail.browser-frame')).toBeNull();
  expect(queryUi('editor.floating.tool-rail.meta')).toBeNull();
  const dividers = [
    queryUi('editor.floating.tool-rail.divider.before-drawing'),
    queryUi('editor.floating.tool-rail.divider.before-frame'),
  ];
  expect(dividers).toHaveLength(2);
  expect(queryUi('editor.floating.tool-rail.divider.after-frame')).toBeNull();
  for (const divider of dividers) {
    expect(divider?.classList.contains('sniptale-glass-toolbar-divider')).toBe(true);
    expect(divider?.classList.contains('sniptale-divider')).toBe(true);
  }
  expect(queryUi('content.toolbar.future-frame-callout')?.getAttribute('aria-pressed')).toBe(
    'false'
  );
  expect(queryUi('content.toolbar.future-frame-step-badge')?.getAttribute('aria-pressed')).toBe(
    'false'
  );

  act(() => getToolButton('text').click());
  expect(props.onActivateTool).toHaveBeenCalledWith('text');
  expect(props.onToggleInspector).not.toHaveBeenCalled();
});

it('uses the content frame controls with the same enable and popover behavior', async () => {
  const props = createProps({
    activeTool: 'frame-annotation',
    isToolButtonActive: (tool) => tool === 'frame-annotation',
  });
  renderToolRail(props);

  const frame = getContentFrameButton('future-frame-style');
  const comments = getContentFrameButton('future-frame-callout');
  const numbering = getContentFrameButton('future-frame-step-badge');
  expect(frame.getAttribute('aria-pressed')).toBe('true');

  await act(async () => {
    comments.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    comments.click();
    await Promise.resolve();
  });
  expect(getFrameAnnotationCreationDefaults()).toMatchObject({
    callout: { enabled: true },
    stepBadge: null,
  });
  expect(comments.getAttribute('aria-pressed')).toBe('true');
  expect(document.querySelector('[data-ui="content.toolbar.future-callout-popover"]')).toBeNull();

  await act(async () => {
    getContentFrameButton('future-frame-callout.menu').click();
    await Promise.resolve();
  });
  expect(
    document.querySelector('[data-ui="content.toolbar.future-callout-popover"]')
  ).not.toBeNull();

  await act(async () => {
    numbering.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    numbering.click();
    await Promise.resolve();
  });
  expect(getFrameAnnotationCreationDefaults()).toMatchObject({
    callout: { enabled: true },
    stepBadge: { enabled: true },
  });
  expect(numbering.getAttribute('aria-pressed')).toBe('true');
  expect(props.onActivateTool).not.toHaveBeenCalled();

  rerenderToolRail(createProps());
  expect(getContentFrameButton('future-frame-style').getAttribute('aria-pressed')).toBe('false');
  expect(queryUi('content.toolbar.future-frame-callout')?.getAttribute('aria-pressed')).toBe(
    'false'
  );
  expect(queryUi('content.toolbar.future-frame-step-badge')?.getAttribute('aria-pressed')).toBe(
    'false'
  );

  const restoredProps = createProps({
    activeTool: 'frame-annotation',
    isToolButtonActive: (tool) => tool === 'frame-annotation',
  });
  rerenderToolRail(restoredProps);
  expect(getContentFrameButton('future-frame-callout').getAttribute('aria-pressed')).toBe('true');
  expect(getContentFrameButton('future-frame-step-badge').getAttribute('aria-pressed')).toBe(
    'true'
  );
});

it('activates the frame group from its persistent frame button', () => {
  const props = createProps();
  renderToolRail(props);

  const frame = getContentFrameButton('future-frame-style');
  act(() => frame.click());

  expect(props.onActivateTool).toHaveBeenCalledWith('frame-annotation');
});

it('opens the frame settings menu while another tool is selected', async () => {
  const props = createProps();
  renderToolRail(props);

  await act(async () => {
    getContentFrameButton('future-frame-style.menu').click();
    await Promise.resolve();
  });

  expect(getContentFrameButton('future-frame-style.menu').getAttribute('aria-expanded')).toBe(
    'true'
  );
  expect(
    document.querySelector('[data-ui="frame-annotation.creation.frame-popover"]')
  ).not.toBeNull();
  act(() => {
    document
      .querySelector<HTMLButtonElement>('[data-ui="frame-annotation.creation.frame-popover"]')
      ?.click();
  });
  expect(getFrameAnnotationCreationDefaults().effectMode).toBe('focus');
  expect(props.onActivateTool).not.toHaveBeenCalled();
});

it('describes drawing modifiers and toggles options on a repeated active-tool click', () => {
  const onToggleActiveToolOptions = vi.fn();
  renderToolRail({
    ...createProps({
      activeTool: 'shape',
      isToolButtonActive: (tool) => tool === 'shape',
    }),
    onToggleActiveToolOptions,
  });

  const shapeButton = getToolButton('shape');
  expect(shapeButton.getAttribute('aria-label')).toBe(translate('editor.tools.shape'));
  expect(shapeButton.getAttribute('data-hint-gesture')).toBe('Shift');
  expect(shapeButton.getAttribute('data-hint-gesture-label')).toBe(
    translate('editor.toolbar.gestureShape')
  );
  act(() => shapeButton.click());

  expect(onToggleActiveToolOptions).toHaveBeenCalledWith('shape');
});

it('toggles blur options on a repeated click without reactivating the tool', () => {
  const onToggleActiveToolOptions = vi.fn();
  const props = createProps({
    activeTool: 'blur',
    isToolButtonActive: (tool) => tool === 'blur',
  });
  renderToolRail({ ...props, onToggleActiveToolOptions });

  act(() => getToolButton('blur').click());

  expect(onToggleActiveToolOptions).toHaveBeenCalledWith('blur');
  expect(props.onActivateTool).not.toHaveBeenCalled();
});

it('uses a top-centered horizontal rail and a separate horizontal history panel', () => {
  renderToolRail(createProps());

  const stack = container?.querySelector<HTMLElement>(
    '[data-ui="editor.floating.tool-rail.stack"]'
  );
  const rail = container?.querySelector<HTMLElement>('[data-ui="editor.floating.tool-rail"]');

  expect(stack?.className).toContain('left-1/2');
  expect(stack?.className).toContain('top-3');
  expect(stack?.className).not.toContain('-translate-x-1/2');
  expect(rail?.className).toContain('-translate-x-1/2');
  expect(stack?.className).not.toContain('max-[1439px]:!top-[4.75rem]');
  expect(rail?.className).toContain('flex-row');
  expect(rail?.getAttribute('aria-label')).toBe(translate('shared.ui.commandPaletteToolsSection'));
  const history = queryUi('editor.floating.tool-rail.history');
  expect(history?.className).toContain('flex-row');
  expect(history?.className).toContain('absolute');
  expect(history?.className).toContain('left-[calc(50%+0.75rem)]');
  expect(stack?.firstElementChild).toBe(rail);
  expect(history?.parentElement).toBe(stack);
});

it('centers the expanded frame toolbar at HD width while keeping history in the lower-left corner', () => {
  renderToolRail(
    createProps({
      activeTool: 'frame-annotation',
      isToolButtonActive: (tool) => tool === 'frame-annotation',
    })
  );

  const stack = queryUi('editor.floating.tool-rail.stack');
  const rail = queryUi('editor.floating.tool-rail');
  const history = queryUi('editor.floating.tool-rail.history');
  expect(queryUi('content.toolbar.future-frame-callout')).not.toBeNull();
  expect(stack?.className).toContain('max-[1439px]:justify-center');
  expect(rail?.className).toContain('max-[1439px]:!translate-none');
  expect(rail?.className).not.toContain('max-[1439px]:-translate-x-24');
  expect(history?.className).toContain('max-[1639px]:!fixed');
  expect(history?.className).toContain('max-[1639px]:!left-3');
  expect(history?.className).toContain('max-[1639px]:!top-auto');
  expect(history?.className).toContain('max-[1639px]:!bottom-');
});

it('keeps the tool rail in one row for page-level horizontal scrolling', () => {
  renderToolRail(createProps());

  const rail = container?.querySelector<HTMLElement>('[data-ui="editor.floating.tool-rail"]');
  const divider = queryUi('editor.floating.tool-rail.divider.before-frame');

  expect(rail?.className).not.toContain('max-[720px]:flex-wrap');
  expect(rail?.className).toContain('overflow-visible');
  expect(divider).not.toBeNull();
  expect(divider?.className).not.toContain('max-[720px]:hidden');
});

it('stays centered when the left drawer opens', () => {
  renderToolRail({ ...createProps(), leftDrawerOpen: true });

  const stack = container?.querySelector<HTMLElement>(
    '[data-ui="editor.floating.tool-rail.stack"]'
  );

  expect(stack?.className).toContain('left-1/2');
  expect(stack?.className).not.toContain('left-[23.75rem]');
});

it('routes undo and redo, then returns to the first retained history step from one menu', async () => {
  const onBeforeSelectionAwareAction = vi.fn();
  renderToolRail(
    createProps({
      hasImage: true,
      history: { canRedo: true, canUndo: true, index: 2, size: 3 },
      onBeforeSelectionAwareAction,
    })
  );

  const history = container?.querySelector<HTMLElement>(
    '[data-ui="editor.floating.tool-rail.history"]'
  );
  expect(history).not.toBeNull();
  expect(history?.className).toContain('flex-row');

  await act(async () => {
    getHistoryButton('undo').click();
    getHistoryButton('redo').click();
    getHistoryButton('reset').click();
  });

  expect(controller.resetToOriginal).not.toHaveBeenCalled();
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  expect(document.body.textContent).toContain(translate('editor.toolbar.historyStartDescription'));

  await act(async () =>
    document.querySelector<HTMLButtonElement>('[data-history-start="true"]')?.click()
  );

  expect(onBeforeSelectionAwareAction).toHaveBeenCalledTimes(3);
  expect(controller.clearSelection).toHaveBeenCalledTimes(3);
  expect(controller.undo).toHaveBeenCalledOnce();
  expect(controller.redo).toHaveBeenCalledOnce();
  expect(controller.resetToOriginal).toHaveBeenCalledOnce();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it('confirms original restoration separately and can return to the menu', async () => {
  renderToolRail(createProps({ history: { canRedo: false, canUndo: true, index: 1, size: 2 } }));

  act(() => getHistoryButton('reset').click());
  act(() => document.querySelector<HTMLButtonElement>('[data-history-original="true"]')?.click());
  expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
  act(() => getDialogButton(translate('common.actions.cancel')).click());
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  act(() => document.querySelector<HTMLButtonElement>('[data-history-original="true"]')?.click());
  await act(async () => getDialogButton(translate('editor.toolbar.restoreOriginal')).click());

  expect(controller.clearSelection).toHaveBeenCalledOnce();
  expect(controller.resetToOriginal).not.toHaveBeenCalled();
  expect(restoreOriginalEditorImage).toHaveBeenCalledOnce();
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
});

it('allows original restoration when the retained history is already at its first step', () => {
  renderToolRail(createProps({ history: { canRedo: true, canUndo: false, index: 0, size: 2 } }));

  const reset = getHistoryButton('reset');
  expect(reset.disabled).toBe(false);
  expect(reset.title).toBe(translate('editor.toolbar.resetOriginalTooltip'));
  expect(reset.getAttribute('aria-label')).toBe(translate('editor.toolbar.resetOriginalTooltip'));
  act(() => reset.click());
  expect(document.querySelector<HTMLButtonElement>('[data-history-start="true"]')?.disabled).toBe(
    true
  );
  expect(
    document.querySelector<HTMLButtonElement>('[data-history-original="true"]')?.disabled
  ).toBe(false);
});

it('closes the history choices when its single toolbar button is clicked again', () => {
  renderToolRail(createProps({ history: { canRedo: false, canUndo: false, index: 0, size: 1 } }));

  const reset = getHistoryButton('reset');
  act(() => reset.click());
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  expect(reset.getAttribute('aria-expanded')).toBe('true');

  act(() => reset.click());
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(reset.getAttribute('aria-expanded')).toBe('false');
  expect(getHistoryButton('undo').disabled).toBe(true);
  expect(getHistoryButton('redo').disabled).toBe(true);
});

it('keeps drawing gestures separate from tool names and activation shortcuts', () => {
  renderToolRail(createProps());
  const arrow = getToolButton('arrow');
  expect(arrow.title).toBe(translate('editor.tools.arrow'));
  expect(arrow.getAttribute('aria-label')).toBe(arrow.title);
  expect(arrow.hasAttribute('aria-keyshortcuts')).toBe(false);
  expect(arrow.dataset['hintGesture']).toBe('Shift');
  expect(arrow.dataset['hintGestureLabel']).toBe(translate('editor.toolbar.gestureArrow'));
  expect(getToolButton('text').dataset['hintGesture']).toBe('Shift+Enter');
  expect(getToolButton('pencil').dataset['hintGestureLabel']).toBe(
    translate('editor.toolbar.gestureStrokeSnap')
  );
  expect(getToolButton('select').dataset['hintDescription']).toBe(
    translate('editor.toolbar.selectionHint')
  );
});

it('keeps document-required controls disabled before an image is loaded', () => {
  const props = createProps({ hasImage: false });
  renderToolRail(props);

  expect(getToolButton('text').disabled).toBe(true);
  expect(getToolButton('text').dataset['hintDescription']).toBe(
    translate('editor.toolbar.documentRequiredReason')
  );
  expect(getToolButton('text').dataset['hintGesture']).toBeUndefined();
  expect(getHistoryButton('reset').disabled).toBe(true);
  const frame = getContentFrameButton('future-frame-style');
  expect(frame.disabled).toBe(true);
  act(() => frame.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
  expect(props.onActivateTool).not.toHaveBeenCalled();
});

function getHistoryButton(action: 'undo' | 'redo' | 'reset') {
  const button = container?.querySelector<HTMLButtonElement>(
    `[data-ui="editor.floating.tool-rail.history.${action}"]`
  );
  expect(button).not.toBeNull();
  return button as HTMLButtonElement;
}

function rerenderToolRail(
  props: EditorToolbarContentProps & {
    leftDrawerOpen?: boolean;
    onToggleActiveToolOptions?: (tool: EditorTool) => void;
  }
) {
  act(() => {
    root?.render(<EditorFloatingToolRail {...props} />);
  });
}

function queryUi(dataUi: string) {
  return container?.querySelector(`[data-ui="${dataUi}"]`) ?? null;
}

function getToolButton(tool: string): HTMLButtonElement {
  const button = queryUi(`editor.floating.tool-rail.${tool}`);
  expect(button).not.toBeNull();
  return button as HTMLButtonElement;
}

function getContentFrameButton(id: string): HTMLButtonElement {
  const button = container?.querySelector<HTMLButtonElement>(`[data-ui="content.toolbar.${id}"]`);
  expect(button).not.toBeNull();
  return button as HTMLButtonElement;
}

function getDialogButton(label: string): HTMLButtonElement {
  const button = [
    ...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button'),
  ].find((candidate) => candidate.textContent === label);
  expect(button).toBeDefined();
  return button as HTMLButtonElement;
}

it('does not clear the raster target before toolbar Undo or Redo', async () => {
  controller.getRasterRuntime.mockReturnValue({ getSnapshot: () => ({ editing: true }) });
  const onBeforeSelectionAwareAction = vi.fn();
  // The history strip is rendered separately so this test does not construct a raster runtime.
  const { EditorFloatingToolHistoryControls } = await import('./history-controls');
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  try {
    act(() =>
      root?.render(
        <EditorFloatingToolHistoryControls
          hasImage
          autosaveControl={null}
          history={{ canUndo: true, canRedo: true, index: 2 }}
          onBeforeSelectionAwareAction={onBeforeSelectionAwareAction}
        />
      )
    );
    await act(async () => {
      getHistoryButton('undo').click();
      getHistoryButton('redo').click();
    });
    expect(controller.clearSelection).not.toHaveBeenCalled();
    expect(onBeforeSelectionAwareAction).not.toHaveBeenCalled();
    expect(controller.undo).toHaveBeenCalledOnce();
    expect(controller.redo).toHaveBeenCalledOnce();
  } finally {
    controller.getRasterRuntime.mockReturnValue(null);
  }
});

it('wires templateSourceControl in tool-rail annotation popovers when frame tool is active', async () => {
  renderToolRail(
    createProps({
      activeTool: 'frame-annotation',
      isToolButtonActive: (tool) => tool === 'frame-annotation',
    })
  );

  const calloutMenuTrigger = container?.querySelector<HTMLButtonElement>(
    '[data-ui="content.toolbar.future-frame-callout.menu"]'
  );
  expect(calloutMenuTrigger).not.toBeNull();
  await act(async () => {
    calloutMenuTrigger?.click();
  });

  const sourceRow = document.querySelector('[data-ui="shared.annotation-template-source"]');
  expect(sourceRow).not.toBeNull();
  const forcedOption = [...(sourceRow?.querySelectorAll<HTMLButtonElement>('button') ?? [])][1];
  expect(forcedOption).toBeDefined();
  await act(async () => {
    forcedOption?.click();
  });
  expect(getFrameAnnotationTemplateSources().callout).toBe('forced');
});
