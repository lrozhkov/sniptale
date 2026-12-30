import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_COLOR_ACCENT } from '@sniptale/ui/default-colors/constants';
import { countdownCaption } from './countdown';

vi.mock('../../../../../../platform/i18n', () => ({ translate: (key: string) => key }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(10_000);
});
afterEach(() => {
  vi.useRealTimers();
});

it('rounds the remaining countdown up before start', () => {
  expect(countdownCaption(12_100)).toMatchObject({
    background: DEFAULT_COLOR_ACCENT,
    text: '3',
    title: 'background.runtime.actionCountdownPrefix 3 background.runtime.actionSecondsSuffix',
  });
});

it.each([null, 9_999, 10_000])('shows REC when the countdown ends at %s', (end) => {
  expect(countdownCaption(end)).toMatchObject({
    text: 'REC',
    title: 'background.runtime.actionCountdownPrefix 0 background.runtime.actionSecondsSuffix',
  });
});
