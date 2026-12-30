import { ShieldAlert } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';

import { translate } from '../../../../platform/i18n';
import {
  SettingsGroup,
  settingsCompactWorkbenchClassName,
  settingsSectionClassName,
} from '../../../section-surface';
import { DelayedSettingsCenteredLoadingState } from '../../../section-surface/loading-state';
import { useNativeAppSectionController } from './controller';
import { NativeConnectionView } from './connection';

function NativeAppErrorPanel({ error }: { error: string | null }) {
  if (!error) {
    return null;
  }
  return (
    <div
      role="alert"
      className={[
        settingsCompactWorkbenchClassName,
        'flex items-start gap-2.5 rounded-[4px] border px-3 py-2',
        'border-[color:color-mix(in_srgb,var(--sniptale-color-danger)_28%,transparent)]',
        'bg-[color:color-mix(in_srgb,var(--sniptale-color-danger)_6%,transparent)]',
        'text-[13px] leading-[18px] text-[var(--sniptale-color-danger)]',
      ].join(' ')}
    >
      <ShieldAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
      <p className="m-0">{error}</p>
    </div>
  );
}

function NativeAppPermissionGate(props: { loading: boolean; onEnable: () => void }) {
  return (
    <SettingsGroup
      className={settingsCompactWorkbenchClassName}
      title={translate('settings.nativeApp.permissionRequiredTitle')}
      description={translate('settings.nativeApp.permissionRequiredDescription')}
    >
      <div className="flex flex-wrap items-center gap-2 px-2 pt-1">
        <ProductActionButton
          type="button"
          compact
          tone="primary"
          disabled={props.loading}
          onClick={props.onEnable}
        >
          {translate(
            props.loading
              ? 'settings.nativeApp.permissionChecking'
              : 'settings.nativeApp.permissionEnable'
          )}
        </ProductActionButton>
      </div>
    </SettingsGroup>
  );
}

export function NativeAppSection(_props: { onViewChange?: (view: string) => void; view?: string }) {
  const controller = useNativeAppSectionController();

  if (controller.permissionGranted === null) {
    return (
      <section className={settingsSectionClassName}>
        <NativeAppErrorPanel error={controller.error} />
        {controller.loading ? (
          <DelayedSettingsCenteredLoadingState />
        ) : (
          <ProductActionButton
            type="button"
            compact
            tone="primary"
            onClick={() => void controller.retryLoad()}
          >
            {translate('settings.nativeApp.reconnect')}
          </ProductActionButton>
        )}
      </section>
    );
  }

  if (controller.permissionGranted !== true) {
    return (
      <section className={settingsSectionClassName}>
        <NativeAppErrorPanel error={controller.error} />
        <NativeAppPermissionGate
          loading={controller.loading}
          onEnable={() => {
            void controller.requestPermission();
          }}
        />
      </section>
    );
  }

  return (
    <section className={settingsSectionClassName}>
      <NativeAppErrorPanel error={controller.error} />
      <NativeConnectionView
        busy={controller.loading}
        status={controller.status}
        onAction={(operation) => {
          void controller.handleRuntimeAction(operation, controller.status?.appIdentity?.clientId);
        }}
      />
      <div className={`${settingsCompactWorkbenchClassName} space-y-1.5 px-2`}>
        <p className="text-[13px] leading-[18px] text-[var(--sniptale-color-text-secondary)]">
          {translate('settings.nativeApp.desktopSettingsOnly')}
        </p>
        <p className="text-xs leading-4 text-[var(--sniptale-color-text-muted)]">
          {translate('settings.nativeApp.privacyCopy')}
        </p>
      </div>
    </section>
  );
}
