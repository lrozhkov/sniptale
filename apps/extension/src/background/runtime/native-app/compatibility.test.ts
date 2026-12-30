import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createNativeHello, createNativeTestPort } from './service.test-support';
import { openNativeRuntimePort } from './service-port';
import { parseNativeAppInboundMessage } from '../../../contracts/native-app';
import { resolveNativeHandshakeFailure, selectNativePair } from './compatibility';
import { nativeHelloOffer } from './outbound';
import handshake from './fixtures/native-handshake-v1.json';

const mocks = vi.hoisted(() => ({
  getManifest: vi.fn(),
  getURL: vi.fn(),
}));

vi.mock('@sniptale/platform/browser/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/platform/browser/runtime')>()),
  runtimeInfo: {
    getManifest: mocks.getManifest,
    getURL: mocks.getURL,
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getManifest.mockReturnValue({ name: 'Sniptale', version: '0.1.0' });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it.each(handshake.helloCases)('checks the shared Desktop hello: $id', (sample) => {
  const extension = { ...handshake.extensionHello, ...sample.extension };
  const app = { ...handshake.appHello, ...sample.app };
  const parsed = parseNativeAppInboundMessage(app);
  if (!parsed.ok) {
    expect(sample.expect).toBe('reject-malformed');
    return;
  }
  if (parsed.value.type !== 'app.hello') throw Error('Expected Desktop hello');
  const failure = resolveNativeHandshakeFailure(parsed.value, extension);
  expect(failure ?? 'accept').toBe(sample.expect === 'reject-malformed' ? 'error' : sample.expect);
});

it('advertises only the implemented pair with both mandatory v2 capabilities', () => {
  const { extensionVersion } = handshake.extensionHello;
  const offer = nativeHelloOffer(extensionVersion);
  expect(offer).toEqual({
    extensionVersion,
    minAppVersion: handshake.extensionHello.minAppVersion,
    protocolVersion: 2,
    supportedProtocolVersions: [2],
    settingsSchemaVersion: 1,
    supportedSettingsSchemaVersions: [1],
    capabilities: expect.arrayContaining(handshake.extensionHello.capabilities),
  });
});

it('never invents a local version and closes a port that could not send hello', () => {
  const port = createNativeTestPort();
  const options = {
    connectNative: vi.fn(() => port),
    hostName: 'test',
    reason: 'initial-connect',
    connectionIntent: 'automatic',
    handleDisconnect: vi.fn(),
    handleMessage: vi.fn(),
    setPendingReason: vi.fn(),
    onSetAdvertisement: vi.fn(),
  } as const;
  mocks.getManifest.mockReturnValue({});
  expect(() => openNativeRuntimePort(options)).toThrow('Invalid extension version');
  expect(options.connectNative).not.toHaveBeenCalled();
  vi.stubGlobal('chrome', { runtime: { id: 'extension-id' } });
  mocks.getManifest.mockReturnValue({ version: '1.0.0' });
  port.postMessage.mockImplementation(() => {
    throw Error('closed');
  });
  expect(() => openNativeRuntimePort(options)).toThrow('closed');
  expect(port.disconnect).toHaveBeenCalledOnce();
});

function pair([protocol, settings]: number[]): readonly [number, number] {
  if (!protocol || !settings) throw Error('Expected a complete protocol and settings pair');
  return [protocol, settings];
}

it.each(handshake.pairCases)('selects only a confirmed common pair: $id', (sample) => {
  expect(
    selectNativePair(sample.extension.map(pair), sample.desktop.map(pair), sample.explicit)
  ).toEqual(sample.expect);
});

it('rejects unimplemented selections even if the peer also advertises v2 and schema 1', () => {
  expect(
    resolveNativeHandshakeFailure(
      createNativeHello({ protocolVersion: 3, supportedProtocolVersions: [2, 3] })
    )
  ).toBe('incompatible-protocol');
  expect(
    resolveNativeHandshakeFailure(
      createNativeHello({ settingsSchemaVersion: 2, supportedSettingsSchemaVersions: [1, 2] })
    )
  ).toBe('incompatible-settings');
});

it('compares each version numerically with the opposite minimum', () => {
  const message = createNativeHello({ minExtensionVersion: '1.9.9' });
  const extension = nativeHelloOffer('1.10.0');
  expect(resolveNativeHandshakeFailure(message, extension)).toBeNull();
  expect(resolveNativeHandshakeFailure(message, { ...extension, extensionVersion: '1.9.8' })).toBe(
    'extension-upgrade-required'
  );
  expect(resolveNativeHandshakeFailure(message, { ...extension, minAppVersion: '0.1.1' })).toBe(
    'app-upgrade-required'
  );
});

it.each(['1', '1.2', '1.2.3.4', '01.2.3', '1.2.3-alpha', '1.2.65536', '', ' 1.2.3'])(
  'refuses a malformed product version or minimum at the parser: %s',
  (version) => {
    const app = handshake.appHello;
    expect(parseNativeAppInboundMessage({ ...app, minExtensionVersion: version }).ok).toBe(false);
    expect(
      parseNativeAppInboundMessage({
        ...app,
        install: { ...app.install, appVersion: version },
      }).ok
    ).toBe(false);
  }
);

it('rejects native host manifest drift and update-channel mismatch', async () => {
  const { resolveNativeHandshakeFailure } = await import('./compatibility');

  expect(
    resolveNativeHandshakeFailure(
      createNativeHello({
        install: { ...createNativeHello().install, nativeHostManifestVersion: '0.9.0' },
      })
    )
  ).toBe('repair-required');

  expect(
    resolveNativeHandshakeFailure(
      createNativeHello({ install: { ...createNativeHello().install, updateChannel: 'beta' } })
    )
  ).toBe('repair-required');
});

it.each([
  { install: { packageIntegrity: 'invalid' as const }, signal: 'invalid package' },
  { install: { rollbackProtected: false }, signal: 'rollback protection absent' },
  { install: { signedBinary: false }, signal: 'binary signature absent' },
])('uses host-reported install health as repair guidance: $signal', async ({ install }) => {
  const { resolveNativeHandshakeFailure } = await import('./compatibility');

  expect(
    resolveNativeHandshakeFailure(
      createNativeHello({ install: { ...createNativeHello().install, ...install } })
    )
  ).toBe('repair-required');
});

it('does not turn unavailable host package-integrity reporting into attestation failure', async () => {
  const { resolveNativeHandshakeFailure } = await import('./compatibility');

  expect(
    resolveNativeHandshakeFailure(
      createNativeHello({
        install: { ...createNativeHello().install, packageIntegrity: 'unsupported' },
      })
    )
  ).toBeNull();
});

it('requires both the exact lab marker and the lab identity for a copied ZIP', async () => {
  const { resolveNativeHostName } = await import('./host');
  const lab = { version: '0.1.0', version_name: '0.1.0 dev laboratory' };
  mocks.getManifest.mockReturnValue(lab);
  mocks.getURL.mockReturnValue('chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/');
  expect(resolveNativeHostName()).toBe('com.sniptale.native_host');
  mocks.getURL.mockReturnValue('chrome-extension://elhndangpenapadjimfoodlaenpcndpo/');
  expect(resolveNativeHostName()).toBe('com.sniptale.dev.native_host');
  mocks.getManifest.mockReturnValue({ ...lab, version_name: '0.1.0 dev laboratory local' });
  expect(resolveNativeHostName()).toBe('com.sniptale.native_host');
  vi.stubGlobal('__SNIPTALE_NATIVE_CHANNEL__', 'beta');
  expect(resolveNativeHostName()).toBe('com.sniptale.beta.native_host');
});

it.each(['dev', 'beta', 'stable'] as const)(
  'accepts an unsigned host only in the explicitly selected dev channel: %s',
  async (channel) => {
    const { resolveNativeHandshakeFailure } = await import('./compatibility');
    vi.stubGlobal('__SNIPTALE_NATIVE_CHANNEL__', channel);
    mocks.getManifest.mockReturnValue({
      name: 'Sniptale',
      version: '0.5.2',
      version_name: `0.5.2 ${channel}`,
    });
    const hello = createNativeHello({
      install: { ...createNativeHello().install, updateChannel: channel, signedBinary: false },
    });
    expect(resolveNativeHandshakeFailure(hello)).toBe(channel === 'dev' ? null : 'repair-required');
    expect(resolveNativeHandshakeFailure({ ...hello, supportedProtocolVersions: [] })).toBe(
      'incompatible-protocol'
    );
    expect(resolveNativeHandshakeFailure({ ...hello, supportedSettingsSchemaVersions: [] })).toBe(
      'incompatible-settings'
    );
    expect(
      resolveNativeHandshakeFailure({
        ...hello,
        install: { ...hello.install, packageIntegrity: 'invalid' },
      })
    ).toBe(channel === 'dev' ? null : 'repair-required');
    expect(
      resolveNativeHandshakeFailure({
        ...hello,
        install: { ...hello.install, signedBinary: true, packageIntegrity: 'invalid' },
      })
    ).toBe('repair-required');
    expect(
      resolveNativeHandshakeFailure({
        ...hello,
        install: { ...hello.install, rollbackProtected: false },
      })
    ).toBe('repair-required');
  }
);
