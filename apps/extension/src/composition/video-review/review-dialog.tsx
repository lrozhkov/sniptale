import { CommandPressScope } from '@sniptale/ui/control-language/press';
import './playback-focus.css';
import { focusReviewRegion, reviewKeyboardTarget, reviewOwnsNavigation } from './keyboard-context';
import { ProductModal, ProductModalHeader } from '@sniptale/ui/product-modal';
import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { translate } from '../../platform/i18n';
import { NativeHints } from '../../ui/native-hints';

/** Modal lifecycle and keyboard modality belong to the editor surface. */
export function ReviewDialog({ children }: { children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const committingField = useRef(false);
  const markedFocus = useRef<Element | null>(null);
  function syncPlaybackFocus(node: HTMLDialogElement, target = node.ownerDocument.activeElement) {
    const next = node.dataset['playbackFocus'] === 'true' && node.contains(target) ? target : null;
    if (markedFocus.current === next) return;
    markedFocus.current?.removeAttribute('data-review-playback-focus-target');
    next?.setAttribute('data-review-playback-focus-target', 'true');
    markedFocus.current = next;
  }
  function setPlaybackFocus(node: HTMLDialogElement, suppressed: boolean) {
    if (suppressed) {
      if (node.dataset['playbackFocus'] !== 'true') node.dataset['playbackFocus'] = 'true';
    } else if ('playbackFocus' in node.dataset) {
      delete node.dataset['playbackFocus'];
    }
    // The dialog records modality; only its current focus target affects style.
    syncPlaybackFocus(node);
  }
  useEffect(() => {
    const node = dialog.current;
    // The editor close procedure owns dismissal; a native cancel request never closes the modal.
    const cancel = (event: Event) => event.preventDefault();
    // History can disable the focused button during a React commit, before synthetic events resume.
    const retainFocus = (event: FocusEvent) => {
      if (
        event.relatedTarget === null &&
        event.target instanceof HTMLButtonElement &&
        event.target.disabled &&
        reviewKeyboardTarget(event)
      )
        node?.focus({ preventScroll: true });
    };
    node?.addEventListener('focusout', retainFocus);
    node?.addEventListener('cancel', cancel);
    node?.showModal();
    return () => {
      node?.removeEventListener('focusout', retainFocus);
      node?.removeEventListener('cancel', cancel);
      node?.close();
    };
  }, []);
  return (
    <CommandPressScope.Provider value={true}>
      <dialog
        ref={dialog}
        tabIndex={-1}
        data-ui="gallery.videoReview.dialog"
        onKeyDownCapture={(event) => {
          committingField.current = false;
          const target = reviewKeyboardTarget(event.nativeEvent);
          if (!target) {
            setPlaybackFocus(event.currentTarget, false);
            return;
          }
          if (
            event.key === 'F6' &&
            !event.altKey &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.nativeEvent.isComposing
          ) {
            if (focusReviewRegion(target, event.shiftKey)) {
              event.preventDefault();
              setPlaybackFocus(event.currentTarget, false);
            }
            return;
          }
          // Typing/committing a mouse-focused field does not start keyboard navigation.
          const editingText = target.closest(
            [
              'textarea,input:not([type])',
              'input:is([type="text"],[type="number"],[type="search"],[type="email"])',
              'input:is([type="url"],[type="tel"],[type="password"])',
              '[contenteditable]:not([contenteditable="false"])',
            ].join(',')
          );
          if (editingText && event.key !== 'Tab') {
            committingField.current = event.key === 'Enter';
            return;
          }
          if (event.key === 'Tab' || reviewOwnsNavigation(target)) {
            setPlaybackFocus(event.currentTarget, false);
          } else if (
            [' ', 'ArrowLeft', 'ArrowRight'].includes(event.key) &&
            !event.altKey &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.nativeEvent.isComposing
          ) {
            setPlaybackFocus(event.currentTarget, true);
          }
        }}
        onKeyUpCapture={() => {
          committingField.current = false;
        }}
        onFocusCapture={(event) => {
          syncPlaybackFocus(event.currentTarget, event.target);
        }}
        onBlurCapture={(event) => {
          const restore = committingField.current && event.relatedTarget === null;
          committingField.current = false;
          syncPlaybackFocus(event.currentTarget, event.relatedTarget);
          // An Enter commit exits the field but keeps subsequent editor shortcuts in the modal.
          if (restore) event.currentTarget.focus({ preventScroll: true });
        }}
        onPointerDownCapture={(event) => {
          committingField.current = false;
          setPlaybackFocus(event.currentTarget, true);
        }}
        aria-label={translate('gallery.videoReview.title')}
        style={{
          backgroundColor: 'var(--sniptale-color-surface-canvas)',
          backgroundImage:
            'linear-gradient(var(--sniptale-color-surface-panel), var(--sniptale-color-surface-panel))',
        }}
        className="sniptale-compact-workspace fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none
          overflow-hidden border-0 p-0 text-[var(--sniptale-color-text-primary)] outline-none"
      >
        <NativeHints excludeSelector={'[data-ui="gallery.videoReview.timeline"]'} />
        {children}
      </dialog>
    </CommandPressScope.Provider>
  );
}

/** Keep confirmations above the timeline's isolated scrolling and toolbar layers. */
export function ReviewConfirmation({
  title,
  cancel,
  children,
}: {
  title: string;
  cancel(): void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      role="alertdialog"
      aria-labelledby={titleId}
      className="m-0 h-dvh max-h-none w-screen max-w-none border-0 bg-transparent p-0"
      onCancel={(event) => {
        event.preventDefault();
        cancel();
      }}
    >
      <ProductModal
        dialogClassName="sniptale-compact-workspace"
        role="presentation"
        onClose={cancel}
        width="min(440px, calc(100vw - 32px))"
      >
        <ProductModalHeader
          compact
          title={<span id={titleId}>{title}</span>}
          onClose={cancel}
          closeTitle={translate('common.actions.close')}
        />
        {children}
      </ProductModal>
    </dialog>
  );
}
