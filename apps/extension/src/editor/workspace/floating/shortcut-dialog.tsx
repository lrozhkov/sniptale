import {
  formatHotkey,
  formatPrimaryShortcut,
  shortcutKeyLabels,
} from '../../../features/keyboard-shortcuts/hotkey-format';
import { translate } from '../../../platform/i18n';
import {
  formatKeyboardCommandLines,
  KeyboardCommandSection,
  KeyboardShortcutsDialog,
  type KeyboardCommand,
} from '../../../ui/keyboard-shortcuts-dialog';
import { InteractionSwitches } from '../../../ui/native-hints/preferences';

export function ImageShortcutDialog({ onClose }: { onClose: () => void }) {
  const title = translate('editor.toolbar.keyboardTitle');
  const editingTitle = translate('editor.toolbar.keyboardEditing');
  const drawingTitle = translate('editor.toolbar.keyboardDrawing');
  const textTitle = translate('editor.toolbar.text');
  const shift = shortcutKeyLabels('Shift').join('');
  const control = shortcutKeyLabels('Control').join('');
  const shifted = (key: string) =>
    formatHotkey({ key, shiftKey: true, ctrlKey: false, altKey: false, metaKey: false });
  const editing: KeyboardCommand[] = [
    [translate('editor.toolbar.undo'), formatPrimaryShortcut('Z')],
    [
      translate('editor.toolbar.redo'),
      formatPrimaryShortcut('Z', true) + ' / ' + formatPrimaryShortcut('Y'),
    ],
    [translate('editor.toolbar.keyboardSelectAll'), formatPrimaryShortcut('A')],
    [translate('editor.toolbar.duplicateSelection'), formatPrimaryShortcut('D')],
    [translate('editor.toolbar.deleteSelection'), 'Delete / Backspace'],
    [translate('editor.toolbar.keyboardNudge'), '← ↑ ↓ →'],
    [translate('editor.toolbar.keyboardNudgeLarge'), shifted('← ↑ ↓ →')],
    [translate('editor.toolbar.keyboardCancel'), 'Escape'],
  ];
  const drawing: KeyboardCommand[] = [
    [translate('editor.toolbar.gestureAdd'), shift],
    [translate('editor.toolbar.gestureToggle'), control],
    [translate('editor.toolbar.gestureStrokeFree'), control],
    [translate('editor.toolbar.gestureStrokeSnap'), shift],
    [translate('editor.toolbar.gestureShape'), shift],
    [translate('editor.toolbar.gestureArrow'), shift],
    [translate('editor.toolbar.keyboardPan'), 'Space'],
    [translate('editor.toolbar.keyboardFinish'), 'Enter'],
  ];
  const text: KeyboardCommand[] = [
    [translate('editor.toolbar.keyboardEditText'), 'Enter'],
    [translate('editor.toolbar.gestureText'), shifted('Enter')],
    [translate('editor.compact.bold'), formatPrimaryShortcut('B')],
    [translate('editor.compact.italic'), formatPrimaryShortcut('I')],
    [translate('editor.compact.underline'), formatPrimaryShortcut('U')],
    [translate('editor.compact.strikethrough'), formatPrimaryShortcut('S')],
  ];
  const copyText = [
    title,
    editingTitle,
    formatKeyboardCommandLines(editing),
    drawingTitle,
    formatKeyboardCommandLines(drawing),
    textTitle,
    formatKeyboardCommandLines(text),
  ].join('\n\n');

  return (
    <KeyboardShortcutsDialog
      title={title}
      width="min(760px, calc(100vw - 32px))"
      gridClassName="sm:grid-cols-2 sm:gap-7"
      copyText={copyText}
      closeLabel={translate('common.actions.close')}
      copyLabel={translate('editor.toolbar.keyboardCopy')}
      copiedLabel={translate('editor.toolbar.keyboardCopied')}
      copyFailedLabel={translate('editor.toolbar.keyboardCopyFailed')}
      showCopyFallback
      preferences={<InteractionSwitches mode="image" />}
      onClose={onClose}
    >
      <KeyboardCommandSection title={editingTitle} commands={editing} className="min-w-0" />
      <div className="min-w-0 space-y-4">
        <KeyboardCommandSection title={drawingTitle} commands={drawing} />
        <KeyboardCommandSection title={textTitle} commands={text} />
      </div>
    </KeyboardShortcutsDialog>
  );
}
