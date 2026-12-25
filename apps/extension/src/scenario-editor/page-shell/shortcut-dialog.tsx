import {
  formatKeyboardCommandLines,
  KeyboardCommandNote,
  KeyboardCommandSection,
  KeyboardShortcutsDialog,
  type KeyboardCommand,
} from '../../ui/keyboard-shortcuts-dialog';
import { formatHotkey } from '../../features/keyboard-shortcuts/hotkey-format';
import type { Translate } from '../../platform/i18n';

function getScenarioPrimaryShortcut(key: string, shiftKey = false): string {
  const apple = /Mac|iPod|iPhone|iPad/.test(
    typeof navigator === 'undefined' ? '' : navigator.platform || navigator.userAgent
  );
  return formatHotkey({ key, ctrlKey: !apple, metaKey: apple, altKey: false, shiftKey });
}

/** Shows real scenario editor keyboard commands with direct clipboard copy. */
export function GuideShortcutDialog({ t, onClose }: { t: Translate; onClose: () => void }) {
  const editing: KeyboardCommand[] = [
    [t('scenario.editor.guideUndo'), getScenarioPrimaryShortcut('Z')],
    [t('scenario.editor.guideRedo'), getScenarioPrimaryShortcut('Z', true)],
    [t('scenario.editor.keyboardEditBlock'), 'Enter / F2'],
    [t('scenario.editor.keyboardFinishText'), 'Enter / Escape'],
    [t('scenario.editor.keyboardExitBlock'), 'Escape'],
  ];
  const layout: KeyboardCommand[] = [
    [t('scenario.editor.keyboardMoveBlock'), '← ↑ ↓ →'],
    [t('scenario.editor.keyboardResizeBlock'), '← → / ↑ ↓'],
    [t('scenario.editor.keyboardFrameImage'), '← ↑ ↓ →'],
    [t('scenario.editor.keyboardZoomImage'), `Ctrl+${t('scenario.editor.keyboardWheel')}`],
    [t('scenario.editor.keyboardReorderAction'), 'Alt+↑ / Alt+↓'],
    [t('scenario.editor.keyboardDuplicateAction'), getScenarioPrimaryShortcut('D')],
    [t('scenario.editor.keyboardDeleteAction'), 'Delete / Backspace'],
    [t('scenario.editor.keyboardResizePanel'), '← → / Home / End / Enter'],
  ];
  const navigation: KeyboardCommand[] = [
    [t('scenario.editor.keyboardReaderSteps'), '← / →'],
    [t('scenario.editor.keyboardPrint'), getScenarioPrimaryShortcut('P')],
    [t('scenario.editor.keyboardMenuNav'), '↑ ↓ / Home / End'],
    [t('scenario.editor.keyboardClose'), 'Escape'],
  ];
  const title = t('scenario.editor.keyboardTitle');
  const editingTitle = t('scenario.editor.keyboardEditing');
  const layoutTitle = t('scenario.editor.keyboardLayout');
  const navigationTitle = t('scenario.editor.keyboardNavigation');
  const contextBody = t('scenario.editor.keyboardContextBody');
  const copyText = [
    title,
    editingTitle,
    formatKeyboardCommandLines(editing),
    layoutTitle,
    formatKeyboardCommandLines(layout),
    navigationTitle,
    formatKeyboardCommandLines(navigation),
    contextBody,
  ].join('\n\n');

  return (
    <KeyboardShortcutsDialog
      title={title}
      width="min(720px, calc(100vw - 32px))"
      gridClassName="sm:grid-cols-2 sm:gap-7"
      copyText={copyText}
      closeLabel={t('common.actions.close')}
      copyLabel={t('scenario.editor.keyboardCopy')}
      copiedLabel={t('scenario.editor.keyboardCopied')}
      copyFailedLabel={t('scenario.editor.keyboardCopyFailed')}
      onClose={onClose}
    >
      <div className="min-w-0 space-y-4">
        <KeyboardCommandSection title={editingTitle} commands={editing} />
        <KeyboardCommandSection title={navigationTitle} commands={navigation} />
      </div>
      <div className="min-w-0 space-y-4">
        <KeyboardCommandSection title={layoutTitle} commands={layout} />
        <KeyboardCommandNote title={t('scenario.editor.keyboardContextTitle')} body={contextBody} />
      </div>
    </KeyboardShortcutsDialog>
  );
}
