import { getQuickActionDisplayName } from '../../../../../features/quick-actions-presets/catalog';
import type { QuickAction, ViewportPreset } from '../../../../../contracts/settings';
import { getQuickActionAriaShortcut, getQuickActionMeta } from '../meta';

export type QuickActionListDensity = 'regular' | 'compact' | 'dense' | 'tight';

interface QuickActionItemState {
  disabled: boolean;
  description: string;
  label: string;
  meta: string;
  shortcut: string | undefined;
}

export const disabledQuickActionListItemClassName = [
  'cursor-not-allowed',
  'bg-transparent',
  'text-[var(--sniptale-color-text-dim)]',
  'opacity-55',
].join(' ');

export const enabledQuickActionListItemClassName = [
  'bg-transparent',
  'hover:bg-[var(--sniptale-color-surface-hover)]',
].join(' ');

function cx(...classNames: Array<string | false | null | undefined>): string {
  return classNames.filter(Boolean).join(' ');
}

function shouldShowQuickActionMeta(density: QuickActionListDensity) {
  return density === 'regular' || density === 'compact';
}

function getQuickActionListButtonClassName(density: QuickActionListDensity) {
  switch (density) {
    case 'regular':
      return 'flex min-h-[58px] w-full items-center gap-3 rounded-[6px] px-3 text-left';
    case 'compact':
      return 'flex min-h-[48px] w-full items-center gap-3 rounded-[6px] px-3 text-left';
    case 'dense':
      return 'flex min-h-[40px] w-full items-center gap-2.5 rounded-[6px] px-3 text-left';
    case 'tight':
      return 'flex min-h-[28px] w-full items-center gap-2 rounded-[6px] px-2.5 text-left';
  }
}

function getQuickActionListIconClassName(density: QuickActionListDensity) {
  switch (density) {
    case 'tight':
      return 'inline-flex h-6 w-6 items-center justify-center rounded-md';
    case 'dense':
      return 'inline-flex h-7 w-7 items-center justify-center rounded-md';
    case 'regular':
    case 'compact':
      return 'inline-flex h-9 w-9 items-center justify-center rounded-md';
  }
}

export function getQuickActionItemState({
  action,
  presets,
  disabledTitle,
}: {
  action: QuickAction;
  presets: ViewportPreset[];
  disabledTitle?: string | null | undefined;
}): QuickActionItemState {
  const disabled = Boolean(disabledTitle);
  const meta = getQuickActionMeta(action, presets);
  return {
    disabled,
    label: getQuickActionDisplayName(action),
    description: disabledTitle || meta,
    meta,
    shortcut: !disabled && action.status ? getQuickActionAriaShortcut(action.hotkey) : undefined,
  };
}

export {
  cx,
  getQuickActionListButtonClassName,
  getQuickActionListIconClassName,
  shouldShowQuickActionMeta,
};
