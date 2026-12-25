import { settingsErrorClassName } from '../../../section-surface/classes';
import { useId, useMemo, useState, type FormEvent } from 'react';

import { translate } from '../../../../platform/i18n';
import { createUserFacingErrorMessage } from '../../../../platform/i18n/user-facing-error';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ProductField, ProductInput } from '@sniptale/ui/product-form-controls';
import {
  ProductModal,
  ProductModalBody,
  ProductModalFooter,
  ProductModalHeader,
} from '@sniptale/ui/product-modal';
import { settingsModalClassName } from '../../../section-surface';
import { aiSecretUnlockRuntime } from './runtime';

function readUnlockRequestId(): string | null {
  const requestId = new URL(globalThis.location.href).searchParams.get('requestId');
  return requestId && requestId.length > 0 ? requestId : null;
}

function closeUnlockWindow(): void {
  if (typeof globalThis.close === 'function') {
    globalThis.close();
  }
}

function closeUnlockWindowSoon(): void {
  globalThis.setTimeout(() => {
    closeUnlockWindow();
  }, 150);
}

async function cancelUnlockRequest(requestId: string | null): Promise<void> {
  if (!requestId) {
    closeUnlockWindow();
    return;
  }

  try {
    await aiSecretUnlockRuntime.cancelRequest(requestId);
  } catch {
    // The requester also has a timeout; cancel is an early failure signal only.
  }
  closeUnlockWindow();
}

function getUnlockSubmitError(error: unknown): string {
  return createUserFacingErrorMessage({
    cause: error,
    detail: 'browserCommunication',
    summaryKey: 'settings.aiProviders.secretProtectionActionError',
  });
}

function useAISecretUnlockForm(requestId: string | null) {
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState<string | null>(
    requestId ? null : translate('settings.aiProviders.secretProtectionMissingUnlockRequest')
  );
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!requestId || !passphrase) {
      setError(translate('settings.aiProviders.secretProtectionPassphraseRequired'));
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      const response = await aiSecretUnlockRuntime.submitPassphrase({ passphrase, requestId });
      if (!response.success || response.status !== 'completed') {
        setError(getUnlockSubmitError(response.error));
        setIsSubmitting(false);
        return;
      }
      closeUnlockWindowSoon();
    } catch (submitError) {
      setError(getUnlockSubmitError(submitError));
      setIsSubmitting(false);
    }
  };

  const handlePassphraseChange = (value: string) => {
    setPassphrase(value);
    if (requestId && error) {
      setError(null);
    }
  };

  return { error, handleSubmit, isSubmitting, passphrase, setPassphrase: handlePassphraseChange };
}

type AISecretUnlockModalProps = {
  error: string | null;
  isSubmitting: boolean;
  onCancel: () => void;
  onPassphraseChange: (value: string) => void;
  onSubmit: (event: FormEvent) => void;
  passphrase: string;
  requestId: string | null;
};

function AISecretUnlockPassphraseField(
  props: Pick<
    AISecretUnlockModalProps,
    'error' | 'isSubmitting' | 'onPassphraseChange' | 'passphrase' | 'requestId'
  >
) {
  const fieldError = props.requestId ? props.error : null;
  return (
    <ProductField
      error={fieldError}
      label={translate('settings.aiProviders.secretProtectionPassphraseLabel')}
    >
      <ProductInput
        autoComplete="off"
        aria-label={translate('settings.aiProviders.secretProtectionPassphraseLabel')}
        autoFocus
        disabled={props.isSubmitting || !props.requestId}
        invalid={Boolean(fieldError)}
        onChange={(event) => props.onPassphraseChange(event.currentTarget.value)}
        type="password"
        value={props.passphrase}
      />
    </ProductField>
  );
}

function AISecretUnlockFooter(
  props: Pick<AISecretUnlockModalProps, 'isSubmitting' | 'onCancel' | 'requestId'> & {
    formId: string;
  }
) {
  return (
    <ProductModalFooter compact>
      <ProductActionButton
        compact
        disabled={props.isSubmitting}
        onClick={props.onCancel}
        tone="secondary"
      >
        {translate(props.requestId ? 'common.actions.cancel' : 'common.actions.close')}
      </ProductActionButton>
      {props.requestId ? (
        <ProductActionButton
          compact
          tone="primary"
          aria-busy={props.isSubmitting || undefined}
          disabled={props.isSubmitting}
          form={props.formId}
          type="submit"
        >
          {translate('settings.aiProviders.secretProtectionUnlockAction')}
        </ProductActionButton>
      ) : null}
    </ProductModalFooter>
  );
}

function AISecretUnlockModal(props: AISecretUnlockModalProps) {
  const titleId = useId();
  const formId = useId();
  return (
    <ProductModal
      closeOnBackdrop={false}
      dialogClassName={settingsModalClassName}
      labelledBy={titleId}
      maxWidth="420px"
      width="calc(100vw - 32px)"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing && !props.isSubmitting) {
          event.preventDefault();
          props.onCancel();
        }
      }}
    >
      <ProductModalHeader
        compact
        disabled={props.isSubmitting}
        onClose={props.onCancel}
        title={
          <span id={titleId}>{translate('settings.aiProviders.secretProtectionUnlockTitle')}</span>
        }
      />
      <ProductModalBody compact>
        <form id={formId} className="space-y-3" onSubmit={props.onSubmit}>
          {!props.requestId && props.error ? (
            <div role="alert" className={settingsErrorClassName}>
              {props.error}
            </div>
          ) : null}
          <AISecretUnlockPassphraseField
            error={props.error}
            isSubmitting={props.isSubmitting}
            onPassphraseChange={props.onPassphraseChange}
            passphrase={props.passphrase}
            requestId={props.requestId}
          />
        </form>
      </ProductModalBody>
      <AISecretUnlockFooter
        formId={formId}
        isSubmitting={props.isSubmitting}
        onCancel={props.onCancel}
        requestId={props.requestId}
      />
    </ProductModal>
  );
}

export function AISecretUnlockPage() {
  const requestId = useMemo(readUnlockRequestId, []);
  const form = useAISecretUnlockForm(requestId);
  const handleCancel = () => {
    void cancelUnlockRequest(requestId);
  };

  return (
    <div
      className={
        'sniptale-extension-surface sniptale-compact-workspace sniptale-settings-workspace ' +
        'flex h-[100dvh] min-h-0 w-full items-center justify-center ' +
        'bg-[var(--sniptale-color-surface-canvas)] text-[var(--sniptale-color-text-primary)]'
      }
      data-ui="settings.ai-unlock.root"
    >
      <AISecretUnlockModal
        error={form.error}
        isSubmitting={form.isSubmitting}
        onCancel={handleCancel}
        onPassphraseChange={form.setPassphrase}
        onSubmit={form.handleSubmit}
        passphrase={form.passphrase}
        requestId={requestId}
      />
    </div>
  );
}
