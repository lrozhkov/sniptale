import { translate, type AppLocale } from '../platform/i18n';
export function documentAutosaveLabels(locale?: AppLocale) {
  return {
    title: translate('editor.documentActions.autosaveTitle', locale),
    switch: translate('editor.documentActions.autosaveSwitch', locale),
    on: translate('editor.documentActions.autosaveOnDescription', locale),
    off: translate('editor.documentActions.autosaveOffDescription', locale),
    paused: translate('editor.documentActions.autosaveOffStatus', locale),
    dirty: translate('common.states.dirty', locale),
    saving: translate('common.states.saving', locale),
    saved: translate('common.states.saved', locale),
    error: translate('editor.documentActions.saveErrorTitle', locale),
    close: translate('common.actions.close', locale),
  };
}
