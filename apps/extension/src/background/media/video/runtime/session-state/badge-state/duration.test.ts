import { expect, it } from 'vitest';
import { DEFAULT_COLOR_WARNING_STRONG } from '@sniptale/ui/default-colors/constants';
import { translate } from '../../../../../../platform/i18n';
import { durationCaption } from './duration';
import { badgePalette } from './colors';

it('keeps the plain full duration in the recording tooltip and the compact digits on purple', () => {
  expect(durationCaption(125, 'recording')).toEqual({
    title: translate('background.runtime.actionRecordingPrefix') + ' 0:02:05',
    text: '𝟐:𝟎𝟓',
    background: '#4D49C5',
    foreground: '#FFFFFF',
  });
});

it('restores the brand color for pause and keeps the warning readable on yellow', () => {
  expect(durationCaption(901, 'paused', true)).toEqual({
    title: translate('background.runtime.actionPausedPrefix') + ' 0:15:01',
    text: '𝟏𝟓m',
    background: badgePalette.accent,
    foreground: badgePalette.onAccent,
  });
  expect(durationCaption(125, 'recording', true)).toMatchObject({
    title: translate('background.runtime.actionMicrophoneQuiet') + ' 0:02:05',
    background: DEFAULT_COLOR_WARNING_STRONG,
    foreground: badgePalette.text,
  });
});
