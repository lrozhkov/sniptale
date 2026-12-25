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
import { formatHotkey } from '../../features/keyboard-shortcuts/hotkey-format';
import type { Translate } from '../../platform/i18n';

function getScenarioPrimaryShortcut(key: string, shiftKey = false): string {
  const apple = /Mac|iPod|iPhone|iPad/.test(
    typeof navigator === 'undefined' ? '' : navigator.platform || navigator.userAgent
  );
  return formatHotkey({ key, ctrlKey: !apple, metaKey: apple, altKey: false, shiftKey });
}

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

/** Shows real scenario editor keyboard commands with direct clipboard copy. */
export function GuideShortcutDialog({ t, onClose }: { t: Translate; onClose: () => void }) {
  const editing: Array<[string, string]> = [
    [t('scenario.editor.guideUndo'), getScenarioPrimaryShortcut('Z')],
    [t('scenario.editor.guideRedo'), getScenarioPrimaryShortcut('Z', true)],
    [t('scenario.editor.keyboardEditBlock'), 'Enter / F2'],
    [t('scenario.editor.keyboardFinishText'), 'Enter / Escape'],
    [t('scenario.editor.keyboardExitBlock'), 'Escape'],
  ];
  const layout: Array<[string, string]> = [
    [t('scenario.editor.keyboardMoveBlock'), '← ↑ ↓ →'],
    [t('scenario.editor.keyboardResizeBlock'), '← → / ↑ ↓'],
    [t('scenario.editor.keyboardFrameImage'), '← ↑ ↓ →'],
    [t('scenario.editor.keyboardZoomImage'), `Ctrl+${t('scenario.editor.keyboardWheel')}`],
    [t('scenario.editor.keyboardReorderAction'), 'Alt+↑ / Alt+↓'],
    [t('scenario.editor.keyboardDuplicateAction'), getScenarioPrimaryShortcut('D')],
    [t('scenario.editor.keyboardDeleteAction'), 'Delete / Backspace'],
    [t('scenario.editor.keyboardResizePanel'), '← → / Home / End / Enter'],
  ];
  const navigation: Array<[string, string]> = [
    [t('scenario.editor.keyboardReaderSteps'), '← / →'],
    [t('scenario.editor.keyboardPrint'), getScenarioPrimaryShortcut('P')],
    [t('scenario.editor.keyboardMenuNav'), '↑ ↓ / Home / End'],
    [t('scenario.editor.keyboardClose'), 'Escape'],
  ];
  const [status, setStatus] = useState<'idle' | 'pending' | 'copied' | 'failed'>('idle');
  const text = [
    t('scenario.editor.keyboardTitle'),
    t('scenario.editor.keyboardEditing'),
    editing.map(([label, keys]) => `${label} — ${keys}`).join('\n'),
    t('scenario.editor.keyboardLayout'),
    layout.map(([label, keys]) => `${label} — ${keys}`).join('\n'),
    t('scenario.editor.keyboardNavigation'),
    navigation.map(([label, keys]) => `${label} — ${keys}`).join('\n'),
    t('scenario.editor.keyboardContextBody'),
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

  const titleId = useId();
  const closePress = useCommandPress({ onClick: onClose });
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

  const closeLabel = t('common.actions.close');
  return (
    <>
      <span ref={setAnchorEl} hidden aria-hidden="true" />
      {createPortal(
        <div data-theme={theme ?? undefined} {...(portalStyle ? { style: portalStyle } : {})}>
          <ProductModal
            dialogClassName="sniptale-compact-workspace flex min-h-0 flex-col overflow-hidden"
            onClose={onClose}
            labelledBy={titleId}
            width="min(720px, calc(100vw - 32px))"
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
                  <span id={titleId}>{t('scenario.editor.keyboardTitle')}</span>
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
                  sm:grid-cols-2 sm:gap-7"
              >
                <div className="min-w-0 space-y-4">
                  <section className="space-y-2">
                    <h3 className="text-[13px] leading-[18px] font-semibold">
                      {t('scenario.editor.keyboardEditing')}
                    </h3>
                    <CommandList commands={editing} />
                  </section>
                  <section className="space-y-2">
                    <h3 className="text-[13px] leading-[18px] font-semibold">
                      {t('scenario.editor.keyboardNavigation')}
                    </h3>
                    <CommandList commands={navigation} />
                  </section>
                </div>
                <div className="min-w-0 space-y-4">
                  <section className="space-y-2">
                    <h3 className="text-[13px] leading-[18px] font-semibold">
                      {t('scenario.editor.keyboardLayout')}
                    </h3>
                    <CommandList commands={layout} />
                  </section>
                  <section
                    className="space-y-1.5 rounded-[var(--sniptale-control-radius)]
                      bg-[var(--sniptale-color-surface-muted)] px-3 py-2.5"
                  >
                    <h3 className="text-[13px] leading-[18px] font-semibold">
                      {t('scenario.editor.keyboardContextTitle')}
                    </h3>
                    <p className="text-[12px] leading-[18px] font-normal text-[var(--sniptale-color-text-secondary)]">
                      {t('scenario.editor.keyboardContextBody')}
                    </p>
                  </section>
                </div>
              </div>
            </ProductModalBody>
            <footer className="flex shrink-0 items-center justify-end gap-3 px-4 py-3">
              <span role="status" className="text-xs text-[var(--sniptale-color-text-secondary)]">
                {status === 'failed'
                  ? t('scenario.editor.keyboardCopyFailed')
                  : status === 'copied'
                    ? t('scenario.editor.keyboardCopied')
                    : null}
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
                {t('scenario.editor.keyboardCopy')}
              </ProductActionButton>
            </footer>
          </ProductModal>
        </div>,
        portalTarget
      )}
    </>
  );
}
