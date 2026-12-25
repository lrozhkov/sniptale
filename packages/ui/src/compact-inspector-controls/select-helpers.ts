import type { CSSProperties } from 'react';
import type { CompactSelectOption } from './select-types';

export function getNextEnabledIndex<T extends string>(
  options: readonly CompactSelectOption<T>[],
  startIndex: number,
  direction: 1 | -1
) {
  if (options.length === 0) {
    return -1;
  }

  for (let offset = 0; offset < options.length; offset += 1) {
    const index = (startIndex + options.length + offset * direction) % options.length;
    if (!options[index]?.disabled) {
      return index;
    }
  }

  return -1;
}

export function getSelectedIndex<T extends string>(
  options: readonly CompactSelectOption<T>[],
  value: T | ''
) {
  return options.findIndex((option) => option.value === value);
}

export function resolveParameterMenuLeft(bounds: HTMLElement | null, rect: DOMRect) {
  const label =
    bounds?.dataset['compactSelectMenuBounds'] === 'parameter'
      ? bounds.querySelector<HTMLElement>(':scope > [data-compact-select-menu-label]')
      : null;
  const box = label?.getBoundingClientRect();
  // A display:none label has a zero rect at the viewport origin.
  return box && box.width > 0 ? Math.min(box.left, rect.left) : undefined;
}

export function resolveCompactSelectMenuStyle(anchor: HTMLElement): CSSProperties {
  const rect = anchor.getBoundingClientRect();
  // Opt-in settings containers own horizontal space; the control still owns vertical placement.
  const bounds = anchor.closest<HTMLElement>('[data-compact-select-menu-bounds]');
  const labelLeft = resolveParameterMenuLeft(bounds, rect);
  const horizontal =
    labelLeft !== undefined
      ? { left: labelLeft, width: rect.right - labelLeft }
      : bounds && bounds.dataset['compactSelectMenuBounds'] !== 'parameter'
        ? bounds.getBoundingClientRect()
        : rect;
  const gap = 5;
  const viewportPadding = 8;
  const viewportWidth = window.innerWidth || rect.right + viewportPadding;
  const belowRoom = window.innerHeight - rect.bottom - viewportPadding;
  const aboveRoom = rect.top - viewportPadding;
  const placeAbove = belowRoom < 104 && aboveRoom > belowRoom;
  const maxHeight = Math.max(96, placeAbove ? aboveRoom - gap : belowRoom - gap);
  const width = Math.min(
    Math.max(horizontal.width, bounds ? 0 : 144),
    Math.max(96, viewportWidth - viewportPadding * 2)
  );
  const left = Math.min(
    Math.max(horizontal.left, viewportPadding),
    Math.max(viewportPadding, viewportWidth - viewportPadding - width)
  );

  return {
    left,
    top: placeAbove ? rect.top - gap : rect.bottom + gap,
    transform: placeAbove ? 'translateY(-100%)' : undefined,
    width,
    maxHeight,
  };
}
