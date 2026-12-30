import { useState, useSyncExternalStore } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { createLogger } from '@sniptale/platform/observability/logger';
import { translate } from '../../../platform/i18n/popup';
import {
  getAppThemeSnapshot,
  subscribeAppTheme,
  setAppThemePreference,
  type AppThemePreference,
} from '../../theme/index';

const logger = createLogger({ namespace: 'shared:ui:popup-footer' });

function getFooterThemeButtonClassName() {
  return [
    'inline-flex h-8 w-8 items-center justify-center rounded-[6px] border-none transition-colors',
    'bg-transparent text-[var(--sniptale-color-text-secondary)]',
    'hover:bg-[var(--sniptale-color-surface-hover)]',
    'hover:text-[var(--sniptale-color-text-primary)]',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sniptale-color-accent)]',
  ].join(' ');
}

function getNextThemePreference(preference: AppThemePreference): AppThemePreference {
  if (preference === 'light') {
    return 'dark';
  }

  if (preference === 'dark') {
    return 'system';
  }

  return 'light';
}

function getThemePreferenceLabel(preference: AppThemePreference): string {
  if (preference === 'light') {
    return translate('popup.common.footerThemeLight');
  }

  if (preference === 'dark') {
    return translate('popup.common.footerThemeDark');
  }

  return translate('popup.common.footerThemeSystem');
}

function getThemeToggleTitle(preference: AppThemePreference): string {
  const nextPreference = getNextThemePreference(preference);
  return `${getThemePreferenceLabel(preference)} -> ${getThemePreferenceLabel(nextPreference)}`;
}

function getThemeToggleIcon(preference: AppThemePreference) {
  if (preference === 'light') {
    return Sun;
  }

  if (preference === 'dark') {
    return Moon;
  }

  return Monitor;
}

export function PopupFooterThemeToggle() {
  const snapshot = useSyncExternalStore(
    subscribeAppTheme,
    getAppThemeSnapshot,
    getAppThemeSnapshot
  );
  const preference = snapshot.preference ?? 'system';
  const [failed, setFailed] = useState(false);
  const nextPreference = getNextThemePreference(preference);
  const ThemeIcon = getThemeToggleIcon(preference);

  return (
    <div
      role="group"
      aria-label={translate('popup.common.footerThemeToggleAria')}
      className={[
        ['inline-flex h-8 items-center rounded-[6px]', 'bg-transparent'].join(' '),
        'shadow-none',
      ].join(' ')}
    >
      <button
        type="button"
        data-popup-hint={
          failed ? translate('common.errors.saveFailed') : getThemeToggleTitle(preference)
        }
        aria-label={`${translate('popup.common.footerThemeToggleAria')} · ${getThemePreferenceLabel(preference)}`}
        data-theme-preference={preference}
        data-resolved-theme={snapshot.theme}
        onClick={() => {
          setFailed(false);
          void setAppThemePreference(nextPreference).catch((error) => {
            setFailed(true);
            logger.error('Failed to persist popup footer theme preference', error);
          });
        }}
        className={getFooterThemeButtonClassName()}
      >
        <ThemeIcon className="h-3.5 w-3.5" />
        {failed && (
          <span role="alert" className="sr-only">
            {translate('common.errors.saveFailed')}
          </span>
        )}
      </button>
    </div>
  );
}
