import { writeBrowserClipboardText } from '@sniptale/platform/browser/clipboard';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useCommandPress } from '@sniptale/ui/control-language/press';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ProductModal, ProductModalBody, ProductModalHeader } from '@sniptale/ui/product-modal';
import {
  mergeThemeScopedStyle,
  resolveThemeSafePortalTarget,
  useResolvedPortalTheme,
} from '@sniptale/ui/theme/safe-portal';
import { Check, Copy, Keyboard, X } from 'lucide-react';

export type KeyboardCommand = readonly [label: string, keys: string];

export function formatKeyboardCommandLines(commands: readonly KeyboardCommand[]): string {
  return commands.map(([label, keys]) => `${label} — ${keys}`).join('\n');
}

/** Render the command column only. Clipboard text retains its original separators. */
export function KeyboardShortcutKeys({ keys }: { keys: string }) {
  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-[3px]">
      {keys.split(' / ').map((part, index) => (
        <span key={index} className="inline-flex max-w-full flex-wrap items-center gap-[3px]">
          {index > 0 && <span className="text-[var(--sniptale-color-text-muted)]"> / </span>}
          {part
            .split(/(\s*\+\s*|[⌘⇧⌥]| (?=[←↑↓→]))/)
            .filter(Boolean)
            .map((key, position) =>
              (key.trim() === '+' && part !== '+') || key === ' ' ? (
                <span key={position} className="sr-only">
                  {key}
                </span>
              ) : (
                <kbd className="sniptale-shortcut-key" key={position}>
                  {key}
                </kbd>
              )
            )}
        </span>
      ))}
    </span>
  );
}

export function KeyboardCommandList({ commands }: { commands: readonly KeyboardCommand[] }) {
  return (
    <dl className="space-y-1.5">
      {commands.map(([label, keys]) => (
        <div
          key={label}
          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[13px] leading-5"
        >
          <dt className="min-w-[min(100%,9rem)] flex-1 text-[var(--sniptale-color-text-secondary)]">
            {label}
          </dt>
          <dd className="max-w-full">
            <KeyboardShortcutKeys keys={keys} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function KeyboardCommandSection({
  title,
  commands,
  className,
}: {
  title: string;
  commands: readonly KeyboardCommand[];
  className?: string;
}) {
  return (
    <section className={className ? `${className} space-y-2` : 'space-y-2'}>
      <h3 className="text-[13px] leading-[18px] font-semibold">{title}</h3>
      <KeyboardCommandList commands={commands} />
    </section>
  );
}

export function KeyboardCommandNote({ title, body }: { title: string; body: string }) {
  return (
    <section
      className="space-y-1.5 rounded-[var(--sniptale-control-radius)]
        bg-[var(--sniptale-color-surface-muted)] px-3 py-2.5"
    >
      <h3 className="text-[13px] leading-[18px] font-semibold">{title}</h3>
      <p className="text-[12px] leading-[18px] font-normal text-[var(--sniptale-color-text-secondary)]">
        {body}
      </p>
    </section>
  );
}

const FOCUSABLE_DIALOG_CONTROLS =
  'button:not(:disabled), [href], input:not(:disabled), textarea:not(:disabled), [tabindex="0"]';

/** Shared portaled keyboard shortcuts reference modal with focus trap and clipboard copy. */
export function KeyboardShortcutsDialog({
  title,
  width,
  gridClassName,
  copyText,
  closeLabel,
  copyLabel,
  copiedLabel,
  copyFailedLabel,
  showCopyFallback = false,
  preferences,
  onClose,
  children,
}: {
  title: string;
  width: string;
  gridClassName: string;
  copyText: string;
  closeLabel: string;
  copyLabel: string;
  copiedLabel: string;
  copyFailedLabel: string;
  showCopyFallback?: boolean;
  preferences?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const [status, setStatus] = useState<'idle' | 'pending' | 'copied' | 'failed'>('idle');
  const fallback = useRef<HTMLTextAreaElement>(null);
  const titleId = useId();
  const closePress = useCommandPress({ onClick: onClose });
  const [anchorEl, setAnchorEl] = useState<HTMLSpanElement | null>(null);
  const theme = useResolvedPortalTheme(anchorEl);
  const portalTarget = resolveThemeSafePortalTarget(anchorEl);
  const portalStyle = mergeThemeScopedStyle(theme);
  const contentRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  async function copy() {
    if (status === 'pending') return;
    setStatus('pending');
    try {
      await writeBrowserClipboardText(copyText);
      setStatus('copied');
    } catch {
      setStatus('failed');
    }
  }

  useEffect(() => {
    if (showCopyFallback && status === 'failed') {
      fallback.current?.focus();
      fallback.current?.select();
    }
  }, [showCopyFallback, status]);

  useEffect(() => {
    const dialog = contentRef.current?.closest('[role="dialog"]');
    dialog?.setAttribute('aria-modal', 'true');
    closeRef.current?.focus({ preventScroll: true });
  }, [portalTarget]);

  return (
    <>
      <span ref={setAnchorEl} hidden aria-hidden="true" />
      {createPortal(
        <div data-theme={theme ?? undefined} {...(portalStyle ? { style: portalStyle } : {})}>
          <ProductModal
            dialogClassName="sniptale-compact-workspace flex min-h-0 flex-col overflow-hidden"
            onClose={onClose}
            labelledBy={titleId}
            width={width}
            maxHeight="calc(100dvh - 32px)"
            scrollable
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.stopPropagation();
                if (!event.repeat) onClose();
              } else if (event.key === 'Tab') {
                const dialog = contentRef.current?.closest('[role="dialog"]');
                const controls = Array.from(
                  dialog?.querySelectorAll<HTMLElement>(FOCUSABLE_DIALOG_CONTROLS) ?? []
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
                  <span id={titleId}>{title}</span>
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
                className={`grid gap-5 pb-1 text-[var(--sniptale-color-text-primary)] ${gridClassName}`}
              >
                {children}
              </div>
              {preferences && <div className="mt-4">{preferences}</div>}
            </ProductModalBody>
            {showCopyFallback && status === 'failed' && (
              <textarea
                ref={fallback}
                aria-label={title}
                readOnly
                rows={3}
                value={copyText}
                className="mx-4 max-h-[20dvh] shrink-0 resize-none select-text rounded-md
                  bg-[var(--sniptale-color-surface-hover)] p-2 text-xs"
              />
            )}
            <footer className="flex shrink-0 items-center justify-end gap-3 px-4 py-3">
              <span role="status" className="text-xs text-[var(--sniptale-color-text-secondary)]">
                {status === 'failed' ? copyFailedLabel : status === 'copied' ? copiedLabel : null}
              </span>
              <ProductActionButton
                compact
                tone="secondary"
                onClick={copy}
                aria-disabled={status === 'pending'}
              >
                {status === 'copied' ? (
                  <Check size={15} aria-hidden="true" />
                ) : (
                  <Copy size={15} aria-hidden="true" />
                )}
                {copyLabel}
              </ProductActionButton>
            </footer>
          </ProductModal>
        </div>,
        portalTarget
      )}
    </>
  );
}
