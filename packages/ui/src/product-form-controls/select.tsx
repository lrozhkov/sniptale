import { ChevronDown, Search } from 'lucide-react';
import { createPortal } from 'react-dom';
import { forwardRef, useContext } from 'react';
import { CommandPressScope } from '../control-language/press';
import type { CSSProperties, Ref, ReactNode } from 'react';
import { useFloatingSurfaceWheelContainment } from '../floating-interactions/wheel';
import {
  isFloatingCompositionKey,
  setFloatingInputComposing,
} from '../floating-interactions/dismissal';
import { mergeFloatingInteractionLayerStyle } from '../floating-interactions/placement';
import { mergeThemeScopedStyle, resolveThemeSafePortalTarget } from '../theme/safe-portal';
import type { AppTheme } from '../theme/types';
import {
  createProductSelectTriggerKeyDown,
  createProductSelectTriggerRef,
  getProductSelectMenuClassName,
  getProductSelectOptionClassName,
  getProductSelectShellClassName,
  getProductSelectTriggerClassName,
  joinClassNames,
} from './helpers';
import { useProductSelectController } from './controller';
import { ProductSelectMenuOption } from './select-menu-option';
import type {
  ProductSelectMenuProps,
  ProductSelectOption,
  ProductSelectProps,
  ProductSelectTriggerDomProps,
  ProductSelectTriggerProps,
} from './types';

export type { ProductSelectOption, ProductSelectProps } from './types';

interface ProductSelectMenuLayerProps {
  controlSize: 'sm' | 'md';
  menuClassName: string;
  searchable: boolean;
  searchAction: ProductSelectProps['searchAction'];
  searchAriaLabel: string | undefined;
  searchEmptyLabel: string | undefined;
  renderSearchClear: ProductSelectProps['renderSearchClear'];
  searchPlaceholder: string | undefined;
  selectState: ReturnType<typeof useProductSelectController<ProductSelectOption<string>>>;
  value: string;
}

interface ProductSelectShellProps {
  ariaLabel: string | undefined;
  className: string;
  containerClassName: string;
  controlSize: 'sm' | 'md';
  dataUi: string | undefined;
  disabled: boolean;
  menuClassName: string;
  placeholder: string | undefined;
  searchable: boolean;
  searchAction: ProductSelectProps['searchAction'];
  searchAriaLabel: string | undefined;
  searchEmptyLabel: string | undefined;
  renderSearchClear: ProductSelectProps['renderSearchClear'];
  searchPlaceholder: string | undefined;
  selectState: ReturnType<typeof useProductSelectController<ProductSelectOption<string>>>;
  triggerProps: ProductSelectTriggerDomProps<string>;
  triggerRef: Ref<HTMLButtonElement>;
  value: string;
}

function ProductSelectValue<T extends string = string>(props: {
  placeholder: string | undefined;
  selectedOption: ProductSelectOption<T> | undefined;
}) {
  if (!props.selectedOption) {
    return <span className="sniptale-select-placeholder">{props.placeholder ?? ''}</span>;
  }

  return (
    <span className="sniptale-select-value">
      {props.selectedOption.icon ? (
        <span className="sniptale-select-value-icon">{props.selectedOption.icon}</span>
      ) : null}
      <span className="sniptale-select-value-copy">
        <span className="sniptale-select-value-label sniptale-select-value-label-trigger">
          {props.selectedOption.label}
        </span>
        {props.selectedOption.description ? (
          <span className="sniptale-select-option-description">
            {props.selectedOption.description}
          </span>
        ) : null}
      </span>
    </span>
  );
}
function ProductSelectTrigger<T extends string = string>(props: ProductSelectTriggerProps<T>) {
  return (
    <button
      {...props.triggerProps}
      ref={props.triggerRef}
      type="button"
      aria-label={props.ariaLabel}
      aria-controls={props.ariaControls}
      aria-expanded={props.isOpen}
      aria-haspopup="listbox"
      disabled={props.disabled}
      onKeyDown={props.onKeyDown}
      onClick={props.onToggle}
      className={getProductSelectTriggerClassName({
        className: props.className,
        controlSize: props.controlSize,
        disabled: props.disabled,
        isOpen: props.isOpen,
      })}
    >
      <ProductSelectValue placeholder={props.placeholder} selectedOption={props.selectedOption} />
      <ChevronDown
        className={joinClassNames(
          'sniptale-select-chevron',
          'sniptale-select-chevron-edge',
          props.isOpen && 'sniptale-select-chevron-open'
        )}
        aria-hidden="true"
      />
    </button>
  );
}
function renderProductSelectMenuOption<T extends string = string>(
  props: ProductSelectMenuProps<T>,
  option: ProductSelectOption<T>,
  index: number
) {
  const isSelected = option.value === props.value;
  const isActive = props.searchable && props.activeIndex === index;

  return (
    <ProductSelectMenuOption
      key={`option:${option.value}`}
      className={getProductSelectOptionClassName({
        controlSize: props.controlSize,
        isActive,
        isDisabled: Boolean(option.disabled),
        isSelected,
      })}
      isActive={isActive}
      isSelected={isSelected}
      label={option.label}
      onSelect={() => props.onSelect(option)}
      {...(props.searchable
        ? { id: `${props.menuId}-option-${index}`, tabIndex: -1, preserveInputFocus: true }
        : {})}
      {...(option.renderMenuLabel ? { renderMenuLabel: option.renderMenuLabel } : {})}
      {...(typeof option.description === 'undefined' ? {} : { description: option.description })}
      {...(typeof option.disabled === 'undefined' ? {} : { disabled: option.disabled })}
      {...(typeof option.icon === 'undefined' ? {} : { icon: option.icon })}
      {...(() => {
        const onKeyDown = props.onOptionKeyDown(index);
        return typeof onKeyDown === 'undefined' ? {} : { onKeyDown };
      })()}
      {...(() => {
        const onMouseEnter = option.disabled
          ? undefined
          : () => {
              props.onOptionMouseEnter(index);
            };
        return typeof onMouseEnter === 'undefined' ? {} : { onMouseEnter };
      })()}
      optionRef={(node) => {
        props.optionRefs.current[index] = node;
      }}
    />
  );
}

/** Group wrappers preserve the flat option indices used for focus and keyboard navigation. */
function renderProductSelectMenuItems<T extends string>(props: ProductSelectMenuProps<T>) {
  const items: ReactNode[] = [];
  for (let index = 0; index < props.options.length;) {
    const option = props.options[index]!;
    if (!option.group) {
      items.push(renderProductSelectMenuOption(props, option, index++));
      continue;
    }
    const children: ReactNode[] = [];
    const start = index;
    while (index < props.options.length && props.options[index]!.group === option.group) {
      children.push(renderProductSelectMenuOption(props, props.options[index]!, index++));
    }
    items.push(
      <div
        key={`group:${start}`}
        role="group"
        aria-label={option.group}
        className="sniptale-select-option-group"
      >
        {children}
      </div>
    );
  }
  return items;
}

function ProductSelectSearchField<T extends string = string>(props: {
  activeOptionId: string | undefined;
  listboxId: string;
  onSearchChange: ProductSelectMenuProps<T>['onSearchChange'];
  onSearchKeyDown: ProductSelectMenuProps<T>['onSearchKeyDown'];
  searchAriaLabel: string | undefined;
  searchInputRef: ProductSelectMenuProps<T>['searchInputRef'];
  renderSearchClear: ProductSelectProps['renderSearchClear'];
  searchPlaceholder: string | undefined;
  searchQuery: string;
}) {
  const accessibleLabel = props.searchAriaLabel ?? props.searchPlaceholder;

  return (
    <div className="sniptale-select-search">
      <Search className="sniptale-select-search-icon" aria-hidden="true" />
      <input
        ref={props.searchInputRef}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={true}
        aria-controls={props.listboxId}
        {...(props.activeOptionId === undefined
          ? {}
          : { 'aria-activedescendant': props.activeOptionId })}
        {...(accessibleLabel === undefined ? {} : { 'aria-label': accessibleLabel })}
        {...(props.searchPlaceholder === undefined ? {} : { placeholder: props.searchPlaceholder })}
        value={props.searchQuery}
        onChange={(event) => props.onSearchChange(event.currentTarget.value)}
        onKeyDown={props.onSearchKeyDown}
        onCompositionStart={(event) => setFloatingInputComposing(event.currentTarget, true)}
        onCompositionEnd={(event) => setFloatingInputComposing(event.currentTarget, false)}
        onBlur={(event) => setFloatingInputComposing(event.currentTarget, false)}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        className="sniptale-select-search-input"
      />
      {props.searchQuery && props.renderSearchClear?.(props.searchInputRef)}
    </div>
  );
}

function renderSearchableMenuContent<T extends string = string>(props: ProductSelectMenuProps<T>) {
  const listboxId = `${props.menuId}-listbox`;
  const activeOptionId =
    props.activeIndex >= 0 && props.activeIndex < props.options.length
      ? `${props.menuId}-option-${props.activeIndex}`
      : undefined;

  return (
    <>
      <div className="sniptale-select-search-row">
        <ProductSelectSearchField
          activeOptionId={activeOptionId}
          listboxId={listboxId}
          onSearchChange={props.onSearchChange}
          onSearchKeyDown={(event) => {
            if (
              props.searchAction &&
              event.key === 'Tab' &&
              !event.shiftKey &&
              !isFloatingCompositionKey(event.nativeEvent) &&
              event.keyCode !== 229
            ) {
              event.preventDefault();
              event.currentTarget
                .closest('.sniptale-select-search-row')
                ?.querySelector<HTMLButtonElement>('.sniptale-select-search-action')
                ?.focus();
              return;
            }
            props.onSearchKeyDown(event);
          }}
          searchAriaLabel={props.searchAriaLabel}
          searchInputRef={props.searchInputRef}
          renderSearchClear={props.renderSearchClear}
          searchPlaceholder={props.searchPlaceholder}
          searchQuery={props.searchQuery}
        />
        {props.searchAction ? (
          <button
            type="button"
            aria-label={props.searchAction.label}
            title={props.searchAction.label}
            className="sniptale-select-search-action sniptale-focus-ring"
            onClick={(event) => {
              props.searchAction?.onClick(event);
              props.onClose(true);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                props.onClose(true);
              } else if (event.key === 'Tab' && event.shiftKey) {
                event.preventDefault();
                props.searchInputRef.current?.focus({ preventScroll: true });
              } else if (event.key === 'Tab') {
                props.onClose('sequential');
              }
            }}
          >
            {props.searchAction.icon}
          </button>
        ) : null}
      </div>
      <div
        id={listboxId}
        role="listbox"
        aria-label={props.searchAriaLabel}
        className="sniptale-select-options"
      >
        {props.options.length > 0 ? (
          renderProductSelectMenuItems(props)
        ) : props.searchEmptyLabel ? (
          <div className="sniptale-select-empty" role="status">
            {props.searchEmptyLabel}
          </div>
        ) : null}
      </div>
    </>
  );
}

function ProductSelectMenu<T extends string = string>(props: ProductSelectMenuProps<T>) {
  const compact = useContext(CommandPressScope);
  const menuRef = useFloatingSurfaceWheelContainment(props.menuRef);
  return (
    <div
      id={props.menuId}
      ref={menuRef}
      {...(props.searchable ? {} : { role: 'listbox' })}
      data-floating-ui-root="true"
      data-theme={props.portalTheme ?? undefined}
      style={resolveProductSelectPortalStyle(props.portalStyle, props.portalTheme)}
      className={joinClassNames(
        getProductSelectMenuClassName({
          controlSize: props.controlSize,
          menuClassName: props.menuClassName,
          searchable: props.searchable,
        }),
        compact && 'sniptale-compact-workspace'
      )}
    >
      {props.searchable ? renderSearchableMenuContent(props) : renderProductSelectMenuItems(props)}
    </div>
  );
}

function resolveProductSelectPortalStyle(
  portalStyle: CSSProperties = {},
  portalTheme: AppTheme | null = null
) {
  const positioned = portalStyle.top !== undefined && portalStyle.left !== undefined;
  const floatingStyle = mergeFloatingInteractionLayerStyle({
    ...portalStyle,
    zIndex: undefined,
    ...(positioned ? {} : { pointerEvents: 'none', visibility: 'hidden' }),
  });
  return mergeThemeScopedStyle(portalTheme, floatingStyle);
}

function ProductSelectMenuLayer(props: ProductSelectMenuLayerProps) {
  if (!props.selectState.state.isOpen) {
    return null;
  }

  const menu = (
    <ProductSelectMenu
      activeIndex={props.selectState.state.activeIndex}
      controlSize={props.controlSize}
      menuClassName={props.menuClassName}
      menuId={props.selectState.state.menuId}
      menuRef={props.selectState.overlay.menuRef}
      onClose={props.selectState.controls.closeMenu}
      onOptionKeyDown={props.selectState.controls.handleOptionKeyDown}
      onOptionMouseEnter={props.selectState.controls.setActiveIndex}
      onSearchChange={props.selectState.controls.handleSearchChange}
      onSearchKeyDown={props.selectState.controls.handleSearchKeyDown}
      onSelect={props.selectState.controls.handleSelect}
      options={props.selectState.state.visibleOptions}
      optionRefs={props.selectState.overlay.optionRefs}
      portalStyle={props.selectState.overlay.portalStyle}
      portalTheme={props.selectState.overlay.portalTheme}
      searchable={props.searchable}
      searchAction={props.searchAction}
      searchAriaLabel={props.searchAriaLabel}
      searchEmptyLabel={props.searchEmptyLabel}
      searchInputRef={props.selectState.overlay.searchInputRef}
      renderSearchClear={props.renderSearchClear}
      searchPlaceholder={props.searchPlaceholder}
      searchQuery={props.selectState.state.searchQuery}
      value={props.value}
    />
  );

  if (typeof document === 'undefined') {
    return menu;
  }

  return createPortal(
    menu,
    resolveThemeSafePortalTarget(props.selectState.overlay.containerRef.current)
  );
}

function useProductSelectShellProps(
  props: ProductSelectProps<string>,
  ref: Ref<HTMLButtonElement>
): ProductSelectShellProps {
  const {
    'aria-label': ariaLabel,
    className = '',
    containerClassName = '',
    dataUi,
    disabled = false,
    menuClassName = '',
    menuPlacement = 'auto',
    menuWidth,
    menuScrollable = true,
    onChange,
    options,
    placeholder,
    searchable = false,
    searchAction,
    restoreFocusOnSelect,
    searchAriaLabel,
    searchEmptyLabel,
    renderSearchClear,
    searchPlaceholder,
    controlSize = 'md',
    value,
    ...triggerProps
  } = props;
  const selectState = useProductSelectController({
    disabled,
    menuPlacement,
    ...(menuWidth === undefined ? {} : { menuWidth }),
    onChange,
    options,
    ...(restoreFocusOnSelect === undefined ? {} : { restoreFocusOnSelect }),
    searchable,
    value,
  });
  const handleTriggerKeyDown = createProductSelectTriggerKeyDown(
    triggerProps.onKeyDown,
    selectState.controls.handleTriggerKeyDown
  );
  const triggerRef = createProductSelectTriggerRef(ref, selectState.controls.setTriggerRef);

  return {
    ariaLabel,
    className,
    containerClassName,
    controlSize,
    dataUi,
    disabled,
    menuClassName: joinClassNames(
      menuClassName,
      !menuScrollable && 'sniptale-select-menu-overflow-visible'
    ),
    placeholder,
    searchable,
    searchAction,
    searchAriaLabel: searchable
      ? searchAriaLabel?.trim() ||
        searchPlaceholder?.trim() ||
        ariaLabel?.trim() ||
        triggerProps.title?.trim() ||
        placeholder?.trim() ||
        selectState.state.selectedOption?.label.trim() ||
        'Search options'
      : searchAriaLabel,
    searchEmptyLabel,
    renderSearchClear,
    searchPlaceholder,
    selectState: {
      ...selectState,
      controls: {
        ...selectState.controls,
        handleTriggerKeyDown,
      },
    },
    triggerProps,
    triggerRef,
    value,
  };
}

function ProductSelectShell(props: ProductSelectShellProps) {
  return (
    <div
      ref={props.selectState.overlay.containerRef}
      data-ui={props.dataUi ?? 'shared.ui.product-select'}
      className={getProductSelectShellClassName(props.controlSize, props.containerClassName)}
    >
      <ProductSelectTrigger
        ariaLabel={props.ariaLabel}
        ariaControls={
          props.searchable
            ? `${props.selectState.state.menuId}-listbox`
            : props.selectState.state.menuId
        }
        className={props.className}
        controlSize={props.controlSize}
        disabled={props.disabled}
        isOpen={props.selectState.state.isOpen}
        onKeyDown={props.selectState.controls.handleTriggerKeyDown}
        onToggle={props.selectState.controls.handleToggle}
        selectedOption={props.selectState.state.selectedOption}
        placeholder={props.placeholder}
        triggerProps={props.triggerProps}
        triggerRef={props.triggerRef}
      />
      <ProductSelectMenuLayer
        controlSize={props.controlSize}
        menuClassName={props.menuClassName}
        searchable={props.searchable}
        searchAction={props.searchAction}
        searchAriaLabel={props.searchAriaLabel}
        searchEmptyLabel={props.searchEmptyLabel}
        renderSearchClear={props.renderSearchClear}
        searchPlaceholder={props.searchPlaceholder}
        selectState={props.selectState}
        value={props.value}
      />
    </div>
  );
}

function ProductSelectInner(props: ProductSelectProps<string>, ref: Ref<HTMLButtonElement>) {
  return <ProductSelectShell {...useProductSelectShellProps(props, ref)} />;
}
const ProductSelectBase = forwardRef<HTMLButtonElement, ProductSelectProps<string>>(
  ProductSelectInner
);

export const ProductSelect = ProductSelectBase as <T extends string = string>(
  props: ProductSelectProps<T> & { ref?: Ref<HTMLButtonElement> }
) => ReactNode;
