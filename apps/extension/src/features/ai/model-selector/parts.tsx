import { useContext } from 'react';
import { CommandPressScope, useCommandPress } from '@sniptale/ui/control-language/press';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { ChevronDown, X } from 'lucide-react';
import type { CSSProperties, Dispatch, MouseEvent as ReactMouseEvent, SetStateAction } from 'react';
import type { Ref, RefObject } from 'react';
import { translate } from '../../../platform/i18n';
import { ProductInput } from '@sniptale/ui/product-form-controls';
import {
  ProductDropdownItem,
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
  triggerLabel: string;
}) {
  const compact = useContext(CommandPressScope);
  const effectiveDisabled = props.disabled || !props.canOpen;
  const press = useCommandPress({
    enabled: compact,
    disabled: effectiveDisabled,
    onClick: props.onToggle,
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
      aria-controls={props.isOpen ? props.menuId : undefined}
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
  searchInputRef: RefObject<HTMLInputElement | null>;
  searchQuery: string;
  selectedModelId: string | null;
  setSearchQuery: Dispatch<SetStateAction<string>>;
}) {
  const compact = useContext(CommandPressScope);
  return (
    <ProductDropdownMenu
      id={props.id}
      style={props.style}
      className={[
        compact ? 'sniptale-compact-workspace' : '',
        '!flex !flex-col !min-w-0 !rounded-[4px] !p-[5px]',
        '!bg-[rgb(from_var(--sniptale-color-surface-panel)_r_g_b_/_1)]',
      ].join(' ')}
    >
      <DropdownSearchField
        searchInputRef={props.searchInputRef}
        searchQuery={props.searchQuery}
        setSearchQuery={props.setSearchQuery}
      />

      <div className="min-h-0 overflow-y-auto overflow-x-hidden">
        {props.filteredProviders.length === 0 ? (
          <div className="px-3 py-2 text-xs text-[var(--sniptale-color-text-muted)]">
            {translate('aiModal.modelsNotFound')}
          </div>
        ) : (
          <DropdownProviderSections
            filteredProviders={props.filteredProviders}
            onSelect={props.onSelect}
            selectedModelId={props.selectedModelId}
          />
        )}
      </div>
    </ProductDropdownMenu>
  );
}

function DropdownSearchField(props: {
  searchInputRef: RefObject<HTMLInputElement | null>;
  searchQuery: string;
  setSearchQuery: Dispatch<SetStateAction<string>>;
}) {
  return (
    <div className="group/clearable relative shrink-0 px-1 pb-2">
      <ProductInput
        ref={props.searchInputRef as Ref<HTMLInputElement>}
        type="text"
        className="!rounded-[4px] !pr-8 !text-[13px] !leading-[18px] !font-normal"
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
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
              input,
              ''
            );
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.focus();
          }}
        >
          <X size={14} aria-hidden="true" />
        </ContentToolbarButton>
      ) : null}
    </div>
  );
}

function handleDropdownModelSelect(
  event: ReactMouseEvent,
  modelId: string,
  onSelect: (modelId: string) => void
) {
  event.preventDefault();
  event.stopPropagation();
  onSelect(modelId);
}

function DropdownProviderSections(props: {
  filteredProviders: ReturnType<typeof getFilteredAIProviders>;
  onSelect: (modelId: string) => void;
  selectedModelId: string | null;
}) {
  const compact = useContext(CommandPressScope);
  return props.filteredProviders.map(({ provider, models }) => (
    <div key={provider.id} className="flex min-w-0 flex-col gap-0.5">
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
          id={model.id}
          label={model.displayName}
          selected={model.id === props.selectedModelId}
          onSelect={props.onSelect}
        />
      ))}
    </div>
  ));
}

function ModelOption(props: {
  id: string;
  label: string;
  selected: boolean;
  onSelect(id: string): void;
}) {
  const compact = useContext(CommandPressScope);
  const mouseDown = (event: ReactMouseEvent) =>
    handleDropdownModelSelect(event, props.id, props.onSelect);
  const content = (
    <>
      <ClippedLabel text={props.label} className="flex-1 truncate text-left" />
      {props.selected ? <CheckIcon /> : null}
    </>
  );
  return compact ? (
    <ContentToolbarButton
      tone="property"
      active={props.selected}
      aria-pressed={props.selected}
      onMouseDown={mouseDown}
      onClick={(event) => {
        if (event.detail === 0) handleDropdownModelSelect(event, props.id, props.onSelect);
      }}
      className="!h-8 !min-h-8 !w-full !justify-start !gap-2 !rounded-[4px] !px-2 !font-normal"
    >
      {content}
    </ContentToolbarButton>
  ) : (
    <ProductDropdownItem
      onMouseDown={mouseDown}
      onClick={(event) => {
        if (event.detail === 0) handleDropdownModelSelect(event, props.id, props.onSelect);
      }}
      selected={props.selected}
      className={[
        '!min-h-8 !rounded-[4px] !px-2 !py-1.5 !text-[13px] !leading-[18px]',
        '!font-normal !shadow-none cursor-pointer',
      ].join(' ')}
    >
      {content}
    </ProductDropdownItem>
  );
}

function CheckIcon() {
  return (
    <svg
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
