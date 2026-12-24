import { writeBrowserClipboardText } from '@sniptale/platform/browser/clipboard';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useCommandPress } from '@sniptale/ui/control-language/press';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import {
  mergeThemeScopedStyle,
  resolveThemeSafePortalTarget,
  useResolvedPortalTheme,
} from '@sniptale/ui/theme/safe-portal';
import { Check, Copy, Keyboard, X } from 'lucide-react';
import { ProductModal, ProductModalBody, ProductModalHeader } from '@sniptale/ui/product-modal';
import { translate } from '../../../platform/i18n';
import { getGalleryPrimaryShortcut } from '../keyboard/shortcut-labels';

function CommandList(props: { commands: Array<[string, string]> }) {
  return (
    <dl className="space-y-1.5">
      {props.commands.map(([label, keys]) => (
        <div
          key={label}
          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[13px] leading-5"
        >
          <dt className="min-w-[min(100%,9rem)] flex-1 text-[var(--sniptale-color-text-secondary)]">
            {label}
          </dt>
          <dd className="flex max-w-full flex-wrap items-center gap-1">
            {keys.split(' / ').map((part, index) => (
              <span key={part} className="inline-flex items-center gap-1">
                {index > 0 ? (
                  <span className="text-[var(--sniptale-color-text-muted)]"> / </span>
                ) : null}
                <kbd
                  className="inline-flex min-w-6 justify-center whitespace-nowrap
                    rounded-[var(--sniptale-control-radius)] border border-[var(--sniptale-color-border-soft)]
                    bg-[var(--sniptale-color-surface-hover)] px-1.5 font-sans text-[12px] font-medium
                    leading-5 tabular-nums text-[var(--sniptale-color-text-primary)]"
                >
                  {part}
                </kbd>
              </span>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function GalleryKeyboardHelpDialog(props: { onClose(): void }) {
  const list: Array<[string, string]> = [
    [translate('gallery.keyboard.navigate'), '← ↑ ↓ →'],
    [translate('gallery.keyboard.edges'), 'Home / End'],
    [translate('gallery.keyboard.range'), 'Shift + ← ↑ ↓ →'],
    [translate('gallery.keyboard.toggle'), 'Space'],
    [translate('gallery.keyboard.open'), 'Enter'],
    [translate('gallery.app.selectAllResults'), getGalleryPrimaryShortcut('A')],
    [translate('gallery.app.clearSelection'), 'Escape'],
    [translate('gallery.app.searchLabel'), getGalleryPrimaryShortcut('F')],
    [translate('common.actions.delete'), 'Del'],
  ];
  const preview: Array<[string, string]> = [
    [translate('gallery.keyboard.previewNavigate'), '← / →'],
    [translate('gallery.keyboard.videoToggle'), 'Space'],
    [translate('gallery.preview.renameItem'), 'F2'],
    [translate('gallery.keyboard.previewClose'), 'Escape'],
  ];
  const [status, setStatus] = useState<'idle' | 'pending' | 'copied' | 'failed'>('idle');
  const fallback = useRef<HTMLTextAreaElement>(null);
  const text = [
    translate('gallery.keyboard.title'),
    translate('gallery.keyboard.list'),
    list.map(([label, keys]) => label + ' — ' + keys).join('\n'),
    translate('gallery.keyboard.preview'),
    preview.map(([label, keys]) => label + ' — ' + keys).join('\n'),
    translate('gallery.keyboard.textBody'),
  ].join('\n\n');
  async function copy() {
    if (status === 'pending') return;
    setStatus('pending');
    try {
      await writeBrowserClipboardText(text);
      setStatus('copied');
    } catch {
      setStatus('failed');
    }
  }
  useEffect(() => {
    if (status === 'failed') {
      fallback.current?.focus();
      fallback.current?.select();
    }
  }, [status]);
  const titleId = useId();
  const closePress = useCommandPress({ onClick: props.onClose });
  const [anchorEl, setAnchorEl] = useState<HTMLSpanElement | null>(null);
  const theme = useResolvedPortalTheme(anchorEl);
  const portalTarget = resolveThemeSafePortalTarget(anchorEl);
  const portalStyle = mergeThemeScopedStyle(theme);
  const contentRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const dialog = contentRef.current?.closest('[role="dialog"]');
    dialog?.setAttribute('aria-modal', 'true');
    closeRef.current?.focus({ preventScroll: true });
  }, [portalTarget]);
  const closeLabel = translate('common.actions.close');
  return (
    <>
      <span ref={setAnchorEl} hidden aria-hidden="true" />
      {createPortal(
        <div data-theme={theme ?? undefined} {...(portalStyle ? { style: portalStyle } : {})}>
          <ProductModal
            dialogClassName="sniptale-compact-workspace flex min-h-0 flex-col overflow-hidden"
            onClose={props.onClose}
            labelledBy={titleId}
            width="min(680px, calc(100vw - 32px))"
            maxHeight="calc(100dvh - 32px)"
            scrollable
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.stopPropagation();
                if (!event.repeat) props.onClose();
              } else if (event.key === 'Tab') {
                const dialog = contentRef.current?.closest('[role="dialog"]');
                const controls = Array.from(
                  dialog?.querySelectorAll<HTMLElement>(
                    'button:not(:disabled), [href], input:not(:disabled), textarea:not(:disabled), [tabindex="0"]'
                  ) ?? []
                );
                const first = controls[0];
                const last = controls.at(-1);
                if (event.shiftKey && document.activeElement === first) {
                  event.preventDefault();
                  last?.focus();
                } else if (!event.shiftKey && document.activeElement === last) {
                  event.preventDefault();
                  first?.focus();
                }
              }
            }}
          >
            <ProductModalHeader
              compact
              title={
                <span className="inline-flex items-center gap-2">
                  <Keyboard
                    aria-hidden="true"
                    className="h-4 w-4 shrink-0 text-[var(--sniptale-color-text-secondary)]"
                  />
                  <span id={titleId}>{translate('gallery.keyboard.title')}</span>
                </span>
              }
              actions={
                <button
                  ref={closeRef}
                  type="button"
                  aria-label={closeLabel}
                  title={closeLabel}
                  data-command-press=""
                  data-command-chrome="true"
                  data-pressing={closePress.pressed ? 'true' : undefined}
                  {...closePress.props}
                  className="sniptale-dismiss-button flex h-8 w-8 items-center justify-center
                    rounded-[var(--sniptale-control-radius)]"
                >
                  <span className="sniptale-command-content">
                    <X aria-hidden="true" className="h-4 w-4" />
                  </span>
                </button>
              }
            />
            <ProductModalBody
              compact
              className="sniptale-modal-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain !pt-0"
            >
              <div
                ref={contentRef}
                className="grid gap-5 pb-1 text-[var(--sniptale-color-text-primary)]
                  sm:grid-cols-[1.15fr_0.85fr] sm:gap-7"
              >
                <section className="min-w-0 space-y-2">
                  <h3 className="text-[13px] leading-[18px] font-semibold">
                    {translate('gallery.keyboard.list')}
                  </h3>
                  <CommandList commands={list} />
                </section>
                <div className="min-w-0 space-y-4">
                  <section className="space-y-2">
                    <h3 className="text-[13px] leading-[18px] font-semibold">
                      {translate('gallery.keyboard.preview')}
                    </h3>
                    <CommandList commands={preview} />
                  </section>
                  <section
                    className="space-y-1.5 rounded-[var(--sniptale-control-radius)]
                      bg-[var(--sniptale-color-surface-muted)] px-3 py-2.5"
                  >
                    <h3 className="text-[13px] leading-[18px] font-semibold">
                      {translate('gallery.keyboard.text')}
                    </h3>
                    <p className="text-[12px] leading-[18px] font-normal text-[var(--sniptale-color-text-secondary)]">
                      {translate('gallery.keyboard.textBody')}
                    </p>
                  </section>
                </div>
              </div>
            </ProductModalBody>
            {status === 'failed' && (
              <textarea
                ref={fallback}
                aria-label={translate('gallery.keyboard.title')}
                readOnly
                rows={3}
                value={text}
                className="mx-4 max-h-[20dvh] shrink-0 resize-none select-text rounded-md
                  bg-[var(--sniptale-color-surface-hover)] p-2 text-xs"
              />
            )}
            <footer className="flex shrink-0 items-center justify-end gap-3 px-4 py-3">
              <span role="status" className="text-xs text-[var(--sniptale-color-text-secondary)]">
                {status === 'failed'
                  ? translate('gallery.videoReview.keyboardCopyFailed')
                  : status === 'copied'
                    ? translate('gallery.preview.copied')
                    : null}
              </span>
              <ProductActionButton
                compact
                tone="secondary"
                onClick={copy}
                aria-disabled={status === 'pending'}
              >
                {status === 'copied' ? (
                  <Check size={15} aria-hidden />
                ) : (
                  <Copy size={15} aria-hidden />
                )}
                {translate('gallery.preview.copy')}
              </ProductActionButton>
            </footer>
          </ProductModal>
        </div>,
        portalTarget
      )}
    </>
  );
}
