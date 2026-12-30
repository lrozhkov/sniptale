import { getControlSecondaryButtonClassName } from '@sniptale/ui/control-language';

export const settingsPageLayoutClassName = [
  'sniptale-settings-layout',
  'mx-auto grid h-full min-h-0 w-full max-w-[1440px] flex-1 gap-3 p-3',
  'grid-cols-[240px_minmax(0,1fr)] grid-rows-1',
].join(' ');

export const settingsPageSidebarClassName = [
  'sniptale-settings-sidebar',
  'flex h-full min-h-0 flex-col overflow-hidden rounded-[4px]',
  'border border-solid border-[var(--sniptale-color-border-soft)]',
  'bg-[var(--sniptale-color-surface-panel)]',
].join(' ');

export const settingsPageContentClassName = [
  'sniptale-settings-content',
  'h-full min-h-0 rounded-[4px] border border-solid',
  'border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-panel)]',
].join(' ');

export const settingsSectionClassName = 'space-y-5';

// Simple forms stay narrow enough that a control remains visually connected to its label
// while giving Russian labels and multi-segment values real horizontal room.
// Catalogs, tables, and status dashboards intentionally do not use this constraint.
export const settingsCompactWorkbenchClassName = 'sniptale-settings-form w-full max-w-[720px]';

export const settingsSectionHeadingWrapClassName = [
  'flex flex-wrap items-start justify-between gap-4 pb-2',
].join(' ');

export const settingsSectionGroupClassName =
  'text-[11px] leading-4 font-medium tracking-[0.02em] text-[var(--sniptale-color-text-dim)]';

export const settingsSectionKickerClassName =
  'text-[20px] leading-6 font-semibold tracking-[-0.015em] text-[var(--sniptale-color-text-primary)]';

export const settingsSectionDescriptionClassName =
  'max-w-[68ch] text-[13px] leading-[18px] text-[var(--sniptale-color-text-secondary)]';

export const settingsPanelClassName = 'min-w-0';

export const settingsEmptyStateClassName = [
  'rounded-[6px] border border-dashed px-4 py-6 text-center',
  'text-[13px] leading-5 text-[var(--sniptale-color-text-secondary)]',
  'border-[var(--sniptale-color-border-soft)]',
  'bg-[color:color-mix(in_srgb,var(--sniptale-color-surface-canvas)_42%,var(--sniptale-color-surface-panel)_58%)]',
].join(' ');

export const settingsToggleRowClassName = 'flex min-h-8 items-center justify-between gap-2 py-0';

export const settingsAddButtonClassName = [
  'inline-flex w-fit',
  getControlSecondaryButtonClassName({ density: 'compact' }),
  '!min-h-8 !h-8 !rounded-[4px] !px-2 !py-0 gap-1.5',
].join(' ');

export const settingsNeutralBadgeClassName = [
  'rounded-[4px] px-2 py-0.5 text-xs leading-4',
  'bg-[color:color-mix(in_srgb,var(--sniptale-color-text-dim)_14%,transparent)]',
  'text-[var(--sniptale-color-text-muted)]',
].join(' ');

export const settingsSuccessBadgeClassName = [
  'rounded-[4px] px-2 py-0.5 text-xs leading-4',
  'bg-[color:color-mix(in_srgb,var(--sniptale-color-success)_12%,transparent)]',
  'text-[var(--sniptale-color-success)]',
].join(' ');

export const settingsModalFieldSurfaceClassName = '';

export const settingsModalClassName = [
  'sniptale-settings-workspace sniptale-compact-workspace',
  '!rounded-[8px]',
  '[&_.sniptale-modal-header-sm]:px-4 [&_.sniptale-modal-header-sm]:py-3',
  '[&_.sniptale-modal-body-sm]:px-4 [&_.sniptale-modal-body-sm]:py-3',
  '[&_.sniptale-modal-footer-sm]:px-4 [&_.sniptale-modal-footer-sm]:py-3',
].join(' ');

export const settingsEditorDialogClassName = [
  settingsModalClassName,
  'sniptale-settings-editor-dialog sniptale-settings-drawer sniptale-inspector-surface',
].join(' ');

export const settingsEditorHostClassName = 'sniptale-settings-drawer-host contents';

export const settingsEditorBackdropClassName = 'sniptale-settings-drawer-backdrop';

export const settingsEditorDiscardOverlayClassName = [
  'sniptale-settings-editor-discard-overlay',
  'absolute inset-0 z-20 flex items-center justify-center overflow-y-auto p-3',
].join(' ');

export const settingsEditorDiscardCardClassName = [
  'sniptale-settings-editor-discard-card',
  'w-full max-w-[360px] rounded-[6px] border border-solid p-4',
  'shadow-[var(--sniptale-shadow-floating-strong)]',
  'border-[var(--sniptale-color-border-strong)] bg-[var(--sniptale-color-surface-panel)]',
].join(' ');

export const settingsMetaLabelClassName =
  'text-[13px] leading-[18px] font-medium text-[var(--sniptale-color-text-secondary)]';

export const settingsDividerClassName =
  'h-px bg-[color:color-mix(in_srgb,var(--sniptale-color-border-subtle)_64%,transparent)]';
export const settingsPendingControlClassName = 'disabled:!opacity-100';

export const settingsErrorClassName = [
  'rounded-[4px] border border-[color:color-mix(in_srgb,var(--sniptale-color-danger)_35%,transparent)]',
  'bg-[var(--sniptale-color-danger-soft)] px-3 py-2 text-xs leading-4 text-[var(--sniptale-color-text-primary)]',
].join(' ');

export const settingsInsetSurfaceClassName =
  'bg-[color:color-mix(in_srgb,var(--sniptale-color-surface-canvas)_35%,var(--sniptale-color-surface-panel)_65%)]';

export const settingsCollectionButtonClassName =
  'flex !h-8 !w-8 !p-0 flex-none items-center justify-center rounded-[var(--sniptale-control-radius)]';
