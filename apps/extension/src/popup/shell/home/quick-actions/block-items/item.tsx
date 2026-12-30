import type { QuickAction, ViewportPreset } from '../../../../../contracts/settings';
import { shortcutKeyLabels } from '../../../../../features/keyboard-shortcuts/hotkey-format';
import { DynamicIcon } from '../meta';
import {
  cx,
  disabledQuickActionListItemClassName,
  getQuickActionItemState,
  getQuickActionListButtonClassName,
  getQuickActionListIconClassName,
  enabledQuickActionListItemClassName,
  shouldShowQuickActionMeta,
  type QuickActionListDensity,
} from './helpers';
export type { QuickActionListDensity } from './helpers';

interface QuickActionItemProps {
  action: QuickAction;
  presets: ViewportPreset[];
  disabledTitle?: string | null;
  onTriggerAction: (actionId: string) => void;
}

function QuickActionListItemIcon({
  action,
  disabled,
  density,
}: {
  action: QuickAction;
  disabled: boolean;
  density: QuickActionListDensity;
}) {
  return (
    <span
      className={cx(
        getQuickActionListIconClassName(density),
        'text-[var(--sniptale-color-text-secondary)]',
        'transition-[scale,color] duration-180 ease-out motion-reduce:transition-none',
        'group-hover:scale-110 group-focus-visible:scale-110 group-disabled:scale-100',
        'motion-reduce:group-hover:scale-100 motion-reduce:group-focus-visible:scale-100'
      )}
    >
      <DynamicIcon
        name={action.icon}
        {...(disabled ? { color: 'var(--sniptale-color-text-dim)' } : {})}
      />
    </span>
  );
}

function QuickActionListItemBody({
  label,
  meta,
  disabled,
  density,
}: {
  label: string;
  meta: string;
  disabled: boolean;
  density: QuickActionListDensity;
}) {
  return (
    <span className="min-w-0 flex-1">
      <span
        className={cx(
          'block truncate text-[12px] font-medium',
          disabled
            ? 'text-[var(--sniptale-color-text-muted)]'
            : 'text-[var(--sniptale-color-text-primary)]'
        )}
      >
        {label}
      </span>
      {shouldShowQuickActionMeta(density) ? (
        <span
          data-hint-label={disabled ? undefined : meta}
          className={cx(
            'block truncate text-xs',
            disabled
              ? 'text-[var(--sniptale-color-text-dim)]'
              : 'text-[var(--sniptale-color-text-secondary)]'
          )}
        >
          {meta}
        </span>
      ) : null}
    </span>
  );
}

export function QuickActionListItem({
  action,
  presets,
  density,
  disabledTitle,
  onTriggerAction,
}: QuickActionItemProps & {
  density: QuickActionListDensity;
}) {
  const { label, meta, disabled, description, shortcut } = getQuickActionItemState({
    action,
    presets,
    disabledTitle,
  });

  return (
    <button
      type="button"
      disabled={disabled}
      data-popup-hint={disabled ? description : label}
      data-hint-label={label}
      data-hint-description={description}
      aria-keyshortcuts={shortcut}
      onClick={() => {
        if (!disabled) onTriggerAction(action.id);
      }}
      className={cx(
        getQuickActionListButtonClassName(density),
        'group shadow-none transition-colors',
        disabled ? disabledQuickActionListItemClassName : enabledQuickActionListItemClassName
      )}
    >
      <QuickActionListItemIcon action={action} disabled={disabled} density={density} />
      <QuickActionListItemBody label={label} meta={meta} disabled={disabled} density={density} />
      {shortcut && (
        <span aria-hidden="true" className="inline-flex shrink-0 items-center gap-[3px]">
          {shortcutKeyLabels(shortcut).map((key) => (
            <kbd key={key} className="sniptale-shortcut-key">
              {key}
            </kbd>
          ))}
        </span>
      )}
    </button>
  );
}
