import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_COLOR_ACCENT, DEFAULT_COLOR_PENDING } from '@sniptale/ui/default-colors/constants';
import { browserAction } from '@sniptale/platform/browser/action';
import {
  type VideoRecordingRuntimeState,
  VideoRecordingStatus,
} from '@sniptale/runtime-contracts/video/types/types';
import { createActionIndicator } from '../../../../application/action-indicator';
import { createRecordingBadge } from './badge-state/apply-badge-state';
import { createRecordingMotion } from './badge-state/motion';

let applyBadgeState: (state: VideoRecordingRuntimeState) => void;

vi.mock('../../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

vi.mock('@sniptale/platform/browser/action', () => ({
  browserAction: {
    setIcon: vi.fn().mockResolvedValue(undefined),
    setBadgeTextColor: vi.fn().mockResolvedValue(undefined),
    setBadgeBackgroundColor: vi.fn().mockResolvedValue(undefined),
    setBadgeText: vi.fn().mockResolvedValue(undefined),
    setTitle: vi.fn().mockResolvedValue(undefined),
  },
}));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(10_000);
  vi.clearAllMocks();
  const indicator = createActionIndicator();
  applyBadgeState = createRecordingBadge(createRecordingMotion(indicator.showRecording)).apply;
});

afterEach(() => {
  vi.useRealTimers();
});

function createState(
  status: VideoRecordingStatus,
  overrides: Partial<VideoRecordingRuntimeState> = {}
) {
  return {
    status,
    duration: 0,
    countdownEndsAt: null,
    captureMode: null,
    captureSource: null,
    viewportPresetId: null,
    error: null,
    ...overrides,
  } as VideoRecordingRuntimeState;
}

describe('video-session-state countdown badge', () => {
  it('renders active countdown state', async () => {
    applyBadgeState(createState(VideoRecordingStatus.COUNTDOWN, { countdownEndsAt: 12_100 }));
    await vi.advanceTimersByTimeAsync(0);

    expect(browserAction.setBadgeBackgroundColor).toHaveBeenLastCalledWith({
      color: DEFAULT_COLOR_ACCENT,
    });
    expect(browserAction.setBadgeText).toHaveBeenLastCalledWith({ text: '3' });
    expect(browserAction.setTitle).toHaveBeenLastCalledWith({
      title: 'background.runtime.actionCountdownPrefix 3 background.runtime.actionSecondsSuffix',
    });
  });

  it('shows REC when a countdown has already elapsed', async () => {
    applyBadgeState(createState(VideoRecordingStatus.COUNTDOWN, { countdownEndsAt: 10_000 }));
    await vi.advanceTimersByTimeAsync(0);

    expect(browserAction.setBadgeText).toHaveBeenLastCalledWith({ text: 'REC' });
    expect(browserAction.setTitle).toHaveBeenLastCalledWith({
      title: 'background.runtime.actionCountdownPrefix 0 background.runtime.actionSecondsSuffix',
    });
  });
});

describe('video-session-state recording badge', () => {
  it('renders the recording badge state', async () => {
    applyBadgeState(createState(VideoRecordingStatus.RECORDING, { duration: 125 }));
    await vi.advanceTimersByTimeAsync(0);

    expect(browserAction.setBadgeBackgroundColor).toHaveBeenLastCalledWith({
      color: '#4D49C5',
    });
    expect(browserAction.setBadgeText).toHaveBeenLastCalledWith({ text: '𝟐:𝟎𝟓' });
    expect(browserAction.setTitle).toHaveBeenLastCalledWith({
      title: 'background.runtime.actionRecordingPrefix 0:02:05',
    });
  });
});

describe('video-session-state paused, pending, and idle badges', () => {
  it('renders the paused badge state', async () => {
    applyBadgeState(createState(VideoRecordingStatus.PAUSED, { duration: 901 }));
    await vi.advanceTimersByTimeAsync(0);

    expect(browserAction.setBadgeBackgroundColor).toHaveBeenLastCalledWith({
      color: '#4D49C5',
    });
    expect(browserAction.setBadgeText).toHaveBeenLastCalledWith({ text: '𝟏𝟓m' });
    expect(browserAction.setTitle).toHaveBeenLastCalledWith({
      title: 'background.runtime.actionPausedPrefix 0:15:01',
    });
  });

  it('renders the pending badge state', async () => {
    applyBadgeState(createState(VideoRecordingStatus.STOPPING));
    await vi.advanceTimersByTimeAsync(0);

    expect(browserAction.setBadgeBackgroundColor).toHaveBeenLastCalledWith({
      color: DEFAULT_COLOR_PENDING,
    });
    expect(browserAction.setBadgeText).toHaveBeenLastCalledWith({ text: '...' });
    expect(browserAction.setTitle).toHaveBeenLastCalledWith({
      title: 'background.runtime.actionSavingRecording',
    });
  });

  it('renders the idle badge state', async () => {
    applyBadgeState(createState(VideoRecordingStatus.PREPARING));
    await vi.advanceTimersByTimeAsync(0);
    applyBadgeState(createState(VideoRecordingStatus.IDLE));
    await vi.advanceTimersByTimeAsync(0);

    expect(browserAction.setBadgeText).toHaveBeenLastCalledWith({ text: '' });
    expect(browserAction.setTitle).toHaveBeenLastCalledWith({
      title: 'background.runtime.actionOpenApp',
    });
  });
});
