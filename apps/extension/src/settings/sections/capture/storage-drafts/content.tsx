import { RotateCcw } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ProductSelect } from '@sniptale/ui/product-form-controls';
import type { LocalStorageDestination, LocalStoragePolicy } from '../../../../contracts/settings';
import { LOCAL_STORAGE_RETENTION_DAY_OPTIONS } from '../../../../composition/persistence/library-lifecycle';
import { formatBytes } from '../../../../platform/i18n/format-bytes';
import { translate } from '../../../../platform/i18n';
import {
  SettingsControlRow,
  SettingsGroup,
  SettingsStateChoice,
  settingsCompactWorkbenchClassName,
} from '../../../section-surface';
import type { StorageUsageState } from './use-storage-drafts-state';
import type { TrashPolicyFeedback } from './use-storage-policy-state';

const destinationOptions = [
  {
    value: 'temporary' as const,
    get label() {
      return translate('settings.storageDrafts.destinationTemporary');
    },
  },
  {
    value: 'library' as const,
    get label() {
      return translate('settings.storageDrafts.destinationLibrary');
    },
  },
];

const retentionOptions = LOCAL_STORAGE_RETENTION_DAY_OPTIONS.map((days) => ({
  value: String(days),
  get label() {
    return `${days} ${translate('settings.storageDrafts.daySuffix')}`;
  },
}));

export type LocalDataErasureStatus = { kind: 'error' | 'success'; message: string } | null;

type StorageDraftsContentProps = {
  busy: boolean;
  localDataStatus?: LocalDataErasureStatus;
  onDeleteAllRequest(): void;
  onDeleteExpiredRequest(): void;
  onDeleteLocalDataRequest?: () => void;
  onResetRequest?: () => void;
  policy: LocalStoragePolicy;
  policyLoaded: boolean;
  retryTrashPolicy(): void;
  retryUsage?: () => void | Promise<void>;
  trashPolicyFeedback: TrashPolicyFeedback;
  updatePolicy(patch: Partial<LocalStoragePolicy>): Promise<void>;
  usage: StorageUsageState | null;
  usageLoadFailed?: boolean;
  usageLoading?: boolean;
  view: 'drafts' | 'storage';
};

export function StorageDraftsContent(props: StorageDraftsContentProps) {
  if (props.view === 'storage') {
    return (
      <div className={settingsCompactWorkbenchClassName}>
        <StorageUsageSection {...props} />
      </div>
    );
  }
  return (
    <div className={`${settingsCompactWorkbenchClassName} space-y-4`}>
      <NewItemsSection {...props} />
      <RetentionSection {...props} />
      <TrashRetentionSection {...props} />
      {props.onResetRequest ? (
        <div className="flex flex-wrap items-center gap-2 px-2 pt-1">
          <ProductActionButton
            compact
            tone="secondary"
            type="button"
            disabled={props.busy}
            onClick={props.onResetRequest}
          >
            <RotateCcw aria-hidden="true" size={14} />
            {translate('settings.storageDrafts.resetDefaults')}
          </ProductActionButton>
        </div>
      ) : null}
    </div>
  );
}

function NewItemsSection(
  props: Pick<StorageDraftsContentProps, 'busy' | 'policy' | 'updatePolicy'>
) {
  const categories = [
    {
      key: 'defaultDestination',
      label: translate('settings.storageDrafts.destinationLabel'),
      value: props.policy.defaultDestination,
    },
    {
      key: 'recordingDestination',
      label: translate('settings.storageDrafts.recordingDestination'),
      value: props.policy.recordingDestination ?? props.policy.defaultDestination,
    },
    {
      key: 'webSnapshotDestination',
      label: translate('settings.storageDrafts.webSnapshotDestination'),
      value: props.policy.webSnapshotDestination ?? 'library',
    },
  ] as const;
  return (
    <SettingsGroup title={translate('settings.storageDrafts.newItemsTitle')}>
      {categories.map(({ key, label, value }) => (
        <SettingsControlRow key={key} label={label}>
          <ProductSelect<LocalStorageDestination>
            aria-label={label}
            containerClassName="settings-compact-select-shell"
            disabled={props.busy}
            value={value}
            options={destinationOptions}
            onChange={(destination) => props.updatePolicy({ [key]: destination })}
          />
        </SettingsControlRow>
      ))}
    </SettingsGroup>
  );
}

function RetentionSection(
  props: Pick<StorageDraftsContentProps, 'busy' | 'policy' | 'updatePolicy'>
) {
  return (
    <SettingsGroup title={translate('settings.storageDrafts.cleanupTitle')}>
      <SettingsStateChoice
        label={translate('settings.storageDrafts.cleanupEnabled')}
        value={props.policy.cleanupEnabled}
        disabled={props.busy}
        onChange={(cleanupEnabled) => {
          void props.updatePolicy({ cleanupEnabled });
        }}
      />
      {!props.policy.cleanupEnabled ? (
        <p
          role="status"
          className={[
            'max-w-[560px] rounded-[4px] border px-2.5 py-1.5 text-xs leading-4',
            'border-[color:color-mix(in_srgb,var(--sniptale-color-warning)_30%,transparent)]',
            'bg-[color:color-mix(in_srgb,var(--sniptale-color-warning)_8%,transparent)]',
            'text-[var(--sniptale-color-warning)]',
          ].join(' ')}
        >
          {translate('settings.storageDrafts.cleanupDisabledWarning')}
        </p>
      ) : null}
      <RetentionRow
        disabled={props.busy || !props.policy.cleanupEnabled}
        indented
        label={translate('settings.storageDrafts.ordinaryRetention')}
        value={props.policy.draftRetentionDays}
        onChange={(value) => props.updatePolicy({ draftRetentionDays: value })}
      />
      <RetentionRow
        disabled={props.busy || !props.policy.cleanupEnabled}
        indented
        label={translate('settings.storageDrafts.videoRetention')}
        value={props.policy.videoDraftRetentionDays}
        onChange={(value) => props.updatePolicy({ videoDraftRetentionDays: value })}
      />
    </SettingsGroup>
  );
}

function TrashRetentionSection(
  props: Pick<
    StorageDraftsContentProps,
    'busy' | 'policy' | 'retryTrashPolicy' | 'trashPolicyFeedback' | 'updatePolicy'
  >
) {
  const enabled = props.policy.trashCleanupEnabled ?? false;
  return (
    <SettingsGroup title={translate('settings.storageDrafts.trashTitle')}>
      <SettingsStateChoice
        label={translate('settings.storageDrafts.trashCleanupEnabled')}
        value={enabled}
        disabled={props.busy}
        onChange={(trashCleanupEnabled) => {
          void props.updatePolicy({ trashCleanupEnabled });
        }}
      />
      <RetentionRow
        disabled={props.busy || !enabled}
        indented
        label={translate('settings.storageDrafts.trashRetention')}
        value={props.policy.trashRetentionDays ?? 30}
        onChange={(value) => props.updatePolicy({ trashRetentionDays: value })}
      />
      {props.trashPolicyFeedback === 'error' ? (
        <div
          className={[
            'flex max-w-[560px] flex-wrap items-center gap-2 rounded-[4px] border px-2.5 py-1.5 text-xs',
            'border-[color:color-mix(in_srgb,var(--sniptale-color-danger)_30%,transparent)]',
            'bg-[color:color-mix(in_srgb,var(--sniptale-color-danger)_8%,transparent)]',
            'text-[var(--sniptale-color-danger)]',
          ].join(' ')}
          role="alert"
        >
          <span>{translate('settings.storageDrafts.trashSaveFailed')}</span>
          <ProductActionButton
            compact
            tone="secondary"
            disabled={props.busy}
            onClick={props.retryTrashPolicy}
          >
            {translate('settings.storageDrafts.retry')}
          </ProductActionButton>
        </div>
      ) : null}
    </SettingsGroup>
  );
}

function RetentionRow(props: {
  disabled: boolean;
  indented?: boolean;
  label: string;
  onChange(value: number): Promise<void>;
  value: number;
}) {
  return (
    <SettingsControlRow label={props.label} {...(props.indented ? { indented: true } : {})}>
      <ProductSelect<string>
        aria-label={props.label}
        containerClassName="settings-compact-select-shell"
        disabled={props.disabled}
        value={String(props.value)}
        options={retentionOptions}
        onChange={(value) => props.onChange(Number(value))}
      />
    </SettingsControlRow>
  );
}

function StorageUsageSection(
  props: Pick<
    StorageDraftsContentProps,
    | 'busy'
    | 'localDataStatus'
    | 'onDeleteLocalDataRequest'
    | 'retryUsage'
    | 'usage'
    | 'usageLoadFailed'
    | 'usageLoading'
  >
) {
  const statusColor =
    props.localDataStatus?.kind === 'success'
      ? 'text-[var(--sniptale-color-success)]'
      : 'text-[var(--sniptale-color-danger)]';
  return (
    <SettingsGroup title={translate('settings.storageDrafts.usageTitle')}>
      <div className="px-2">
        {props.usage ? (
          <UsageGrid usage={props.usage} />
        ) : props.usageLoadFailed ? (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-3 text-sm text-[var(--sniptale-color-danger)]"
          >
            <span>{translate('settings.storageDrafts.error')}</span>
            {props.retryUsage ? (
              <ProductActionButton
                compact
                tone="secondary"
                type="button"
                disabled={Boolean(props.usageLoading)}
                onClick={() => void props.retryUsage?.()}
              >
                {translate('settings.storageDrafts.retry')}
              </ProductActionButton>
            ) : null}
          </div>
        ) : (
          <p role="status" className="text-sm text-[var(--sniptale-color-text-secondary)]">
            {translate('settings.storageDrafts.loading')}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-2 px-2 pt-2">
        <ProductActionButton
          compact
          tone="danger"
          type="button"
          disabled={props.busy}
          onClick={props.onDeleteLocalDataRequest}
        >
          {translate('settings.storageDrafts.privacyLink')}
        </ProductActionButton>
      </div>
      {props.localDataStatus ? (
        <p
          role={props.localDataStatus.kind === 'error' ? 'alert' : 'status'}
          className={`px-2 pt-1 text-xs font-medium leading-4 ${statusColor}`}
        >
          {props.localDataStatus.message}
        </p>
      ) : null}
    </SettingsGroup>
  );
}

function UsageGrid({ usage }: { usage: StorageUsageState }) {
  const rows = [
    [translate('settings.storageDrafts.totalUsage'), usage.total],
    [translate('settings.storageDrafts.libraryUsage'), usage.library],
    [translate('settings.storageDrafts.draftsUsage'), usage.drafts],
    [translate('settings.storageDrafts.availableUsage'), usage.available],
  ] as const;
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-2.5 sm:grid-cols-4">
      {rows.map(([label, value]) => (
        <div key={label} className="min-h-7">
          <dt className="text-xs leading-4 text-[var(--sniptale-color-text-secondary)]">{label}</dt>
          <dd
            className={[
              'mt-0.5 text-[14px] leading-5 font-medium tabular-nums',
              'text-[var(--sniptale-color-text-primary)]',
            ].join(' ')}
          >
            {formatBytes(value)}
          </dd>
        </div>
      ))}
    </dl>
  );
}
