import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { AIModel } from '../../../contracts/settings';
import { translate } from '../../../platform/i18n';
import { getFilteredAIProviders, getSelectedAIModelLabel } from './helpers';
import type { AIModelSelectorProvider } from './helpers';

type EventWithinElementResolver = (event: MouseEvent, element: Element | null) => boolean;

export type AIModelSelectorFieldState = 'loading' | 'empty' | 'unresolved' | 'selected';

function resolveModelSelectorFieldState(args: {
  loading: boolean;
  modelsCount: number;
  selectedLabel: string | null;
}): AIModelSelectorFieldState {
  if (args.modelsCount === 0) {
    return args.loading ? 'loading' : 'empty';
  }
  return args.selectedLabel ? 'selected' : 'unresolved';
}

export function createDismissStateArgs(args: {
  dropdownRef: RefObject<HTMLDivElement | null>;
  menuRef: RefObject<HTMLDivElement | null>;
  isEventWithinElement: EventWithinElementResolver | undefined;
  isOpen: boolean;
  setIsOpen: Dispatch<SetStateAction<boolean>>;
  setSearchQuery: Dispatch<SetStateAction<string>>;
}) {
  return args.isEventWithinElement === undefined
    ? {
        dropdownRef: args.dropdownRef,
        menuRef: args.menuRef,
        isOpen: args.isOpen,
        setIsOpen: args.setIsOpen,
        setSearchQuery: args.setSearchQuery,
      }
    : {
        dropdownRef: args.dropdownRef,
        menuRef: args.menuRef,
        isEventWithinElement: args.isEventWithinElement,
        isOpen: args.isOpen,
        setIsOpen: args.setIsOpen,
        setSearchQuery: args.setSearchQuery,
      };
}

export function resolveModelSelectorViewState(args: {
  loading: boolean;
  hasSearchAction?: boolean;
  models: AIModel[];
  onSelect: (modelId: string | null) => void;
  providers: AIModelSelectorProvider[];
  searchQuery: string;
  selectedModelId: string | null;
  setIsOpen: Dispatch<SetStateAction<boolean>>;
  setSearchQuery: Dispatch<SetStateAction<string>>;
}) {
  const selectedLabel = getSelectedAIModelLabel(args.models, args.providers, args.selectedModelId);
  const fieldState = resolveModelSelectorFieldState({
    loading: args.loading,
    modelsCount: args.models.length,
    selectedLabel,
  });
  const canOpen =
    (Boolean(args.hasSearchAction) && fieldState !== 'loading') ||
    fieldState === 'selected' ||
    fieldState === 'unresolved';
  const triggerLabel =
    fieldState === 'selected'
      ? (selectedLabel ?? translate('aiModal.modelUnsetOption'))
      : fieldState === 'loading'
        ? translate('common.states.loading')
        : fieldState === 'empty'
          ? translate('aiModal.modelsNotAvailable')
          : translate('aiModal.modelUnsetOption');

  return {
    canOpen,
    fieldState,
    filteredProviders: canOpen
      ? getFilteredAIProviders(args.providers, args.models, args.searchQuery)
      : [],
    handleSelect: (modelId: string) => {
      args.onSelect(modelId);
      args.setIsOpen(false);
      args.setSearchQuery('');
    },
    selectedLabel,
    triggerLabel,
  };
}
