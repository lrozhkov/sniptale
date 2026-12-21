import { useEffect, useRef, useState } from 'react';
import { SlidersHorizontal, X } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { translate, useAppLocale } from '../../platform/i18n';

const openEvent = 'sniptale-open-settings';
export function openDeliveryLog() {
  window.dispatchEvent(new CustomEvent(openEvent, { detail: 'delivery' }));
}
export function EditorSettingsButton({ className = '' }: { className?: string }) {
  const title = translate('gallery.videoReview.editorSettings');
  return (
    <ContentToolbarButton
      dataUi="gallery.videoReview.editorSettings"
      className={className}
      title={title}
      aria-label={title}
      onClick={() => window.dispatchEvent(new Event(openEvent))}
    >
      <SlidersHorizontal size={18} aria-hidden />
    </ContentToolbarButton>
  );
}

export function StandaloneSettings() {
  useAppLocale();
  const dialog = useRef<HTMLDialogElement>(null);
  const [delivery, setDelivery] = useState(false);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const show = (event: Event) => {
      setDelivery(event instanceof CustomEvent && event.detail === 'delivery');
      dialog.current?.showModal();
      setVisible(true);
    };
    window.addEventListener(openEvent, show);
    const connection = Reflect.get(window, 'sniptaleConnectedGallery') as
      | { openSettings?: boolean }
      | undefined;
    if (connection?.openSettings) {
      connection.openSettings = false;
      show(new Event(openEvent));
    }
    return () => window.removeEventListener(openEvent, show);
  }, []);
  const title = translate('gallery.videoReview.editorSettings');
  const dismiss = () => {
    const child = dialog.current?.querySelector('iframe')?.contentWindow;
    if (child?.document.querySelector('dialog[open],[aria-modal="true"]')) return;
    if (child && !child.dispatchEvent(new Event('sniptale-settings-close', { cancelable: true })))
      return;
    dialog.current?.close();
  };
  const close = translate('gallery.videoReview.closeEditorSettings');
  return (
    <dialog
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
      ref={dialog}
      aria-label={title}
      onClose={() => {
        const connection = Reflect.get(window, 'sniptaleConnectedGallery') as
          | { closeSettings(): void }
          | undefined;
        connection?.closeSettings();
        setVisible(false);
        window.dispatchEvent(new Event('focus'));
      }}
      className="fixed inset-0 m-auto h-dvh max-h-none w-screen max-w-none
        bg-[var(--sniptale-color-surface-panel)] p-0 text-[var(--sniptale-color-text-primary)]"
    >
      {visible && (
        <div className="flex h-full flex-col">
          <header
            className="flex h-10 shrink-0 items-center justify-between
              border-b border-[var(--sniptale-color-border-soft)]
              px-3 text-sm font-semibold"
          >
            {title}
            <ContentToolbarButton title={close} aria-label={close} onClick={dismiss}>
              <X size={18} aria-hidden />
            </ContentToolbarButton>
          </header>
          <iframe
            data-editor-settings=""
            className="min-h-0 w-full flex-1 border-0"
            title={title}
            src={
              '/apps/extension/src/settings/index.html' +
              (delivery ? '?section=events-logs&source=delivery' : '')
            }
          />
        </div>
      )}
    </dialog>
  );
}
