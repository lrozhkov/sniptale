import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { CompactSelectMenuOption } from './select-menu';
import { useCompactSelectController } from '@sniptale/ui/compact-inspector-controls/select-controller';
import { useFloatingSurfaceWheelContainment } from '@sniptale/ui/floating-interactions/wheel';
import { mergeFloatingInteractionLayerStyle } from '@sniptale/ui/floating-interactions/placement';
import {
  FLOATING_INTERACTION_OWNED_BY_ATTRIBUTE,
  FLOATING_INTERACTION_OWNER_ID_ATTRIBUTE,
} from '@sniptale/ui/floating-interactions/ownership';
import { CompactSelectTrigger } from './select-trigger';
import './inspector-select.css';
import { cx } from './shared';
import { SearchField } from './row-controls';

type SearchLabels = { label: string; searchLabel: string; emptyLabel: string };
type SearchOption = { value: string; label: string; keywords?: string };
type SearchController = ReturnType<typeof useCompactSelectController<string>>;

function handleSelectSearchKeyDown(
  event: KeyboardEvent<HTMLInputElement>,
  options: SearchOption[],
  actions: SearchController['actions']
) {
  if (event.nativeEvent.isComposing) return;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    actions.focusOption(event.key === 'ArrowDown' ? 0 : options.length - 1);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    actions.closeAndFocusTrigger();
  } else if (event.key === 'Enter') {
    event.preventDefault();
    if (options.length === 1 && options[0]) actions.selectOption(options[0]);
  }
  event.stopPropagation();
}

function SelectSearchPopup({
  labels,
  id,
  value,
  options,
  query,
  setQuery,
  input,
  select,
}: {
  labels: SearchLabels;
  id: string;
  value: string;
  options: SearchOption[];
  query: string;
  setQuery(value: string): void;
  input: RefObject<HTMLInputElement | null>;
  select: SearchController;
}) {
  const menuRef = useFloatingSurfaceWheelContainment(select.refs.menuRef);
  const maxHeight = select.placement.menuStyle.maxHeight;
  const availableHeight = typeof maxHeight === 'number' ? `${maxHeight}px` : (maxHeight ?? '256px');
  return (
    <div
      ref={menuRef}
      data-theme={select.placement.portalTheme ?? undefined}
      data-floating-ui-root="true"
      data-sniptale-activation-bridge="defer"
      {...{ [FLOATING_INTERACTION_OWNED_BY_ATTRIBUTE]: id }}
      style={mergeFloatingInteractionLayerStyle({
        ...select.placement.menuStyle,
        maxHeight: `min(256px, ${availableHeight})`,
      })}
      data-searchable=""
      className={cx(
        'sniptale-select-menu-surface sniptale-inspector-select-menu sniptale-select-wrap',
        'fixed z-[2147483647] flex flex-col gap-1 overflow-hidden'
      )}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          select.actions.closeAndFocusTrigger();
        }
      }}
    >
      <SearchField
        inputRef={input}
        value={query}
        label={labels.searchLabel}
        placeholder={labels.searchLabel}
        onChange={setQuery}
        onKeyDown={(event) => handleSelectSearchKeyDown(event, options, select.actions)}
      />
      <div
        id={id}
        role="listbox"
        aria-label={labels.label}
        className="min-h-0 overflow-y-auto overscroll-contain [scrollbar-width:thin]"
      >
        {options.map((option, index) => (
          <CompactSelectMenuOption
            key={option.value}
            index={index}
            option={option}
            optionRefs={select.refs.optionRefs}
            selected={option.value === value}
            {...(option.keywords ? { title: option.label + ' · ' + option.keywords } : {})}
            onSelect={select.actions.selectOption}
            onOptionKeyDown={(event, index) => {
              if (event.key === 'ArrowUp' && index === 0) {
                event.preventDefault();
                event.stopPropagation();
                input.current?.focus();
              } else select.keyboard.handleOptionKeyDown(event, index);
            }}
          />
        ))}
        {!options.length ? (
          <p className="p-2 text-xs text-[var(--sniptale-color-text-secondary)]">
            {labels.emptyLabel}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** Filter loaded choices without changing the selection until the user accepts. */
export function SearchableSelect({
  value,
  options,
  onChange,
  labels,
  dataUi,
  fallbackLabel,
}: {
  labels: SearchLabels;
  dataUi?: string;
  fallbackLabel?: string;
  value: string;
  options: SearchOption[];
  onChange(value: string): void;
}) {
  const id = useId();
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const needle = query.trim().toLocaleLowerCase();
  const filtered = options.filter(
    (option) =>
      !needle || `${option.label} ${option.keywords ?? ''}`.toLocaleLowerCase().includes(needle)
  );
  const select = useCompactSelectController({ value, options: filtered, onChange, ref: null });
  useLayoutEffect(() => {
    if (select.state.open) input.current?.focus();
    else setQuery('');
  }, [select.state.open, select.placement.portalTarget]);
  return (
    <div
      ref={select.refs.containerRef}
      className="min-w-0 flex-1"
      data-ui={dataUi}
      {...{ [FLOATING_INTERACTION_OWNER_ID_ATTRIBUTE]: id }}
    >
      <CompactSelectTrigger
        className="sniptale-inspector-select"
        aria-label={labels.label}
        menuId={id}
        open={select.state.open}
        selectedOption={
          options.find((option) => option.value === value) ?? {
            value,
            label: fallbackLabel ?? value,
          }
        }
        triggerRef={select.refs.setTriggerRefs}
        onClick={() =>
          select.state.open
            ? select.actions.closeAndFocusTrigger()
            : select.actions.openMenu(undefined, false)
        }
        onKeyDown={(event) => {
          if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
            event.preventDefault();
            event.stopPropagation();
            select.actions.openMenu(undefined, false);
          } else select.keyboard.handleTriggerKeyDown(event);
        }}
      />
      {select.state.open && select.placement.portalTarget
        ? createPortal(
            <SelectSearchPopup
              labels={labels}
              id={id}
              value={value}
              options={filtered}
              query={query}
              setQuery={setQuery}
              input={input}
              select={select}
            />,
            select.placement.portalTarget
          )
        : null}
    </div>
  );
}
