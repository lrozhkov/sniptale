import {
  formatKeyboardCommandLines,
  KeyboardCommandNote,
  KeyboardCommandSection,
  KeyboardShortcutsDialog,
  type KeyboardCommand,
} from '../../../ui/keyboard-shortcuts-dialog';
import { InteractionSwitches } from '../../../ui/native-hints/preferences';
import { translate } from '../../../platform/i18n';
import { getGalleryPrimaryShortcut } from '../keyboard/shortcut-labels';

export function GalleryKeyboardHelpDialog(props: { onClose(): void }) {
  const list: KeyboardCommand[] = [
    [translate('gallery.keyboard.navigate'), '← ↑ ↓ →'],
    [translate('gallery.keyboard.edges'), 'Home / End'],
    [translate('gallery.keyboard.range'), 'Shift + ← ↑ ↓ →'],
    [translate('gallery.keyboard.toggle'), 'Space'],
    [translate('gallery.keyboard.open'), 'Enter'],
    [translate('gallery.app.selectAllResults'), getGalleryPrimaryShortcut('A').keys],
    [translate('gallery.app.clearSelection'), 'Escape'],
    [translate('gallery.app.searchLabel'), getGalleryPrimaryShortcut('F').keys],
    [translate('common.actions.delete'), 'Del'],
  ];
  const preview: KeyboardCommand[] = [
    [translate('gallery.keyboard.previewNavigate'), '← / →'],
    [translate('gallery.keyboard.videoToggle'), 'Space'],
    [translate('gallery.preview.renameItem'), 'F2'],
    [translate('gallery.keyboard.previewClose'), 'Escape'],
  ];
  const title = translate('gallery.keyboard.title');
  const listTitle = translate('gallery.keyboard.list');
  const previewTitle = translate('gallery.keyboard.preview');
  const textBody = translate('gallery.keyboard.textBody');
  const copyText = [
    title,
    listTitle,
    formatKeyboardCommandLines(list),
    previewTitle,
    formatKeyboardCommandLines(preview),
    textBody,
  ].join('\n\n');

  return (
    <KeyboardShortcutsDialog
      title={title}
      width="min(680px, calc(100vw - 32px))"
      gridClassName="sm:grid-cols-[1.15fr_0.85fr] sm:gap-7"
      copyText={copyText}
      closeLabel={translate('common.actions.close')}
      copyLabel={translate('gallery.preview.copy')}
      copiedLabel={translate('gallery.preview.copied')}
      copyFailedLabel={translate('gallery.videoReview.keyboardCopyFailed')}
      showCopyFallback
      preferences={<InteractionSwitches mode="all" />}
      onClose={props.onClose}
    >
      <KeyboardCommandSection title={listTitle} commands={list} className="min-w-0" />
      <div className="min-w-0 space-y-4">
        <KeyboardCommandSection title={previewTitle} commands={preview} />
        <KeyboardCommandNote title={translate('gallery.keyboard.text')} body={textBody} />
      </div>
    </KeyboardShortcutsDialog>
  );
}
