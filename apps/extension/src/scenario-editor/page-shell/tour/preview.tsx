import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { WorkspacePanelButton, WorkspacePanelHeader } from '../../../ui/workspace-panel-header';
import { ArrowLeft, RotateCcw, X } from 'lucide-react';
import type { Translate } from '../../../platform/i18n';

/** One mounted scene retains authoring scroll while native modality contains playback focus. */
export function TourPreview({
  active,
  children,
  onClose,
  onReplay,
  t,
}: {
  active: boolean;
  children: ReactNode;
  onClose(): void;
  onReplay(): void;
  t: Translate;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.close();
    if (active) node.showModal();
    else node.open = true;
    return () => node.close();
  }, [active]);
  return (
    <dialog
      ref={dialog}
      className="tour-preview-dialog"
      data-preview={active}
      role={active ? 'dialog' : 'presentation'}
      aria-label={active ? t('scenario.editor.previewTitle') : undefined}
      onKeyDown={(event) => {
        if (!active || event.defaultPrevented || event.key !== 'Escape') return;
        const nested = event.nativeEvent
          .composedPath()
          .some(
            (node) => node instanceof HTMLDialogElement && node !== event.currentTarget && node.open
          );
        if (nested) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onClose();
      }}
    >
      <WorkspacePanelHeader
        className="tour-preview-header"
        hidden={!active}
        actions={
          <>
            <WorkspacePanelButton title={t('scenario.editor.tourReplayPreview')} onClick={onReplay}>
              <RotateCcw size={16} aria-hidden="true" />
            </WorkspacePanelButton>
            <WorkspacePanelButton title={t('common.actions.close')} onClick={onClose}>
              <X size={16} aria-hidden="true" />
            </WorkspacePanelButton>
          </>
        }
      >
        <div className="guide-inspector-heading">
          <WorkspacePanelButton title={t('scenario.editor.tourReturnToEditing')} onClick={onClose}>
            <ArrowLeft size={16} aria-hidden="true" />
          </WorkspacePanelButton>
          <h2>{t('scenario.editor.previewTitle')}</h2>
        </div>
      </WorkspacePanelHeader>
      <div className="tour-preview-player">{children}</div>
    </dialog>
  );
}
