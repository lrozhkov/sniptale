import { primaryAriaShortcut } from '../../../features/keyboard-shortcuts/hotkey-format';
import { translate } from '../../../platform/i18n';

type ToolbarHistoryAction = 'redo' | 'undo';

const HISTORY_TITLE_KEYS = {
  redo: 'editor.toolbar.redo',
  undo: 'editor.toolbar.undo',
} as const;

const HISTORY_UNAVAILABLE_REASON_KEYS = {
  redo: 'editor.toolbar.redoUnavailableReason',
  undo: 'editor.toolbar.undoUnavailableReason',
} as const;

export function getHistoryButtonHints(action: ToolbarHistoryAction, available: boolean) {
  return {
    title: translate(HISTORY_TITLE_KEYS[action]),
    'aria-keyshortcuts': available
      ? primaryAriaShortcut(action === 'undo' ? 'Z' : 'Shift+Z')
      : undefined,
    'data-hint-description': available
      ? undefined
      : translate(HISTORY_UNAVAILABLE_REASON_KEYS[action]),
  };
}
