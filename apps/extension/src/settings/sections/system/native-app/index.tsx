import { Cable, ShieldAlert } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';

import { translate } from '../../../../platform/i18n';
import {
  SettingsGroup,
  settingsCompactWorkbenchClassName,
  settingsPanelClassName,
  settingsSectionClassName,
} from '../../../section-surface';
import { DelayedSettingsCenteredLoadingState } from '../../../section-surface/loading-state';
import { useNativeAppSectionController } from './controller';
import { NativeConnectionView } from './connection';

const permissionIconClassName = [
  'flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px]',
  'border border-[var(--sniptale-color-border-soft)]',
  'bg-[var(--sniptale-color-surface-canvas)]',
  'text-[var(--sniptale-color-text-secondary)]',
].join(' ');

function NativeAppErrorPanel({ error }: { error: string | null }) {
  if (!error) {
    return null;
  }
  return (
    <div
      role="alert"
      className={[
        settingsCompactWorkbenchClassName,
        settingsPanelClassName,
        'flex items-start gap-2.5 text-[13px] leading-[18px] text-[var(--sniptale-color-danger)]',
      ].join(' ')}
    >
      <ShieldAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
      <p className="m-0">{error}</p>
    </div>
  );
}

function NativeAppPermissionGate(props: { loading: boolean; onEnable: () => void }) {
  return (
    <div className="w-full max-w-[560px]">
      <SettingsGroup>
        <div className="space-y-3 px-2 py-1">
          <div className="flex items-start gap-3">
            <div className={permissionIconClassName}>
              <Cable size={18} aria-hidden="true" />
            </div>
            <div className="min-w-0 space-y-1">
              <h2 className="text-[14px] leading-5 font-medium text-[var(--sniptale-color-text-primary)]">
                {translate('settings.nativeApp.permissionRequiredTitle')}
              </h2>
              <p className="text-[13px] leading-[18px] text-[var(--sniptale-color-text-secondary)]">
                {translate('settings.nativeApp.permissionRequiredDescription')}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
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
        </div>
      </SettingsGroup>
    </div>
  );
}

export function NativeAppSection(_props: { onViewChange?: (view: string) => void; view?: string }) {
  const controller = useNativeAppSectionController();

  if (controller.permissionGranted === null) {
    return (
      <section className={settingsSectionClassName}>
        <NativeAppErrorPanel error={controller.error} />
        <DelayedSettingsCenteredLoadingState />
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
