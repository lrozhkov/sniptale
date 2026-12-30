import { useId, useRef } from 'react';
import { ProductInput } from '@sniptale/ui/product-form-controls';
import { s3Prefix, type S3Location } from '../../../../contracts/sync-s3';
import { translate } from '../../../../platform/i18n';
import { CompactSegmentedSelector } from '../../../../ui/compact-inspector-controls/control-renderers';
import { InspectorFieldClear } from '../../../../ui/compact-inspector-controls/text-field';
import { SettingsControlRow } from '../../../section-surface';
import { settingsErrorClassName } from '../../../section-surface/classes';
import {
  s3Credentials,
  type s3Destination,
  type S3AddressDraft,
  type S3CredentialDraft,
} from './sync-connection-input';

const hint = 'max-w-[560px] px-2 text-xs leading-4 text-[var(--sniptale-color-text-secondary)]';
const addressFields = ['endpoint', 'bucket', 'region', 'prefix'] as const;
const credentialFields = ['accessKeyId', 'secretAccessKey', 'sessionToken'] as const;

type S3FieldName = (typeof addressFields)[number] | (typeof credentialFields)[number];

function S3Field({
  name,
  value,
  disabled,
  errorId,
  onChange,
}: {
  name: S3FieldName;
  value: string;
  disabled: boolean;
  errorId: string | undefined;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const ref = useRef<HTMLInputElement>(null);
  const label = translate(`settings.syncConnection.${name}`);
  const secret = name === 'accessKeyId' || name === 'secretAccessKey' || name === 'sessionToken';
  return (
    <SettingsControlRow label={<span id={id}>{label}</span>}>
      <div className="sniptale-text-value" data-framed="">
        <ProductInput
          ref={ref}
          className="sniptale-input-compact"
          aria-labelledby={id}
          aria-describedby={errorId}
          aria-invalid={Boolean(errorId)}
          type={secret ? 'password' : name === 'endpoint' ? 'url' : 'text'}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          required={name !== 'sessionToken' && name !== 'prefix'}
          placeholder={name === 'endpoint' ? 'https://storage.example.com' : label}
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.currentTarget.value)}
        />
        {value && !disabled ? <InspectorFieldClear label={label} target={ref} /> : null}
      </div>
    </SettingsControlRow>
  );
}

/** Display the actual permission host and the exact storage scope separately. */
export function S3Scope({ s3, rootUrl }: { s3: S3Location; rootUrl: string }) {
  const prefix = s3Prefix(s3, rootUrl);
  if (prefix === null) return null;
  return (
    <dl
      data-ui="settings.sync-s3-scope"
      className="grid max-w-[560px] grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 px-2 text-xs leading-4"
    >
      <dt>{translate('settings.syncConnection.host')}</dt>
      <dd className="break-all font-mono">{new URL(rootUrl).host}</dd>
      <dt>{translate('settings.syncConnection.bucket')}</dt>
      <dd className="break-all font-mono">{s3.bucket}</dd>
      <dt>{translate('settings.syncConnection.prefix')}</dt>
      <dd className="whitespace-pre-wrap break-all font-mono" dir="ltr">
        {prefix || translate('settings.syncConnection.bucketRoot')}
      </dd>
    </dl>
  );
}

/** The service determines which endpoint and addressing choices are editable. */
export function S3AddressFields({
  draft,
  mode,
  destination,
  disabled,
  onChange,
}: {
  draft: S3AddressDraft;
  mode: 'create' | 'join' | 'locked';
  destination: ReturnType<typeof s3Destination>;
  disabled: boolean;
  onChange: (draft: S3AddressDraft) => void;
}) {
  const compatible = draft.service === 'compatible';
  const invalid = draft.bucket && draft.region && (!compatible || draft.endpoint) && !destination;
  const errorId = useId();
  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="px-2 text-[13px]">{translate('settings.syncConnection.s3Service')}</legend>
      <div className="max-w-[560px] px-2">
        <CompactSegmentedSelector<'amazon' | 'compatible'>
          columns={2}
          ariaLabel={translate('settings.syncConnection.s3Service')}
          options={[
            { value: 'amazon', label: translate('settings.syncConnection.amazon'), disabled },
            {
              value: 'compatible',
              label: translate('settings.syncConnection.compatible'),
              disabled,
            },
          ]}
          value={draft.service}
          onChange={(service) => {
            if (draft.service !== service)
              onChange({ ...draft, service, endpoint: '', addressing: 'path' });
          }}
        />
      </div>
      <div className="space-y-1">
        {addressFields.map((name) =>
          name === 'endpoint' && !compatible ? null : (
            <S3Field
              key={name}
              name={name}
              disabled={disabled}
              value={draft[name]}
              errorId={invalid ? errorId : undefined}
              onChange={(value) => onChange({ ...draft, [name]: value })}
            />
          )
        )}
        {compatible ? (
          <SettingsControlRow label={translate('settings.syncConnection.addressing')}>
            <CompactSegmentedSelector<'path' | 'virtual'>
              columns={2}
              ariaLabel={translate('settings.syncConnection.addressing')}
              options={[
                { value: 'path', label: translate('settings.syncConnection.path'), disabled },
                { value: 'virtual', label: translate('settings.syncConnection.virtual'), disabled },
              ]}
              value={draft.addressing}
              onChange={(addressing) => {
                if (draft.addressing !== addressing) onChange({ ...draft, addressing });
              }}
            />
          </SettingsControlRow>
        ) : null}
      </div>
      {invalid ? (
        <p id={errorId} role="alert" className={`mx-2 ${settingsErrorClassName}`}>
          {translate('settings.syncConnection.invalidS3Address')}
        </p>
      ) : null}
      {destination ? <S3Scope {...destination} /> : null}
      {mode !== 'locked' ? (
        <p className={hint}>
          {translate(
            mode === 'create'
              ? 'settings.syncConnection.s3CreateHint'
              : 'settings.syncConnection.s3SearchHint'
          )}
        </p>
      ) : null}
    </fieldset>
  );
}

/** Create and rotation use the same masked key fields. Never repopulate them from status. */
export function S3CredentialFields({
  draft,
  disabled,
  onChange,
}: {
  draft: S3CredentialDraft;
  disabled: boolean;
  onChange: (draft: S3CredentialDraft) => void;
}) {
  const errorId = useId();
  const invalid = draft.accessKeyId && draft.secretAccessKey && !s3Credentials(draft);
  return (
    <fieldset className="min-w-0 space-y-1">
      <legend className="px-2 text-[13px]">{translate('settings.syncConnection.s3Keys')}</legend>
      {credentialFields.map((name) => (
        <S3Field
          key={name}
          name={name}
          value={draft[name]}
          disabled={disabled}
          errorId={invalid ? errorId : undefined}
          onChange={(value) => onChange({ ...draft, [name]: value })}
        />
      ))}
      {invalid ? (
        <p id={errorId} role="alert" className={`mx-2 ${settingsErrorClassName}`}>
          {translate('settings.syncConnection.invalidS3Keys')}
        </p>
      ) : null}
      <p className={hint}>{translate('settings.syncConnection.s3AccessHint')}</p>
    </fieldset>
  );
}
