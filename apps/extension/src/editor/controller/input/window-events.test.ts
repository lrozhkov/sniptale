// @vitest-environment jsdom

import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  applyEditorKeyboardAction: vi.fn(() => ({ preventDefault: true })),
  isEditableObject: vi.fn(() => true),
  isInteractiveShortcutTarget: vi.fn(() => false),
  isTextbox: vi.fn(() => false),
  isTextTarget: vi.fn(() => false),
  resolveEditorKeyboardAction: vi.fn(() => 'noop'),
}));

vi.mock('../core/helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../core/helpers')>()),
  isInteractiveShortcutTarget: mocks.isInteractiveShortcutTarget,
  isTextbox: mocks.isTextbox,
}));
vi.mock('../../document/model', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../document/model')>()),
  isEditableObject: mocks.isEditableObject,
}));
vi.mock('../events/text-target', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../events/text-target')>()),
  isTextTarget: mocks.isTextTarget,
}));
vi.mock('./keyboard', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./keyboard')>()),
  resolveEditorKeyboardAction: mocks.resolveEditorKeyboardAction,
}));
vi.mock('./keyboard-action-runner/dispatch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./keyboard-action-runner/dispatch')>()),
  applyEditorKeyboardAction: mocks.applyEditorKeyboardAction,
}));

import {
  handleEditorWindowBlur,
  handleEditorWindowKeyDown,
  handleEditorWindowKeyUp,
  resolveEditorSpaceKeyUp,
} from './window-events';

function createKeyDownOptions(overrides: Record<string, unknown> = {}) {
  const activeObject = {
    hiddenTextarea: document.createElement('textarea'),
    isEditing: true,
    sniptaleId: 'text-1',
  };
  return {
    activeTool: 'select',
    altKey: false,
    applyCropSelection: vi.fn(),
    applyTextSelectionStyle: vi.fn(),
    cancelTransientInteraction: vi.fn(),
    canvas: {
      getActiveObject: vi.fn(() => activeObject),
      getActiveObjects: vi.fn(() => [activeObject]),
    },
    code: 'KeyB',
    copyRasterSelection: vi.fn(),
    ctrlKey: true,
    cutRasterSelection: vi.fn(),
    deleteRasterSelectionPixels: vi.fn(),
    deleteSelection: vi.fn(),
    duplicateSelection: vi.fn(),
    hasCropGuide: true,
    hasDrawSession: true,
    hasRasterSelection: true,
    key: 'b',
    isComposing: false,
    metaKey: false,
    nudgeSelection: vi.fn(),
    pasteRasterClipboard: vi.fn(),
    redo: vi.fn(),
    shiftKey: false,
    syncRuntimeState: vi.fn(),
    target: document.body,
    undo: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.applyEditorKeyboardAction.mockReturnValue({ preventDefault: true });
  mocks.isEditableObject.mockReturnValue(true);
  mocks.isInteractiveShortcutTarget.mockReturnValue(false);
  mocks.isTextbox.mockReturnValue(false);
  mocks.isTextTarget.mockReturnValue(false);
  mocks.resolveEditorKeyboardAction.mockReturnValue('noop');
});

it('allows arrows and Escape from the active part row without borrowing other controls', () => {
  const row = document.createElement('button');
  row.dataset['editorLayerId'] = 'part';
  const part = { sniptaleType: 'compound-shape', sniptaleId: 'part' };
  const canvas = { getActiveObject: () => part, getActiveObjects: () => [part] };
  mocks.isEditableObject.mockReturnValue(false);
  mocks.isInteractiveShortcutTarget.mockReturnValue(true);
  function resolve(key: string, target: HTMLElement) {
    handleEditorWindowKeyDown(
      createKeyDownOptions({ canvas, key, code: key, target, ctrlKey: false }) as never
    );
    return (mocks.resolveEditorKeyboardAction.mock.lastCall as unknown[] | undefined)?.[0];
  }
  expect(resolve('ArrowRight', row)).toMatchObject({
    hasSelection: true,
    targetIsInteractive: false,
  });
  expect(resolve('Escape', row)).toMatchObject({ targetIsInteractive: false });
  const mask = document.createElement('button');
  mask.dataset['editorMaskId'] = 'part';
  expect(resolve('ArrowDown', mask)).toMatchObject({
    hasSelection: true,
    targetIsInteractive: false,
  });
  expect(resolve('Delete', mask)).toMatchObject({ hasSelection: false, targetIsInteractive: true });
  expect(resolve('Escape', mask)).toMatchObject({ targetIsInteractive: false });
  mask.dataset['editorMaskId'] = 'another';
  expect(resolve('ArrowDown', mask)).toMatchObject({ targetIsInteractive: true });
  expect(resolve('Delete', row)).toMatchObject({ hasSelection: false, targetIsInteractive: true });
  for (const other of [
    document.createElement('textarea'),
    document.createElement('input'),
    document.createElement('button'),
  ]) {
    expect(resolve('ArrowRight', other)).toMatchObject({ targetIsInteractive: true });
    expect(resolve('Escape', other)).toMatchObject({ targetIsInteractive: true });
  }
  part.sniptaleType = 'shape';
  mocks.isEditableObject.mockReturnValue(true);
  expect(resolve('ArrowRight', row)).toMatchObject({ targetIsInteractive: true });
  expect(resolve('Escape', row)).toMatchObject({ targetIsInteractive: true });
});

it('keeps select all local to an expanded popup trigger or an input', () => {
  const trigger = document.createElement('button');
  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.setAttribute('aria-expanded', 'true');
  const shortcut = { code: 'KeyA', key: 'a', target: trigger };
  handleEditorWindowKeyDown(createKeyDownOptions(shortcut) as never);
  expect(mocks.resolveEditorKeyboardAction).toHaveBeenLastCalledWith(
    expect.objectContaining({ targetIsInteractive: true })
  );
  trigger.setAttribute('aria-expanded', 'false');
  handleEditorWindowKeyDown(createKeyDownOptions(shortcut) as never);
  expect(mocks.resolveEditorKeyboardAction).toHaveBeenLastCalledWith(
    expect.objectContaining({ targetIsInteractive: false })
  );
  handleEditorWindowKeyDown(
    createKeyDownOptions({ ...shortcut, target: document.createElement('input') }) as never
  );
  expect(mocks.resolveEditorKeyboardAction).toHaveBeenLastCalledWith(
    expect.objectContaining({ targetIsInteractive: true })
  );
});

it('adapts full keydown context into keyboard action resolution and command dispatch', () => {
  mocks.isTextbox.mockReturnValue(true);
  mocks.isTextTarget.mockReturnValue(true);
  const options = createKeyDownOptions();

  expect(handleEditorWindowKeyDown(options as never)).toEqual({ preventDefault: true });

  expect(mocks.resolveEditorKeyboardAction).toHaveBeenCalledWith(
    expect.objectContaining({
      hasDrawSession: true,
      hasSelectedTextTarget: true,
      hasSelection: true,
      isEditingTextboxSelection: true,
      isEditingTextboxInput: false,
      targetIsInteractive: false,
    })
  );
  expect(mocks.applyEditorKeyboardAction).toHaveBeenCalledWith(
    'noop',
    expect.objectContaining({
      applyTextSelectionStyle: options.applyTextSelectionStyle,
      nudgeSelection: options.nudgeSelection,
      syncRuntimeState: options.syncRuntimeState,
    })
  );
});

it('routes Fabric hidden-textarea keys through the active textbox session', () => {
  mocks.isTextbox.mockReturnValue(true);
  mocks.isTextTarget.mockReturnValue(true);
  mocks.isInteractiveShortcutTarget.mockReturnValue(true);
  const options = createKeyDownOptions({ code: 'Enter', ctrlKey: false, key: 'Enter' });
  const target = options.canvas.getActiveObject().hiddenTextarea;

  Reflect.apply(handleEditorWindowKeyDown, null, [{ ...options, target }]);

  expect(mocks.resolveEditorKeyboardAction).toHaveBeenCalledWith(
    expect.objectContaining({
      isEditingTextboxSelection: true,
      isEditingTextboxInput: true,
      targetIsInteractive: true,
    })
  );
});

it('keeps product inputs guarded when a Fabric textbox remains in editing state', () => {
  mocks.isTextbox.mockReturnValue(true);
  mocks.isTextTarget.mockReturnValue(true);
  mocks.isInteractiveShortcutTarget.mockReturnValue(true);
  const target = document.createElement('input');

  Reflect.apply(handleEditorWindowKeyDown, null, [
    createKeyDownOptions({ code: 'Enter', key: 'Enter', target }),
  ]);
  Reflect.apply(handleEditorWindowKeyDown, null, [
    createKeyDownOptions({ code: 'Escape', key: 'Escape', target }),
  ]);
  Reflect.apply(handleEditorWindowKeyDown, null, [
    createKeyDownOptions({ code: 'KeyB', ctrlKey: true, key: 'b', target }),
  ]);

  const expectedOwnership = expect.objectContaining({
    isEditingTextboxInput: false,
    isEditingTextboxSelection: true,
    targetIsInteractive: true,
  });
  expect(mocks.resolveEditorKeyboardAction).toHaveBeenNthCalledWith(1, expectedOwnership);
  expect(mocks.resolveEditorKeyboardAction).toHaveBeenNthCalledWith(2, expectedOwnership);
  expect(mocks.resolveEditorKeyboardAction).toHaveBeenNthCalledWith(3, expectedOwnership);
});

it('omits optional keydown callbacks and falls back to no-op runtime sync', () => {
  const options = createKeyDownOptions({
    applyTextSelectionStyle: undefined,
    canvas: null,
    completeDrawSession: undefined,
    hasDrawSession: undefined,
    nudgeSelection: undefined,
    syncRuntimeState: undefined,
  });

  handleEditorWindowKeyDown(options as never);

  expect(mocks.resolveEditorKeyboardAction).toHaveBeenCalledWith(
    expect.not.objectContaining({ hasDrawSession: expect.anything() })
  );
  expect(mocks.applyEditorKeyboardAction).toHaveBeenCalledWith(
    'noop',
    expect.not.objectContaining({
      applyTextSelectionStyle: expect.any(Function),
      completeDrawSession: expect.any(Function),
      nudgeSelection: expect.any(Function),
    })
  );
  const [, callbacks] = mocks.applyEditorKeyboardAction.mock.calls[0] as unknown as [
    string,
    { syncRuntimeState: () => void },
  ];
  expect(callbacks.syncRuntimeState()).toBeUndefined();
});

it('handles keyup finalize and space release branches', () => {
  const finalizeSelectionNudge = vi.fn();

  expect(handleEditorWindowKeyUp({ code: 'Space', finalizeSelectionNudge })).toEqual({
    nextSpacePressed: false,
  });
  expect(handleEditorWindowKeyUp({ code: 'KeyA' })).toEqual({});
  expect(finalizeSelectionNudge).toHaveBeenCalledWith('Space');
});

it('finalizes nudge on blur and exposes the space-key compatibility helper', () => {
  const finalizeSelectionNudge = vi.fn();
  handleEditorWindowBlur({ finalizeSelectionNudge });
  handleEditorWindowBlur({});

  expect(finalizeSelectionNudge).toHaveBeenCalledOnce();
  expect(resolveEditorSpaceKeyUp('Space')).toBe(true);
  expect(resolveEditorSpaceKeyUp('KeyA')).toBe(false);
});
