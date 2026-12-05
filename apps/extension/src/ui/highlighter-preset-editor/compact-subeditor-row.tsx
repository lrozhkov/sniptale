import { useState, type ReactNode, type Ref } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { ProductGlassSwitch } from '@sniptale/ui/product-glass-controls';
import { TextWithOverflowHint } from '../compact-inspector-controls/overflow-hint';

interface CompactSubeditorRowProps {
  /** Whether the secondary sheet or inline details panel is currently open. */
  active?: boolean;
  /** Inline sub-editor fields rendered when `mode === 'inline-details'` and expanded. */
  children?: ReactNode;
  className?: string;
  configureDisabled?: boolean;
  configureLabel: string;
  dataUi?: string;
  defaultOpen?: boolean;
  /** Optional quick enable/disable state for features like Callout Title or Badge. */
  enabled?: boolean;
  label: string;
  /** `'sheet'` opens an in-place inner sheet in popovers; `'inline-details'` expands inline. */
  mode?: 'sheet' | 'inline-details';
  onEnabledChange?: (enabled: boolean) => void;
  onOpenChange?: (open: boolean) => void;
  separated?: boolean;
  summary?: string;
  triggerRef?: Ref<HTMLButtonElement>;
}

/**
 * Tier-3 sub-editor trigger row shared between compact popovers (AnchoredSecondarySheet)
 * and 720px Settings preset drawers (inline details).
 */
export function CompactSubeditorRow(props: CompactSubeditorRowProps) {
  const mode = props.mode ?? 'sheet';
  const [uncontrolledOpen, setUncontrolledOpen] = useState(props.defaultOpen ?? false);
  const isControlled = props.active !== undefined;
  const isOpen = props.active ?? uncontrolledOpen;
  const disabled = props.configureDisabled === true;

  const handleToggleOpen = () => {
    if (disabled) return;
    const next = !isOpen;
    if (!isControlled) setUncontrolledOpen(next);
    props.onOpenChange?.(next);
  };

  return (
    <div
      className={[
        'sniptale-compact-subeditor-row min-w-0',
        props.separated
          ? 'mt-1.5 border-t border-solid border-[var(--sniptale-color-border-soft)] pt-1.5'
          : '',
        props.className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-active={isOpen ? 'true' : 'false'}
      data-mode={mode}
      data-ui={props.dataUi ?? 'shared.highlighter-preset-editor.compact-subeditor-row'}
    >
      <div
        className={[
          'flex min-h-[34px] min-w-0 items-center justify-between gap-2 rounded-[4px] px-2 py-1',
          'transition-colors hover:bg-[var(--sniptale-color-surface-hover)]',
        ].join(' ')}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <TextWithOverflowHint
            className={[
              'min-w-0 shrink-0 truncate text-[13px] leading-[18px] font-medium',
              'text-[var(--sniptale-color-text-primary)]',
            ].join(' ')}
            text={props.label}
          />
          {props.summary ? (
            <span
              className="min-w-0 flex-1 text-right"
              data-ui="shared.highlighter-preset-editor.compact-subeditor-summary"
            >
              <TextWithOverflowHint
                className={[
                  'block truncate text-[12px] leading-4',
                  'text-[var(--sniptale-color-text-secondary)]',
                ].join(' ')}
                text={props.summary}
              />
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {props.enabled !== undefined && props.onEnabledChange ? (
            <ProductGlassSwitch
              aria-checked={props.enabled}
              aria-label={props.label}
              on={props.enabled}
              onClick={() => props.onEnabledChange?.(!props.enabled)}
              role="switch"
            />
          ) : null}
          <button
            ref={props.triggerRef}
            aria-expanded={isOpen}
            aria-haspopup={mode === 'sheet' ? 'dialog' : undefined}
            aria-label={props.configureLabel}
            className={[
              'inline-flex h-[26px] min-h-[26px] items-center gap-1 rounded-[4px] border border-solid px-1.5',
              'text-[12px] leading-4 font-medium transition-colors',
              isOpen
                ? [
                    'border-[var(--sniptale-color-border-strong)]',
                    'bg-[var(--sniptale-color-surface-panel)]',
                    'text-[var(--sniptale-color-text-primary)]',
                  ].join(' ')
                : [
                    'border-[var(--sniptale-color-border-soft)] bg-transparent',
                    'text-[var(--sniptale-color-text-secondary)]',
                    'hover:border-[var(--sniptale-color-border-strong)]',
                    'hover:text-[var(--sniptale-color-text-primary)]',
                  ].join(' '),
              disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer',
            ].join(' ')}
            data-ui="shared.highlighter-preset-editor.compact-subeditor-trigger"
            disabled={disabled}
            onClick={handleToggleOpen}
            title={props.configureLabel}
            type="button"
          >
            {mode === 'sheet' ? (
              <ChevronRight aria-hidden="true" size={14} />
            ) : (
              <ChevronDown
                aria-hidden="true"
                className={isOpen ? 'rotate-180 transition-transform' : 'transition-transform'}
                size={14}
              />
            )}
          </button>
        </div>
      </div>
      {mode === 'inline-details' && isOpen && props.children ? (
        <div
          className="mt-1.5 flex flex-col gap-1.5 pl-1"
          data-ui="shared.highlighter-preset-editor.compact-subeditor-details"
        >
          {props.children}
        </div>
      ) : null}
    </div>
  );
}
