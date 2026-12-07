import type { ProductSelectProps } from '@sniptale/ui/product-form-controls';
import { useContext, useLayoutEffect, useRef, useState } from 'react';
import { CommandPressScope, useCommandPress } from '@sniptale/ui/control-language/press';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { ChevronDown, X } from 'lucide-react';
import type {
  CSSProperties,
  Dispatch,
  MouseEvent as ReactMouseEvent,
  KeyboardEvent as ReactKeyboardEvent,
  SetStateAction,
} from 'react';
import type { Ref, RefObject } from 'react';
import { translate } from '../../../platform/i18n';
import { ProductInput } from '@sniptale/ui/product-form-controls';
import {
  isFloatingCompositionKey,
  setFloatingInputComposing,
} from '@sniptale/ui/floating-interactions/dismissal';
import {
  ProductDropdownMenu,
  ProductDropdownSectionLabel,
} from '@sniptale/ui/product-menus/dropdown';
import type { getFilteredAIProviders } from './helpers';
import { useModelSelectorOverflowTitle } from './hooks';
import type { AIModelSelectorFieldState } from './view-state';

function ClippedLabel(props: { className: string; text: string }) {
  const overflow = useModelSelectorOverflowTitle(props.text);
  return (
    <span ref={overflow.ref} title={overflow.title} className={props.className}>
      {props.text}
    </span>
  );
}

export function Trigger(props: {
  canOpen: boolean;
  disabled: boolean;
  fieldState: AIModelSelectorFieldState;
  isOpen: boolean;
  menuId: string;
  onToggle: () => void;
  onOpenKey: () => void;
  triggerLabel: string;
}) {
  const compact = useContext(CommandPressScope);
  const effectiveDisabled = props.disabled || !props.canOpen;
  const press = useCommandPress({
    enabled: compact,
    disabled: effectiveDisabled,
    onClick: props.onToggle,
    onKeyDown: (event) => {
      if (effectiveDisabled || props.isOpen || !['ArrowDown', 'ArrowUp'].includes(event.key))
        return;
      event.preventDefault();
      event.stopPropagation();
      props.onOpenKey();
    },
  });
  const informativeDisabled = !props.canOpen;
  const labelToneClass = informativeDisabled
    ? 'text-[var(--sniptale-color-text-secondary)]'
    : props.fieldState !== 'selected'
      ? 'text-[var(--sniptale-color-text-muted)]'
      : '';
  const content = (
    <ClippedLabel
      text={props.triggerLabel}
      className={['min-w-0 flex-1 truncate text-left', labelToneClass].filter(Boolean).join(' ')}
    />
  );
  return (
    <button
      type="button"
      data-state={props.fieldState}
      data-invalid={props.fieldState === 'unresolved' || undefined}
      {...press.props}
      data-command-press={compact ? '' : undefined}
      data-pressing={press.pressed ? 'true' : undefined}
      className={[
        props.canOpen ? 'sniptale-ai-model-selector-trigger' : 'sniptale-ai-model-selector-missing',
        'sniptale-select sniptale-select-sm !font-normal',
        props.isOpen ? 'sniptale-select-open' : '',
        effectiveDisabled ? 'sniptale-select-disabled' : '',
        informativeDisabled ? '!opacity-100' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      aria-busy={props.fieldState === 'loading' || undefined}
      aria-haspopup="listbox"
      aria-controls={props.isOpen ? `${props.menuId}-list` : undefined}
      aria-expanded={props.canOpen ? props.isOpen : undefined}
      disabled={effectiveDisabled}
    >
      {compact ? (
        <span className="sniptale-command-content min-w-0 w-full">{content}</span>
      ) : (
        content
      )}
      <ChevronDown
        aria-hidden
        className={[
          'sniptale-select-chevron sniptale-select-chevron-edge shrink-0',
          props.isOpen ? 'sniptale-select-chevron-open' : '',
          informativeDisabled ? 'opacity-60' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      />
    </button>
  );
}

export function Dropdown(props: {
  id: string;
  style: CSSProperties;
  filteredProviders: ReturnType<typeof getFilteredAIProviders>;
  onSelect: (modelId: string) => void;
  onClose: () => void;
  isKeyboardSelectionTrusted?: ((event: globalThis.KeyboardEvent) => boolean) | undefined;
  searchAction: ProductSelectProps['searchAction'];
  searchInputRef: RefObject<HTMLInputElement | null>;
  searchQuery: string;
  selectedModelId: string | null;
  setSearchQuery: Dispatch<SetStateAction<string>>;
}) {
  const compact = useContext(CommandPressScope);
  const { isKeyboardSelectionTrusted, onSelect, searchInputRef } = props;
  const { maxHeight } = props.style;
  const [activeId, setActiveId] = useState<string | null>(props.selectedModelId);
  const models = props.filteredProviders.flatMap((group) => group.models);
  const indexes = new Map(models.map((model, index) => [model.id, index]));
  const matchedIndex = activeId ? (indexes.get(activeId) ?? -1) : -1;
  const activeIndex = matchedIndex >= 0 ? matchedIndex : models.length ? 0 : -1;
  const activeModelId = models[activeIndex]?.id;
  const listId = `${props.id}-list`;
  const optionId = (index: number) => `${listId}-${index}`;
  const listRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (activeIndex < 0 || typeof maxHeight !== 'number') return;
    listRef.current
      ?.querySelectorAll('[role="option"]')
      [activeIndex]?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex, activeModelId, maxHeight]);
  const nativeSelection = useRef({ activeModelId, onSelect });
  useLayoutEffect(() => {
    nativeSelection.current = { activeModelId, onSelect };
  }, [activeModelId, onSelect]);
  useLayoutEffect(() => {
    const input = searchInputRef.current;
    const ownerWindow = input?.ownerDocument.defaultView;
    const admit = isKeyboardSelectionTrusted;
    if (!input || !ownerWindow || !admit) return;
    const onNativeEnter = (event: globalThis.KeyboardEvent) => {
      if (
        event.key !== 'Enter' ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        !event.composedPath().includes(input) ||
        !admit(event) ||
        isFloatingCompositionKey(event)
      )
        return;
      // The content editable bridge may deliver a non-composed local replay first.
      // Accept the original trusted user event here, exactly once, as for prompt submission.
      event.preventDefault();
      event.stopImmediatePropagation();
      const current = nativeSelection.current;
      if (current.activeModelId) current.onSelect(current.activeModelId);
    };
    ownerWindow.addEventListener('keydown', onNativeEnter, true);
    return () => ownerWindow.removeEventListener('keydown', onNativeEnter, true);
  }, [isKeyboardSelectionTrusted, searchInputRef]);
  const changeQuery = (query: string) => {
    setActiveId(null);
    props.setSearchQuery(query);
  };
  const handleSearchKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (isFloatingCompositionKey(event.nativeEvent) || event.keyCode === 229) {
      if (event.key === 'Escape') event.stopPropagation();
      return;
    }
    if (event.key === 'Tab') {
      // Focus the source trigger before the browser performs native sequential navigation.
      props.onClose();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      props.onClose();
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === 'Enter') {
      if (props.isKeyboardSelectionTrusted) return;
      event.preventDefault();
      event.stopPropagation();
      if (activeModelId) props.onSelect(activeModelId);
      return;
    }
    const nextIndex =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? models.length - 1
          : event.key === 'ArrowDown'
            ? Math.min(models.length - 1, activeIndex + 1)
            : event.key === 'ArrowUp'
              ? Math.max(0, activeIndex - 1)
              : -1;
    if (!['Home', 'End', 'ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    setActiveId(models[nextIndex]?.id ?? null);
  };
  return (
    <ProductDropdownMenu
      id={props.id}
      style={props.style}
      data-floating-ui-root="true"
      className={[
        compact ? 'sniptale-compact-workspace' : '',
        '!flex !flex-col !min-w-0 !rounded-[4px] !p-[5px]',
        '!bg-[rgb(from_var(--sniptale-color-surface-panel)_r_g_b_/_1)]',
      ].join(' ')}
    >
      <div className="sniptale-select-search-row px-1 pb-2">
        <DropdownSearchField
          searchInputRef={props.searchInputRef}
          searchQuery={props.searchQuery}
          setSearchQuery={changeQuery}
          listId={listId}
          activeOptionId={activeIndex >= 0 ? optionId(activeIndex) : undefined}
          onKeyDown={handleSearchKey}
        />
        {props.searchAction ? (
          <button
            type="button"
            aria-label={props.searchAction.label}
            title={props.searchAction.label}
            className="sniptale-select-search-action sniptale-focus-ring"
            onClick={(event) => {
              props.searchAction?.onClick(event);
              props.onClose();
            }}
          >
            {props.searchAction.icon}
          </button>
        ) : null}
      </div>
      <div
        ref={listRef}
        id={listId}
        role="listbox"
        aria-label={translate('aiModal.modelSearchPlaceholder')}
        className="min-h-0 overflow-y-auto overflow-x-hidden"
      >
        {props.filteredProviders.length === 0 ? (
          <div role="status" className="px-3 py-2 text-xs text-[var(--sniptale-color-text-muted)]">
            {translate('aiModal.modelsNotFound')}
          </div>
        ) : (
          <DropdownProviderSections
            filteredProviders={props.filteredProviders}
            onSelect={props.onSelect}
            selectedModelId={props.selectedModelId}
            activeModelId={activeModelId}
            optionId={(modelId) => optionId(indexes.get(modelId) ?? -1)}
          />
        )}
      </div>
    </ProductDropdownMenu>
  );
}

function DropdownSearchField(props: {
  searchInputRef: RefObject<HTMLInputElement | null>;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  listId: string;
  activeOptionId?: string | undefined;
  onKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
}) {
  return (
    <div className="group/clearable relative min-w-0 flex-1">
      <ProductInput
        ref={props.searchInputRef as Ref<HTMLInputElement>}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded="true"
        aria-controls={props.listId}
        aria-activedescendant={props.activeOptionId}
        onKeyDown={props.onKeyDown}
        onCompositionStart={(event) => setFloatingInputComposing(event.currentTarget, true)}
        onCompositionEnd={(event) => setFloatingInputComposing(event.currentTarget, false)}
        onBlur={(event) => setFloatingInputComposing(event.currentTarget, false)}
        autoComplete="off"
        spellCheck={false}
        className="sniptale-ai-model-search-input !rounded-[4px] !pr-8 !text-[13px] !leading-[18px] !font-normal"
        value={props.searchQuery}
        onChange={(event) => props.setSearchQuery(event.target.value)}
        aria-label={translate('aiModal.modelSearchPlaceholder')}
        placeholder={translate('aiModal.modelSearchPlaceholder')}
        style={{ height: '2rem', width: '100%' }}
        onClick={(event) => event.stopPropagation()}
      />
      {props.searchQuery ? (
        <ContentToolbarButton
          tone="close"
          tabIndex={-1}
          title={translate('shared.ui.clearField').replace(
            '{field}',
            translate('aiModal.modelSearchPlaceholder')
          )}
          className={[
            '!absolute right-2 top-1 !h-6 !w-6 !min-w-6 !p-0 opacity-0 pointer-events-none',
            'group-hover/clearable:opacity-100 group-hover/clearable:pointer-events-auto',
            'group-focus-within/clearable:opacity-100 group-focus-within/clearable:pointer-events-auto',
          ].join(' ')}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => {
            const input = props.searchInputRef.current;
            if (!input || input.matches(':disabled') || input.readOnly) return;
            props.setSearchQuery('');
            input.focus();
          }}
        >
          <X size={14} aria-hidden="true" />
        </ContentToolbarButton>
      ) : null}
    </div>
  );
}

function DropdownProviderSections(props: {
  filteredProviders: ReturnType<typeof getFilteredAIProviders>;
  onSelect: (modelId: string) => void;
  selectedModelId: string | null;
  activeModelId: string | undefined;
  optionId: (modelId: string) => string;
}) {
  const compact = useContext(CommandPressScope);
  return props.filteredProviders.map(({ provider, models }) => (
    <div
      key={provider.id}
      role="group"
      aria-label={provider.name}
      className="flex min-w-0 flex-col gap-0.5"
    >
      <ProductDropdownSectionLabel
        className={
          compact
            ? '!px-2 !py-1 !text-[12px] !leading-4 !font-medium !normal-case !tracking-normal [overflow-wrap:anywhere]'
            : 'px-2 py-1 text-xs [overflow-wrap:anywhere]'
        }
      >
        {provider.name}
      </ProductDropdownSectionLabel>
      {models.map((model) => (
        <ModelOption
          key={model.id}
          id={props.optionId(model.id)}
          modelId={model.id}
          label={model.displayName}
          selected={model.id === props.selectedModelId}
          active={model.id === props.activeModelId}
          onSelect={props.onSelect}
        />
      ))}
    </div>
  ));
}

function ModelOption(props: {
  id: string;
  modelId: string;
  label: string;
  selected: boolean;
  active: boolean;
  onSelect(id: string): void;
}) {
  const compact = useContext(CommandPressScope);
  const interaction = {
    id: props.id,
    role: 'option',
    tabIndex: -1,
    'aria-selected': props.selected,
    'data-active-option': props.active || undefined,
    'data-sniptale-activation-bridge': 'defer',
    onMouseDown: (event: ReactMouseEvent<HTMLButtonElement>) => event.preventDefault(),
    onClick: (event: ReactMouseEvent<HTMLButtonElement>) => {
      event.preventDefault();
      event.stopPropagation();
      props.onSelect(props.modelId);
    },
  } as const;
  const activeClass = props.active
    ? [
        '!bg-[var(--sniptale-color-surface-hover)] outline outline-1',
        '-outline-offset-1 outline-[var(--sniptale-color-field-focus)]',
      ].join(' ')
    : '';
  const content = (
    <>
      <ClippedLabel text={props.label} className="min-w-0 flex-1 truncate text-left" />
      {props.selected ? <CheckIcon /> : null}
    </>
  );
  return compact ? (
    <ContentToolbarButton
      type="button"
      tone="property"
      active={props.selected}
      {...interaction}
      className={`!h-8 !min-h-8 !w-full !justify-start !gap-2 !rounded-[4px] !px-2 !font-normal ${activeClass}`}
    >
      {content}
    </ContentToolbarButton>
  ) : (
    <button
      type="button"
      {...interaction}
      className={[
        'sniptale-dropdown-item',
        props.selected ? 'sniptale-popover-item-selected' : '',
        '!min-h-8 !rounded-[4px] !px-2 !py-1.5 !text-[13px] !leading-[18px]',
        '!font-normal !shadow-none cursor-pointer',
        activeClass,
      ].join(' ')}
    >
      {content}
    </button>
  );
}

function CheckIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-3.5 w-3.5 shrink-0 text-[var(--sniptale-color-accent)]"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}
