import { nativeSettingsFixture } from '../../../native-app/settings.test-support';
import { expect, it } from 'vitest';

import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import { NATIVE_RECORDING_SETS_V1 } from '@sniptale/runtime-contracts/native-app/platform-types';
import { runtimeNativeAppMessageContracts } from './native-app';

function createStatus() {
  return {
    appIdentity: null,
    appStatus: null,
    capabilities: null,
    connectionState: 'connected',
    controllerLease: null,
    effectiveSettings: null,
    error: null,
    hostName: 'com.sniptale.native_host',
    install: {
      appCacheSchemaVersion: 1,
      appVersion: '0.1.0',
      autostart: { enabled: true, method: 'windows-hkcu-run', supported: true },
      installerVersion: '0.1.0',
      nativeHostManifestVersion: '0.1.0',
      packageIntegrity: 'valid',
      platform: { arch: 'x64', kind: 'windows', version: '11' },
      rollbackProtected: true,
      signedBinary: true,
      updateChannel: 'stable',
    },
    lastHeartbeatAt: null,
    platform: { arch: 'x64', kind: 'windows', version: '11' },
    settingsRevision: null,
    trayActions: null,
    warnings: [],
  };
}

it('validates native app runtime status and settings response shapes', () => {
  const response = {
    status: createStatus(),
    success: true,
  };

  expect(
    runtimeNativeAppMessageContracts[MessageType.NATIVE_APP_QUERY].parseResponse(response)
  ).toEqual(response);
});

it('validates native app runtime requests and full status responses', () => {
  expect(
    runtimeNativeAppMessageContracts[MessageType.NATIVE_APP_QUERY].parseRequest({
      requestId: 'query-1',
      type: MessageType.NATIVE_APP_QUERY,
    })
  ).toEqual({ requestId: 'query-1', type: MessageType.NATIVE_APP_QUERY });
  expect(
    runtimeNativeAppMessageContracts[MessageType.NATIVE_APP_MUTATION].parseRequest({
      operation: 'reconnect',
      requestId: 'mutation-1',
      type: MessageType.NATIVE_APP_MUTATION,
    })
  ).toEqual({
    operation: 'reconnect',
    requestId: 'mutation-1',
    type: MessageType.NATIVE_APP_MUTATION,
  });

  expect(
    runtimeNativeAppMessageContracts[MessageType.NATIVE_APP_QUERY].parseResponse({
      status: createFullStatus(),
      success: true,
    })
  ).toEqual(expect.objectContaining({ success: true }));
});

it('accepts only the bounded recording set offer in runtime status', () => {
  const { parseResponse } = runtimeNativeAppMessageContracts[MessageType.NATIVE_APP_QUERY];
  const status = createFullStatus();
  const response = (recordingSets: unknown) => ({
    success: true,
    status: { ...status, capabilities: { ...status.capabilities, recordingSets } },
  });
  const valid = response(NATIVE_RECORDING_SETS_V1);
  expect(parseResponse(valid)).toEqual(valid);
  expect(() => parseResponse(response(null))).toThrow();
  expect(() => parseResponse(response({ ...NATIVE_RECORDING_SETS_V1, members: [] }))).toThrow();
});

it('rejects malformed native status fields', () => {
  for (const status of [
    { ...createStatus(), warnings: {} },
    { ...createStatus(), capabilities: { capture: {} } },
    { ...createStatus(), controllerLease: createInvalidLeaseStatus() },
    { ...createStatus(), error: { code: 'unknown' } },
    { ...createStatus(), install: { platform: { kind: 'windows' } } },
  ]) {
    expect(() =>
      runtimeNativeAppMessageContracts[MessageType.NATIVE_APP_QUERY].parseResponse({
        status,
        success: true,
      })
    ).toThrow();
  }
});

it('rejects malformed native settings responses', () => {
  expect(() =>
    runtimeNativeAppMessageContracts[MessageType.NATIVE_APP_QUERY].parseResponse({
      status: { ...createStatus(), effectiveSettings: createInvalidEffectiveSettings() },
      success: true,
    })
  ).toThrow();

  expect(() =>
    runtimeNativeAppMessageContracts[MessageType.NATIVE_APP_MUTATION].parseResponse({
      settings: { screenshots: {} },
      success: true,
    })
  ).toThrow();
});

function createInvalidLeaseStatus() {
  return {
    controller: {
      browserFamily: 'chrome',
      connectionId: 'conn-1',
      extensionId: 'extension-id',
      profileKey: 'profile-1',
    },
    controllerLeaseId: 'lease-1',
    expiresAtEpochMs: 1,
    protocolVersion: 2,
    status: 'accepted',
    type: 'app.controller.lease',
  };
}

function createFullStatus() {
  return {
    ...createStatus(),
    appStatus: createFullAppStatus(),
    capabilities: createFullCapabilities(),
    controllerLease: {
      ...createInvalidLeaseStatus(),
      status: 'granted',
      selectionStatus: 'selected',
    },
    effectiveSettings: { ...nativeSettingsFixture, warnings: [] },
    error: { code: 'unknown', recoverable: true },
    lastHeartbeatAt: 1,
    trayActions: {
      actions: [{ enabled: true, id: 'open-settings', kind: 'open-settings', label: 'Open' }],
      revision: 'tray-1',
      shortcutPriority: {
        shortcutLabels: ['Ctrl+S'],
        when: 'browser-active',
        winner: 'extension',
      },
    },
  };
}

function createFullAppStatus() {
  return {
    connectedBrowser: true,
    install: createStatus().install,
    lastError: { code: 'unknown', message: 'Recovered', recoverable: true },
    recording: { durationMs: 10, recordingId: 'recording-1', status: 'recording' },
    settingsRevision: 'settings-1',
  };
}

function createFullCapabilities() {
  return {
    audio: {
      microphoneDevices: [],
      supportsMicrophone: true,
      supportsMixedAudio: true,
      supportsSystemAudio: true,
      unavailableReasons: [],
    },
    capture: {
      screenshotModes: ['screen'],
      supportsFreezeRegionSelection: true,
      videoModes: ['screen'],
    },
    codecs: {
      audio: ['aac'],
      containers: ['mp4'],
      hardwareEncoderAvailable: true,
      unavailableReasons: [],
      video: ['h264'],
    },
    limits: {
      maxChunkBytes: 524288,
      maxFps: 60,
      maxHeight: 2160,
      maxRecordingBytes: 1024,
      maxScreenshotBytes: 1024,
      maxWidth: 3840,
    },
  };
}

function createInvalidEffectiveSettings() {
  return {
    ...nativeSettingsFixture,
    video: {
      ...nativeSettingsFixture?.video,
      advanced: {
        ...nativeSettingsFixture?.video.advanced,
        videoBitrateMbpsOverride: 120,
      },
    },
    warnings: [],
  };
}

it('rejects malformed or secret-bearing render offers in native status responses', () => {
  const status = createFullStatus();
  const offer = {
    protocol: 'render-jobs-v1',
    engine: 'sniptale-1',
    recipeVersion: 1,
    profiles: [
      {
        profileId: 'avc-mf',
        encoder: 'media-foundation',
        control: 'vbr',
        video: 'avc',
        audio: 'aac',
        container: 'mp4',
        maxWidth: 160,
        maxHeight: 90,
        maxFps: 30,
      },
    ],
    features: ['background'],
    maxBytes: 16777216,
    maxChunkBytes: 1048576,
    resume: true,
  };
  const parse = (renderJobs: unknown) =>
    runtimeNativeAppMessageContracts[MessageType.NATIVE_APP_QUERY].parseResponse({
      status: { ...status, capabilities: { ...status.capabilities, renderJobs } },
      success: true,
    });
  expect(parse(offer)).toMatchObject({ status: { capabilities: { renderJobs: offer } } });
  expect(() => parse({ ...offer, profiles: [] })).toThrow();
  expect(() => parse({ ...offer, ticket: 'untrusted' })).toThrow();
});

const render = runtimeNativeAppMessageContracts[MessageType.NATIVE_APP_RENDER];
const key = '12345678-1234-4234-8333-123456789abc';
const request = { type: MessageType.NATIVE_APP_RENDER, requestId: key };
const source = { aggregateId: 'recording:local', generation: key, revision: 1 };

it('admits only Gallery operations and excludes native commands and payloads', () => {
  const start = { op: 'start', target: source, sha256: 'a'.repeat(64) };
  for (const action of [
    { op: 'check' },
    { op: 'inspect' },
    { op: 'resume' },
    start,
    { op: 'retry', key },
    { op: 'cancel', key },
    { op: 'forget', key },
    { op: 'confirm', key, token: key, accepted: false },
  ]) {
    const input = { ...request, action };
    expect(render.parseRequest(input)).toEqual(input);
  }
  for (const action of [
    { op: 'grant', key },
    { op: 'prepare', key },
    { op: 'release', key },
    { op: 'status', jobId: key },
    { op: 'resume', key },
    { op: 'inspect', jobId: key },
    { op: 'cancel' },
    { op: 'retry', key: key.toUpperCase() },
    { op: 'confirm', key, token: key, accepted: 'true' },
    { ...start, sha256: 'a'.repeat(63) },
    { ...start, recipe: 'payload' },
    { ...start, target: { ...source, revision: 1.5 } },
    { ...start, target: { ...source, generation: 'stale' } },
    { ...start, target: { ...source, aggregateId: '' } },
    { ...start, target: { ...source, file: 'arbitrary' } },
  ])
    expect(() => render.parseRequest({ ...request, action })).toThrow();
  expect(() => render.parseRequest({ ...request, action: start, ticket: 'opaque' })).toThrow();
  expect(() => render.parseRequest({ ...request, requestId: 'unknown', action: start })).toThrow();
});

it('limits delivery metadata to verification and the result link to saved recordings', () => {
  const receipt = {
    bytes: 42,
    sha256: 'b'.repeat(64),
    video: 'avc',
    audio: 'aac',
    container: 'mp4',
    width: 160,
    height: 90,
    durationUs: 12_000_000,
    audioReencoded: true,
    videoReencoded: true,
  };
  const delivery = { token: key, assetId: key, receipt };
  const view = { phase: 'verifying', progress: 1000, key };
  const saved = { ...view, phase: 'saved', outputId: key };
  for (const response of [
    { success: true },
    { success: true, view: { ...view, delivery } },
    { success: true, view: { ...view, phase: 'paused', canCancel: true } },
    { success: true, view: saved },
    { success: false, error: 'offline' },
  ])
    expect(render.parseResponse(response)).toEqual(response);
  for (const invalid of [
    { ...view, progress: -1 },
    { ...view, progress: 1001 },
    { ...view, phase: 'saved' },
    { ...view, outputId: key },
    { ...saved, outputId: 'recording:external' },
    { ...saved, delivery },
    { ...saved, canCancel: true },
    { ...view, delivery: { ...delivery, port: 8090 } },
    { ...view, delivery: { ...delivery, receipt: { ...receipt, bytes: 0 } } },
    { ...view, delivery: { ...delivery, assetId: '../private' } },
    { ...view, owner: 'installation' },
  ])
    expect(() => render.parseResponse({ success: true, view: invalid })).toThrow();
  expect(() => render.parseResponse({ success: true, ticket: 'opaque' })).toThrow();
  expect(() => render.parseResponse({ success: false, error: 'raw exception' })).toThrow();
});

it('separates server consent and execution from Desktop and rejects hidden authority', () => {
  const server = runtimeNativeAppMessageContracts[MessageType.RENDER_SERVER];
  const request = { type: MessageType.RENDER_SERVER, requestId: crypto.randomUUID() };
  const pair = { op: 'pair', port: 3121 };
  const action = {
    op: 'start',
    target: { aggregateId: 'media', generation: crypto.randomUUID(), revision: 1 },
    sha256: 'a'.repeat(64),
    fps: 30,
    binding: crypto.randomUUID(),
  };
  const mp4 = { ...action, mp4: true, fps: 10 };
  const probe = { op: 'probe-mp4', binding: action.binding };
  for (const input of [
    pair,
    { op: 'pair', httpsOrigin: 'https://render.example:9443' },
    { op: 'render', action },
    { op: 'render', action: probe },
    { op: 'render', action: mp4 },
  ])
    expect(server.parseRequest({ ...request, action: input })).toBeTruthy();
  for (const input of [
    { op: 'render', action: { ...probe, media: 'file' } },
    { op: 'render', action: { ...mp4, fps: 30 } },
    { op: 'render', action: { ...mp4, mp4: false } },
    { ...pair, port: 80 },
    { ...pair, host: 'localhost' },
    { ...pair, httpsOrigin: 'https://render.example' },
    { op: 'pair', httpsOrigin: 'http://render.example' },
    { op: 'pair', httpsOrigin: 'https://render.example/file' },
    { op: 'pair', httpsOrigin: 'https://render.example', token: 'x' },
    { op: 'render', action: { ...action, httpsOrigin: 'https://render.example' } },
    { op: 'approve' },
    { op: 'render', action: { ...action, fps: 24 } },
    { op: 'render', action: { ...action, binding: 'stale' } },
    action,
  ])
    expect(() => server.parseRequest({ ...request, action: input })).toThrow();
  expect(() =>
    runtimeNativeAppMessageContracts[MessageType.NATIVE_APP_RENDER].parseRequest({
      ...request,
      type: MessageType.NATIVE_APP_RENDER,
      action,
    })
  ).toThrow();
  expect(() =>
    server.parseResponse({
      success: true,
      connection: { state: 'unconfigured', privateKey: 'secret' },
    })
  ).toThrow();
});

it('requires a checked local source only for staged server MP4', () => {
  const server = runtimeNativeAppMessageContracts[MessageType.RENDER_SERVER];
  const native = runtimeNativeAppMessageContracts[MessageType.NATIVE_APP_RENDER];
  const receipt = {
    container: 'mp4',
    audio: 'aac',
    video: 'avc',
    width: 160,
    height: 90,
    durationUs: 12_000_000,
    sha256: 'c'.repeat(64),
    bytes: 2000,
    videoReencoded: true,
    audioReencoded: false,
  };
  const id = crypto.randomUUID();
  const view = { key: id, phase: 'verifying', progress: 1000 };
  const delivery = {
    token: id,
    assetId: id,
    receipt,
    fps: 10,
    source: { assetId: crypto.randomUUID(), bytes: 1000, sha256: 'a'.repeat(64) },
  };
  const result = { success: true, view: { ...view, delivery } };
  expect(server.parseResponse(result)).toEqual(result);
  expect(() => native.parseResponse(result)).toThrow();
  for (const delta of [
    { fps: 30 },
    { source: null },
    { receipt: { ...receipt, audioReencoded: true } },
  ]) {
    expect(() =>
      server.parseResponse({
        success: true,
        view: { ...view, delivery: { ...delivery, ...delta } },
      })
    ).toThrow();
  }
});

it('requires the size plan for 30 fps MP4 and keeps probe details out of Desktop', () => {
  const server = runtimeNativeAppMessageContracts[MessageType.RENDER_SERVER];
  const native = runtimeNativeAppMessageContracts[MessageType.NATIVE_APP_RENDER];
  const id = crypto.randomUUID();
  const target = { aggregateId: 'r', generation: id, revision: 1 };
  const plan = {
    profileId: 'webcodecs-avc-aac',
    width: 1920,
    height: 1080,
    durationUs: 30000000,
    fps: { numerator: 30, denominator: 1 },
    videoMode: 'render',
    audioMode: 'copy',
    preset: 'size',
    presetVersion: 1,
    targetBytes: 8874171,
  };
  const size = { op: 'probe-size', plan, bitrate: 2190973 };
  const probe = { op: 'probe-size', binding: id, target, size };
  const start = { ...probe, op: 'start', fps: 30, sha256: 'a'.repeat(64) };
  const read = (action: unknown) =>
    server.parseRequest({
      type: MessageType.RENDER_SERVER,
      requestId: id,
      action: { op: 'render', action },
    });
  expect(read(probe)).toBeTruthy();
  expect(read(start)).toBeTruthy();
  for (const input of [
    { ...probe, file: 'local' },
    { ...start, mp4: true },
    { ...start, fps: 10 },
    { ...probe, size: { ...size, bitrate: 0 } },
    { ...start, size: { ...size, plan: { ...plan, targetBytes: 0 } } },
  ])
    expect(() => read(input)).toThrow();
  expect(() =>
    native.parseRequest({ type: MessageType.NATIVE_APP_RENDER, requestId: id, action: start })
  ).toThrow();
  const source = { assetId: id, sha256: 'a'.repeat(64), bytes: 512 };
  const receipt = {
    width: 1920,
    height: 1080,
    durationUs: 30000000,
    container: 'mp4',
    video: 'avc',
    audio: 'aac',
    audioReencoded: false,
    videoReencoded: true,
    bytes: 1024,
    sha256: 'b'.repeat(64),
  };
  const delivery = {
    source,
    receipt,
    size: plan,
    fps: 30,
    token: id,
    assetId: crypto.randomUUID(),
  };
  const reply = (value: unknown) => ({
    success: true,
    view: { phase: 'verifying', key: id, progress: 1000, delivery: value },
  });
  expect(server.parseResponse(reply(delivery))).toBeTruthy();
  expect(() => native.parseResponse(reply(delivery))).toThrow();
  for (const delta of [
    { fps: 10 },
    { receipt: { ...receipt, durationUs: 20000000 } },
    { source: null },
    { size: null },
  ])
    expect(() => server.parseResponse(reply({ ...delivery, ...delta }))).toThrow();
});
