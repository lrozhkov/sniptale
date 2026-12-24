import { ProductConfirmDialog } from '@sniptale/ui/product-feedback/confirm-dialog';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { useState } from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';

import { translate } from '../../../../../platform/i18n';
import { createUserFacingErrorMessage } from '../../../../../platform/i18n/user-facing-error';
import type { LocalExtensionDataErasureOptions } from '../../../../../composition/persistence/privacy-erasure';
import { requestLocalExtensionDataErasure } from '../../../../runtime/privacy-erasure-client';
import {
  SettingsGroup,
  settingsModalClassName,
  settingsSectionClassName,
} from '../../../../section-surface';
import { settingsCompactWorkbenchClassName } from '../../../../section-surface/classes';

type PrivacyAction = 'delete-local-data' | 'factory-reset';
type PrivacyStatus = { kind: 'error' | 'success'; message: string } | null;

const privacyActionRowClassName = [
  'grid grid-cols-1 items-start gap-3 py-1.5',
  'sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-4',
].join(' ');

function getActionOptions(action: PrivacyAction): LocalExtensionDataErasureOptions {
  return action === 'delete-local-data'
    ? { includeAiProviderSecrets: false, preservePreferences: true }
    : { includeAiProviderSecrets: true, preservePreferences: false };
}

function getActionLabels(action: PrivacyAction) {
  if (action === 'delete-local-data') {
    const description = translate('settings.privacy.deleteLocalDataDescription');
    return {
      button: translate('settings.privacy.startDelete'),
      confirmButton: translate('settings.privacy.confirmDelete'),
      confirmMessage: `${translate('settings.privacy.dataClasses')} ${description}`,
      description,
      title: translate('settings.privacy.deleteLocalDataTitle'),
    };
  }

  const description = translate('settings.privacy.factoryResetDescription');
  return {
    button: translate('settings.privacy.startFactoryReset'),
    confirmButton: translate('settings.privacy.confirmFactoryReset'),
    confirmMessage: description,
    description,
    title: translate('settings.privacy.factoryResetTitle'),
  };
}

function PrivacyActionRow(props: {
  action: PrivacyAction;
  disabled: boolean;
  isRunning: boolean;
  onRequest: (action: PrivacyAction) => void;
}) {
  const labels = getActionLabels(props.action);
  const Icon = props.action === 'delete-local-data' ? Trash2 : RotateCcw;

  return (
    <div className={privacyActionRowClassName}>
      <div className="flex min-w-0 gap-2">
        <Icon className="mt-0.5 size-4 shrink-0 text-[var(--sniptale-color-text-secondary)]" />
        <div className="min-w-0 space-y-1">
          <h2 className="text-[13px] font-medium leading-[18px] text-[var(--sniptale-color-text-primary)]">
            {labels.title}
          </h2>
          <p className="text-[12px] leading-[18px] text-[var(--sniptale-color-text-secondary)]">
            {labels.description}
          </p>
        </div>
      </div>
      <ProductActionButton
        tone="danger"
        compact
        type="button"
        disabled={props.disabled}
        onClick={() => props.onRequest(props.action)}
      >
        {props.isRunning ? translate('settings.privacy.working') : labels.button}
      </ProductActionButton>
    </div>
  );
}

function PrivacyStatusMessage({ status }: { status: PrivacyStatus }) {
  if (!status) {
    return null;
  }

  const toneClassName =
    status.kind === 'success'
      ? [
          'border-[color:color-mix(in_srgb,var(--sniptale-color-success)_28%,transparent)]',
          'bg-[color:color-mix(in_srgb,var(--sniptale-color-success)_6%,transparent)]',
          'text-[var(--sniptale-color-success)]',
        ].join(' ')
      : [
          'border-[color:color-mix(in_srgb,var(--sniptale-color-danger)_28%,transparent)]',
          'bg-[color:color-mix(in_srgb,var(--sniptale-color-danger)_6%,transparent)]',
          'text-[var(--sniptale-color-danger)]',
        ].join(' ');
  return (
    <p
      role={status.kind === 'error' ? 'alert' : 'status'}
      className={[
        'mt-3 rounded-[4px] border px-3 py-2 text-xs font-medium leading-4',
        toneClassName,
      ].join(' ')}
    >
      {status.message}
    </p>
  );
}

function usePrivacyErasureActions() {
  const [pendingAction, setPendingAction] = useState<PrivacyAction | null>(null);
  const [runningAction, setRunningAction] = useState<PrivacyAction | null>(null);
  const [status, setStatus] = useState<PrivacyStatus>(null);

  async function runConfirmedAction(action: PrivacyAction): Promise<void> {
    const options = getActionOptions(action);
    setRunningAction(action);
    setStatus(null);
    try {
      await requestLocalExtensionDataErasure(options);
      setStatus({ kind: 'success', message: translate('settings.privacy.success') });
    } catch (error) {
      setStatus({
        kind: 'error',
        message: createUserFacingErrorMessage({
          cause: error,
          detail: 'storage',
          summaryKey: 'settings.privacy.error',
        }),
      });
    } finally {
      setPendingAction(null);
      setRunningAction(null);
    }
  }

  function requestAction(action: PrivacyAction): void {
    if (runningAction !== null) return;
    setStatus(null);
    setPendingAction(action);
  }

  function cancelPendingAction(): void {
    if (runningAction !== null) return;
    setPendingAction(null);
  }

  return {
    cancelPendingAction,
    pendingAction,
    requestAction,
    runConfirmedAction,
    runningAction,
    status,
  };
}

export function PrivacySection() {
  const {
    cancelPendingAction,
    pendingAction,
    requestAction,
    runConfirmedAction,
    runningAction,
    status,
  } = usePrivacyErasureActions();
  const pendingLabels = pendingAction ? getActionLabels(pendingAction) : null;

  return (
    <section className={settingsSectionClassName}>
      <SettingsGroup
        className={settingsCompactWorkbenchClassName}
        title={translate('settings.privacy.dataClassesTitle')}
        description={translate('settings.privacy.dataClasses')}
      >
        <div className="space-y-2 px-2">
          <PrivacyActionRow
            action="delete-local-data"
            disabled={runningAction !== null}
            isRunning={runningAction === 'delete-local-data'}
            onRequest={requestAction}
          />
          <PrivacyActionRow
            action="factory-reset"
            disabled={runningAction !== null}
            isRunning={runningAction === 'factory-reset'}
            onRequest={requestAction}
          />
          <PrivacyStatusMessage status={status} />
        </div>
      </SettingsGroup>
      {pendingAction && pendingLabels ? (
        <ProductConfirmDialog
          isOpen
          title={pendingLabels.title}
          message={pendingLabels.confirmMessage}
          confirmText={
            runningAction === pendingAction
              ? translate('settings.privacy.working')
              : pendingLabels.confirmButton
          }
          cancelText={translate('common.actions.cancel')}
          isLoading={runningAction === pendingAction}
          dialogClassName={settingsModalClassName}
          onCancel={cancelPendingAction}
          onConfirm={() => runConfirmedAction(pendingAction)}
        />
      ) : null}
    </section>
  );
}
