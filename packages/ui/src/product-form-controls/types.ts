import type {
  ButtonHTMLAttributes,
  CSSProperties,
  KeyboardEvent,
  MutableRefObject,
  MouseEvent,
  ReactNode,
  Ref,
} from 'react';
import type { AppTheme } from '../theme/types';

export interface ProductSelectOption<T extends string = string> {
  value: T;
  label: string;
  /** Optional visual menu label retaining the same text for filtering and accessibility. */
  renderMenuLabel?: (label: string, className: string) => ReactNode;
  description?: string;
  /** Contiguous nested options share an accessible group below a selectable parent. */
  group?: string;
  icon?: ReactNode;
  disabled?: boolean;
}

interface ProductSelectSearchAction {
  label: string;
  icon: ReactNode;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
}

export interface ProductSelectProps<T extends string = string> extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'children' | 'onChange' | 'value'
> {
  value: T | '';
  onChange: (value: T) => void;
  options: readonly ProductSelectOption<T>[];
  placeholder?: string;
  controlSize?: 'sm' | 'md';
  containerClassName?: string;
  menuClassName?: string;
  menuPlacement?: 'auto' | 'top' | 'bottom';
  /** Preferred positive menu width in CSS pixels, bounded to the viewport with an 8px inset. Omit to match the trigger width. */
  menuWidth?: number;
  menuScrollable?: boolean;
  /** Enables a top search input inside the opened popup to filter options by label and description. */
  searchable?: boolean;
  /** Optional action adjacent to the search input, outside the listbox. */
  searchAction?: ProductSelectSearchAction;
  /** Disable trigger refocus when selection deliberately restores another editor. */
  restoreFocusOnSelect?: boolean;
  /** Localized placeholder for the popup search input when `searchable` is enabled. */
  searchPlaceholder?: string;
  /** Renders the clear action with a ref to the search input for restoring focus. */
  renderSearchClear?: (target: MutableRefObject<HTMLInputElement | null>) => ReactNode;
  /** Localized accessible label for the popup search input. Falls back to the search placeholder or trigger label. */
  searchAriaLabel?: string;
  /** Localized empty-state copy shown when filtering yields no matching options. */
  searchEmptyLabel?: string;
  dataUi?: string;
}

export type ProductSelectTriggerDomProps<T extends string = string> = Omit<
  ProductSelectProps<T>,
  | 'containerClassName'
  | 'controlSize'
  | 'dataUi'
  | 'menuClassName'
  | 'menuPlacement'
  | 'menuWidth'
  | 'menuScrollable'
  | 'onChange'
  | 'options'
  | 'placeholder'
  | 'searchable'
  | 'searchAction'
  | 'restoreFocusOnSelect'
  | 'searchAriaLabel'
  | 'searchEmptyLabel'
  | 'renderSearchClear'
  | 'searchPlaceholder'
  | 'value'
>;

export interface ProductSelectTriggerProps<T extends string = string> {
  ariaLabel: string | undefined;
  ariaControls: string;
  className: string;
  controlSize: 'sm' | 'md';
  disabled: boolean;
  isOpen: boolean;
  onKeyDown: NonNullable<ButtonHTMLAttributes<HTMLButtonElement>['onKeyDown']>;
  onToggle: () => void;
  placeholder: string | undefined;
  selectedOption: ProductSelectOption<T> | undefined;
  triggerProps: ProductSelectTriggerDomProps<T>;
  triggerRef: Ref<HTMLButtonElement>;
}

export interface ProductSelectMenuProps<T extends string = string> {
  activeIndex: number;
  controlSize: 'sm' | 'md';
  menuClassName: string;
  menuId: string;
  menuRef: MutableRefObject<HTMLDivElement | null>;
  onClose: (restoreFocus?: boolean | 'sequential') => void;
  onOptionKeyDown: (index: number) => (event: KeyboardEvent<HTMLButtonElement>) => void;
  onOptionMouseEnter: (index: number) => void;
  onSearchChange: (value: string) => void;
  onSearchKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  onSelect: (option: ProductSelectOption<T>) => void;
  options: readonly ProductSelectOption<T>[];
  optionRefs: MutableRefObject<Array<HTMLButtonElement | null>>;
  portalStyle: CSSProperties;
  portalTheme: AppTheme | null;
  searchable: boolean;
  searchAction: ProductSelectSearchAction | undefined;
  searchAriaLabel: string | undefined;
  searchEmptyLabel: string | undefined;
  searchInputRef: MutableRefObject<HTMLInputElement | null>;
  renderSearchClear: ProductSelectProps['renderSearchClear'];
  searchPlaceholder: string | undefined;
  searchQuery: string;
  value: T | '';
}
