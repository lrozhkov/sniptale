import { SkipBack, Trash2 } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { ContentPopoverAdapter } from '@sniptale/ui/content-popover-adapter';
import { translate } from '../../platform/i18n';

/** Private anchored choices stay in the native editor dialog's top layer. */
export function ReviewHistoryResetChoices(props: {
  anchor: HTMLElement;
  target: HTMLElement;
  canStart: boolean;
  focusOriginal: boolean;
  pending: boolean;
  onClose(): void;
  onStart(): void;
  onOriginal(): void;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  useLayoutEffect(() => {
    const focus = latest.current.focusOriginal
      ? '[data-history-original]'
      : 'button:not(:disabled)';
    surface.current?.querySelector<HTMLButtonElement>(focus)?.focus();
    const outside = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !surface.current?.contains(event.target) &&
        !props.anchor.contains(event.target)
      )
        latest.current.onClose();
    };
    document.addEventListener('pointerdown', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      if (props.anchor.isConnected) props.anchor.focus();
    };
  }, [props.anchor]);
  const bounds = props.anchor.getBoundingClientRect();
  const width = Math.min(320, window.innerWidth - 24);
  const above = bounds.top > window.innerHeight / 2;
  const rowClass =
    'flex w-full items-start gap-2 rounded-[var(--sniptale-radius-sm)] px-2 py-1.5 text-start ' +
    'enabled:hover:bg-[var(--sniptale-color-surface-hover)] ' +
    'focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 ' +
    'focus-visible:outline-[var(--sniptale-color-focus-ring)] disabled:opacity-40';
  return (
    <ContentPopoverAdapter
      isOpen
      anchorEl={props.anchor}
      portalTarget={props.target}
      popoverRef={surface}
      dataUi="gallery.videoReview.historyChoices"
      className="sniptale-compact-workspace sniptale-content-popover--compact sniptale-parameter-menu
        !rounded-[var(--sniptale-radius-sm)] !bg-[var(--sniptale-color-surface-panel)]"
      style={{
        position: 'fixed',
        width,
        left: Math.max(
          12,
          Math.min(bounds.left + bounds.width / 2 - width / 2, window.innerWidth - width - 12)
        ),
        top: above ? bounds.top - 6 : bounds.bottom + 6,
        transform: above ? 'translateY(-100%)' : undefined,
        zIndex: 2147483647,
      }}
    >
      <div
        role="dialog"
        aria-label={translate('gallery.videoReview.historyReset')}
        className="max-h-[calc(100vh-24px)] overflow-y-auto p-0"
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Escape') {
            event.preventDefault();
            props.onClose();
          }
          if (event.key !== 'Tab') return;
          const buttons = [
            ...surface.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
          ];
          const next = event.shiftKey ? buttons.at(-1) : buttons[0];
          if (document.activeElement === (event.shiftKey ? buttons[0] : buttons.at(-1))) {
            event.preventDefault();
            next?.focus();
          }
        }}
      >
        <div className="px-2 py-1.5 text-xs leading-4 font-medium text-[var(--sniptale-color-text-secondary)]">
          {translate('gallery.videoReview.historyReset')}
        </div>
        <button
          type="button"
          className={rowClass}
          data-history-start
          disabled={!props.canStart || props.pending}
          onClick={props.onStart}
        >
          <SkipBack
            size={16}
            aria-hidden="true"
            className="mt-0.5 shrink-0 text-[var(--sniptale-color-accent)]"
          />
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] leading-[18px] font-medium text-[var(--sniptale-color-text-primary)]">
              {translate('gallery.videoReview.historyStart')}
            </span>
            <span className="mt-0.5 block text-xs leading-4 font-normal text-[var(--sniptale-color-text-secondary)]">
              {translate('gallery.videoReview.historyStartDescription')}
            </span>
          </span>
        </button>
        <div className="mx-2 my-1 border-t border-[var(--sniptale-color-border-soft)]" />
        <button
          type="button"
          className={`${rowClass} enabled:hover:!bg-[color-mix(in_srgb,var(--sniptale-color-danger)_9%,transparent)]`}
          data-history-original
          disabled={props.pending}
          onClick={props.onOriginal}
        >
          <Trash2
            size={16}
            aria-hidden="true"
            className="mt-0.5 shrink-0 text-[var(--sniptale-color-danger)]"
          />
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] leading-[18px] font-medium text-[var(--sniptale-color-danger)]">
              {translate('gallery.videoReview.resetOriginal')}
            </span>
            <span className="mt-0.5 block text-xs leading-4 font-normal text-[var(--sniptale-color-text-secondary)]">
              {translate('gallery.videoReview.historyOriginalDescription')}
            </span>
          </span>
        </button>
      </div>
    </ContentPopoverAdapter>
  );
}
