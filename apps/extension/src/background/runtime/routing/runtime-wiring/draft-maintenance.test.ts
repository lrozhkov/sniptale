import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  DraftCleanupError,
  type DraftCleanupResult,
} from '../../../../composition/persistence/library-lifecycle/cleanup';
import { DEFAULT_LOCAL_STORAGE_POLICY } from '../../../../composition/persistence/library-lifecycle/policy';
import { startDraftMaintenance } from './draft-maintenance';

const mocks = vi.hoisted(() => ({
  cleanup: vi.fn(),
  cleanupFonts: vi.fn(),
  loadSettings: vi.fn(),
  publish: vi.fn(),
}));

vi.mock('../../../../composition/persistence/font-library/cleanup', () => ({
  cleanupRetiredFonts: mocks.cleanupFonts,
}));
vi.mock('../../../../composition/persistence/library-lifecycle/cleanup', async (original) => ({
  ...(await original<
    typeof import('../../../../composition/persistence/library-lifecycle/cleanup')
  >()),
  cleanupDrafts: mocks.cleanup,
}));
vi.mock('../../../../composition/persistence/settings', () => ({
  loadSettings: mocks.loadSettings,
}));
vi.mock('../../../../features/media-hub/events', () => ({
  publishMediaHubLibraryChanged: mocks.publish,
}));

const alarmName = 'sniptale:library-drafts';
const alarm = {
  name: alarmName,
  scheduledTime: 0,
  periodInMinutes: 60,
  persistAcrossSessions: true,
};
const empty: DraftCleanupResult = { movedCount: 0, movedIds: [], retainedCount: 0 };
const getAlarm = vi.fn<() => Promise<chrome.alarms.Alarm | undefined>>();
const createAlarm = vi.fn();
const addListener = vi.fn<(listener: (alarm: chrome.alarms.Alarm) => void) => void>();
const logger = { log: vi.fn(), warn: vi.fn() };
const lockRequest = vi.fn();
let lockAvailable: boolean;

function fireAlarm(value: chrome.alarms.Alarm = alarm) {
  addListener.mock.lastCall?.[0](value);
}

beforeEach(() => {
  vi.resetAllMocks();
  lockAvailable = true;
  getAlarm.mockResolvedValue(alarm);
  createAlarm.mockResolvedValue(undefined);
  mocks.loadSettings.mockResolvedValue({ localStoragePolicy: DEFAULT_LOCAL_STORAGE_POLICY });
  mocks.cleanup.mockResolvedValue(empty);
  mocks.cleanupFonts.mockResolvedValue(undefined);
  lockRequest.mockImplementation(async (_name, _options, run) => run(lockAvailable ? {} : null));
  vi.stubGlobal('chrome', {
    alarms: {
      get: getAlarm,
      create: createAlarm,
      onAlarm: { addListener, removeListener: vi.fn() },
    },
  });
  vi.stubGlobal('navigator', { locks: { request: lockRequest } });
});

afterEach(() => vi.unstubAllGlobals());

it('does no draft work at worker wake when the hourly alarm already exists', async () => {
  const started = startDraftMaintenance(logger);
  expect(addListener).toHaveBeenCalledOnce();
  await started;
  expect(getAlarm).toHaveBeenCalledWith(alarmName);
  expect(createAlarm).not.toHaveBeenCalled();
  expect(lockRequest).not.toHaveBeenCalled();
  expect(mocks.loadSettings).not.toHaveBeenCalled();
  expect(mocks.cleanup).not.toHaveBeenCalled();
  expect(mocks.cleanupFonts).not.toHaveBeenCalled();
});

it.each([undefined, { ...alarm, periodInMinutes: 5 }])(
  'creates a valid schedule and catches up once when the stored alarm is %j',
  async (existing) => {
    getAlarm.mockResolvedValue(existing);
    await startDraftMaintenance(logger);
    expect(createAlarm).toHaveBeenCalledExactlyOnceWith(alarmName, { periodInMinutes: 60 });
    expect(createAlarm.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.cleanup.mock.invocationCallOrder[0]!
    );
    expect(mocks.cleanup).toHaveBeenCalledExactlyOnceWith({
      policy: DEFAULT_LOCAL_STORAGE_POLICY,
    });
    expect(mocks.cleanupFonts).toHaveBeenCalledOnce();
  }
);

it('honors only its own alarm and reads current policy, including disabled expiry', async () => {
  await startDraftMaintenance(logger);
  fireAlarm({ ...alarm, name: 'different-alarm' });
  expect(lockRequest).not.toHaveBeenCalled();

  const current = { ...DEFAULT_LOCAL_STORAGE_POLICY, cleanupEnabled: false, draftRetentionDays: 1 };
  mocks.loadSettings.mockResolvedValueOnce({ localStoragePolicy: current });
  fireAlarm();
  await vi.waitFor(() =>
    expect(mocks.cleanup).toHaveBeenCalledExactlyOnceWith({ policy: current })
  );
  expect(mocks.cleanupFonts).toHaveBeenCalledOnce();
});

it('defers a background alarm while Gallery cleans drafts and retries on the next alarm', async () => {
  lockAvailable = false;
  await startDraftMaintenance(logger);
  fireAlarm();
  expect(lockRequest).toHaveBeenCalledExactlyOnceWith(
    'sniptale:library-drafts',
    { mode: 'exclusive', ifAvailable: true },
    expect.any(Function)
  );
  await lockRequest.mock.results[0]!.value;
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(mocks.loadSettings).not.toHaveBeenCalled();

  lockAvailable = true;
  fireAlarm();
  await vi.waitFor(() => expect(mocks.cleanup).toHaveBeenCalledOnce());
});

it('retains the schedule when Chrome cannot provide the cross-context lock', async () => {
  vi.stubGlobal('navigator', undefined);
  getAlarm.mockResolvedValueOnce(undefined);
  await startDraftMaintenance(logger);
  expect(createAlarm).toHaveBeenCalledOnce();
  expect(mocks.loadSettings).not.toHaveBeenCalled();
  expect(mocks.cleanup).not.toHaveBeenCalled();
});

it('coalesces overlapping alarms and publishes only committed moves', async () => {
  const release = Promise.withResolvers<typeof empty>();
  mocks.cleanup.mockReturnValueOnce(release.promise);
  await startDraftMaintenance(logger);
  fireAlarm();
  await vi.waitFor(() => expect(mocks.cleanup).toHaveBeenCalledOnce());
  fireAlarm();
  release.resolve({ movedCount: 1, movedIds: ['moved'], retainedCount: 0 });
  await vi.waitFor(() =>
    expect(mocks.publish).toHaveBeenCalledExactlyOnceWith('cleanup', ['moved'])
  );
  expect(lockRequest).toHaveBeenCalledOnce();
});

it('publishes partial moves, reports failure, and retries with fresh settings on the next alarm', async () => {
  const error = new DraftCleanupError(
    { movedCount: 1, movedIds: ['committed'], retainedCount: 2 },
    new Error('storage unavailable')
  );
  getAlarm.mockResolvedValueOnce(undefined);
  mocks.cleanup.mockRejectedValueOnce(error);
  await startDraftMaintenance(logger);
  expect(mocks.publish).toHaveBeenCalledExactlyOnceWith('cleanup', ['committed']);
  expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
    'Project retention or draft cleanup failed',
    error
  );
  expect(createAlarm).toHaveBeenCalledOnce();

  const current = { ...DEFAULT_LOCAL_STORAGE_POLICY, videoDraftRetentionDays: 14 };
  mocks.loadSettings.mockResolvedValueOnce({ localStoragePolicy: current });
  fireAlarm();
  await vi.waitFor(() => expect(mocks.cleanup).toHaveBeenLastCalledWith({ policy: current }));
  expect(mocks.cleanup).toHaveBeenCalledTimes(2);
});
