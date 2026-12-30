import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NATIVE_RECORDING_SETS_V1 } from '@sniptale/runtime-contracts/native-app/platform-types';
import { isControllerIdentity } from '../../../contracts/native-app/parser-status';
import { createNativeAppRuntimeService } from './service';
import { openNativeRuntimePort } from './service-port';
import * as outbound from './outbound';
import { createNativeStorage } from './service-storage.test-support';
import {
  createNativeHello,
  createNativeLease,
  createNativeTestPort,
  installChromeRuntimeInfo,
  waitForNativePost,
} from './service.test-support';

const mocks = vi.hoisted(() => ({
  receive: vi.fn(async () => undefined),
  close: vi.fn(),
  features: vi.fn<(cursor: boolean, events: boolean) => void>(),
}));
vi.mock('../../capture/native-app/recording-set', () => ({
  createSetReceiver: (options: { historyEnabled(kind: 'cursor' | 'events'): boolean }) => {
    mocks.features(options.historyEnabled('cursor'), options.historyEnabled('events'));
    return mocks.receive;
  },
}));
vi.mock('../../capture/native-app/persistence/staging', () => ({
  cleanupStaleNativeTransferSessions: vi.fn(async () => []),
}));
vi.mock('../../capture/native-app/controller', () => ({
  createNativeAppIngestionController: () => ({
    resumePendingTransfers: async () => [],
    resumePendingHistoryTransfers: async () => [],
  }),
}));

const withdrawal = {
  type: 'app.recording.set.withdraw',
  protocolVersion: 2,
  controllerLeaseId: 'lease-1',
  deliveryId: 'a'.repeat(32),
  revision: 1,
  manifestSha256: 'b'.repeat(64),
  acceptId: null,
};
beforeEach(() => {
  installChromeRuntimeInfo();
  vi.clearAllMocks();
});
afterEach(() => vi.restoreAllMocks());

it('registers only the actual outbound hello on this port', () => {
  const port = createNativeTestPort();
  const advertised = vi.fn();
  const pending = vi.fn();
  openNativeRuntimePort({
    connectNative: () => port,
    handleDisconnect: mocks.close,
    handleMessage: vi.fn(),
    hostName: 'host',
    connectionIntent: 'automatic',
    reason: 'stale-controller-recovery',
    setPendingReason: pending,
    onSetAdvertisement: advertised,
  });
  expect(port.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      type: 'extension.hello',
      capabilities: expect.arrayContaining(['recording-set-v1']),
    })
  );
  expect(advertised).toHaveBeenCalledWith(true);
  expect(pending).toHaveBeenCalledWith('stale-controller-recovery');
  port.emitDisconnect();
  expect(mocks.close).toHaveBeenCalledWith(port);
});

it('requires mutual recording set support on the selected port', async () => {
  await checkOffer(NATIVE_RECORDING_SETS_V1, true);
});

it('ignores a host offer when the port did not advertise recording sets', async () => {
  const original = outbound.createNativeHelloMessage;
  vi.spyOn(outbound, 'createNativeHelloMessage').mockImplementationOnce((args) => {
    const hello = original(args);
    const removed = hello.capabilities.pop();
    expect(removed).toBe('recording-set-v1');
    return hello;
  });
  await checkOffer(NATIVE_RECORDING_SETS_V1, false);
});

it('keeps the controller usable when Desktop omits recording sets', async () => {
  await checkOffer(undefined, false);
});

it('ignores an incompatible set offer without rejecting the host', async () => {
  await checkOffer({ ...NATIVE_RECORDING_SETS_V1, maxMembers: 5 }, false);
});

async function checkOffer(recordingSets: unknown, enabled: boolean) {
  const port = createNativeTestPort();
  const service = createNativeAppRuntimeService({
    connectNative: () => port,
    storage: createNativeStorage(),
  });
  try {
    service.connect();
    const host = createNativeHello();
    if (recordingSets !== undefined) Object.assign(host.capabilities, { recordingSets });
    host.capabilities.attachments = {
      cursorTrajectoryFormats: ['cursor-trajectory-v1'],
      maxBlockBytes: 65536,
      maxBlockRecords: 512,
      maxChunkRawBytes: 32768,
      maxManifestEntries: 32,
    };
    port.emitMessage(host);
    const request = await waitForNativePost(port, 'extension.controller.acquire');
    if (!isControllerIdentity(request)) throw new Error('Missing controller');
    const { browserFamily, connectionId, extensionId, profileKey } = request;
    const controller = { browserFamily, connectionId, extensionId, profileKey };
    port.emitMessage(createNativeLease({ controller: { ...controller, profileKey: 'foreign' } }));
    port.emitMessage(withdrawal);
    expect(mocks.receive).not.toHaveBeenCalled();
    port.emitMessage(createNativeLease({ controller }));
    port.emitMessage(withdrawal);
    expect(mocks.receive).toHaveBeenCalledTimes(enabled ? 1 : 0);
    if (enabled) expect(mocks.features).toHaveBeenCalledWith(true, false);
    else expect(mocks.features).not.toHaveBeenCalled();
    port.emitMessage(createNativeLease({ controller, status: 'rejected' }));
    port.emitMessage(withdrawal);
    expect(mocks.receive).toHaveBeenCalledTimes(enabled ? 1 : 0);
  } finally {
    service.disconnectForPermissionRevocation();
  }
}
