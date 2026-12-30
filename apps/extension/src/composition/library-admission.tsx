import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { LibraryLoadingPanel } from './library-loading';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { ProductConfirmDialog } from '@sniptale/ui/product-feedback/confirm-dialog';
import {
  prepareDatabaseForRecovery,
  resetDatabaseFromRecovery,
} from './persistence/infrastructure/indexed-db/core';
import type { DatabaseAdmissionStatus } from './persistence/infrastructure/indexed-db/admission';
import { translate, type TranslationKey, usePageLocaleMetadata } from '../platform/i18n';
import { formatBytes } from '../platform/i18n/format-bytes';

interface LibraryAdmissionProps {
  children: ReactNode;
  prepare?: () => Promise<DatabaseAdmissionStatus>;
  reset?: () => Promise<DatabaseAdmissionStatus>;
}

function getRecoveryCopy(status: Exclude<DatabaseAdmissionStatus, { status: 'ready' }>): {
  body: string;
  titleKey: TranslationKey;
} {
  if (status.status === 'blocked' && status.reason === 'recovery-reset-failed') {
    return {
      body: translate('gallery.recovery.resetFailed'),
      titleKey: 'gallery.recovery.resetIncompleteTitle',
    };
  }
  if (status.status === 'blocked') {
    return {
      body: translate('gallery.recovery.blockedBody'),
      titleKey: 'gallery.recovery.blockedTitle',
    };
  }
  if (status.status === 'corrupt') {
    return {
      body: translate('gallery.recovery.corruptBody'),
      titleKey: 'gallery.recovery.corruptTitle',
    };
  }
  if (status.status === 'unsupported-version') {
    return {
      body: translate('gallery.recovery.unsupportedBody'),
      titleKey: 'gallery.recovery.unsupportedTitle',
    };
  }
  if (status.status === 'quota-unavailable') {
    return {
      body: translate('gallery.recovery.quotaUnavailableBody'),
      titleKey: 'gallery.recovery.quotaUnavailableTitle',
    };
  }
  if (status.status === 'insufficient-space') {
    return {
      body: translate('gallery.recovery.spaceBody'),
      titleKey: 'gallery.recovery.spaceTitle',
    };
  }
  return {
    body: translate('gallery.recovery.backupBody'),
    titleKey: 'gallery.recovery.backupTitle',
  };
}

function AdmissionPanel(props: {
  busy: boolean;
  errorMessage: string | null;
  onReset: () => void;
  onRetry: () => void;
  status: Exclude<DatabaseAdmissionStatus, { status: 'ready' }>;
}) {
  const copy = getRecoveryCopy(props.status);
  usePageLocaleMetadata(copy.titleKey);
  const canReset =
    props.status.status === 'corrupt' || props.status.status === 'unsupported-version';
  return (
    <main
      className="sniptale-compact-workspace flex min-h-screen items-center justify-center
      bg-[var(--sniptale-color-surface-canvas)] p-6"
    >
      <section
        aria-labelledby="gallery-persistence-recovery-title"
        className="w-full max-w-xl rounded-[4px] border border-[var(--sniptale-color-border-soft)]
          bg-[var(--sniptale-color-surface-panel)] p-4 text-[var(--sniptale-color-text-primary)]
          shadow-[var(--sniptale-shadow-floating)]"
      >
        <AlertTriangle className="mb-4 h-8 w-8 text-[var(--sniptale-color-danger)]" aria-hidden />
        <h1 id="gallery-persistence-recovery-title" className="text-sm leading-5 font-semibold">
          {translate(copy.titleKey)}
        </h1>
        <p
          role="alert"
          className="mt-3 select-text text-sm leading-5 font-normal text-[var(--sniptale-color-text-muted)]"
        >
          {copy.body}
        </p>
        {props.errorMessage ? (
          <p
            className="mt-3 select-text text-sm leading-5 font-normal text-[var(--sniptale-color-danger)]"
            role="alert"
          >
            {props.errorMessage}
          </p>
        ) : null}
        {props.status.status === 'insufficient-space' ||
        props.status.status === 'quota-unavailable' ? (
          <dl className="mt-4 grid grid-cols-2 gap-3 text-[13px] leading-[18px] font-medium">
            <div>
              <dt className="text-[var(--sniptale-color-text-muted)]">
                {translate('gallery.recovery.requiredSpace')}
              </dt>
              <dd className="mt-1 font-medium">{formatBytes(props.status.requiredBytes)}</dd>
            </div>
            {props.status.status === 'insufficient-space' ? (
              <div>
                <dt className="text-[var(--sniptale-color-text-muted)]">
                  {translate('gallery.recovery.availableSpace')}
                </dt>
                <dd className="mt-1 font-medium">{formatBytes(props.status.availableBytes)}</dd>
              </div>
            ) : null}
          </dl>
        ) : null}
        <div className="mt-4 flex flex-wrap gap-2">
          <ProductActionButton compact type="button" disabled={props.busy} onClick={props.onRetry}>
            {translate('gallery.recovery.retry')}
          </ProductActionButton>
          {canReset ? (
            <ProductActionButton
              compact
              type="button"
              disabled={props.busy}
              onClick={props.onReset}
              tone="danger"
            >
              {translate('gallery.recovery.reset')}
            </ProductActionButton>
          ) : null}
        </div>
      </section>
    </main>
  );
}

export function LibraryAdmission({
  children,
  prepare = prepareDatabaseForRecovery,
  reset = resetDatabaseFromRecovery,
}: LibraryAdmissionProps) {
  const [status, setStatus] = useState<DatabaseAdmissionStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [resetOpen, setResetOpen] = useState(false);

  const runPreparation = useCallback(async () => {
    setBusy(true);
    setErrorMessage(null);
    try {
      setStatus(await prepare());
    } catch {
      setStatus({ databaseVersion: null, reason: 'connection-blocked', status: 'blocked' });
    } finally {
      setBusy(false);
    }
  }, [prepare]);

  useEffect(() => {
    void runPreparation();
  }, [runPreparation]);

  if (status?.status === 'ready') return children;
  if (!status) return <LibraryLoadingPanel checking />;
  return (
    <>
      <AdmissionPanel
        busy={busy}
        errorMessage={errorMessage}
        onReset={() => setResetOpen(true)}
        onRetry={() => void runPreparation()}
        status={status}
      />
      <ProductConfirmDialog
        dialogClassName="sniptale-compact-workspace"
        cancelText={translate('gallery.recovery.cancel')}
        confirmText={translate('gallery.recovery.reset')}
        isLoading={busy}
        isOpen={resetOpen}
        message={translate('gallery.recovery.resetBody')}
        onCancel={() => setResetOpen(false)}
        onConfirm={async () => {
          setBusy(true);
          setErrorMessage(null);
          try {
            setStatus(await reset());
            setResetOpen(false);
          } catch {
            setResetOpen(false);
            setErrorMessage(translate('gallery.recovery.resetFailed'));
          } finally {
            setBusy(false);
          }
        }}
        title={translate('gallery.recovery.resetTitle')}
      />
    </>
  );
}
