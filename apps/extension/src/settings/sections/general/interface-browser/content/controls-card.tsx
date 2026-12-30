import { useState } from 'react';
import { translate } from '../../../../../platform/i18n';
import { ProductSelect } from '@sniptale/ui/product-form-controls';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ExternalLink } from 'lucide-react';
import {
  SettingsControlRow,
  SettingsGroup,
  SettingsStateChoice,
} from '../../../../section-surface';
import { settingsErrorClassName } from '../../../../section-surface/classes';
import { openExtensionShortcutsPage } from '../../../../../platform/navigation/extension-pages';

import type { AppearanceSectionState } from './types';
import { InteractionSettings } from './interaction';
import { ThemeChips } from './theme-chips';
import { PaletteEditor } from './palette-editor';

export function AppearanceControlsCard({ state }: { state: AppearanceSectionState }) {
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const updateLaunch = async (patch: Parameters<typeof state.updatePageLaunch>[0]) => {
    if (saving) return;
    setSaving(true);
    setFailed(false);
    try {
      await state.updatePageLaunch(patch);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };
  const hoverDisabled = !state.pageLaunchReady || !state.pageLaunch.enabled || saving;
  const hoverHint =
    state.pageLaunchReady && !state.pageLaunch.enabled
      ? translate('settings.appearance.pageLauncherHoverDisabledHint', state.locale)
      : undefined;

  return (
    <div className="space-y-4">
      <PaletteEditor locale={state.locale}>
        {(paletteControls) => (
          <SettingsGroup
            title={translate('settings.appearance.appearanceGroupTitle', state.locale)}
          >
            <SettingsControlRow
              label={translate('settings.appearance.themePreferenceLabel', state.locale)}
            >
              <ThemeChips state={state} />
            </SettingsControlRow>
            {state.preferenceFailed ? (
              <p role="alert" className={settingsErrorClassName}>
                {translate('settings.appearance.palette.modeFailed', state.locale)}
              </p>
            ) : null}
            {paletteControls}

            <SettingsControlRow
              label={translate('settings.appearance.languagePreferenceLabel', state.locale)}
            >
              <ProductSelect
                id="settings-interface-language"
                containerClassName="settings-compact-select-shell"
                value={state.languagePreference}
                onChange={state.setLanguagePreference}
                options={state.localeOptions}
                aria-label={translate('settings.appearance.languageSelectAriaLabel', state.locale)}
              />
            </SettingsControlRow>
          </SettingsGroup>
        )}
      </PaletteEditor>

      <InteractionSettings />

      {import.meta.env.MODE !== 'standalone' && (
        <>
          <SettingsGroup title={translate('settings.appearance.launchGroupTitle', state.locale)}>
            <SettingsControlRow
              label={translate('settings.appearance.popupStartupLabel', state.locale)}
            >
              <ProductSelect
                id="settings-popup-startup"
                containerClassName="settings-compact-select-shell"
                menuClassName="settings-popup-startup-options"
                value={state.popupStartup.selection}
                onChange={state.popupStartup.updateSelection}
                options={state.popupStartup.options}
                disabled={state.popupStartup.loading}
                aria-label={translate('settings.appearance.popupStartupAriaLabel', state.locale)}
              />
            </SettingsControlRow>

            <div aria-busy={saving} className="space-y-1">
              <SettingsStateChoice
                label={translate('settings.appearance.pageLauncher', state.locale)}
                value={state.pageLaunch.enabled}
                disabled={!state.pageLaunchReady || saving}
                onChange={(enabled) => {
                  void updateLaunch({ enabled });
                }}
              />
              <SettingsStateChoice
                indented
                label={translate('settings.appearance.pageLauncherHover', state.locale)}
                value={state.pageLaunch.hoverOnly}
                disabled={hoverDisabled}
                hint={hoverHint}
                onChange={(hoverOnly) => {
                  void updateLaunch({ hoverOnly });
                }}
              />
            </div>
            {failed ? (
              <p role="alert" className={settingsErrorClassName}>
                {translate('content.pageLauncher.failed', state.locale)}
              </p>
            ) : null}
          </SettingsGroup>

          <SettingsGroup title={translate('windowHeader.browser', state.locale)}>
            <SettingsControlRow
              label={translate('settings.appearance.keyboardShortcutsLabel', state.locale)}
              valueClassName="flex justify-start"
            >
              <ProductActionButton
                className="w-fit gap-2"
                compact
                tone="secondary"
                onClick={() => void openExtensionShortcutsPage()}
              >
                {translate('settings.appearance.keyboardShortcutsButton', state.locale)}
                <ExternalLink aria-hidden="true" className="h-4 w-4" />
              </ProductActionButton>
            </SettingsControlRow>
          </SettingsGroup>
        </>
      )}
    </div>
  );
}
