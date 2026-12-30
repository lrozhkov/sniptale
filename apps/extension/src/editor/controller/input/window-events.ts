import type { Canvas } from 'fabric';
import {
  isLocalSelectAllTarget,
  isSelectAllShortcut,
} from '../../../features/keyboard-shortcuts/hotkeys';

import { leaveMaskEdit } from '../layer-actions/layer-mask-edit';
import { isEditableObject } from '../../document/model';
import { isInteractiveShortcutTarget, isTextbox } from '../core/helpers';
import { isTextTarget } from '../events/text-target';
import { applyEditorKeyboardAction } from './keyboard-action-runner/dispatch';
import type { EditorKeyboardCommandCallbacks } from './keyboard-action-runner/types';
import { isEditorSpaceKey, resolveEditorKeyboardAction } from './keyboard';

type EditorWindowKeyDownOptions = EditorKeyboardCommandCallbacks & {
  canvas: Canvas | null;
  target: EventTarget | null;
  code: string;
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  isComposing: boolean;
  activeTool: string;
  hasCropGuide: boolean;
  hasDrawSession?: boolean;
};

function ownsFabricTextboxInput(
  textbox: import('fabric').Textbox | null,
  target: EventTarget | null
) {
  return Boolean(textbox?.isEditing && Object.is(textbox.hiddenTextarea, target));
}

export function handleEditorWindowBlur(options: {
  cancelTransientInteraction?: () => boolean;
  endCurrentTransform?: () => void;
  finalizeSelectionNudge?: () => void;
}): void {
  options.endCurrentTransform?.();
  options.cancelTransientInteraction?.();
  options.finalizeSelectionNudge?.();
}

export function handleEditorWindowKeyDown(options: EditorWindowKeyDownOptions): {
  preventDefault: boolean;
  nextSpacePressed?: boolean;
} {
  const activeObject = options.canvas?.getActiveObject();
  const activeTextbox = activeObject && isTextbox(activeObject) ? activeObject : null;
  const isEditingTextboxSelection = Boolean(activeTextbox?.isEditing);
  const isEditingTextboxInput = ownsFabricTextboxInput(activeTextbox, options.target);
  // A part is a transient transform handle. It can be moved but never deleted or duplicated.
  const part =
    activeObject?.sniptaleType === 'compound-shape' && !activeObject.sniptaleCompoundShape;
  const maskButton =
    part &&
    typeof HTMLButtonElement !== 'undefined' &&
    options.target instanceof HTMLButtonElement &&
    !!activeObject?.sniptaleId &&
    options.target.dataset['editorMaskId'] === activeObject.sniptaleId;
  if (
    part &&
    options.code === 'Enter' &&
    !options.isComposing &&
    (maskButton || !isInteractiveShortcutTarget(options.target)) &&
    options.canvas &&
    !options.canvas._currentTransform &&
    leaveMaskEdit(options.canvas)
  ) {
    options.syncRuntimeState?.();
    return { preventDefault: true };
  }
  const partArrow = part && options.code.startsWith('Arrow');
  const fromPartRow =
    (partArrow || (part && options.key === 'Escape')) &&
    typeof HTMLButtonElement !== 'undefined' &&
    options.target instanceof HTMLButtonElement &&
    !!activeObject?.sniptaleId &&
    (maskButton || options.target.dataset['editorLayerId'] === activeObject.sniptaleId);
  const action = resolveEditorKeyboardAction({
    hasCanvas: Boolean(options.canvas),
    targetIsInteractive: isSelectAllShortcut(options)
      ? isLocalSelectAllTarget(options.target)
      : !fromPartRow && isInteractiveShortcutTarget(options.target),
    code: options.code,
    key: options.key,
    ctrlKey: options.ctrlKey,
    metaKey: options.metaKey,
    altKey: options.altKey,
    shiftKey: options.shiftKey,
    isComposing: options.isComposing,
    hasSelection: partArrow || Boolean(options.canvas?.getActiveObjects().some(isEditableObject)),
    hasCropGuide: options.hasCropGuide,
    ...(options.hasDrawSession === undefined ? {} : { hasDrawSession: options.hasDrawSession }),
    activeTool: options.activeTool,
    isEditingTextboxSelection,
    isEditingTextboxInput,
    hasSelectedTextTarget: Boolean(activeObject && isTextTarget(activeObject)),
  });

  return applyEditorKeyboardAction(action, {
    canvas: options.canvas,
    activeObject,
    cancelTransientInteraction: options.cancelTransientInteraction,
    undo: options.undo,
    redo: options.redo,
    duplicateSelection: options.duplicateSelection,
    ...(options.nudgeSelection ? { nudgeSelection: options.nudgeSelection } : {}),
    deleteSelection: options.deleteSelection,
    applyCropSelection: options.applyCropSelection,
    ...(options.applyTextSelectionStyle
      ? { applyTextSelectionStyle: options.applyTextSelectionStyle }
      : {}),
    ...(options.completeDrawSession ? { completeDrawSession: options.completeDrawSession } : {}),
    syncRuntimeState: options.syncRuntimeState ?? (() => undefined),
  });
}

export function handleEditorWindowKeyUp(options: {
  code: string;
  finalizeSelectionNudge?: (code: string) => void;
}): { nextSpacePressed?: boolean } {
  options.finalizeSelectionNudge?.(options.code);
  return isEditorSpaceKey(options.code) ? { nextSpacePressed: false } : {};
}

export function resolveEditorSpaceKeyUp(code: string): boolean {
  return isEditorSpaceKey(code);
}
