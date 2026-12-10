import type { KeyboardEvent, MutableRefObject, Ref } from 'react';

export function joinClassNames(...classNames: Array<string | false | null | undefined>) {
  return classNames.filter(Boolean).join(' ');
}

export function getProductSelectTriggerClassName(args: {
  className: string;
  controlSize: 'sm' | 'md';
  disabled: boolean;
  isOpen: boolean;
}) {
  return joinClassNames(
    'sniptale-select',
    args.controlSize === 'sm' && 'sniptale-select-sm',
    args.disabled && 'sniptale-select-disabled',
    args.isOpen && 'sniptale-select-open',
    args.className
  );
}

function normalizeProductSelectQuery(query: string): string {
  return query.trim().toLocaleLowerCase();
}

function matchesProductSelectOption(
  option: { label: string; description?: string },
  normalizedQuery: string
): boolean {
  if (!normalizedQuery) {
    return true;
  }

  if (option.label.toLocaleLowerCase().includes(normalizedQuery)) {
    return true;
  }

  return option.description?.toLocaleLowerCase().includes(normalizedQuery) ?? false;
}

export function filterProductSelectOptions<T extends { label: string; description?: string }>(
  options: readonly T[],
  query: string
): readonly T[] {
  const normalizedQuery = normalizeProductSelectQuery(query);
  if (!normalizedQuery) {
    return options;
  }

  return options.filter((option) => matchesProductSelectOption(option, normalizedQuery));
}

export function getProductSelectMenuClassName(args: {
  controlSize: 'sm' | 'md';
  menuClassName: string;
  searchable?: boolean;
}) {
  return joinClassNames(
    'sniptale-select-menu',
    'sniptale-select-menu-portal',
    args.controlSize === 'sm' && 'sniptale-select-menu-sm',
    args.searchable && 'sniptale-select-menu-searchable',
    args.menuClassName
  );
}

export function getProductSelectOptionClassName(args: {
  controlSize: 'sm' | 'md';
  isActive?: boolean;
  isDisabled: boolean;
  isSelected: boolean;
}) {
  return joinClassNames(
    'sniptale-select-option',
    args.controlSize === 'sm' && 'sniptale-select-option-sm',
    args.isActive && 'sniptale-select-option-active',
    args.isSelected && 'sniptale-select-option-selected',
    args.isDisabled && 'sniptale-select-option-disabled'
  );
}

export function getProductSelectShellClassName(
  controlSize: 'sm' | 'md',
  containerClassName: string
) {
  return joinClassNames(
    'sniptale-select-shell',
    controlSize === 'sm' && 'sniptale-select-shell-sm',
    containerClassName
  );
}

function setButtonRef(ref: Ref<HTMLButtonElement>, node: HTMLButtonElement | null) {
  if (typeof ref === 'function') {
    ref(node);
    return;
  }

  if (ref) {
    (ref as MutableRefObject<HTMLButtonElement | null>).current = node;
  }
}

export function createProductSelectTriggerKeyDown(
  onKeyDown: ((event: KeyboardEvent<HTMLButtonElement>) => void) | undefined,
  handleTriggerKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void
) {
  return (event: KeyboardEvent<HTMLButtonElement>) => {
    onKeyDown?.(event);

    if (!event.defaultPrevented) {
      handleTriggerKeyDown(event);
    }
  };
}

export function createProductSelectTriggerRef(
  ref: Ref<HTMLButtonElement>,
  setTriggerRef: (node: HTMLButtonElement | null) => void
) {
  return (node: HTMLButtonElement | null) => {
    setTriggerRef(node);
    setButtonRef(ref, node);
  };
}
