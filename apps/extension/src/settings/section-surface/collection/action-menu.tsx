import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { ProductDropdownItem, ProductDropdownMenu } from '@sniptale/ui/product-menus/dropdown';
import { ChevronDown, ChevronUp, MoreHorizontal, RotateCcw, Trash2 } from 'lucide-react';
import { useId } from 'react';

import { translate } from '../../../platform/i18n';
import { settingsCollectionButtonClassName, settingsPendingControlClassName } from '../classes';
import { useSettingsCollectionActionMenuInteraction } from './action-menu-interaction';
import type {
  SettingsCollectionAction,
  SettingsCollectionItem,
  SettingsCollectionMoveIntent,
} from './types';

type InlineAction = {
  id: 'move-up' | 'move-down' | 'reset' | 'delete';
  icon: React.ReactNode;
  label: string;
  supported: boolean;
  disabledReason: string | undefined;
  invoke(): void;
};

function SettingsCollectionInlineActionButton(props: {
  action: InlineAction;
  busy: boolean;
  onInvoke(): void;
}) {
  const isDisabled = props.busy || props.action.disabledReason !== undefined;
  return (
    <ContentToolbarButton
      tone="utility"
      data-collection-inline-action={props.action.id}
      data-collection-direct-action={props.action.id}
      type="button"
      aria-label={props.action.label}
      disabled={isDisabled}
      title={props.action.disabledReason || props.action.label}
      className={[
        settingsCollectionButtonClassName,
        'focus-visible:outline-none focus-visible:ring-2',
        'focus-visible:ring-[var(--sniptale-color-focus-ring)]',
        'text-[var(--sniptale-color-text-muted)]',
        props.action.disabledReason !== undefined
          ? 'cursor-default opacity-45'
          : 'hover:bg-[var(--sniptale-color-surface-hover)]',
        props.busy && props.action.disabledReason === undefined
          ? settingsPendingControlClassName
          : '',
      ].join(' ')}
      onClick={props.onInvoke}
    >
      {props.action.icon}
      <span className="sr-only">{props.action.label}</span>
    </ContentToolbarButton>
  );
}

export function SettingsCollectionActionTray(props: {
  canMoveDown: boolean;
  canMoveUp: boolean;
  item: SettingsCollectionItem;
  onAction(action: SettingsCollectionAction): void;
  onMove(intent: SettingsCollectionMoveIntent): void;
  moveDownIntent: SettingsCollectionMoveIntent | null;
  moveUpIntent: SettingsCollectionMoveIntent | null;
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const trayId = useId();
  const interaction = useSettingsCollectionActionMenuInteraction(props);
  const disabled = props.item.disabledActions ?? {};
  const actions: readonly InlineAction[] = [
    {
      id: 'move-up',
      icon: <ChevronUp size={15} />,
      label: translate('settings.collection.actions.moveUp'),
      supported: props.item.capabilities.reorder === true,
      disabledReason: disabled['move-up'] ?? (!props.canMoveUp ? '' : undefined),
      invoke: () => props.moveUpIntent && props.onMove(props.moveUpIntent),
    },
    {
      id: 'move-down',
      icon: <ChevronDown size={15} />,
      label: translate('settings.collection.actions.moveDown'),
      supported: props.item.capabilities.reorder === true,
      disabledReason: disabled['move-down'] ?? (!props.canMoveDown ? '' : undefined),
      invoke: () => props.moveDownIntent && props.onMove(props.moveDownIntent),
    },
    {
      id: 'reset',
      icon: <RotateCcw size={15} />,
      label: props.item.actionLabels?.reset ?? translate('settings.collection.actions.reset'),
      supported: props.item.capabilities.reset === true,
      disabledReason: disabled.reset,
      invoke: () => props.onAction({ type: 'reset', itemId: props.item.id }),
    },
    {
      id: 'delete',
      icon: <Trash2 size={15} />,
      label: translate('settings.collection.actions.delete'),
      supported: props.item.capabilities.delete === true,
      disabledReason: disabled.delete,
      invoke: () => props.onAction({ type: 'delete', itemId: props.item.id }),
    },
  ];
  const supportedActions = actions.filter((action) => action.supported);
  if (supportedActions.length === 0) return null;
  if (supportedActions.length === 1) {
    const action = supportedActions[0]!;
    return (
      <SettingsCollectionInlineActionButton
        action={action}
        busy={props.item.busy === true}
        onInvoke={action.invoke}
      />
    );
  }

  const triggerLabel = translate('settings.collection.actions.menu');
  return (
    <div
      ref={interaction.rootRef}
      className="flex flex-none items-center"
      onBlur={interaction.onBlur}
    >
      {props.open ? (
        <ProductDropdownMenu
          variant="commands"
          id={trayId}
          role="menu"
          aria-label={triggerLabel}
          tabIndex={-1}
          onKeyDown={interaction.onKeyDown}
          style={{
            position: 'fixed',
            inset: 'auto',
            margin: 0,
            overflowY: 'auto',
            width: 'max-content',
          }}
        >
          {supportedActions.map((action) => (
            <ProductDropdownItem
              key={action.id}
              dataUi={`settings.collection.${action.id}`}
              role="menuitem"
              danger={action.id === 'delete'}
              disabled={props.item.busy || action.disabledReason !== undefined}
              {...(action.disabledReason ? { title: action.disabledReason } : {})}
              onClick={() => {
                interaction.closeAndRestoreFocus();
                action.invoke();
              }}
            >
              {action.icon}
              {action.label}
            </ProductDropdownItem>
          ))}
        </ProductDropdownMenu>
      ) : null}
      <ContentToolbarButton
        tone="utility"
        ref={interaction.triggerRef}
        type="button"
        aria-label={triggerLabel}
        aria-expanded={props.open}
        aria-haspopup="menu"
        aria-controls={props.open ? trayId : undefined}
        title={triggerLabel}
        className={[
          settingsCollectionButtonClassName,
          'cursor-pointer',
          'focus-visible:outline-none focus-visible:ring-2',
          'focus-visible:ring-[var(--sniptale-color-focus-ring)]',
          props.open
            ? 'bg-[var(--sniptale-color-surface-hover)] text-[var(--sniptale-color-text-primary)]'
            : 'text-[var(--sniptale-color-text-muted)] hover:bg-[var(--sniptale-color-surface-hover)]',
        ].join(' ')}
        onClick={() => props.onOpenChange(!props.open)}
      >
        <MoreHorizontal size={16} />
      </ContentToolbarButton>
    </div>
  );
}
