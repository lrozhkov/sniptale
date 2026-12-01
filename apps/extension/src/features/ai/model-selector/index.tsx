import { createPortal } from 'react-dom';
import { resolvePortalTheme, resolveThemeSafePortalTarget } from '@sniptale/ui/theme/safe-portal';
import { mergeFloatingInteractionLayerStyle } from '@sniptale/ui/floating-interactions/placement';
import {
  useId,
  useRef,
  useState,
  type CSSProperties,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react';
import type { AIModel } from '../../../contracts/settings';
import {
  useAIModelSelectorDismissState,
  useAIModelSelectorSearchFocus,
  useAIModelSelectorMenuLayout,
} from './hooks';
import { Dropdown, Trigger } from './parts';
import { createDismissStateArgs, resolveModelSelectorViewState } from './view-state';
import type { AIModelSelectorProvider } from './helpers';

type EventWithinElementResolver = (event: MouseEvent, element: Element | null) => boolean;
type AIModelSelectorViewState = ReturnType<typeof resolveModelSelectorViewState>;

export interface AIModelSelectorProps {
  disabled?: boolean;
  /** Shows a quiet loading placeholder only while no models are available yet. */
  loading?: boolean | undefined;
  /** Detach the settings catalog from its short, scrolling form body. */
  portalMenu?: boolean;
  isEventWithinElement?: EventWithinElementResolver;
  models: AIModel[];
  onSelect: (modelId: string | null) => void;
  /** Notifies an explicit menu opening without changing the accepted model. */
  onOpen?: (() => void) | undefined;
  providers: AIModelSelectorProvider[];
  selectedModelId: string | null;
}

function renderAIModelSelectorDropdown(props: {
  isOpen: boolean;
  menuId: string;
  menuStyle: CSSProperties;
  portalMenu: boolean;
  anchorRef: RefObject<HTMLDivElement | null>;
  menuRef: RefObject<HTMLDivElement | null>;
  searchInputRef: RefObject<HTMLInputElement | null>;
  searchQuery: string;
  selectedModelId: string | null;
  setSearchQuery: Dispatch<SetStateAction<string>>;
  viewState: AIModelSelectorViewState;
}) {
  if (!props.isOpen) return null;
  const dropdown = (
    <Dropdown
      id={props.menuId}
      style={
        props.portalMenu ? mergeFloatingInteractionLayerStyle(props.menuStyle) : props.menuStyle
      }
      filteredProviders={props.viewState.filteredProviders}
      onSelect={props.viewState.handleSelect}
      searchInputRef={props.searchInputRef}
      searchQuery={props.searchQuery}
      selectedModelId={props.selectedModelId}
      setSearchQuery={props.setSearchQuery}
    />
  );
  if (!props.portalMenu) return dropdown;
  return createPortal(
    <div ref={props.menuRef} data-theme={resolvePortalTheme(props.anchorRef.current) ?? undefined}>
      {dropdown}
    </div>,
    resolveThemeSafePortalTarget(props.anchorRef.current)
  );
}

export function AIModelSelector(props: AIModelSelectorProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const menuId = useId();
  const dropdownRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const viewState = resolveModelSelectorViewState({
    loading: props.loading ?? false,
    models: props.models,
    onSelect: (modelId) => {
      props.onSelect(modelId);
      dropdownRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
    },
    providers: props.providers,
    searchQuery,
    selectedModelId: props.selectedModelId,
    setIsOpen,
    setSearchQuery,
  });
  if (!viewState.canOpen && (isOpen || searchQuery !== '')) {
    setIsOpen(false);
    setSearchQuery('');
  }
  const dropdownOpen = isOpen && viewState.canOpen;

  useAIModelSelectorDismissState(
    createDismissStateArgs({
      dropdownRef,
      menuRef,
      isEventWithinElement: props.isEventWithinElement,
      isOpen: dropdownOpen,
      setIsOpen,
      setSearchQuery,
    })
  );
  useAIModelSelectorSearchFocus(dropdownOpen, searchInputRef);
  const menuStyle = useAIModelSelectorMenuLayout(
    dropdownOpen,
    dropdownRef,
    setIsOpen,
    setSearchQuery,
    props.portalMenu
  );

  return (
    <div
      className="relative flex min-w-0 max-w-full items-center"
      ref={dropdownRef}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !dropdownOpen || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        setIsOpen(false);
        setSearchQuery('');
        dropdownRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
      }}
    >
      <Trigger
        canOpen={viewState.canOpen}
        disabled={props.disabled ?? false}
        fieldState={viewState.fieldState}
        isOpen={dropdownOpen}
        menuId={menuId}
        onToggle={() => {
          if (!viewState.canOpen) return;
          if (!dropdownOpen) props.onOpen?.();
          setIsOpen((current) => !current);
        }}
        triggerLabel={viewState.triggerLabel}
      />
      {viewState.fieldState === 'loading' ? (
        <span role="status" className="sr-only">
          {viewState.triggerLabel}
        </span>
      ) : null}
      {renderAIModelSelectorDropdown({
        isOpen: dropdownOpen,
        menuId,
        menuStyle,
        portalMenu: props.portalMenu ?? false,
        anchorRef: dropdownRef,
        menuRef,
        searchInputRef,
        searchQuery,
        selectedModelId: props.selectedModelId,
        setSearchQuery,
        viewState,
      })}
    </div>
  );
}
