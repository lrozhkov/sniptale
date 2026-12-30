import { CheckboxField } from '../../../../ui/compact-inspector-controls';
import { CompactSegmentedSelector } from '../../../../ui/compact-inspector-controls/control-renderers';
import { InspectorFieldClear } from '../../../../ui/compact-inspector-controls/text-field';
import {
  useSettingsSecretProtection,
  SettingsSecretProtectionParticipantSummary,
} from '../../../secret-protection/context';
import { SYNC_CHECKPOINT_INTERVALS } from '../../../../composition/persistence/sync-capture/contracts';
import { ProductConfirmDialog } from '@sniptale/ui/product-feedback/confirm-dialog';
import { formatBytes } from '../../../../platform/i18n/format-bytes';
import { useEffect, useId, useRef, useState } from 'react';
import { ProductInput, ProductSelect } from '@sniptale/ui/product-form-controls';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { browserPermissions } from '@sniptale/platform/browser/permissions';
import { createSyncProductClient } from '../../../../platform/runtime-messaging/sync-product-client';
import { formatDateTime, translate, useAppLocale } from '../../../../platform/i18n';
import {
  SettingsControlRow,
  SettingsGroup,
  settingsCompactWorkbenchClassName,
  settingsDividerClassName,
  settingsModalClassName,
  settingsNeutralBadgeClassName,
  settingsSuccessBadgeClassName,
} from '../../../section-surface';
import {
  settingsErrorClassName,
  settingsInsetSurfaceClassName,
} from '../../../section-surface/classes';
import {
  createSyncConnectionController,
  s3ConnectionFailure,
  type SyncConnectionViewState,
} from './sync-connection-controller';
import { S3_ACCOUNT_ID } from '../../../../contracts/sync-s3';
import {
  emptyS3Address,
  emptyS3Credentials,
  keepsS3Draft,
  restoreS3Address,
  s3Credentials,
  s3Destination,
  type S3AddressDraft,
  type S3DraftScope,
} from './sync-connection-input';
import { S3AddressFields, S3CredentialFields, S3Scope } from './sync-connection-s3';

const connectionFields = [
  { name: 'url', type: 'url', autoComplete: 'url' },
  { name: 'account', type: 'text', autoComplete: 'off' },
  { name: 'username', type: 'text', autoComplete: 'username' },
  { name: 'password', type: 'password', autoComplete: 'current-password' },
] as const;

type FieldName = (typeof connectionFields)[number]['name'];
type ConnectionFormValues = Record<FieldName, string> & { mode: 'create' | 'join' };

function ConnectionFieldRow({
  field,
  fieldId,
  labelText,
  value,
  disabled,
  readOnly,
  onChange,
}: {
  field: (typeof connectionFields)[number];
  fieldId: string;
  labelText: string;
  value: string;
  disabled: boolean;
  readOnly: boolean;
  onChange: (value: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <SettingsControlRow label={<label htmlFor={fieldId}>{labelText}</label>}>
      <div className="sniptale-text-value" data-framed="">
        <ProductInput
          ref={inputRef}
          className="sniptale-input-compact"
          id={fieldId}
          type={field.type}
          autoComplete={field.autoComplete}
          required
          readOnly={readOnly}
          placeholder={field.name === 'url' ? 'https://example.com/dav/' : undefined}
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        />
        {value && !disabled && !readOnly ? (
          <InspectorFieldClear label={labelText} target={inputRef} />
        ) : null}
      </div>
    </SettingsControlRow>
  );
}

function ConnectionFields({
  form,
  onChange,
  disabled,
  workspaceLocked,
  credentialsOnly = false,
}: {
  form: ConnectionFormValues;
  onChange: (name: FieldName, value: string) => void;
  disabled: boolean;
  workspaceLocked: boolean;
  credentialsOnly?: boolean;
}) {
  const id = useId();
  return connectionFields
    .filter((field) => !credentialsOnly || field.name === 'username' || field.name === 'password')
    .map((field) => {
      const label =
        field.name === 'url' ? (form.mode === 'create' ? 'parentUrl' : 'rootUrl') : field.name;
      return (
        <ConnectionFieldRow
          key={field.name}
          field={field}
          fieldId={`${id}-${field.name}`}
          labelText={translate(`settings.syncConnection.${label}`)}
          value={form[field.name]}
          readOnly={credentialsOnly && field.name === 'username'}
          disabled={
            disabled || ((field.name === 'url' || field.name === 'account') && workspaceLocked)
          }
          onChange={(value) => onChange(field.name, value)}
        />
      );
    });
}

function ConnectedCredentialControls({
  state,
  controller,
  disabled,
}: {
  state: SyncConnectionViewState;
  controller: ReturnType<typeof createSyncConnectionController>;
  disabled: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [password, setPassword] = useState('');
  const [keys, setKeys] = useState(emptyS3Credentials);
  const connection = state.status?.connection;
  const close = () => {
    setEditing(false);
    setPassword('');
    setKeys(emptyS3Credentials);
  };
  if (!connection) return null;
  const authentication = connection.s3
    ? s3Credentials(keys)
    : password
      ? { kind: 'basic' as const, username: connection.accountId, password }
      : null;
  return (
    <SettingsGroup>
      <div className="flex flex-wrap gap-2 px-2">
        <ProductActionButton
          compact
          tone="secondary"
          type="button"
          disabled={disabled}
          onClick={() => setEditing(true)}
        >
          {translate('settings.syncConnection.updateCredentials')}
        </ProductActionButton>
        <ProductActionButton
          compact
          tone="secondary"
          type="button"
          disabled={disabled}
          onClick={() => void controller.grantServerAccess()}
        >
          {translate('settings.syncConnection.grantServerAccess')}
        </ProductActionButton>
      </div>
      {editing ? (
        <form
          className="ml-2 space-y-3 border-l-2 border-[var(--sniptale-color-border-soft)] pl-3 pt-1"
          onSubmit={(event) => {
            event.preventDefault();
            if (authentication) void controller.updateAuthentication(authentication, close);
          }}
        >
          {connection.s3 ? (
            <S3CredentialFields draft={keys} disabled={disabled} onChange={setKeys} />
          ) : (
            <ConnectionFields
              form={{
                mode: 'join',
                url: connection.rootUrl,
                account: connection.accountId,
                username: connection.accountId,
                password,
              }}
              disabled={disabled}
              workspaceLocked
              credentialsOnly
              onChange={(name, value) => {
                if (name === 'password') setPassword(value);
              }}
            />
          )}
          <p className="max-w-[560px] px-2 text-xs text-[var(--sniptale-color-text-secondary)]">
            {translate(
              connection.s3
                ? 'settings.syncConnection.s3RotationHint'
                : 'settings.syncConnection.credentialAccountHint'
            )}
          </p>
          <div className="flex flex-wrap gap-2 px-2">
            <ProductActionButton
              compact
              tone="primary"
              type="submit"
              disabled={disabled || !authentication}
            >
              {translate('settings.syncConnection.saveCredentials')}
            </ProductActionButton>
            <ProductActionButton
              compact
              tone="secondary"
              type="button"
              disabled={disabled}
              onClick={close}
            >
              {translate('common.actions.cancel')}
            </ProductActionButton>
          </div>
        </form>
      ) : null}
      <div className={`mx-2 ${settingsDividerClassName}`} />
      <SettingsSecretProtectionParticipantSummary participant="webdav" />
    </SettingsGroup>
  );
}

function SyncConnectionForm({
  controller,
  state,
  disabled,
  busy,
  ready,
}: {
  controller: ReturnType<typeof createSyncConnectionController>;
  state: SyncConnectionViewState;
  disabled: boolean;
  busy: boolean;
  ready: boolean;
}) {
  const { status, discovery } = state;
  const [form, setForm] = useState<ConnectionFormValues>({
    mode: 'join',
    url: '',
    account: '',
    username: '',
    password: '',
  });
  const workspace = status?.workspace;
  const [s3, setS3] = useState<S3AddressDraft | null>(() =>
    workspace?.s3 ? restoreS3Address(workspace.s3, workspace.rootUrl) : null
  );
  const [keys, setKeys] = useState(emptyS3Credentials);
  const draftScope = useRef<S3DraftScope | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [storageConfirmed, setStorageConfirmed] = useState(false);
  const choicesId = useId();
  const endpointEdited = useRef(false);
  const source = workspace?.source;
  const incarnation = source?.identity.incarnation;
  const workspaceUrl = workspace?.rootUrl;
  const workspaceAccount = workspace?.accountId;
  const { endpoint, region, bucket, addressing } = workspace?.s3 ?? {};
  const allocation = source?.kind === 'allocation';
  const locked = ready || allocation;
  const presenceKind = state.localPresence;
  useEffect(() => {
    setSelected(null);
    setStorageConfirmed(false);
  }, [source?.kind, source?.identity.incarnation, source?.identity.revision]);
  useEffect(() => {
    if (!incarnation || workspaceUrl === undefined || workspaceAccount === undefined) {
      setKeys(emptyS3Credentials);
      draftScope.current = null;
      return;
    }
    if (endpoint && region && bucket && addressing) {
      const nativeS3 = { endpoint, region, bucket, addressing };
      if (endpointEdited.current && !locked) return;
      const keep = keepsS3Draft(
        draftScope.current,
        nativeS3,
        workspaceUrl,
        incarnation,
        allocation
      );
      if (keep && draftScope.current?.step === 'observed') return;
      if (!keep) setKeys(emptyS3Credentials);
      draftScope.current = { step: 'observed', s3: nativeS3, rootUrl: workspaceUrl, incarnation };
      setS3(restoreS3Address(nativeS3, workspaceUrl));
      setForm({
        mode: allocation ? 'create' : 'join',
        url: '',
        account: '',
        username: '',
        password: '',
      });
    } else if (!endpointEdited.current || locked) {
      setS3(null);
      setKeys(emptyS3Credentials);
      setForm((previous) => ({ ...previous, url: workspaceUrl, account: workspaceAccount }));
    }
  }, [
    workspaceUrl,
    workspaceAccount,
    incarnation,
    endpoint,
    region,
    bucket,
    addressing,
    locked,
    allocation,
  ]);
  const discoveryRevision = discovery
    ? JSON.stringify([discovery.source, discovery.candidates])
    : '';
  useEffect(() => {
    setSelected(null);
  }, [discoveryRevision]);
  const authentication = s3
    ? s3Credentials(keys)
    : { kind: 'basic' as const, username: form.username, password: form.password };
  const s3Mode = locked ? 'locked' : form.mode;
  const destination = s3 && s3Destination(s3, s3Mode);
  const candidate = selected === null ? null : discovery?.candidates[selected];
  const scope = s3 && candidate ? s3Destination(s3, 'join', candidate.prefix) : destination;
  const onEnrolled = () => {
    setKeys(emptyS3Credentials);
    setForm((previous) => ({ ...previous, password: '' }));
  };
  const connect = (mode: 'create' | 'join') => {
    if (!authentication) return;
    if (s3) {
      if (!destination) return;
      draftScope.current = { ...destination, step: mode };
      endpointEdited.current = false;
      void controller.connect(
        {
          mode,
          url: destination.rootUrl,
          accountId: S3_ACCOUNT_ID,
          s3: destination.s3,
          authentication,
        },
        onEnrolled
      );
    } else {
      void controller.connect(
        { mode, url: form.url.trim(), accountId: form.account.trim(), authentication },
        onEnrolled
      );
    }
  };
  const submit = () => {
    if (!authentication || (s3 && !scope)) return;
    if (ready)
      void controller.resumeWorkspace('enroll', authentication, onEnrolled, storageConfirmed);
    else if (discovery) {
      if (selected === null || !candidate) return;
      if (scope) draftScope.current = { ...scope, step: 'join' };
      void controller.selectWorkspace(selected, authentication);
    } else if (allocation) void controller.resumeWorkspace('retry', authentication, onEnrolled);
    else connect(form.mode);
  };
  const running = status?.workspaceJob?.state === 'running';
  const credentialsMissing = s3 ? !authentication : !form.username || !form.password;
  const setupAction = ready
    ? 'enroll'
    : discovery
      ? 'selectWorkspace'
      : allocation
        ? 'retry'
        : status?.workspace
          ? 'repeatSearch'
          : form.mode === 'create'
            ? s3
              ? 's3Connect'
              : 'connect'
            : 'search';
  const hasDraftInput = s3
    ? Boolean(
        s3.endpoint || s3.bucket || s3.region || s3.prefix || Object.values(keys).some(Boolean)
      )
    : Boolean(form.url || form.account || form.username || form.password);
  useEffect(() => {
    if (!hasDraftInput) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasDraftInput]);
  const invalidate = (credentialsOnly = false) => {
    controller.invalidateSetup(credentialsOnly);
    setSelected(null);
    setStorageConfirmed(false);
  };
  const handleProviderChange = (provider: 'webdav' | 's3') => {
    if (workspace || Boolean(s3) === (provider === 's3')) return;
    invalidate();
    endpointEdited.current = false;
    draftScope.current = null;
    setKeys(emptyS3Credentials);
    setS3(provider === 's3' ? emptyS3Address : null);
    setForm({ mode: form.mode, url: '', account: '', username: '', password: '' });
  };
  const handleModeChange = async (value: 'join' | 'create') => {
    if (value === form.mode && !workspace) return;
    if (value === 'create' && !(await controller.selectCreate())) return;
    invalidate();
    endpointEdited.current = false;
    draftScope.current = null;
    setKeys(emptyS3Credentials);
    if (workspace && s3) setS3({ ...s3, prefix: '' });
    setForm((previous) => ({ ...previous, mode: value, url: '', password: '' }));
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      className="space-y-3 pt-1"
      data-ui="settings.sync-setup"
    >
      <div className="max-w-[560px] space-y-2 px-2">
        <CompactSegmentedSelector<'webdav' | 's3'>
          columns={2}
          ariaLabel={translate('settings.syncConnection.provider')}
          value={s3 ? 's3' : 'webdav'}
          options={[
            {
              value: 'webdav',
              label: translate('settings.syncConnection.webdav'),
              disabled: busy || disabled || Boolean(workspace),
            },
            {
              value: 's3',
              label: translate('settings.syncConnection.s3'),
              disabled: busy || disabled || Boolean(workspace),
            },
          ]}
          onChange={handleProviderChange}
        />
        <CompactSegmentedSelector<'join' | 'create'>
          columns={2}
          ariaLabel={translate('settings.syncConnection.title')}
          value={form.mode}
          options={[
            {
              value: 'join',
              label: translate('settings.syncConnection.join'),
              disabled: busy || disabled || Boolean(status?.workspace),
            },
            {
              value: 'create',
              label: translate('settings.syncConnection.create'),
              disabled: busy || disabled,
            },
          ]}
          onChange={(mode) => void handleModeChange(mode)}
        />
      </div>
      {s3 ? (
        <>
          <S3AddressFields
            draft={s3}
            mode={s3Mode}
            destination={scope}
            disabled={disabled || locked}
            onChange={(address) => {
              endpointEdited.current = true;
              draftScope.current = null;
              invalidate();
              setKeys(emptyS3Credentials);
              setS3(address);
            }}
          />
          <S3CredentialFields
            draft={keys}
            disabled={disabled || (busy && locked)}
            onChange={(credentials) => {
              invalidate(true);
              setKeys(credentials);
            }}
          />
        </>
      ) : (
        <>
          <div className="space-y-1">
            <ConnectionFields
              form={
                ready && workspace
                  ? { ...form, url: workspace.rootUrl, account: workspace.accountId }
                  : form
              }
              disabled={disabled || (busy && ready)}
              workspaceLocked={locked}
              onChange={(name, value) => {
                if (name === 'url' || name === 'account') endpointEdited.current = true;
                invalidate(name === 'username' || name === 'password');
                setForm((previous) => ({ ...previous, [name]: value }));
              }}
            />
          </div>
          <p className="max-w-[560px] px-2 text-xs leading-4 text-[var(--sniptale-color-text-secondary)]">
            {translate(
              form.mode === 'create'
                ? 'settings.syncConnection.createHint'
                : 'settings.syncConnection.httpsHint'
            )}
          </p>
        </>
      )}
      {!ready ? (
        <p className="max-w-[560px] px-2 text-xs leading-4 text-[var(--sniptale-color-text-secondary)]">
          {translate('settings.syncConnection.onDemandDescription')}
        </p>
      ) : null}
      {discovery ? (
        <div
          className="mx-2 space-y-2 border-t border-[var(--sniptale-color-border-soft)] pt-3"
          data-ui="settings.sync-discovery"
        >
          <p role="status" className="text-xs text-[var(--sniptale-color-text-secondary)]">
            {translate(
              !discovery.complete
                ? 'settings.syncConnection.discoveryPartial'
                : discovery.candidates.length === 0
                  ? 'settings.syncConnection.discoveryEmpty'
                  : 'settings.syncConnection.discoveryFound'
            )}
          </p>
          {discovery.candidates.length > 0 ? (
            <fieldset className="space-y-1.5">
              <legend className="mb-1.5 text-xs font-medium text-[var(--sniptale-color-text-primary)]">
                {translate('settings.syncConnection.selectWorkspace')}
              </legend>
              {discovery.candidates.map((candidate, index) => (
                <label
                  key={`${candidate.prefix}:${candidate.identity.fingerprint}`}
                  className={[
                    'flex min-w-0 cursor-pointer items-start gap-2 rounded-[4px] border',
                    'px-2.5 py-1.5 text-[13px] transition-colors',
                    selected === index
                      ? 'border-[var(--sniptale-color-border-strong)] bg-[var(--sniptale-color-surface-input)]'
                      : 'border-[var(--sniptale-color-border-soft)] hover:bg-[var(--sniptale-color-surface-hover)]',
                  ].join(' ')}
                >
                  <input
                    className="mt-1 h-3.5 w-3.5 shrink-0 accent-[var(--sniptale-color-text-primary)]"
                    type="radio"
                    name={choicesId}
                    value={String(index)}
                    checked={selected === index}
                    disabled={busy}
                    onChange={() => setSelected(index)}
                  />
                  <span className="min-w-0 break-all">
                    {candidate.prefix || translate('settings.syncConnection.exactWorkspace')}
                  </span>
                </label>
              ))}
            </fieldset>
          ) : null}
        </div>
      ) : status?.workspace?.source.kind === 'join' && !ready && !running ? (
        <p className="px-2 text-xs text-[var(--sniptale-color-text-secondary)]">
          {translate('settings.syncConnection.repeatSearchHint')}
        </p>
      ) : null}
      {ready ? (
        <div
          className={[
            'mx-2 space-y-2 rounded-[4px] border border-[var(--sniptale-color-border-soft)] p-3',
            settingsInsetSurfaceClassName,
          ].join(' ')}
          data-ui="settings.sync-storage-policy"
        >
          <h3 className="text-[13px] leading-[18px] font-medium text-[var(--sniptale-color-text-primary)]">
            {translate('settings.syncConnection.reviewTitle')}
          </h3>
          <p
            role="status"
            className="text-xs text-[var(--sniptale-color-text-primary)]"
            data-ui="settings.sync-local-presence"
          >
            {translate(
              presenceKind === 'present'
                ? 'settings.syncConnection.localDataPresent'
                : presenceKind === 'empty'
                  ? 'settings.syncConnection.localDataEmpty'
                  : presenceKind === 'unavailable'
                    ? 'settings.syncConnection.localDataUnavailable'
                    : 'settings.syncConnection.localDataLoading'
            )}
          </p>
          <p className="max-w-[560px] text-xs leading-4 text-[var(--sniptale-color-text-secondary)]">
            {translate('settings.syncConnection.localDataDisposition')}
          </p>
          <p className="max-w-[560px] text-xs leading-4 text-[var(--sniptale-color-text-secondary)]">
            {translate('settings.syncConnection.onDemandDescription')}
          </p>
          <CheckboxField
            label={translate('settings.syncConnection.onDemandConfirm')}
            value={storageConfirmed}
            disabled={busy}
            onChange={setStorageConfirmed}
          />
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2 px-2 pt-1">
        <ProductActionButton
          compact
          tone="primary"
          type="submit"
          disabled={
            busy ||
            disabled ||
            running ||
            credentialsMissing ||
            (ready && !storageConfirmed) ||
            (discovery && selected === null) ||
            (allocation && (status?.workspace?.phase === 'allocating' || state.setupInvalidated)) ||
            (s3 ? !scope : !workspace && (!form.url || !form.account))
          }
        >
          {translate(`settings.syncConnection.${setupAction}`)}
        </ProductActionButton>
        {discovery ? (
          <ProductActionButton
            compact
            tone="secondary"
            type="button"
            disabled={busy || credentialsMissing || Boolean(s3 && !destination)}
            onClick={() => connect('join')}
          >
            {translate('settings.syncConnection.repeatSearch')}
          </ProductActionButton>
        ) : null}
        {status?.workspace || state.message === 'abandonFailed' ? (
          <ProductActionButton
            compact
            tone="secondary"
            type="button"
            disabled={busy}
            onClick={() => void controller.abandon()}
          >
            {translate('settings.syncConnection.abandon')}
          </ProductActionButton>
        ) : null}
      </div>
      {status?.workspace ? (
        <p className="max-w-[560px] px-2 text-xs leading-4 text-[var(--sniptale-color-text-secondary)]">
          {translate('settings.syncConnection.abandonHint')}
        </p>
      ) : null}
    </form>
  );
}

const checkpointLabels = {
  0: 'checkpointImmediate',
  60000: 'checkpointMinute',
  300000: 'checkpointFiveMinutes',
  900000: 'checkpointFifteenMinutes',
  1800000: 'checkpointThirtyMinutes',
  3600000: 'checkpointHour',
} as const;

function SyncCheckpointControls({
  state,
  controller,
  disabled,
}: {
  state: SyncConnectionViewState;
  controller: ReturnType<typeof createSyncConnectionController>;
  disabled: boolean;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const retryFocus = useRef(false);
  useEffect(() => {
    if (retryFocus.current && !state.busy && state.checkpointInterval !== null) {
      retryFocus.current = false;
      trigger.current?.focus();
    }
  }, [state.busy, state.checkpointInterval]);
  return (
    <SettingsGroup>
      <SettingsControlRow
        label={translate('settings.syncConnection.checkpointInterval')}
        description={translate('settings.syncConnection.checkpointHint')}
      >
        <ProductSelect<string>
          ref={trigger}
          aria-label={translate('settings.syncConnection.checkpointInterval')}
          containerClassName="settings-compact-select-shell"
          value={state.checkpointInterval === null ? '' : String(state.checkpointInterval)}
          placeholder={translate('settings.syncConnection.checkpointUnavailable')}
          options={SYNC_CHECKPOINT_INTERVALS.map((interval) => ({
            value: String(interval),
            label: translate(`settings.syncConnection.${checkpointLabels[interval]}`),
          }))}
          disabled={disabled || state.checkpointInterval === null}
          onChange={(value) => {
            const interval = SYNC_CHECKPOINT_INTERVALS.find((entry) => String(entry) === value);
            if (interval !== undefined) void controller.setCheckpointInterval(interval);
          }}
        />
      </SettingsControlRow>
      <div className="flex flex-wrap gap-2 px-2 pt-1">
        <ProductActionButton
          compact
          tone="secondary"
          type="button"
          disabled={disabled || state.status?.connection?.phase !== 'active'}
          onClick={() => void controller.flushCheckpoints()}
        >
          {translate('settings.syncConnection.checkpointSyncNow')}
        </ProductActionButton>
        {state.checkpointInterval === null ? (
          <ProductActionButton
            compact
            tone="secondary"
            type="button"
            disabled={disabled}
            onClick={() => {
              retryFocus.current = true;
              void controller.reloadStatus();
            }}
          >
            {translate('settings.syncConnection.checkpointRetry')}
          </ProductActionButton>
        ) : null}
      </div>
    </SettingsGroup>
  );
}

function getWorkspaceFailure({
  status,
  busy,
  message,
}: SyncConnectionViewState):
  | 'workspaceInterrupted'
  | 'workspaceTemporary'
  | 'failed'
  | ReturnType<typeof s3ConnectionFailure> {
  if (busy || message || !status?.workspace) return null;
  const job = status.workspaceJob;
  if (!job) return null;
  if (job.state === 'interrupted') return 'workspaceInterrupted';
  if (status.workspace.s3) {
    const problem = s3ConnectionFailure(job.failureCode);
    if (problem) return problem;
    if (job.state === 'discovered') {
      for (const issue of job.discovery.issues) {
        const reason = s3ConnectionFailure(issue.code);
        if (reason) return reason;
      }
    }
  }
  if (job.state !== 'failed') return null;
  return job.failureCode === 'temporary' ? 'workspaceTemporary' : 'failed';
}

function LocalOnlyCheckTime({ checkedAt }: { checkedAt: number }) {
  const locale = useAppLocale();
  return (
    <span className="block tabular-nums">
      {translate('settings.syncConnection.refreshed')}{' '}
      {formatDateTime(checkedAt, { dateStyle: 'short', timeStyle: 'medium' }, locale)}
    </span>
  );
}

function LocalOnlyConfirmation({
  state,
  controller,
  s3,
}: {
  state: NonNullable<SyncConnectionViewState['localOnly']>;
  s3: boolean;
  controller: ReturnType<typeof createSyncConnectionController>;
}) {
  const running = state.phase !== 'confirm';
  return (
    <ProductConfirmDialog
      title={translate('settings.syncConnection.localOnly')}
      confirmText={translate(
        s3
          ? 'settings.syncConnection.localOnlyConfirmS3'
          : 'settings.syncConnection.localOnlyConfirm'
      )}
      cancelText={translate('common.actions.cancel')}
      confirmDisabled={running}
      isLoading={false}
      onCancel={() => controller.cancelLocalOnly()}
      onConfirm={() => {
        void controller.confirmLocalOnly();
      }}
      dialogClassName={settingsModalClassName}
      message={
        <>
          <span className="block">{translate('settings.syncConnection.localOnlyDescription')}</span>
          {state.changed ? (
            <span className="mt-3 block" role="alert">
              {translate('settings.syncConnection.localOnlyCatalogChanged')}
            </span>
          ) : null}
          <span className="mt-3 block">
            <LocalOnlyCheckTime checkedAt={state.plan.checkedAt} />
          </span>
          <span className="mt-3 block">
            {translate('settings.syncConnection.remoteItems')}: {state.plan.missing.length}
          </span>
          <span className="block">
            {translate('settings.syncConnection.remoteSize')}:{' '}
            {formatBytes(state.plan.remoteBytesUpperBound, 1)}
          </span>
          <span className="mt-3 block">
            {translate('settings.syncConnection.localOnlySizeHint')}
          </span>
          <span className="mt-3 block">
            {translate('settings.syncConnection.localOnlyQueueHint')}
          </span>
          {running ? (
            <span role="status" className="mt-3 block">
              {translate(
                state.phase === 'cancelling'
                  ? 'settings.syncConnection.localOnlyCancelling'
                  : 'settings.syncConnection.localOnlyPreparing'
              )}
            </span>
          ) : null}
        </>
      }
    />
  );
}

/** Transient credentials stay in the form; the runtime owns connection readiness and enrollment. */
export function SyncConnectionSection() {
  useAppLocale();
  const secretProtection = useSettingsSecretProtection();
  const ensureUnlocked = useRef(() => secretProtection.ensureUnlocked('webdav'));
  ensureUnlocked.current = () => secretProtection.ensureUnlocked('webdav');
  const [state, setState] = useState<SyncConnectionViewState>({
    status: null,
    checkpointInterval: null,
    discovery: null,
    setupInvalidated: false,
    localPresence: 'loading',
    busy: false,
    message: null,
    catalogJob: null,
    localOnly: null,
  });
  const [controller] = useState(() =>
    createSyncConnectionController({
      client: createSyncProductClient(),
      ensureUnlocked: () => ensureUnlocked.current(),
      requestPermission: (origin) => browserPermissions.request({ origins: [`${origin}/*`] }),
      onChange: setState,
    })
  );
  useEffect(() => {
    controller.activate();
    return () => controller.dispose();
  }, [controller]);
  const section = useRef<HTMLElement>(null);
  const retryFocus = useRef(false);
  const { status, busy, message, catalogJob } = state;
  useEffect(() => {
    if (retryFocus.current && status !== null && !busy) {
      retryFocus.current = false;
      section.current
        ?.querySelector<HTMLElement>('input:not(:disabled), button:not(:disabled)')
        ?.focus();
    }
  }, [status, busy]);
  const workspaceRunning = Boolean(status?.workspace && status.workspaceJob?.state === 'running');
  const workspaceFailure = getWorkspaceFailure(state);
  const disabled = busy || workspaceRunning || Boolean(catalogJob) || status === null;
  const ready = status?.workspace?.phase === 'ready' && !state.setupInvalidated;
  const connected = Boolean(status?.connection);
  const selectedStorage = status?.connection ?? status?.workspace;

  const localOnlyFeedback = Boolean(message?.startsWith('localOnly'));
  const isNeutralMessage =
    message === 'refreshing' ||
    message === 'refreshed' ||
    message === 'connectionResumed' ||
    message === 'credentialsSaved' ||
    message === 'serverAccessGranted' ||
    message === 'checkpointSaved' ||
    message === 'checkpointQueued' ||
    message === 'checkpointChecked' ||
    message === 'localOnlyReady' ||
    message === 'localOnlyCancelled';
  const neutralBannerClassName = [
    'max-w-[560px] rounded-[4px] border border-[var(--sniptale-color-border-soft)]',
    'px-2.5 py-1.5 text-xs leading-4 text-[var(--sniptale-color-text-secondary)]',
  ].join(' ');
  const dangerBannerClassName = `${settingsErrorClassName} max-w-[560px]`;
  const pausedBannerClassName = [
    'mx-2 max-w-[560px] flex flex-wrap items-center justify-between gap-2 rounded-[4px] border px-3 py-2',
    'border-[color:color-mix(in_srgb,var(--sniptale-color-warning)_30%,transparent)]',
    'bg-[color:color-mix(in_srgb,var(--sniptale-color-warning)_8%,transparent)]',
  ].join(' ');
  const feedback = message ? (
    <p
      role={isNeutralMessage ? 'status' : 'alert'}
      className={isNeutralMessage ? neutralBannerClassName : dangerBannerClassName}
    >
      {translate(`settings.syncConnection.${message}`)}
      {(message === 'localOnlyReady' || message === 'localOnlyReadyHistoryGap') &&
      state.localOnlyCheckedAt !== undefined ? (
        <LocalOnlyCheckTime checkedAt={state.localOnlyCheckedAt} />
      ) : null}
    </p>
  ) : null;
  const statusText = translate(
    status === null
      ? message
        ? 'settings.syncConnection.statusUnavailable'
        : 'settings.syncConnection.statusLoading'
      : connected
        ? 'settings.syncConnection.connected'
        : 'settings.syncConnection.unconfigured'
  );
  const statusBadgeClassName =
    connected && status?.connection?.phase === 'active'
      ? settingsSuccessBadgeClassName
      : settingsNeutralBadgeClassName;

  return (
    <section
      ref={section}
      aria-label={translate('settings.syncConnection.title')}
      data-ui="settings.sync-connection"
      data-state={status === null ? (message ? 'unavailable' : 'loading') : 'ready'}
      aria-busy={busy || (status === null && !message)}
      className={`${settingsCompactWorkbenchClassName} space-y-4`}
    >
      <SettingsGroup
        title={translate('settings.syncConnection.title')}
        description={
          status !== null && !connected
            ? translate('settings.syncConnection.unconfigured')
            : undefined
        }
        actions={
          connected ? (
            <span className={statusBadgeClassName}>
              {translate(
                status?.connection?.phase === 'paused'
                  ? 'settings.syncConnection.paused'
                  : 'settings.syncConnection.connected'
              )}
            </span>
          ) : null
        }
      >
        {status === null ||
        status.connection ||
        (status.workspace && !connected) ||
        workspaceRunning ||
        (ready && !connected) ? (
          <div className="space-y-1.5 px-2">
            {status === null ? (
              <p className="text-xs text-[var(--sniptale-color-text-secondary)]">{statusText}</p>
            ) : null}
            {selectedStorage ? (
              <>
                <p className="text-[13px] text-[var(--sniptale-color-text-secondary)]">
                  {translate(
                    selectedStorage.s3
                      ? 'settings.syncConnection.s3'
                      : 'settings.syncConnection.webdav'
                  )}
                </p>
                <p
                  className="break-all font-mono text-xs text-[var(--sniptale-color-text-primary)]"
                  data-ui="settings.sync-root-url"
                >
                  {selectedStorage.rootUrl}
                </p>
              </>
            ) : null}
            {status?.connection?.s3 ? (
              <S3Scope s3={status.connection.s3} rootUrl={status.connection.rootUrl} />
            ) : null}
            {connected ? (
              <p className="max-w-[560px] text-xs leading-4 text-[var(--sniptale-color-text-secondary)]">
                {translate('settings.syncConnection.wholeLibrary')}
              </p>
            ) : null}
            {workspaceRunning ? (
              <p role="status" className="text-xs text-[var(--sniptale-color-text-secondary)]">
                {translate('settings.syncConnection.connecting')}
              </p>
            ) : ready && !connected ? (
              <p role="status" className="text-xs text-[var(--sniptale-color-text-primary)]">
                {translate('settings.syncConnection.ready')}
              </p>
            ) : null}
          </div>
        ) : null}

        {status === null && message ? (
          <div className="px-2 pt-1">
            <ProductActionButton
              compact
              tone="secondary"
              type="button"
              disabled={busy}
              onClick={() => {
                retryFocus.current = true;
                void controller.reloadStatus();
              }}
            >
              {translate('settings.syncConnection.statusRetry')}
            </ProductActionButton>
          </div>
        ) : null}

        {connected ? (
          <div className="flex flex-wrap gap-2 px-2 pt-1">
            <ProductActionButton
              compact
              tone="secondary"
              type="button"
              disabled={disabled || status?.connection?.phase !== 'active'}
              onClick={() => void controller.refresh()}
            >
              {translate('settings.syncConnection.refresh')}
            </ProductActionButton>
            <ProductActionButton
              compact
              tone="secondary"
              type="button"
              disabled={disabled || status?.connection?.phase !== 'active'}
              onClick={() => void controller.prepareLocalOnly()}
            >
              {translate('settings.syncConnection.localOnly')}
            </ProductActionButton>
          </div>
        ) : null}

        {localOnlyFeedback ? <div className="px-2 pt-1">{feedback}</div> : null}

        {workspaceFailure ? (
          <div className="px-2 pt-1">
            <p role="alert" className={dangerBannerClassName}>
              {translate(`settings.syncConnection.${workspaceFailure}`)}
            </p>
          </div>
        ) : null}

        {!localOnlyFeedback && feedback ? <div className="px-2 pt-1">{feedback}</div> : null}

        {status?.connection?.phase === 'paused' ? (
          <div className="px-2 pt-1">
            <div className={pausedBannerClassName}>
              <p role="status" className="text-xs leading-4 text-[var(--sniptale-color-warning)]">
                {translate('settings.syncConnection.paused')}
              </p>
              <ProductActionButton
                compact
                tone="primary"
                type="button"
                disabled={disabled}
                onClick={() => void controller.resumeConnection()}
              >
                {translate('settings.syncConnection.resumeConnection')}
              </ProductActionButton>
            </div>
          </div>
        ) : null}

        {status !== null && !connected ? (
          <SyncConnectionForm
            controller={controller}
            state={state}
            disabled={Boolean(catalogJob)}
            busy={busy}
            ready={ready}
          />
        ) : null}
      </SettingsGroup>

      {connected ? (
        <SyncCheckpointControls state={state} controller={controller} disabled={disabled} />
      ) : null}
      {status?.connection ? (
        <ConnectedCredentialControls
          key={`${status.connection.expected.incarnation}:${status.connection.expected.revision}`}
          state={state}
          controller={controller}
          disabled={disabled}
        />
      ) : (
        <SettingsGroup>
          <SettingsSecretProtectionParticipantSummary participant="webdav" />
        </SettingsGroup>
      )}

      {state.localOnly ? (
        <LocalOnlyConfirmation
          state={state.localOnly}
          controller={controller}
          s3={Boolean(status?.connection?.s3)}
        />
      ) : null}
    </section>
  );
}
