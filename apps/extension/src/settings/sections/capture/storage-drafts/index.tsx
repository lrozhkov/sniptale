import { useState } from 'react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { DEFAULT_LOCAL_STORAGE_POLICY } from '../../../../composition/persistence/library-lifecycle';
import { translate } from '../../../../platform/i18n';
import { createUserFacingErrorMessage } from '../../../../platform/i18n/user-facing-error';
import { requestLocalExtensionDataErasure } from '../../../runtime/privacy-erasure-client';
import { settingsSectionClassName } from '../../../section-surface';
import { type LocalDataErasureStatus, StorageDraftsContent } from './content';
import { StorageDraftsDialogs, type StorageDraftsConfirmation } from './dialogs';
import { useStorageDraftsState } from './use-storage-drafts-state';

type StorageDraftsState = ReturnType<typeof useStorageDraftsState>;

function useStorageDraftsConfirmation(state: StorageDraftsState) {
  const [confirmation, setConfirmation] = useState<StorageDraftsConfirmation>(null);
  const [erasingLocalData, setErasingLocalData] = useState(false);
  const [localDataStatus, setLocalDataStatus] = useState<LocalDataErasureStatus>(null);
  const close = () => {
    if (!erasingLocalData) setConfirmation(null);
  };
  const deleteAll = async () => {
    await state.runCleanup(true);
    close();
  };
  const deleteExpired = async () => {
    await state.runCleanup(false);
    close();
  };
  const deleteLocalData = async () => {
    setErasingLocalData(true);
    setLocalDataStatus(null);
    try {
      await requestLocalExtensionDataErasure({
        includeAiProviderSecrets: false,
        preservePreferences: true,
      });
      setLocalDataStatus({ kind: 'success', message: translate('settings.privacy.success') });
      await state.refreshUsage?.().catch(() => undefined);
    } catch (error) {
      setLocalDataStatus({
        kind: 'error',
        message: createUserFacingErrorMessage({
          cause: error,
          detail: 'storage',
          summaryKey: 'settings.privacy.error',
        }),
      });
    } finally {
      setErasingLocalData(false);
      setConfirmation(null);
    }
  };
  const reset = async () => {
    await state.updatePolicy(DEFAULT_LOCAL_STORAGE_POLICY);
    close();
  };
  const request = (next: StorageDraftsConfirmation) => {
    if (next === 'delete-local-data') setLocalDataStatus(null);
    setConfirmation(next);
  };
  return {
    close,
    confirmation,
    deleteAll,
    deleteExpired,
    deleteLocalData,
    erasingLocalData,
    localDataStatus,
    reset,
    request,
  };
}

function StoragePolicyLoadState(
  props: Pick<StorageDraftsState, 'policyLoaded' | 'policyLoadFailed' | 'retryLoad'>
) {
  if (props.policyLoaded) return null;
  return (
    <div
      role={props.policyLoadFailed ? 'alert' : 'status'}
      className={[
        'flex flex-wrap items-center gap-3 text-sm',
        props.policyLoadFailed
          ? 'text-[var(--sniptale-color-danger)]'
          : 'text-[var(--sniptale-color-text-secondary)]',
      ].join(' ')}
    >
      <span>
        {translate(
          props.policyLoadFailed
            ? 'settings.storageDrafts.policyUnavailable'
            : 'settings.storageDrafts.loading'
        )}
      </span>
      {props.policyLoadFailed ? (
        <ProductActionButton
          compact
          tone="secondary"
          type="button"
          onClick={() => void props.retryLoad()}
        >
          {translate('settings.storageDrafts.retry')}
        </ProductActionButton>
      ) : null}
    </div>
  );
}

function StorageDraftsBody(props: {
  confirmation: ReturnType<typeof useStorageDraftsConfirmation>;
  state: StorageDraftsState;
  view: 'drafts' | 'storage';
}) {
  const { confirmation, state, view } = props;
  const busy = state.busy || confirmation.erasingLocalData;
  return (
    <>
      <StorageDraftsContent
        {...state}
        busy={busy}
        localDataStatus={confirmation.localDataStatus}
        view={view}
        onDeleteAllRequest={() => confirmation.request('delete-all')}
        onDeleteExpiredRequest={() => confirmation.request('delete-expired')}
        onDeleteLocalDataRequest={() => confirmation.request('delete-local-data')}
        onResetRequest={() => confirmation.request('reset')}
      />
      <StorageDraftsDialogs
        busy={busy}
        confirmation={confirmation.confirmation}
        onCancel={confirmation.close}
        onDeleteAll={confirmation.deleteAll}
        onDeleteExpired={confirmation.deleteExpired}
        onDeleteLocalData={confirmation.deleteLocalData}
        onReset={confirmation.reset}
      />
    </>
  );
}

export function StorageDraftsSection(props: { view?: string }) {
  const view = props.view === 'storage' ? 'storage' : 'drafts';
  const state = useStorageDraftsState();
  const confirmation = useStorageDraftsConfirmation(state);

  return (
    <section className={settingsSectionClassName}>
      {view === 'drafts' ? <StoragePolicyLoadState {...state} /> : null}
      {view === 'storage' || state.policyLoaded ? (
        <StorageDraftsBody confirmation={confirmation} state={state} view={view} />
      ) : null}
    </section>
  );
}
