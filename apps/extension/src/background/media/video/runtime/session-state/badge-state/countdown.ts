import { DEFAULT_COLOR_ACCENT } from '@sniptale/ui/default-colors/constants';
import { translate } from '../../../../../../platform/i18n';
import { badgePalette } from './colors';

export function countdownCaption(countdownEndsAt: number | null) {
  const remaining = countdownEndsAt
    ? Math.max(0, Math.ceil((countdownEndsAt - Date.now()) / 1000))
    : 0;
  return {
    text: remaining > 0 ? String(remaining) : 'REC',
    background: DEFAULT_COLOR_ACCENT,
    foreground: badgePalette.text,
    title: [
      translate('background.runtime.actionCountdownPrefix'),
      String(remaining),
      translate('background.runtime.actionSecondsSuffix'),
    ].join(' '),
  };
}
