import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import { CommandPressScope, useCommandPress } from '@sniptale/ui/control-language/press';
import {
  FLOATING_INTERACTION_OWNED_BY_ATTRIBUTE,
  FLOATING_INTERACTION_OWNER_ID_ATTRIBUTE,
} from '@sniptale/ui/floating-interactions/ownership';
import {
  bindFloatingInteractionPositionListeners,
  mergeFloatingInteractionLayerStyle,
} from '@sniptale/ui/floating-interactions/placement';
import { useFloatingSurfaceWheelContainment } from '@sniptale/ui/floating-interactions/wheel';
import { ProductDropdownMenu } from '@sniptale/ui/product-menus/dropdown';
import { resolvePortalTheme, resolveThemeSafePortalTarget } from '@sniptale/ui/theme/safe-portal';
import { translate } from '../../../../../platform/i18n';
import { SearchField } from '../../../../../ui/compact-inspector-controls/row-controls';
import './model-selector-portal.css';

export interface ProviderTypeOption<T extends string = string> {
  value: T;
  label: string;
}

interface ProviderTypeSelectorProps<T extends string = string> {
  ariaLabel: string;
  disabled?: boolean;
  onChange: (value: T) => void;
  options: readonly ProviderTypeOption<T>[];
  value: T;
}

const PROVIDER_MENU_MAX_HEIGHT = 280;
const PROVIDER_LIST_MAX_HEIGHT_CLASS =
  'max-h-[220px] min-h-0 flex-1 overflow-y-auto overflow-x-hidden';

function computeMenuStyle(anchor: HTMLDivElement): CSSProperties {
  const ownerWindow = anchor.ownerDocument.defaultView;
  const rect = anchor.getBoundingClientRect();
  const viewportWidth = ownerWindow?.innerWidth ?? 1024;
  const viewportHeight = ownerWindow?.innerHeight ?? 768;
  const gap = 4;
  const above = Math.max(0, rect.top - gap - 8);
  const below = Math.max(0, viewportHeight - rect.bottom - gap - 8);
  const openAbove = below < 180 && above > below;
  const availableHeight = openAbove ? above : below;
  const width = Math.min(Math.max(240, rect.width), Math.max(200, viewportWidth - 16));
  const left = Math.max(8, Math.min(rect.left, viewportWidth - width - 8));

  return {
    position: 'fixed',
    left,
    top: openAbove ? 'auto' : rect.bottom + gap,
    bottom: openAbove ? viewportHeight - rect.top + gap : 'auto',
    width,
    maxHeight: Math.min(PROVIDER_MENU_MAX_HEIGHT, Math.max(120, availableHeight)),
  };
}

function useMenuPosition(
  isOpen: boolean,
  anchorRef: RefObject<HTMLDivElement | null>
): CSSProperties {
  const [style, setStyle] = useState<CSSProperties>({ maxHeight: PROVIDER_MENU_MAX_HEIGHT });

  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    if (!isOpen || !anchor) return;
    const update = () => setStyle(computeMenuStyle(anchor));
    update();
    const unbind = bindFloatingInteractionPositionListeners(anchor, update);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(anchor);
    return () => {
      unbind?.();
      observer?.disconnect();
    };
  }, [isOpen, anchorRef]);

  return style;
}

function useOutsideDismiss(
  isOpen: boolean,
  anchorRef: RefObject<HTMLDivElement | null>,
  menuRef: RefObject<HTMLDivElement | null>,
  onDismiss: () => void
) {
  useEffect(() => {
    if (!isOpen) return;
    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (anchorRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      onDismiss();
    };
    document.addEventListener('mousedown', handleMouseDown);
    return () => document.removeEventListener('mousedown', handleMouseDown);
  }, [isOpen, anchorRef, menuRef, onDismiss]);
}

function ProviderSearchField(props: {
  activeOptionId: string | undefined;
  listboxId: string;
  onKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
  searchInputRef: RefObject<HTMLInputElement | null>;
  searchQuery: string;
  setSearchQuery: (value: string) => void;
}) {
  const placeholder = translate('settings.aiProviders.providerSearchPlaceholder');
  return (
    <div className="shrink-0 px-1 pb-2" onClick={(event) => event.stopPropagation()}>
      <SearchField
        label={placeholder}
        clearLabel={translate('settings.aiProviders.providerSearchClear')}
        placeholder={placeholder}
        className="w-full"
        value={props.searchQuery}
        onChange={props.setSearchQuery}
        inputRef={props.searchInputRef}
        onKeyDown={props.onKeyDown}
        inputProps={{
          role: 'combobox',
          'aria-autocomplete': 'list',
          'aria-expanded': true,
          'aria-controls': props.listboxId,
          'aria-activedescendant': props.activeOptionId,
          onClick: (event) => event.stopPropagation(),
        }}
      />
    </div>
  );
}

function ProviderOptionList<T extends string>(props: {
  activeIndex: number;
  ariaLabel: string;
  listboxId: string;
  onHighlight: (index: number) => void;
  onSelect: (value: T) => void;
  optionIdPrefix: string;
  options: readonly ProviderTypeOption<T>[];
  selectedValue: T;
}) {
  const listRef = useFloatingSurfaceWheelContainment<HTMLDivElement>();
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    const activeNode = optionRefs.current[props.activeIndex];
    activeNode?.scrollIntoView?.({ block: 'nearest' });
  }, [props.activeIndex, props.options]);

  return (
    <div
      ref={listRef}
      id={props.listboxId}
      role="listbox"
      aria-label={props.ariaLabel}
      data-ui="settings.ai-provider.type-list"
      className={PROVIDER_LIST_MAX_HEIGHT_CLASS}
    >
      {props.options.length === 0 ? (
        <div className="px-3 py-2 text-xs text-[var(--sniptale-color-text-muted)]">
          {translate('settings.aiProviders.providerSearchEmpty')}
        </div>
      ) : (
        props.options.map((option, index) => {
          const isActive = index === props.activeIndex;
          const isSelected = option.value === props.selectedValue;
          return (
            <button
              key={option.value}
              ref={(node) => {
                optionRefs.current[index] = node;
              }}
              id={`${props.optionIdPrefix}-${index}`}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={isSelected}
              data-highlighted={isActive ? 'true' : undefined}
              className={[
                'sniptale-dropdown-item',
                isSelected ? 'sniptale-popover-item-selected' : '',
                '!rounded-[3px] !px-2.5 !py-1.5 !text-[13px] !leading-[18px]',
                isActive ? '!bg-[var(--sniptale-color-surface-hover)]' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => props.onHighlight(index)}
              onClick={() => props.onSelect(option.value)}
            >
              {option.label}
            </button>
          );
        })
      )}
    </div>
  );
}

/** Searchable provider type selector with bounded list height and combobox keyboard support. */
export function ProviderTypeSelector<T extends string = string>(
  props: ProviderTypeSelectorProps<T>
) {
  const { ariaLabel, disabled = false, onChange, options, value } = props;
  const compact = useContext(CommandPressScope);
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const ownerId = useId();
  const listboxId = useId();
  const optionIdPrefix = useId();
  const anchorRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const selectedOption = useMemo(
    () => options.find((option) => option.value === value),
    [options, value]
  );

  const filteredOptions = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return options;
    return options.filter(
      (option) =>
        option.label.toLowerCase().includes(query) || option.value.toLowerCase().includes(query)
    );
  }, [options, searchQuery]);

  const closeMenu = useCallback((restoreFocus: boolean) => {
    setIsOpen(false);
    setSearchQuery('');
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  const openMenu = useCallback(
    (initialDirection: 'selected' | 'end' = 'selected') => {
      if (disabled) return;
      const selectedIndex = options.findIndex((option) => option.value === value);
      const nextIndex =
        initialDirection === 'end'
          ? Math.max(0, options.length - 1)
          : selectedIndex >= 0
            ? selectedIndex
            : 0;
      setSearchQuery('');
      setActiveIndex(nextIndex);
      setIsOpen(true);
    },
    [disabled, options, value]
  );

  const selectOption = useCallback(
    (nextValue: T) => {
      onChange(nextValue);
      closeMenu(true);
    },
    [onChange, closeMenu]
  );

  useEffect(() => {
    if (isOpen) {
      searchInputRef.current?.focus();
    }
  }, [isOpen]);

  useOutsideDismiss(isOpen, anchorRef, menuRef, () => closeMenu(false));
  const menuStyle = useMenuPosition(isOpen, anchorRef);

  const handleSearchChange = (nextQuery: string) => {
    setSearchQuery(nextQuery);
    setActiveIndex(0);
  };

  const handleTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!isOpen) openMenu('selected');
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!isOpen) openMenu('end');
      return;
    }
    if ((event.key === 'Enter' || event.key === ' ') && !isOpen) {
      event.preventDefault();
      openMenu('selected');
      return;
    }
    if (event.key === 'Escape' && isOpen) {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
    }
  };

  const handleSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (filteredOptions.length === 0) return;
      setActiveIndex((current) => Math.min(filteredOptions.length - 1, current + 1));
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (filteredOptions.length === 0) return;
      setActiveIndex((current) => Math.max(0, current - 1));
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      const target = filteredOptions[activeIndex];
      if (target) {
        selectOption(target.value);
      }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
      return;
    }
    if (event.key === 'Tab') {
      closeMenu(true);
    }
  };

  const toggleMenu = () => {
    if (isOpen) {
      closeMenu(true);
    } else {
      openMenu('selected');
    }
  };

  const press = useCommandPress({
    enabled: compact,
    disabled,
    onClick: toggleMenu,
  });

  const activeOptionId =
    filteredOptions.length > 0 && activeIndex >= 0 && activeIndex < filteredOptions.length
      ? `${optionIdPrefix}-${activeIndex}`
      : undefined;

  const portalProps = {
    [FLOATING_INTERACTION_OWNED_BY_ATTRIBUTE]: ownerId,
    'data-floating-ui-root': 'true',
    'data-theme': resolvePortalTheme(anchorRef.current) ?? undefined,
  };

  return (
    <div
      ref={anchorRef}
      className="relative w-full"
      {...{ [FLOATING_INTERACTION_OWNER_ID_ATTRIBUTE]: ownerId }}
    >
      <button
        ref={triggerRef}
        type="button"
        {...press.props}
        data-command-press={compact ? '' : undefined}
        data-pressing={press.pressed ? 'true' : undefined}
        data-ui="settings.ai-provider.type-trigger"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listboxId : undefined}
        disabled={disabled}
        onKeyDown={handleTriggerKeyDown}
        className={[
          'sniptale-select sniptale-select-sm !font-normal',
          isOpen ? 'sniptale-select-open' : '',
          disabled ? 'sniptale-select-disabled' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <span className="min-w-0 flex-1 truncate text-left">{selectedOption?.label ?? value}</span>
        <ChevronDown
          aria-hidden="true"
          className={[
            'sniptale-select-chevron sniptale-select-chevron-edge shrink-0',
            isOpen ? 'sniptale-select-chevron-open' : '',
          ]
            .filter(Boolean)
            .join(' ')}
        />
      </button>

      {isOpen
        ? createPortal(
            <div ref={menuRef} {...portalProps}>
              <ProductDropdownMenu
                style={mergeFloatingInteractionLayerStyle(menuStyle)}
                className={[
                  compact ? 'sniptale-compact-workspace' : '',
                  '!flex !flex-col !min-w-0 !rounded-[4px] !p-[5px]',
                  '!bg-[rgb(from_var(--sniptale-color-surface-panel)_r_g_b_/_1)]',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <ProviderSearchField
                  activeOptionId={activeOptionId}
                  listboxId={listboxId}
                  onKeyDown={handleSearchKeyDown}
                  searchInputRef={searchInputRef}
                  searchQuery={searchQuery}
                  setSearchQuery={handleSearchChange}
                />
                <ProviderOptionList
                  activeIndex={activeIndex}
                  ariaLabel={ariaLabel}
                  listboxId={listboxId}
                  onHighlight={setActiveIndex}
                  onSelect={selectOption}
                  optionIdPrefix={optionIdPrefix}
                  options={filteredOptions}
                  selectedValue={value}
                />
              </ProductDropdownMenu>
            </div>,
            resolveThemeSafePortalTarget(anchorRef.current)
          )
        : null}
    </div>
  );
}
