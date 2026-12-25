import { Icon, Zap } from 'lucide-react';

import { getQuickActionReactIconNode } from '../../../../features/quick-actions-presets/icons';
import { translate } from '../../../../platform/i18n';
import type { ViewportPreset } from '../../../../contracts/settings';
import {
  getQuickActionDisplayName,
  isBundledQuickAction,
} from '../../../../features/quick-actions-presets/catalog';
import { formatHotkey } from '../../../../features/keyboard-shortcuts/hotkey-format';
import {
  SettingsCollection,
  type SettingsCollectionAction,
  type SettingsCollectionItem,
  type SettingsCollectionMoveIntent,
} from '../../../section-surface';
import { afterCaptureLabels, screenshotModeLabels } from './section/constants';
import { getDelayLabel, getViewportPresetLabel } from './section/helpers';
import type { QuickActionsSectionState } from './controller';

export function QuickActionsList(props: {
  state: QuickActionsSectionState;
  viewportPresets: ViewportPreset[] | undefined;
}) {
  const items: readonly SettingsCollectionItem[] = props.state.actions.map((action) => {
    const meta = [
      screenshotModeLabels[action.screenshotMode],
      action.viewportPresetId
        ? getViewportPresetLabel(props.viewportPresets, action.viewportPresetId)
        : null,
      action.delay === null || action.delay === undefined ? null : getDelayLabel(action.delay),
      action.imageFormat?.toUpperCase() ?? null,
      afterCaptureLabels[action.afterCapture ?? 'download_default'],
      action.hotkey ? formatHotkey(action.hotkey) : null,
    ]
      .filter(Boolean)
      .join(' · ');
    return {
      id: action.id,
      title: getQuickActionDisplayName(action),
      meta,
      preview: (
        <Icon
          iconNode={getQuickActionReactIconNode(action.icon)}
          aria-hidden="true"
          className="h-4 w-4 text-[var(--sniptale-color-text-secondary)]"
        />
      ),
      enabled: action.status,
      busy: props.state.isLoading,
      isBuiltIn: isBundledQuickAction(action),
      capabilities: {
        edit: true,
        toggle: true,
        delete: !isBundledQuickAction(action),
        reset: isBundledQuickAction(action) && action.customized === true,
        reorder: true,
      },
      actionLabels: {
        reset: translate('settings.quickActions.resetAction'),
      },
    };
  });
  const byId = new Map(props.state.actions.map((action) => [action.id, action]));
  const onAction = (intent: SettingsCollectionAction) => {
    const action = byId.get(intent.itemId);
    if (!action) return;
    if (intent.type === 'toggle') void props.state.handleToggleStatus(action.id);
    if (intent.type === 'edit') props.state.handleEdit(action);
    if (intent.type === 'reset') void props.state.handleReset(action.id);
    if (intent.type === 'delete') props.state.setConfirmDelete(action);
  };
  return (
    <SettingsCollection
      ariaLabel={translate('settings.quickActions.savedActionsLabel')}
      title={
        props.state.actions.length > 0
          ? translate('settings.quickActions.savedActionsLabel')
          : undefined
      }
      items={items}
      state={props.state.isLoading ? 'loading' : 'ready'}
      emptyState={
        props.state.editingId ? null : (
          <div>
            <Zap size={28} className="mx-auto mb-2.5 text-[var(--sniptale-color-text-dim)]" />
            <p className="mb-1 text-sm text-[var(--sniptale-color-text-primary)]">
              {translate('settings.quickActions.emptyTitle')}
            </p>
            <p className="text-xs text-[var(--sniptale-color-text-secondary)]">
              {translate('settings.quickActions.emptyDescriptionPrefix')}{' '}
              <span className="font-medium text-[var(--sniptale-color-text-primary)]">
                {translate('settings.quickActions.addButton')}
              </span>{' '}
              {translate('settings.quickActions.emptyDescriptionSuffix')}
            </p>
          </div>
        )
      }
      addAction={{
        label: translate('settings.quickActions.addButton'),
        disabled: props.state.isLoading,
        onInvoke: props.state.handleAdd,
      }}
      onAction={onAction}
      onMove={(intent: SettingsCollectionMoveIntent) =>
        props.state.handleMoveBefore(intent.itemId, intent.beforeItemId)
      }
    />
  );
}
