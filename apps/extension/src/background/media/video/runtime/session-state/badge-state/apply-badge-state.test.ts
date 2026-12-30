import { expect, it, vi } from 'vitest';
import { VideoRecordingStatus as Status } from '@sniptale/runtime-contracts/video/types/types';
import { DEFAULT_COLOR_WARNING_STRONG } from '@sniptale/ui/default-colors/constants';
import { translate } from '../../../../../../platform/i18n';
import { createIdleState } from '../service/idle-state';
import { createRecordingBadge } from './apply-badge-state';
import { durationCaption } from './duration';

const quiet = { status: 'ready' as const, level: 0, warning: true };

it('shows the microphone advisory in yellow and restores the recording badge after activity returns', () => {
  const display = vi.fn();
  const badge = createRecordingBadge(display);
  const state = {
    ...createIdleState(),
    status: Status.RECORDING,
    duration: 32,
    microphoneActivity: quiet,
  };
  badge.apply(state);
  expect(display).toHaveBeenLastCalledWith(
    'recording',
    expect.objectContaining({
      background: DEFAULT_COLOR_WARNING_STRONG,
      title: translate('background.runtime.actionMicrophoneQuiet') + ' 0:00:32',
    })
  );
  badge.apply({ ...state, microphoneActivity: { ...quiet, level: 0.5, warning: false } });
  expect(display).toHaveBeenLastCalledWith('recording', durationCaption(32, 'recording'));
  badge.apply({ ...state, status: Status.PAUSED });
  expect(display).toHaveBeenLastCalledWith('paused', durationCaption(32, 'paused'));
});

it.each([
  [Status.PREPARING, 'preparing', '...'],
  [Status.COUNTDOWN, 'preparing', 'REC'],
  [Status.STOPPING, 'saving', '...'],
  [Status.IDLE, 'idle', ''],
  ['UNKNOWN' as never, 'idle', ''],
] as const)('keeps the lifecycle caption on %s despite a stale warning', (status, phase, text) => {
  const display = vi.fn();
  createRecordingBadge(display).apply({ ...createIdleState(), status, microphoneActivity: quiet });
  expect(display).toHaveBeenCalledExactlyOnceWith(phase, expect.objectContaining({ text }));
});

it('defers only the startup reset and discards a late recovery after a real publication', () => {
  const display = vi.fn();
  const badge = createRecordingBadge(display);
  const idle = createIdleState();
  const old = badge.beginRecovery();
  badge.apply(idle);
  expect(display).not.toHaveBeenCalled();
  badge.apply({ ...idle, status: Status.COUNTDOWN });
  old({ phase: 'paused', caption: durationCaption(25, 'paused') });
  expect(display).toHaveBeenCalledExactlyOnceWith('preparing', expect.anything());
  const release = badge.beginRecovery();
  badge.apply(idle);
  badge.apply(idle);
  release(null);
  expect(display).toHaveBeenCalledTimes(2);
  expect(display).toHaveBeenLastCalledWith('idle', expect.anything());
});

it('waits for recovery when the lease projects zero duration before translations are ready', () => {
  const display = vi.fn();
  const badge = createRecordingBadge(display);
  const idle = createIdleState();
  const restore = badge.beginRecovery();
  badge.apply(idle);
  badge.apply({ ...idle, status: Status.RECORDING });
  const caption = durationCaption(83, 'paused');
  restore({ phase: 'paused', caption });
  expect(display).toHaveBeenCalledExactlyOnceWith('paused', caption);
});

it('keeps a recovered paused time until a confirmed timed update replaces lease hydration', () => {
  const display = vi.fn();
  const badge = createRecordingBadge(display);
  const idle = createIdleState();
  const restore = badge.beginRecovery();
  badge.apply(idle);
  const caption = durationCaption(125, 'paused');
  restore({ phase: 'paused', caption });
  badge.apply({ ...idle, status: Status.RECORDING });
  expect(display).toHaveBeenCalledExactlyOnceWith('paused', caption);
  badge.apply({ ...idle, status: Status.RECORDING, duration: 126 });
  expect(display).toHaveBeenLastCalledWith('recording', durationCaption(126, 'recording'));
});

it('releases the action when recovery cannot confirm a session', () => {
  const display = vi.fn();
  const badge = createRecordingBadge(display);
  const release = badge.beginRecovery();
  badge.apply(createIdleState());
  release(null);
  expect(display).toHaveBeenCalledExactlyOnceWith('idle', expect.objectContaining({ text: '' }));
});
