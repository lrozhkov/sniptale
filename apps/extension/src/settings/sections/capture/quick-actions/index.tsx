import { useRef, useState } from 'react';
import { normalizePageLaunchPreferences } from '../../../../contracts/page-launch';
import {
  buildSettingsRouteUrl,
  type SettingsRoute,
} from '../../../../platform/navigation/extension-pages/settings-route/codec';
import {
  SettingsGroup,
  SettingsStateChoice,
  settingsSectionClassName,
} from '../../../section-surface';
import { useSettingsStore } from '../../../runtime/store/useSettingsStore';
import { translate } from '../../../../platform/i18n';
import { getQuickActionDisplayName } from '../../../../features/quick-actions-presets/catalog';
import { ProductConfirmDialog } from '@sniptale/ui/product-feedback/confirm-dialog';
import { QuickActionsAfterCaptureGroup } from './after-capture';
import { QuickActionsEditor } from './editor';
import { QuickActionsList } from './list';
import { useQuickActionsController as useQuickActionsSection } from './controller';

function getDeleteActionMessage(name: string | undefined): string {
  return [
    translate('settings.quickActions.deleteActionMessagePrefix'),
    `"${name ?? ''}"${translate('settings.quickActions.deleteActionMessageSuffix')}`,
  ].join(' ');
}

function getRouteHref(route: SettingsRoute): string {
  const url = buildSettingsRouteUrl(globalThis.location.href, route);
  return `${url.search}${url.hash}`;
}

function navigateWithinSettings(route: SettingsRoute) {
  const nextUrl = buildSettingsRouteUrl(globalThis.location.href, route);
  globalThis.history.pushState(null, '', nextUrl);
  globalThis.dispatchEvent(new PopStateEvent('popstate'));
}

type QuickActionsPlacementKey = 'quickActionsPopup' | 'quickActionsCorner';

export function QuickActionsSection() {
  const { settings, updateSettings, hasLoaded } = useSettingsStore();
  const placements = normalizePageLaunchPreferences(settings.pageLaunch);
  const [pendingPlacements, setPendingPlacements] = useState<
    Partial<Record<QuickActionsPlacementKey, boolean>>
  >({});
  const [placementFailed, setPlacementFailed] = useState(false);
  const placementWriteQueueRef = useRef<Promise<void>>(Promise.resolve());
  const placementRequestIdRef = useRef<Record<QuickActionsPlacementKey, number>>({
    quickActionsPopup: 0,
    quickActionsCorner: 0,
  });
  const popupEnabled = pendingPlacements.quickActionsPopup ?? placements.quickActionsPopup;
  const cornerEnabled = pendingPlacements.quickActionsCorner ?? placements.quickActionsCorner;

  const updatePlacement = async (key: QuickActionsPlacementKey, nextValue: boolean) => {
    const currentValue = pendingPlacements[key] ?? placements[key];
    if (!hasLoaded || currentValue === nextValue) return;

    const requestId = placementRequestIdRef.current[key] + 1;
    placementRequestIdRef.current[key] = requestId;
    setPlacementFailed(false);
    setPendingPlacements((current) => ({ ...current, [key]: nextValue }));

    const writeTask = placementWriteQueueRef.current.then(async () => {
      try {
        await updateSettings({ pageLaunch: { [key]: nextValue } });
      } catch {
        if (placementRequestIdRef.current[key] === requestId) {
          setPlacementFailed(true);
        }
      } finally {
        if (placementRequestIdRef.current[key] === requestId) {
          setPendingPlacements((current) => {
            if (!(key in current)) return current;
            const next = { ...current };
            delete next[key];
            return next;
          });
        }
      }
    });
    placementWriteQueueRef.current = writeTask;
    await writeTask;
  };
  const state = useQuickActionsSection();
  const handleConfirmDelete = async () => {
    if (!state.confirmDelete) {
      return;
    }

    await state.handleDelete(state.confirmDelete.id);
    state.setConfirmDelete(null);
  };
  const interfaceRoute: SettingsRoute = { section: 'interface-browser', view: 'interface' };

  return (
    <div className={settingsSectionClassName}>
      <SettingsGroup title={translate('windowHeader.placement')}>
        <SettingsStateChoice
          label={translate('settings.quickActions.placementPopup')}
          value={popupEnabled}
          disabled={!hasLoaded}
          onChange={(nextValue) => {
            void updatePlacement('quickActionsPopup', nextValue);
          }}
        />
        <SettingsStateChoice
          label={translate('settings.quickActions.placementCorner')}
          value={cornerEnabled}
          disabled={!hasLoaded}
          onChange={(nextValue) => {
            void updatePlacement('quickActionsCorner', nextValue);
          }}
        />
        {hasLoaded && !placements.enabled ? (
          <p
            role="status"
            className="max-w-[560px] px-2 text-xs leading-4 text-[var(--sniptale-color-text-secondary)]"
          >
            {translate('settings.appearance.pageLauncher')}:{' '}
            {translate('shared.ui.stateChoice.off')}.{' '}
            <a
              href={getRouteHref(interfaceRoute)}
              className="text-[var(--sniptale-color-text-primary)] underline underline-offset-2 hover:opacity-80"
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                navigateWithinSettings(interfaceRoute);
              }}
            >
              {translate('settings.navigation.interfaceBrowser')}
            </a>
          </p>
        ) : null}
        {placementFailed ? (
          <p role="alert" className="px-2 text-xs text-[var(--sniptale-color-danger)]">
            {translate('content.pageLauncher.failed')}
          </p>
        ) : null}
      </SettingsGroup>

      <QuickActionsAfterCaptureGroup />

      <QuickActionsList state={state} viewportPresets={settings.viewportPresets} />
      <QuickActionsEditor state={state} viewportPresets={settings.viewportPresets} />

      <ProductConfirmDialog
        isOpen={Boolean(state.confirmDelete)}
        title={translate('settings.quickActions.deleteActionTitle')}
        message={getDeleteActionMessage(
          state.confirmDelete ? getQuickActionDisplayName(state.confirmDelete) : undefined
        )}
        confirmText={translate('common.actions.delete')}
        cancelText={translate('common.actions.cancel')}
        onConfirm={handleConfirmDelete}
        onCancel={() => state.setConfirmDelete(null)}
        isLoading={state.isLoading}
      />
    </div>
  );
}
