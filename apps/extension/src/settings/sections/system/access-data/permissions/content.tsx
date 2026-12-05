import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { getControlSecondaryButtonClassName } from '@sniptale/ui/control-language';

import { translate } from '../../../../../platform/i18n';
import { CompactSegmentedSelector } from '../../../../../ui/compact-inspector-controls/control-renderers';
import { settingsSectionClassName } from '../../../../section-surface';
import { getPermissionContent, type PermissionInfo, type PermissionState } from './permissions-lib';
import { RequiredManifestPermissionDisclosureList } from './required-disclosure-list';
import { DISABLED_PERMISSION_BORDER_CLASS_NAME } from './content.constants.ts';

const requestButtonClassName = [
  getControlSecondaryButtonClassName({ density: 'compact' }),
  DISABLED_PERMISSION_BORDER_CLASS_NAME,
].join(' ');

const permissionCardClassName = [
  'flex flex-wrap items-center justify-between gap-3 border-b px-3 py-2 transition-colors last:border-b-0',
  'border-[var(--sniptale-color-border-soft)] hover:bg-[var(--sniptale-color-surface-hover)]',
].join(' ');

const revokeButtonClassName = getControlSecondaryButtonClassName({
  density: 'compact',
  tone: 'danger',
});

const permissionIconClassName = [
  'flex h-7 w-7 flex-shrink-0 items-center justify-center',
  'text-[var(--sniptale-color-text-secondary)]',
].join(' ');

const statusBadgeBaseClassName = [
  'inline-flex shrink-0 items-center gap-1 rounded-[4px] border px-1.5 py-0.5',
  'text-[11px] font-medium leading-4',
].join(' ');

const mediaStatusNoticeClassName = [
  'rounded-[4px] border',
  'border-[color:color-mix(in_srgb,var(--sniptale-color-success)_28%,transparent)]',
  'bg-[color:color-mix(in_srgb,var(--sniptale-color-success)_6%,transparent)]',
  'px-3 py-2 text-xs leading-4 text-[var(--sniptale-color-success)]',
].join(' ');

const mediaErrorNoticeClassName = [
  'rounded-[4px] border',
  'border-[color:color-mix(in_srgb,var(--sniptale-color-danger)_28%,transparent)]',
  'bg-[color:color-mix(in_srgb,var(--sniptale-color-danger)_6%,transparent)]',
  'px-3 py-2 text-xs leading-4 text-[var(--sniptale-color-danger)]',
].join(' ');

function StatusBadge(props: {
  content: ReturnType<typeof getPermissionContent>;
  state: PermissionState;
}) {
  const Icon = props.content.badgeIcon;

  return (
    <span
      data-ui="settings.permissions.status-badge"
      data-state={props.state}
      className={`${statusBadgeBaseClassName} ${props.content.badgeTone}`}
    >
      {Icon ? <Icon size={11} aria-hidden="true" className="shrink-0" /> : null}
      <span>{props.content.badgeText}</span>
    </span>
  );
}

function RequestButton(props: { children?: string; disabled?: boolean; onClick: () => void }) {
  return (
    <ProductActionButton
      compact
      tone="secondary"
      onClick={props.onClick}
      disabled={props.disabled}
      className={requestButtonClassName}
    >
      {props.children ?? translate('settings.permissions.allowButton')}
    </ProductActionButton>
  );
}

function SiteAccessModeSelector(props: {
  onRequestPermission: (id: string) => void;
  onRevokePermission: (id: string) => void;
  permission: PermissionInfo;
}) {
  const currentMode = props.permission.state === 'granted' ? 'all' : 'ask';

  return (
    <div className="shrink-0" data-ui="settings.permissions.site-access-mode">
      <CompactSegmentedSelector
        ariaLabel={translate('settings.permissions.siteAccessModeLabel')}
        columns={2}
        value={currentMode}
        options={[
          {
            value: 'ask',
            label: translate('settings.permissions.siteAccessAskMode'),
          },
          {
            value: 'all',
            label: translate('settings.permissions.siteAccessAllSitesMode'),
          },
        ]}
        onChange={(next) => {
          if (next === currentMode) return;
          if (next === 'all') {
            props.onRequestPermission(props.permission.id);
          } else {
            props.onRevokePermission(props.permission.id);
          }
        }}
      />
    </div>
  );
}

function OptionalPermissionControl(props: {
  onRequest: () => void;
  onRevoke: () => void;
  state: PermissionState;
}) {
  if (props.state === 'granted') {
    return (
      <ProductActionButton
        compact
        tone="danger"
        type="button"
        className={revokeButtonClassName}
        onClick={props.onRevoke}
      >
        {translate('settings.permissions.revokeButton')}
      </ProductActionButton>
    );
  }

  return props.state === 'prompt' ? <RequestButton onClick={props.onRequest} /> : null;
}

function PermissionControl(props: {
  permission: PermissionInfo;
  onRequestPermission: (id: string) => void;
  onRevokePermission: (id: string) => void;
  onOpenMediaSettings?: ((permission: 'microphone' | 'camera') => void) | undefined;
}) {
  const permission = props.permission;
  if (permission.type === 'file' || permission.type === 'chrome') {
    return (
      <OptionalPermissionControl
        state={permission.state}
        onRequest={() => props.onRequestPermission(permission.id)}
        onRevoke={() => props.onRevokePermission(permission.id)}
      />
    );
  }
  if (permission.type === 'origin') {
    return (
      <SiteAccessModeSelector
        permission={permission}
        onRequestPermission={props.onRequestPermission}
        onRevokePermission={props.onRevokePermission}
      />
    );
  }
  const mediaPermission =
    permission.type === 'web' && (permission.id === 'microphone' || permission.id === 'camera')
      ? permission.id
      : null;
  if (mediaPermission && permission.state === 'denied') {
    return (
      <ProductActionButton
        compact
        tone="secondary"
        type="button"
        className={requestButtonClassName}
        data-ui={`settings.permissions.${mediaPermission}.open-browser-settings`}
        onClick={() => props.onOpenMediaSettings?.(mediaPermission)}
      >
        {translate('settings.permissions.openBrowserSettingsButton')}
      </ProductActionButton>
    );
  }
  if (permission.state === 'granted' || permission.state === 'denied') {
    return null;
  }
  if (mediaPermission || permission.state === 'prompt') {
    return <RequestButton onClick={() => props.onRequestPermission(permission.id)} />;
  }
  return null;
}

function PermissionCard(props: {
  onOpenMediaSettings?: ((permission: 'microphone' | 'camera') => void) | undefined;
  onRequestPermission: (id: string) => void;
  onRevokePermission: (id: string) => void;
  permission: PermissionInfo;
}) {
  const content = getPermissionContent(props.permission);
  const PermissionIcon = props.permission.icon;
  const control = (
    <PermissionControl
      permission={props.permission}
      onRequestPermission={props.onRequestPermission}
      onRevokePermission={props.onRevokePermission}
      onOpenMediaSettings={props.onOpenMediaSettings}
    />
  );

  return (
    <div
      className={permissionCardClassName}
      data-ui={`settings.permissions.${props.permission.id}`}
      data-state={props.permission.state}
    >
      <div className="flex min-w-[min(100%,20rem)] flex-1 items-center gap-3">
        <div className={permissionIconClassName}>
          <PermissionIcon size={16} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="mb-0.5 flex flex-wrap items-center gap-2">
            <h3 className="text-[13px] font-medium leading-[18px] text-[var(--sniptale-color-text-primary)]">
              {content.name}
            </h3>
            <StatusBadge state={props.permission.state} content={content} />
          </div>
          <p className="text-xs font-normal leading-4 text-[var(--sniptale-color-text-secondary)]">
            {content.description}
          </p>
        </div>
      </div>

      <div className="flex-shrink-0">{control}</div>
    </div>
  );
}

function PermissionStatusChecks(props: {
  onOpenMediaSettings?: ((permission: 'microphone' | 'camera') => void) | undefined;
  onRequestPermission: (id: string) => void;
  onRevokePermission: (id: string) => void;
  permissions: PermissionInfo[];
}) {
  const extensionPermissions = props.permissions.filter(
    (permission) =>
      permission.type === 'origin' || permission.type === 'chrome' || permission.type === 'file'
  );
  const webPermissions = props.permissions.filter((permission) => permission.type === 'web');
  const groups = [
    { id: 'extension', items: extensionPermissions },
    { id: 'web', items: webPermissions },
  ].filter((group) => group.items.length > 0);

  return (
    <section className="space-y-3" aria-label={translate('settings.permissions.statusChecksTitle')}>
      <p className="text-[13px] leading-[18px] text-[var(--sniptale-color-text-secondary)]">
        {translate('settings.permissions.statusChecksDescription')}
      </p>
      <div className="space-y-3">
        {groups.map((group) => (
          <div
            key={group.id}
            data-ui={`settings.permissions.group.${group.id}`}
            className="overflow-hidden rounded-[4px] border border-[var(--sniptale-color-border-soft)]"
          >
            {group.items.map((permission) => (
              <PermissionCard
                key={permission.id}
                permission={permission}
                onRequestPermission={props.onRequestPermission}
                onRevokePermission={props.onRevokePermission}
                onOpenMediaSettings={props.onOpenMediaSettings}
              />
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}

function PermissionFooterActions(props: {
  onRefresh: () => void;
  onOpenBrowserSettings: () => void;
}) {
  return (
    <div className="mt-3 flex flex-wrap justify-end gap-2">
      <ProductActionButton
        compact
        tone="secondary"
        onClick={props.onOpenBrowserSettings}
        className={requestButtonClassName}
        data-ui="settings.permissions.open-browser-settings"
      >
        {translate('settings.permissions.openBrowserSettingsButton')}
      </ProductActionButton>
      <ProductActionButton
        compact
        tone="secondary"
        onClick={props.onRefresh}
        className={requestButtonClassName}
      >
        {translate('settings.permissions.refreshButton')}
      </ProductActionButton>
    </div>
  );
}

export function PermissionsSectionContent(props: {
  onOpenBrowserSettings: () => void;
  onOpenMediaSettings?: ((permission: 'microphone' | 'camera') => void) | undefined;
  mediaNavigationFailed?: boolean;
  mediaEnableFailed?: boolean;
  mediaRecordingReady?: boolean;
  mediaSessionFailed?: boolean;
  onRefresh: () => void;
  onRequestPermission: (id: string) => void;
  onRevokePermission?: (id: string) => void;
  permissions: PermissionInfo[];
  view?: 'optional' | 'required';
}) {
  const view = props.view ?? 'optional';
  return (
    <div className={`${settingsSectionClassName} w-full max-w-[680px]`}>
      {view === 'optional' ? (
        <>
          {props.mediaRecordingReady ? (
            <p
              role="status"
              data-ui="settings.permissions.recording-ready"
              className={mediaStatusNoticeClassName}
            >
              {translate('settings.permissions.recordingDeviceReady')}
            </p>
          ) : null}
          {props.mediaNavigationFailed ? (
            <p role="alert" className={mediaErrorNoticeClassName}>
              {translate('settings.permissions.openBrowserSettingsFailed')}
            </p>
          ) : null}
          {props.mediaEnableFailed ? (
            <p role="alert" className={mediaErrorNoticeClassName}>
              {translate('settings.permissions.enableRecordingDeviceFailed')}
            </p>
          ) : null}
          {props.mediaSessionFailed ? (
            <p role="alert" className={mediaErrorNoticeClassName}>
              {translate('settings.permissions.recordingAccessSessionFailed')}
            </p>
          ) : null}
          <PermissionStatusChecks
            permissions={props.permissions}
            onRequestPermission={props.onRequestPermission}
            onRevokePermission={props.onRevokePermission ?? (() => undefined)}
            onOpenMediaSettings={props.onOpenMediaSettings}
          />
          <PermissionFooterActions
            onRefresh={props.onRefresh}
            onOpenBrowserSettings={props.onOpenBrowserSettings}
          />
        </>
      ) : (
        <RequiredManifestPermissionDisclosureList />
      )}
    </div>
  );
}
