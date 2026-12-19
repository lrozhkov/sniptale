import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';

import { useGlassSelectOverlay } from '../glass-select/overlay-state';
import { useResolvedPortalTheme } from '../theme/safe-portal';
import { filterProductSelectOptions } from './helpers';
import {
  createOptionKeyDownHandler,
  createSearchKeyDownHandler,
  createTriggerKeyDownHandler,
  findAdjacentEnabledIndex,
  findBoundaryEnabledIndex,
  resolveOpenIndex,
  type ProductSelectControllerOption,
} from './navigation';

interface ProductSelectSearchableOption extends ProductSelectControllerOption {
  description?: string;
  label: string;
}

interface ProductSelectControllerArgs<T extends ProductSelectSearchableOption> {
  disabled: boolean;
  menuPlacement?: 'auto' | 'top' | 'bottom';
  menuWidth?: number;
  onChange: (value: string) => void;
  restoreFocusOnSelect?: boolean;
  options: readonly T[];
  searchable?: boolean;
  value: string;
}

function resolveSelectedIndex(options: readonly ProductSelectControllerOption[], value: string) {
  return options.findIndex((option) => option.value === value);
}

function useProductSelectOverlay(
  isOpen: boolean,
  setIsOpen: Dispatch<SetStateAction<boolean>>,
  placement: 'auto' | 'top' | 'bottom',
  menuWidth: number | undefined,
  onEscapeDismiss: () => void
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const portalTheme = useResolvedPortalTheme(containerRef.current);
  const { portalStyle } = useGlassSelectOverlay({
    portal: true,
    isOpen,
    setIsOpen,
    containerRef,
    menuRef,
    placement,
    ...(menuWidth === undefined ? {} : { menuWidth }),
    onEscapeDismiss,
  });

  return {
    containerRef,
    menuRef,
    optionRefs,
    portalStyle,
    portalTheme,
  };
}

function useSelectedOption<T extends ProductSelectControllerOption>(
  options: readonly T[],
  value: string
) {
  const selectedIndex = useMemo(() => resolveSelectedIndex(options, value), [options, value]);
  const selectedOption = useMemo(
    () => (selectedIndex >= 0 ? options[selectedIndex] : undefined),
    [options, selectedIndex]
  );

  return { selectedIndex, selectedOption };
}

function isPortalPositioned(portalStyle: CSSProperties) {
  return portalStyle.top !== undefined && portalStyle.left !== undefined;
}

function focusActiveOption(optionRefs: Array<HTMLButtonElement | null>, activeIndex: number) {
  if (activeIndex >= 0) {
    optionRefs[activeIndex]?.focus();
  }
}

function focusSelectTrigger(trigger: HTMLButtonElement | null) {
  if (trigger?.isConnected && !trigger.disabled) {
    trigger.focus({ preventScroll: true });
  }
}

function createCloseMenu(args: {
  setActiveIndex: (index: number) => void;
  setIsOpen: Dispatch<SetStateAction<boolean>>;
  setSearchQuery: Dispatch<SetStateAction<string>>;
  triggerRef: MutableRefObject<HTMLButtonElement | null>;
}) {
  return (restoreFocus: boolean | 'sequential' = false) => {
    args.setIsOpen(false);
    args.setActiveIndex(-1);
    args.setSearchQuery('');

    if (restoreFocus) {
      focusSelectTrigger(args.triggerRef.current);
      if (restoreFocus === true) {
        queueMicrotask(() => {
          focusSelectTrigger(args.triggerRef.current);
        });
      }
    }
  };
}

function createOpenMenu(args: {
  disabled: boolean;
  options: readonly ProductSelectControllerOption[];
  selectedIndex: number;
  setActiveIndex: (index: number) => void;
  setIsOpen: Dispatch<SetStateAction<boolean>>;
}) {
  return (nextIndex = resolveOpenIndex(args.options, args.selectedIndex)) => {
    if (args.disabled) {
      return;
    }

    args.setIsOpen(true);
    args.setActiveIndex(nextIndex);
  };
}

function createHandleSelect<T extends ProductSelectControllerOption>(args: {
  closeMenu: (restoreFocus?: boolean) => void;
  onChange: (value: string) => void;
  restoreFocusOnSelect: boolean;
}) {
  return (option: T) => {
    if (!option.disabled) {
      args.onChange(option.value);
      args.closeMenu(args.restoreFocusOnSelect);
    }
  };
}

function useSearchInputFocus(
  searchable: boolean,
  isOpen: boolean,
  isPositioned: boolean,
  searchInputRef: MutableRefObject<HTMLInputElement | null>
) {
  useEffect(() => {
    if (searchable && isOpen && isPositioned) {
      searchInputRef.current?.focus({ preventScroll: true });
    }
  }, [isOpen, isPositioned, searchInputRef, searchable]);
}

function useActiveOptionFocus(
  activeIndex: number,
  isOpen: boolean,
  isPositioned: boolean,
  optionRefs: MutableRefObject<Array<HTMLButtonElement | null>>,
  searchable: boolean
) {
  useEffect(() => {
    if (!isOpen || !isPositioned || activeIndex < 0) {
      return;
    }

    if (searchable) {
      optionRefs.current[activeIndex]?.scrollIntoView?.({ block: 'nearest' });
      return;
    }

    focusActiveOption(optionRefs.current, activeIndex);
  }, [activeIndex, isOpen, isPositioned, optionRefs, searchable]);
}

function useResetSearchQueryOnClose(
  isOpen: boolean,
  setSearchQuery: Dispatch<SetStateAction<string>>
) {
  useEffect(() => {
    if (!isOpen) {
      setSearchQuery('');
    }
  }, [isOpen, setSearchQuery]);
}

function useProductSelectMovement(
  options: readonly ProductSelectControllerOption[],
  setActiveIndex: Dispatch<SetStateAction<number>>
) {
  const moveToBoundary = (direction: 'start' | 'end') => {
    setActiveIndex(findBoundaryEnabledIndex(options, direction));
  };

  const moveToAdjacent = (direction: 1 | -1, fallback: 'start' | 'end') => {
    setActiveIndex((currentIndex) =>
      currentIndex < 0
        ? findBoundaryEnabledIndex(options, fallback)
        : findAdjacentEnabledIndex(options, currentIndex, direction)
    );
  };

  return { moveToAdjacent, moveToBoundary };
}

function createToggleHandler(args: {
  closeMenu: (restoreFocus?: boolean) => void;
  isOpen: boolean;
  openMenu: (nextIndex?: number) => void;
}) {
  return () => {
    if (args.isOpen) {
      args.closeMenu(false);
      return;
    }

    args.openMenu();
  };
}

function createTriggerRefSetter(triggerRef: MutableRefObject<HTMLButtonElement | null>) {
  return (node: HTMLButtonElement | null) => {
    triggerRef.current = node;
  };
}

function createSearchChangeHandler<T extends ProductSelectSearchableOption>(args: {
  options: readonly T[];
  setActiveValue: Dispatch<SetStateAction<string | null>>;
  setSearchQuery: Dispatch<SetStateAction<string>>;
  value: string;
}) {
  return (nextQuery: string) => {
    args.setSearchQuery(nextQuery);
    const nextVisibleOptions = filterProductSelectOptions(args.options, nextQuery);
    const nextSelectedIndex = resolveSelectedIndex(nextVisibleOptions, args.value);
    args.setActiveValue(
      nextVisibleOptions[resolveOpenIndex(nextVisibleOptions, nextSelectedIndex)]?.value ?? null
    );
  };
}

function resolveValidActiveIndex(
  options: readonly ProductSelectControllerOption[],
  activeValue: string | null
) {
  if (activeValue === null) return -1;
  return options.findIndex((option) => option.value === activeValue && !option.disabled);
}

function createControllerHandlers<T extends ProductSelectSearchableOption>(args: {
  activeIndex: number;
  closeMenu: (restoreFocus?: boolean | 'sequential') => void;
  isOpen: boolean;
  moveToAdjacent: (direction: 1 | -1, fallback: 'start' | 'end') => void;
  moveToBoundary: (direction: 'start' | 'end') => void;
  restoreFocusOnSelect: boolean;
  onChange: (value: string) => void;
  openMenu: (nextIndex?: number) => void;
  options: readonly T[];
  selectedIndex: number;
  setActiveIndex: Dispatch<SetStateAction<number>>;
  setActiveValue: Dispatch<SetStateAction<string | null>>;
  setSearchQuery: Dispatch<SetStateAction<string>>;
  triggerRef: MutableRefObject<HTMLButtonElement | null>;
  value: string;
  visibleOptions: readonly T[];
}) {
  const handleSelect = createHandleSelect<T>({
    closeMenu: args.closeMenu,
    onChange: args.onChange,
    restoreFocusOnSelect: args.restoreFocusOnSelect,
  });

  return {
    handleOptionKeyDown: createOptionKeyDownHandler({
      closeMenu: args.closeMenu,
      moveToBoundary: args.moveToBoundary,
      options: args.visibleOptions,
      setActiveIndex: args.setActiveIndex,
    }),
    handleSearchChange: createSearchChangeHandler({
      options: args.options,
      setActiveValue: args.setActiveValue,
      setSearchQuery: args.setSearchQuery,
      value: args.value,
    }),
    handleSearchKeyDown: createSearchKeyDownHandler<T>({
      activeIndex: args.activeIndex,
      closeMenu: args.closeMenu,
      moveToAdjacent: args.moveToAdjacent,
      onSelect: handleSelect,
      options: args.visibleOptions,
    }),
    handleSelect,
    handleToggle: createToggleHandler({
      closeMenu: args.closeMenu,
      isOpen: args.isOpen,
      openMenu: args.openMenu,
    }),
    handleTriggerKeyDown: createTriggerKeyDownHandler({
      closeMenu: args.closeMenu,
      isOpen: args.isOpen,
      moveToAdjacent: args.moveToAdjacent,
      moveToBoundary: args.moveToBoundary,
      openMenu: args.openMenu,
      options: args.visibleOptions,
      selectedIndex: args.selectedIndex,
    }),
    setTriggerRef: createTriggerRefSetter(args.triggerRef),
  };
}

export function useProductSelectController<T extends ProductSelectSearchableOption>(
  args: ProductSelectControllerArgs<T>
) {
  const searchable = Boolean(args.searchable);
  const [isOpen, setIsOpen] = useState(false);
  const [activeValue, setActiveValue] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const menuId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const visibleOptions = useMemo(
    () => (searchable ? filterProductSelectOptions(args.options, searchQuery) : args.options),
    [args.options, searchQuery, searchable]
  );
  const resolvedActiveIndex = resolveValidActiveIndex(visibleOptions, activeValue);
  // Keep identity rather than an index, since an open menu's options may be reordered or removed.
  const setActiveIndex: Dispatch<SetStateAction<number>> = (next) => {
    setActiveValue((current) => {
      const index =
        typeof next === 'function' ? next(resolveValidActiveIndex(visibleOptions, current)) : next;
      const option = visibleOptions[index];
      return option && !option.disabled ? option.value : null;
    });
  };
  const closeMenu = createCloseMenu({
    setActiveIndex,
    setIsOpen,
    setSearchQuery,
    triggerRef,
  });
  const overlayState = useProductSelectOverlay(
    isOpen,
    setIsOpen,
    args.menuPlacement ?? 'auto',
    args.menuWidth,
    () => closeMenu(true)
  );
  const { selectedIndex, selectedOption } = useSelectedOption(args.options, args.value);
  const openMenu = createOpenMenu({
    disabled: args.disabled,
    options: args.options,
    selectedIndex,
    setActiveIndex,
    setIsOpen,
  });
  const { moveToAdjacent, moveToBoundary } = useProductSelectMovement(
    visibleOptions,
    setActiveIndex
  );
  const isPortalReady = isPortalPositioned(overlayState.portalStyle);

  useResetSearchQueryOnClose(isOpen, setSearchQuery);
  useSearchInputFocus(searchable, isOpen, isPortalReady, searchInputRef);
  useActiveOptionFocus(
    resolvedActiveIndex,
    isOpen,
    isPortalReady,
    overlayState.optionRefs,
    searchable
  );
  const handlers = createControllerHandlers<T>({
    activeIndex: resolvedActiveIndex,
    closeMenu,
    isOpen,
    moveToAdjacent,
    moveToBoundary,
    onChange: args.onChange,
    restoreFocusOnSelect: args.restoreFocusOnSelect ?? true,
    openMenu,
    options: args.options,
    selectedIndex,
    setActiveIndex,
    setActiveValue,
    setSearchQuery,
    triggerRef,
    value: args.value,
    visibleOptions,
  });

  return {
    controls: {
      ...handlers,
      closeMenu,
      setActiveIndex,
    },
    overlay: {
      containerRef: overlayState.containerRef,
      menuRef: overlayState.menuRef,
      optionRefs: overlayState.optionRefs,
      portalStyle: overlayState.portalStyle,
      portalTheme: overlayState.portalTheme,
      searchInputRef,
    },
    state: {
      activeIndex: resolvedActiveIndex,
      isOpen,
      menuId,
      searchQuery,
      selectedOption,
      visibleOptions,
    },
  };
}
