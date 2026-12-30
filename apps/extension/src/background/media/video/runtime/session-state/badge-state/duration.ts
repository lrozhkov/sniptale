import { DEFAULT_COLOR_WARNING_STRONG } from '@sniptale/ui/default-colors/constants';
import { translate } from '../../../../../../platform/i18n';
import { badgePalette } from './colors';
import { formatBadgeTime, formatLongTime } from './formatters';

export function durationCaption(seconds: number, phase: 'paused' | 'recording', quiet = false) {
  const warning = phase === 'recording' && quiet;
  const prefix = translate(
    phase === 'paused'
      ? 'background.runtime.actionPausedPrefix'
      : warning
        ? 'background.runtime.actionMicrophoneQuiet'
        : 'background.runtime.actionRecordingPrefix'
  );
  return {
    text: formatBadgeTime(seconds),
    background: warning ? DEFAULT_COLOR_WARNING_STRONG : badgePalette.accent,
    foreground: warning ? badgePalette.text : badgePalette.onAccent,
    title: prefix + ' ' + formatLongTime(seconds),
  };
}
