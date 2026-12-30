import { settingsInsetSurfaceClassName } from '../../../../section-surface/classes';
import { RefreshCw } from 'lucide-react';

import type { NativeAppRuntimeStatus } from '../../../../../contracts/native-app/runtime';
import type { NativePlatform } from '../../../../../contracts/native-app';
import { translate } from '../../../../../platform/i18n';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { StatusRow } from '../../../../../ui/compact-inspector-controls';
import {
  SettingsGroup,
  settingsMetaLabelClassName,
  settingsNeutralBadgeClassName,
  settingsSuccessBadgeClassName,
} from '../../../../section-surface';
import { getNativeConnectionView } from './state-labels';
import { normalizeNativeAppError, normalizeNativeSettingsWarning } from './error-copy';
import type { NativeRuntimeOperation } from '../types';

function formatNativePlatform(platform: NativePlatform): string {
  const platformLabel =
    platform.kind === 'windows'
      ? translate('settings.nativeApp.platformWindows')
      : platform.kind === 'macos'
        ? translate('settings.nativeApp.platformMacos')
        : translate('settings.nativeApp.platformLinux');
  return `${platformLabel} ${platform.version}`;
}

function NativeStatusActions(props: {
  reconnect: boolean;
  busy?: boolean;
  onAction: (operation: NativeRuntimeOperation) => void;
  status: NativeAppRuntimeStatus | null;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {props.reconnect ? (
        <ProductActionButton
          type="button"
          compact
          tone="secondary"
          disabled={props.busy}
          aria-busy={props.busy || undefined}
          onClick={() => props.onAction('reconnect')}
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          {translate('settings.nativeApp.reconnect')}
        </ProductActionButton>
      ) : null}
      {props.status?.connectionState === 'trust-required' && props.status.appIdentity ? (
        <ProductActionButton
          type="button"
          compact
          tone="primary"
          disabled={props.busy}
          aria-busy={props.busy || undefined}
          onClick={() => props.onAction('trust-client')}
        >
          {translate('settings.nativeApp.trustClient')}
        </ProductActionButton>
      ) : null}
      {props.status?.appIdentity && props.status.connectionState !== 'trust-required' ? (
        <ProductActionButton
          type="button"
          compact
          tone="secondary"
          disabled={props.busy}
          aria-busy={props.busy || undefined}
          onClick={() => props.onAction('forget-client')}
        >
          {translate('settings.nativeApp.forgetClient')}
        </ProductActionButton>
      ) : null}
    </div>
  );
}

function NativeStatusWarnings({ status }: { status: NativeAppRuntimeStatus | null }) {
  if (!status?.warnings.length) {
    return null;
  }
  let deferredQuality = false;
  const messages = new Set<string>();
  for (const warning of status.warnings) {
    if (warning.code === 'deferred-evaluation' && warning.field === 'video.effectiveQuality') {
      deferredQuality = true;
    } else {
      messages.add(normalizeNativeSettingsWarning(warning));
    }
  }
  return (
    <>
      {deferredQuality ? (
        <p className="m-0 text-[13px] leading-[18px] text-[var(--sniptale-color-text-secondary)]">
          {translate('settings.nativeApp.deferredQuality')}
        </p>
      ) : null}
      {messages.size > 0 ? (
        <div
          className={[
            'space-y-1.5 rounded-[4px] border px-3 py-2',
            'border-[color:color-mix(in_srgb,var(--sniptale-color-warning)_28%,transparent)]',
            'bg-[color:color-mix(in_srgb,var(--sniptale-color-warning)_6%,transparent)]',
          ].join(' ')}
        >
          <p className={settingsMetaLabelClassName}>{translate('settings.nativeApp.warnings')}</p>
          {Array.from(messages).map((warning) => (
            <p
              key={warning}
              className="m-0 text-[13px] leading-[18px] text-[var(--sniptale-color-warning)]"
            >
              {warning}
            </p>
          ))}
        </div>
      ) : null}
    </>
  );
}

function NativeOperationError({ status }: { status: NativeAppRuntimeStatus | null }) {
  const operationError = status?.lastOperationError;
  if (!operationError) {
    return null;
  }
  const messageKey =
    operationError.operation === 'screenshot'
      ? 'settings.nativeApp.operationErrorScreenshot'
      : 'settings.nativeApp.operationErrorGeneric';
  return (
    <div
      role="alert"
      className={[
        'space-y-1 rounded-[4px] border px-3 py-2 text-[13px] leading-[18px]',
        'border-[color:color-mix(in_srgb,var(--sniptale-color-danger)_28%,transparent)]',
        'bg-[color:color-mix(in_srgb,var(--sniptale-color-danger)_6%,transparent)]',
        'text-[var(--sniptale-color-danger)]',
      ].join(' ')}
    >
      <p className={settingsMetaLabelClassName}>
        {translate('settings.nativeApp.operationErrorTitle')}
      </p>
      <p className="m-0">{normalizeNativeAppError(null, messageKey)}</p>
    </div>
  );
}

function NativeStatusDetails({ status }: { status: NativeAppRuntimeStatus | null }) {
  if (!status?.install) {
    return null;
  }
  const limits = status.capabilities?.limits;
  return (
    <div className="sniptale-parameter-stack w-full max-w-[720px]">
      <StatusRow
        label={translate('settings.nativeApp.autostartStatus')}
        value={
          status.install.autostart.enabled
            ? translate('settings.nativeApp.enabled')
            : translate('settings.nativeApp.disabled')
        }
      />
      <StatusRow
        label={translate('settings.nativeApp.capabilityLimits')}
        value={limits ? `${limits.maxWidth}x${limits.maxHeight} · ${limits.maxFps} FPS` : '-'}
      />
    </div>
  );
}

export function NativeStatusPanel(props: {
  busy?: boolean;
  onAction: (operation: NativeRuntimeOperation) => void;
  status: NativeAppRuntimeStatus | null;
}) {
  const { status } = props;
  const view = getNativeConnectionView(status);
  const connected = view.state === 'connected';
  const install = status?.appIdentity && !view.pending ? status.install : null;
  const connectionError = !view.pending && !view.recovery && status?.error?.message;
  return (
    <SettingsGroup
      title={translate('settings.nativeApp.statusTitle')}
      actions={
        <NativeStatusActions
          reconnect={view.reconnect}
          busy={props.busy ?? false}
          onAction={props.onAction}
          status={status}
        />
      }
    >
      <div className="space-y-3 px-2 pt-1">
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span
              role="status"
              className={connected ? settingsSuccessBadgeClassName : settingsNeutralBadgeClassName}
            >
              {translate(view.label)}
            </span>
            <p className="m-0 max-w-3xl text-[13px] leading-[18px] text-[var(--sniptale-color-text-secondary)]">
              {view.recovery
                ? translate(view.recovery)
                : install
                  ? `${formatNativePlatform(install.platform)} · ${install.appVersion}`
                  : view.pending
                    ? null
                    : translate('settings.nativeApp.statusMissing')}
            </p>
          </div>
          {view.selection ? (
            <p className="m-0 text-[13px] leading-[18px]">{translate(view.selection)}</p>
          ) : null}
          {connectionError ? (
            <p
              role="alert"
              className="text-[13px] leading-[18px] text-[var(--sniptale-color-danger)]"
            >
              {normalizeNativeAppError(
                connectionError,
                view.state === 'error'
                  ? 'settings.nativeApp.connectionFailed'
                  : 'settings.nativeApp.actionError'
              )}
            </p>
          ) : null}
        </div>
        {status?.connectionState === 'trust-required' && status.appIdentity ? (
          <div
            className={[
              'space-y-1.5 rounded-[4px] border border-[var(--sniptale-color-border-soft)] px-3 py-2',
              settingsInsetSurfaceClassName,
              'text-[13px] leading-[18px]',
            ].join(' ')}
          >
            <p className="m-0">{translate('settings.nativeApp.trustDescription')}</p>
            <p className="m-0 break-all font-mono text-xs text-[var(--sniptale-color-text-secondary)]">
              {status.appIdentity.clientId}
            </p>
          </div>
        ) : null}
        {install ? <NativeStatusDetails status={status} /> : null}
        {connected && status?.capabilities?.renderJobs ? (
          <p className="text-[13px] leading-[18px] text-[var(--sniptale-color-text-secondary)]">
            {translate('settings.nativeApp.backgroundExport')}
          </p>
        ) : null}
        <NativeOperationError status={status} />
        <NativeStatusWarnings status={status} />
      </div>
    </SettingsGroup>
  );
}
