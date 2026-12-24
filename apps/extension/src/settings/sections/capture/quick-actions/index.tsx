import { Info } from 'lucide-react';
import { useRef, useState } from 'react';
import { normalizePageLaunchPreferences } from '../../../../contracts/page-launch';
import type { SettingsRoute } from '../../../../platform/navigation/extension-pages/settings-route/codec';
import { getSettingsRouteHref, navigateWithinSettings } from '../../../runtime/route-navigation';
import {
  SettingsGroup,
  SettingsStateChoice,
  settingsCompactWorkbenchClassName,
  settingsModalClassName,
  settingsSectionClassName,
} from '../../../section-surface';
import { settingsErrorClassName } from '../../../section-surface/classes';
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

  const launcherHint = [
    translate('settings.appearance.pageLauncher') + ':',
    translate('shared.ui.stateChoice.off') + '.',
    translate('settings.navigation.interfaceBrowser'),
  ].join(' ');

  return (
    <div className={settingsSectionClassName}>
      <div className={settingsCompactWorkbenchClassName}>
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
            labelAccessory={
              hasLoaded && !placements.enabled ? (
                <a
                  title={launcherHint}
                  aria-label={launcherHint}
                  href={getSettingsRouteHref(interfaceRoute)}
                  className="inline-flex size-5 items-center justify-center hover:text-[var(--sniptale-color-accent)]"
                  onClick={(event) => {
                    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                    event.preventDefault();
                    navigateWithinSettings(interfaceRoute);
                  }}
                >
                  <Info size={13} aria-hidden="true" />
                </a>
              ) : undefined
            }
            onChange={(nextValue) => {
              void updatePlacement('quickActionsCorner', nextValue);
            }}
          />
          {placementFailed ? (
            <p role="alert" className={settingsErrorClassName}>
              {translate('content.pageLauncher.failed')}
            </p>
          ) : null}
        </SettingsGroup>

        <QuickActionsAfterCaptureGroup />
      </div>

      <QuickActionsList state={state} viewportPresets={settings.viewportPresets} />
      <QuickActionsEditor state={state} viewportPresets={settings.viewportPresets} />

      <ProductConfirmDialog
        dialogClassName={settingsModalClassName}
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
