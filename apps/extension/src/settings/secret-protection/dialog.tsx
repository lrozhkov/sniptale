import { useEffect, useState, type FormEvent } from 'react';

import { translate } from '../../platform/i18n';
import { ProductConfirmDialog } from '@sniptale/ui/product-feedback/confirm-dialog';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ProductField, ProductInput } from '@sniptale/ui/product-form-controls';
import { ProductModalBody, ProductModalFooter } from '@sniptale/ui/product-modal';
import { SettingsEditorDialog, settingsModalClassName } from '../section-surface';
import type {
  SecretProtectionState,
  SecretProtectionDialogMode,
  SecretProtectionDialogState,
} from './controller';

type DialogFields = {
  confirmPassphrase: string;
  currentPassphrase: string;
  nextPassphrase: string;
  passphrase: string;
};

type DialogFieldSetters = {
  setConfirmPassphrase: (value: string) => void;
  setCurrentPassphrase: (value: string) => void;
  setNextPassphrase: (value: string) => void;
  setPassphrase: (value: string) => void;
};

function getDialogTitle(mode: SecretProtectionDialogMode): string {
  switch (mode) {
    case 'enable':
      return translate('settings.secretProtection.enableTitle');
    case 'unlock':
      return translate('settings.secretProtection.unlockTitle');
    case 'disable':
      return translate('settings.secretProtection.disableTitle');
    case 'change':
      return translate('settings.secretProtection.changeTitle');
    case 'reset':
      return translate('settings.secretProtection.resetTitle');
  }
}

function useSecretProtectionDialogFields(id: number | undefined) {
  const [passphrase, setPassphrase] = useState('');
  const [currentPassphrase, setCurrentPassphrase] = useState('');
  const [nextPassphrase, setNextPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');

  useEffect(() => {
    setPassphrase('');
    setCurrentPassphrase('');
    setNextPassphrase('');
    setConfirmPassphrase('');
  }, [id]);

  return {
    fields: { confirmPassphrase, currentPassphrase, nextPassphrase, passphrase },
    setters: {
      setConfirmPassphrase,
      setCurrentPassphrase,
      setNextPassphrase,
      setPassphrase,
    },
  };
}

function SecretProtectionPassphraseField(props: {
  autoFocus?: boolean;
  disabled?: boolean;
  label: string;
  onChange: (value: string) => void;
  value: string;
}) {
  return (
    <ProductField label={props.label}>
      <ProductInput
        autoComplete="off"
        disabled={props.disabled}
        placeholder={props.label}
        aria-label={props.label}
        autoFocus={props.autoFocus}
        onChange={(event) => props.onChange(event.currentTarget.value)}
        type="password"
        value={props.value}
      />
    </ProductField>
  );
}

function SecretProtectionEnableFields(props: {
  disabled: boolean;
  fields: DialogFields;
  setters: DialogFieldSetters;
}) {
  return (
    <>
      <SecretProtectionPassphraseField
        autoFocus
        disabled={props.disabled}
        label={translate('settings.secretProtection.passphraseLabel')}
        onChange={props.setters.setPassphrase}
        value={props.fields.passphrase}
      />
      <SecretProtectionPassphraseField
        disabled={props.disabled}
        label={translate('settings.secretProtection.confirmPassphraseLabel')}
        onChange={props.setters.setConfirmPassphrase}
        value={props.fields.confirmPassphrase}
      />
    </>
  );
}

function SecretProtectionChangeFields(props: {
  disabled: boolean;
  fields: DialogFields;
  setters: DialogFieldSetters;
}) {
  return (
    <>
      <SecretProtectionPassphraseField
        autoFocus
        disabled={props.disabled}
        label={translate('settings.secretProtection.currentPassphraseLabel')}
        onChange={props.setters.setCurrentPassphrase}
        value={props.fields.currentPassphrase}
      />
      <SecretProtectionPassphraseField
        disabled={props.disabled}
        label={translate('settings.secretProtection.newPassphraseLabel')}
        onChange={props.setters.setNextPassphrase}
        value={props.fields.nextPassphrase}
      />
      <SecretProtectionPassphraseField
        disabled={props.disabled}
        label={translate('settings.secretProtection.confirmPassphraseLabel')}
        onChange={props.setters.setConfirmPassphrase}
        value={props.fields.confirmPassphrase}
      />
    </>
  );
}

function SecretProtectionDialogFields(props: {
  fields: DialogFields;
  dialog: SecretProtectionDialogState;
  isSessionKnownUnlocked: boolean;
  setters: DialogFieldSetters;
}) {
  if (props.dialog.mode === 'reset') {
    return (
      <p className="text-sm leading-6 text-[var(--sniptale-color-text-secondary)]">
        {translate('settings.secretProtection.resetDescription')}
      </p>
    );
  }
  if (props.dialog.mode === 'enable' && props.dialog.createsProfile) {
    return (
      <SecretProtectionEnableFields
        disabled={props.dialog.isSubmitting}
        fields={props.fields}
        setters={props.setters}
      />
    );
  }
  if (props.dialog.mode === 'change') {
    return (
      <SecretProtectionChangeFields
        disabled={props.dialog.isSubmitting}
        fields={props.fields}
        setters={props.setters}
      />
    );
  }
  if (
    (props.dialog.mode === 'enable' || props.dialog.mode === 'disable') &&
    !props.dialog.requiresPassphrase
  ) {
    if (!props.isSessionKnownUnlocked) {
      return (
        <p className="text-sm leading-5 text-[var(--sniptale-color-text-secondary)]">
          {translate('settings.secretProtection.unknownStatus')}
        </p>
      );
    }
    return (
      <div className="space-y-2 text-sm leading-5 text-[var(--sniptale-color-text-secondary)]">
        <p className="m-0">
          {translate(
            props.dialog.mode === 'enable'
              ? 'settings.secretProtection.joinDescription'
              : 'settings.secretProtection.offStatus'
          )}
        </p>
        <p className="m-0">{translate('settings.secretProtection.unlockedStatus')}</p>
      </div>
    );
  }
  return (
    <>
      {props.dialog.mode === 'enable' ? (
        <p className="text-sm">{translate('settings.secretProtection.joinDescription')}</p>
      ) : null}
      <SecretProtectionPassphraseField
        autoFocus
        disabled={props.dialog.isSubmitting}
        label={translate('settings.secretProtection.passphraseLabel')}
        onChange={props.setters.setPassphrase}
        value={props.fields.passphrase}
      />
    </>
  );
}

function submitSecretProtectionDialog(
  state: SecretProtectionState,
  mode: SecretProtectionDialogMode,
  fields: DialogFields
) {
  if (mode === 'enable') {
    return state.handleEnableSubmit(fields);
  }
  if (mode === 'unlock') {
    return state.handleUnlockSubmit(fields.passphrase);
  }
  if (mode === 'disable') {
    return state.handleDisableSubmit(fields.passphrase);
  }
  if (mode === 'change') {
    return state.handleChangeSubmit(fields);
  }
  return state.handleResetConfirm();
}

function getDialogSubmitLabel(mode: Exclude<SecretProtectionDialogMode, 'reset'>): string {
  switch (mode) {
    case 'enable':
      return translate('settings.secretProtection.enableAction');
    case 'unlock':
      return translate('settings.secretProtection.unlockAction');
    case 'disable':
      return translate('settings.secretProtection.disableAction');
    case 'change':
      return translate('settings.secretProtection.changeAction');
  }
}

function SecretProtectionDialogFooter(props: {
  isSubmitting: boolean;
  mode: Exclude<SecretProtectionDialogMode, 'reset'>;
  onClose: () => void;
  onSubmit: () => void;
}) {
  return (
    <ProductModalFooter compact>
      <ProductActionButton
        compact
        type="button"
        disabled={props.isSubmitting}
        onClick={props.onClose}
        tone="secondary"
      >
        {translate('common.actions.cancel')}
      </ProductActionButton>
      <ProductActionButton
        compact
        type="button"
        disabled={props.isSubmitting}
        onClick={props.onSubmit}
        tone="primary"
      >
        {getDialogSubmitLabel(props.mode)}
      </ProductActionButton>
    </ProductModalFooter>
  );
}

export function SecretProtectionDialog(props: { state: SecretProtectionState }) {
  const { dialog } = props.state;
  const { fields, setters } = useSecretProtectionDialogFields(dialog?.id);

  if (!dialog) {
    return null;
  }

  const participantName = dialog.participant
    ? translate(
        dialog.participant === 'ai'
          ? 'settings.secretProtection.aiParticipant'
          : 'settings.secretProtection.webdavParticipant'
      )
    : null;
  const dialogTitle = getDialogTitle(dialog.mode);
  const displayTitle =
    participantName === null ? dialogTitle : `${dialogTitle}: ${participantName}`;

  if (dialog.mode === 'reset') {
    return (
      <ProductConfirmDialog
        key={dialog.id}
        isOpen
        title={displayTitle}
        message={
          <>
            {translate('settings.secretProtection.resetDescription')}
            {dialog.error ? (
              <span role="alert" className="sniptale-error-text mt-2 block">
                {dialog.error}
              </span>
            ) : null}
          </>
        }
        confirmText={translate('settings.secretProtection.resetAction')}
        cancelText={translate('common.actions.cancel')}
        isLoading={dialog.isSubmitting}
        dialogClassName={settingsModalClassName}
        onCancel={props.state.handleCloseDialog}
        onConfirm={props.state.handleResetConfirm}
      />
    );
  }

  const mode = dialog.mode;
  const hasUnsavedChanges = Boolean(
    fields.passphrase ||
    fields.currentPassphrase ||
    fields.nextPassphrase ||
    fields.confirmPassphrase
  );

  const submitAction = () => {
    if (dialog.isSubmitting) return;
    void submitSecretProtectionDialog(props.state, mode, fields);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    submitAction();
  };

  return (
    <SettingsEditorDialog
      key={dialog.id}
      isOpen
      title={displayTitle}
      width="440px"
      footerPlacement="content"
      closeOnBackdrop={false}
      closeDisabled={dialog.isSubmitting}
      hasUnsavedChanges={hasUnsavedChanges}
      onClose={props.state.handleCloseDialog}
    >
      {({ requestClose }) => (
        <>
          <ProductModalBody compact asForm className="space-y-4" onSubmit={submit}>
            <SecretProtectionDialogFields
              fields={fields}
              dialog={dialog}
              isSessionKnownUnlocked={props.state.status?.isUnlocked === true}
              setters={setters}
            />
            {dialog.error ? (
              <div role="alert" className="sniptale-error-text">
                {dialog.error}
              </div>
            ) : null}
            <button
              type="submit"
              hidden
              tabIndex={-1}
              aria-hidden="true"
              disabled={dialog.isSubmitting}
            />
          </ProductModalBody>
          <SecretProtectionDialogFooter
            isSubmitting={dialog.isSubmitting}
            mode={mode}
            onClose={requestClose}
            onSubmit={submitAction}
          />
        </>
      )}
    </SettingsEditorDialog>
  );
}
