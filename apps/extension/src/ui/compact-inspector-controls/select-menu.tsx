import { Check } from 'lucide-react';
import { useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import type {
  CSSProperties,
  KeyboardEvent,
  MouseEvent,
  MutableRefObject,
  PointerEvent,
  ReactNode,
} from 'react';
import type { AppTheme } from '@sniptale/ui/theme/types';
import { mergeFloatingInteractionLayerStyle } from '@sniptale/ui/floating-interactions/placement';
import { FLOATING_INTERACTION_OWNED_BY_ATTRIBUTE } from '@sniptale/ui/floating-interactions/ownership';
import { useFloatingSurfaceWheelContainment } from '@sniptale/ui/floating-interactions/wheel';
import { cx } from './shared';
import { useInspectorLayout } from './layout';
import { TextWithOverflowHint, useOverflowHintScope } from './overflow-hint';
import type { CompactSelectOption } from '@sniptale/ui/compact-inspector-controls/select-types';

interface CompactSelectMenuProps<T extends string> {
  menuClassName?: string | undefined;
  menuId: string;
  onOptionKeyDown: (event: KeyboardEvent<HTMLButtonElement>, index: number) => void;
  onSelect: (option: CompactSelectOption<T>) => void;
  ownerId: string;
  optionRefs: MutableRefObject<Array<HTMLButtonElement | null>>;
  options: readonly CompactSelectOption<T>[];
  portalTarget: DocumentFragment | HTMLElement | ShadowRoot;
  menuRef: MutableRefObject<HTMLDivElement | null>;
  style: CSSProperties;
  theme: AppTheme | null;
  value: T | '';
}

function stopCompactSelectMenuEventPropagation(
  event: PointerEvent<HTMLDivElement> | MouseEvent<HTMLDivElement>
) {
  event.stopPropagation();
  event.nativeEvent.stopImmediatePropagation();
}

export function CompactSelectMenu<T extends string>({
  menuClassName,
  menuId,
  menuRef,
  onOptionKeyDown,
  onSelect,
  optionRefs,
  options,
  ownerId,
  portalTarget,
  style,
  theme,
  value,
}: CompactSelectMenuProps<T>): ReactNode {
  const inspector = useInspectorLayout();
  const containedMenuRef = useFloatingSurfaceWheelContainment(menuRef);
  const selectedIndex = options.findIndex((option) => option.value === value);
  useLayoutEffect(() => {
    const menu = menuRef.current;
    const selected = optionRefs.current[selectedIndex];
    if (!menu || !selected) return;
    // Keep pointer-open selection visible without scrolling its inspector or moving focus.
    const top = selected.offsetTop;
    const bottom = top + selected.offsetHeight;
    if (top < menu.scrollTop || bottom > menu.scrollTop + menu.clientHeight)
      menu.scrollTop = Math.max(0, top - (menu.clientHeight - selected.offsetHeight) / 2);
  }, [menuRef, optionRefs, selectedIndex, style.maxHeight]);
  return createPortal(
    <div
      id={menuId}
      ref={containedMenuRef}
      role="listbox"
      data-theme={theme ?? undefined}
      data-floating-ui-root="true"
      data-sniptale-activation-bridge="defer"
      {...{ [FLOATING_INTERACTION_OWNED_BY_ATTRIBUTE]: ownerId }}
      style={mergeFloatingInteractionLayerStyle(style)}
      onPointerDown={stopCompactSelectMenuEventPropagation}
      onMouseDown={stopCompactSelectMenuEventPropagation}
      onClick={stopCompactSelectMenuEventPropagation}
      className={cx(
        'fixed z-[2147483647] max-h-52 overflow-y-auto overscroll-contain rounded-[9px] border p-1',
        'border-[color:color-mix(in_srgb,var(--sniptale-color-border-soft)_86%,transparent)]',
        'bg-[color:var(--sniptale-color-surface-canvas)]',
        'shadow-[var(--sniptale-shadow-floating-strong)]',
        menuClassName,
        inspector && 'sniptale-parameter-menu'
      )}
    >
      {options.map((option, index) => (
        <CompactSelectMenuOption
          key={option.value}
          index={index}
          onOptionKeyDown={onOptionKeyDown}
          onSelect={onSelect}
          option={option}
          optionRefs={optionRefs}
          selected={option.value === value}
        />
      ))}
    </div>,
    portalTarget
  );
}

function CompactSelectMenuOption<T extends string>({
  index,
  onOptionKeyDown,
  onSelect,
  option,
  optionRefs,
  selected,
}: {
  index: number;
  onOptionKeyDown: (event: KeyboardEvent<HTMLButtonElement>, index: number) => void;
  onSelect: (option: CompactSelectOption<T>) => void;
  option: CompactSelectOption<T>;
  optionRefs: MutableRefObject<Array<HTMLButtonElement | null>>;
  selected: boolean;
}) {
  const useOverflow = useOverflowHintScope();
  return (
    <button
      ref={(node) => {
        optionRefs.current[index] = node;
      }}
      data-selected={selected || undefined}
      title={useOverflow ? undefined : option.label}
      type="button"
      role="option"
      aria-selected={selected}
      disabled={option.disabled}
      onPointerDown={handleOptionPointerDown}
      onClick={(event) => handleOptionClick(event, option, onSelect)}
      onKeyDown={(event) => onOptionKeyDown(event, index)}
      className={getOptionClassName(selected, option.disabled === true)}
    >
      <CompactSelectMenuOptionContent
        option={option}
        selected={selected}
        useOverflow={useOverflow}
      />
    </button>
  );
}

function CompactSelectMenuOptionContent<T extends string>({
  option,
  selected,
  useOverflow,
}: {
  option: CompactSelectOption<T>;
  selected: boolean;
  useOverflow: boolean;
}) {
  return (
    <>
      {option.icon ? (
        <span className="shrink-0 text-[color:var(--sniptale-color-text-muted)]">
          {option.icon}
        </span>
      ) : null}
      <span className="min-w-0 flex-1">
        {useOverflow ? (
          <TextWithOverflowHint
            className="sniptale-interface-label block truncate"
            text={option.label}
          />
        ) : (
          <span className="sniptale-interface-label block truncate">{option.label}</span>
        )}
        {option.description ? (
          useOverflow ? (
            <TextWithOverflowHint
              className="block truncate text-[11px] font-normal text-[color:var(--sniptale-color-text-muted)]"
              text={option.description}
            />
          ) : (
            <span
              className="block truncate text-[11px] font-normal text-[color:var(--sniptale-color-text-muted)]"
              title={option.description}
            >
              {option.description}
            </span>
          )
        ) : null}
      </span>
      <span
        className={cx(
          'flex h-4 w-4 shrink-0 items-center justify-center rounded-full',
          selected ? 'opacity-100' : 'opacity-0'
        )}
        aria-hidden="true"
      >
        <Check size={13} strokeWidth={2.3} />
      </span>
    </>
  );
}

function handleOptionPointerDown(event: PointerEvent<HTMLButtonElement>) {
  event.preventDefault();
  event.stopPropagation();
  event.nativeEvent.stopImmediatePropagation();
}

function handleOptionClick<T extends string>(
  event: MouseEvent<HTMLButtonElement>,
  option: CompactSelectOption<T>,
  onSelect: (option: CompactSelectOption<T>) => void
) {
  event.preventDefault();
  event.stopPropagation();
  event.nativeEvent.stopImmediatePropagation();
  onSelect(option);
}

function getOptionClassName(selected: boolean, disabled: boolean): string {
  return cx(
    'flex min-h-7 w-full items-center gap-2 rounded-[4px] px-2 py-1 text-left',
    'text-[13px] leading-[18px] font-normal text-[color:var(--sniptale-color-text-primary)]',
    'transition cursor-pointer',
    !selected &&
      'enabled:hover:bg-[color:color-mix(in_srgb,var(--sniptale-color-border-subtle)_52%,transparent)]',
    'focus-visible:outline-none',
    !selected &&
      'enabled:focus-visible:bg-[color:color-mix(in_srgb,var(--sniptale-color-border-subtle)_62%,transparent)]',
    selected &&
      [
        'bg-[color:color-mix(in_srgb,var(--sniptale-color-accent-soft)_18%,transparent)]',
        'text-[color:var(--sniptale-color-accent)]',
      ].join(' '),
    disabled && 'cursor-not-allowed opacity-45'
  );
}
