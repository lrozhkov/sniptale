import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NATIVE_RECORDING_SETS_V1 } from '@sniptale/runtime-contracts/native-app/platform-types';
import { createNativeHello, createNativeLease } from './service.test-support';
import { createRecordingSetSession } from './recording-set';
import { createSetReceiver } from '../../capture/native-app/recording-set';
import { hasNativeMessagingPermission } from './permission-lifecycle';
import { reserveNativeIngestionErasureExclusion } from '../../capture/native-app/lifecycle-gate';

vi.mock('./permission-lifecycle', () => ({ hasNativeMessagingPermission: vi.fn() }));
vi.mock('../../capture/native-app/recording-set', () => ({ createSetReceiver: vi.fn() }));

const receive = vi.fn(async () => undefined);
const message = {
  type: 'app.recording.set.withdraw',
  protocolVersion: 2,
  controllerLeaseId: 'lease-1',
  deliveryId: 'a'.repeat(32),
  revision: 1,
  manifestSha256: 'b'.repeat(64),
  acceptId: null,
} as const;

function options() {
  const hello = createNativeHello();
  hello.capabilities.recordingSets = NATIVE_RECORDING_SETS_V1;
  const lease = createNativeLease();
  return {
    hello,
    hostName: 'host',
    acquired: lease.controller,
    lease: vi.fn(() => lease),
    trusted: vi.fn(async () => true),
    post: vi.fn(),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(createSetReceiver).mockReturnValue(receive);
  vi.mocked(hasNativeMessagingPermission).mockResolvedValue(true);
});
afterEach(() => {
  vi.useRealTimers();
});

it('requires a supported offer, controller, recipient, connection and live authority', () => {
  const args = options();
  expect(createRecordingSetSession({ ...args, hello: createNativeHello() })).toBeNull();
  expect(createRecordingSetSession({ ...args, lease: () => null })).toBeNull();
  for (const key of ['extensionId', 'browserFamily', 'profileKey', 'connectionId']) {
    const acquired = { ...args.acquired, [key]: 'other' };
    expect(createRecordingSetSession({ ...args, acquired })).toBeNull();
  }
  const session = createRecordingSetSession(args)!;
  session.receive({ ...message, controllerLeaseId: 'wrong' });
  expect(receive).not.toHaveBeenCalled();
  session.receive(message);
  expect(receive).toHaveBeenCalledOnce();
  const exclusion = reserveNativeIngestionErasureExclusion();
  try {
    expect(session.refresh()).toBe(false);
    expect(createRecordingSetSession(args)).toBeNull();
  } finally {
    exclusion.release();
  }
});

it.each(['permission', 'trust'])('aborts on a lost %s even after a valid grant', async (lost) => {
  const args = options();
  const session = createRecordingSetSession(args)!;
  const channel = vi.mocked(createSetReceiver).mock.calls[0]![0];
  await channel.permit.verify();
  if (lost === 'permission') vi.mocked(hasNativeMessagingPermission).mockResolvedValue(false);
  else args.trusted.mockResolvedValue(false);
  await expect(channel.permit.verify()).rejects.toThrow();
  expect(channel.permit.signal.aborted).toBe(true);
  session.receive(message);
  expect(receive).not.toHaveBeenCalled();
});

it('tracks renewals and aborts in-flight work exactly when the selected lease expires', () => {
  vi.useFakeTimers();
  const args = options();
  const session = createRecordingSetSession(args)!;
  args.lease.mockReturnValue(createNativeLease({ expiresAtEpochMs: Date.now() + 500 }));
  expect(session.refresh()).toBe(true);
  vi.advanceTimersByTime(500);
  expect(vi.mocked(createSetReceiver).mock.calls[0]![0].permit.signal.aborted).toBe(true);
});
