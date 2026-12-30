import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRuntimePortFixture } from '../../../../../../tooling/test/support/chrome-runtime-port';
import { getAudioJobSenderConsumer, isAudioJobSender } from './authorization';
import { createAudioJobService } from './service';
import { registerAudioJobPorts } from './port';
import { AUDIO_JOB_PORT_NAME, parseAudioJobClientMessage } from '../../../contracts/ai/audio';

const browser = vi.hoisted(() => ({
  listener: null as ((port: chrome.runtime.Port) => void) | null,
  unsubscribe: vi.fn(),
}));
vi.mock('@sniptale/platform/browser/runtime', async (importOriginal) => {
  const original = await importOriginal<typeof import('@sniptale/platform/browser/runtime')>();
  return {
    ...original,
    browserRuntime: {
      ...original.browserRuntime,
      subscribeToConnections(listener: (port: chrome.runtime.Port) => void) {
        browser.listener = listener;
        return browser.unsubscribe;
      },
    },
  };
});
const sender = {
  id: 'extension',
  documentId: 'document',
  frameId: 0,
  url: 'chrome-extension://extension/apps/extension/src/gallery/index.html',
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('chrome', {
    runtime: { id: 'extension', getURL: (path: string) => 'chrome-extension://extension/' + path },
  });
});
afterEach(() => vi.unstubAllGlobals());

function connectedPort(owner: typeof sender | 'scenario' = sender) {
  const service = createAudioJobService();
  const connection = { receive: vi.fn(), disconnect: vi.fn(async () => undefined) };
  const connect = vi.spyOn(service, 'connect').mockReturnValue(connection);
  const stop = registerAudioJobPorts(service);
  const fixture = createRuntimePortFixture({
    name: AUDIO_JOB_PORT_NAME,
    sender:
      owner === 'scenario'
        ? {
            ...sender,
            url: 'chrome-extension://extension/apps/extension/src/scenario-editor/index.html',
          }
        : owner,
  });
  browser.listener?.(fixture.port);
  return { ...fixture, connection, connect, stop };
}

describe('Gallery audio ingress', () => {
  it('rejects missing identity, content frames and another extension document', async () => {
    expect(await isAudioJobSender(sender)).toBe(true);
    expect(await isAudioJobSender(undefined)).toBe(false);
    expect(await isAudioJobSender({ ...sender, id: 'other' })).toBe(false);
    expect(await isAudioJobSender({ ...sender, url: 'https://example.test/' })).toBe(false);
    expect(await isAudioJobSender({ ...sender, frameId: 1 })).toBe(false);
    expect(await isAudioJobSender({ id: sender.id, frameId: 0, url: sender.url })).toBe(false);
  });
  it('ignores other channels and disconnects unauthorized Gallery channels before service access', () => {
    const service = createAudioJobService();
    const connect = vi.spyOn(service, 'connect');
    registerAudioJobPorts(service);
    const other = createRuntimePortFixture({ name: 'other', sender });
    browser.listener?.(other.port);
    expect(other.disconnect).not.toHaveBeenCalled();
    const unauthorized = createRuntimePortFixture({
      name: AUDIO_JOB_PORT_NAME,
      sender: { ...sender, id: 'other' },
    });
    browser.listener?.(unauthorized.port);
    expect(unauthorized.disconnect).toHaveBeenCalledOnce();
    expect(connect).not.toHaveBeenCalled();
  });
  it('parses messages, delivers fixed server frames and removes listeners on disconnect', async () => {
    const fixture = connectedPort();
    fixture.onMessage.emit({ type: 'cancel', requestId: 'r' });
    expect(fixture.connection.receive).toHaveBeenCalledExactlyOnceWith({
      type: 'cancel',
      requestId: 'r',
    });
    fixture.connect.mock.calls[0]?.[0]({ type: 'failure', requestId: 'r', code: 'cancelled' });
    expect(fixture.postMessage).toHaveBeenCalledWith({
      type: 'failure',
      requestId: 'r',
      code: 'cancelled',
    });
    fixture.onDisconnect.emit(fixture.port);
    await Promise.resolve();
    fixture.onMessage.emit({ type: 'cancel', requestId: 'later' });
    expect(fixture.connection.receive).toHaveBeenCalledTimes(1);
    expect(fixture.connection.disconnect).toHaveBeenCalledOnce();
    fixture.stop();
    expect(browser.unsubscribe).toHaveBeenCalledOnce();
  });
  it('disconnects malformed frames and aborts work when reply delivery fails', async () => {
    const fixture = connectedPort();
    fixture.onMessage.emit({ type: 'execute', requestId: 'r', ticket: '../escape' });
    expect(fixture.disconnect).toHaveBeenCalledOnce();
    expect(fixture.connection.disconnect).toHaveBeenCalledOnce();
    expect(fixture.connection.receive).not.toHaveBeenCalled();
    fixture.connection.disconnect.mockRejectedValueOnce(new Error('cleanup failed'));
    fixture.postMessage.mockImplementationOnce(() => {
      throw new Error('Port closed');
    });
    fixture.connect.mock.calls[0]?.[0]({ type: 'failure', requestId: 'r', code: 'cancelled' });
    await Promise.resolve();
    expect(fixture.connection.disconnect).toHaveBeenCalledTimes(2);
  });
  it('rejects a ticket under another staged identity', () => {
    expect(
      parseAudioJobClientMessage({
        type: 'execute',
        requestId: 'r',
        ticket: '12345678-1234-4234-8234-123456789abc',
        staged: { id: '12345678-1234-4234-8234-123456789abd', mimeType: 'audio/wav', size: 44 },
      })
    ).toBeNull();
  });
});

it('admits original targets but refuses legacy and mixed target payloads at the Port', () => {
  const fixture = connectedPort();
  const message = {
    type: 'start',
    requestId: 'r',
    operation: 'transcription',
    modelId: 'm',
    scope: {
      workspaceId: 'w',
      workspaceRevision: 1,
      target: { kind: 'original' },
      assetId: 'source',
      nativeStart: 0,
      nativeEnd: 1,
    },
  };
  fixture.onMessage.emit(message);
  expect(fixture.connection.receive).toHaveBeenCalledExactlyOnceWith(message);
  fixture.onMessage.emit({ ...message, scope: { ...message.scope, clipId: 'legacy' } });
  fixture.onMessage.emit({
    ...message,
    scope: { ...message.scope, target: { kind: 'original', clipId: 'clip' } },
  });
  expect(fixture.connection.receive).toHaveBeenCalledTimes(1);
  fixture.stop();
});

const editorUrl = 'chrome-extension://extension/apps/extension/src/video-editor/index.html';
const editorPage = {
  contextType: 'TAB',
  frameId: 0,
  tabId: 5,
  documentId: sender.documentId,
  documentUrl: editorUrl + '?workspaceId=w',
  documentOrigin: 'chrome-extension://extension',
};

function reviewPortOwner(getContexts: () => Promise<unknown[]> = async () => [editorPage]) {
  vi.stubGlobal('chrome', {
    runtime: {
      id: sender.id,
      getURL: (path: string) => 'chrome-extension://extension/' + path,
      getContexts,
    },
  });
  return {
    ...sender,
    documentLifecycle: 'active' as const,
    origin: editorPage.documentOrigin,
    url: editorPage.documentUrl,
    tab: { id: editorPage.tabId, url: editorPage.documentUrl } as chrome.tabs.Tab,
  };
}

it('binds the editor Port to the selected Review and refuses Montage in both hosts', async () => {
  const editorSender = reviewPortOwner();
  const projectScope = {
    projectId: 'project',
    projectRevision: 3,
    projectUpdatedAt: 10,
    target: { kind: 'project-clip' as const, clipId: 'clip' },
    assetId: 'asset',
    nativeStart: 1,
    nativeEnd: 3,
  };
  const start = {
    type: 'start',
    operation: 'transcription',
    requestId: 'r',
    modelId: 'm',
    approvedProviderId: 'provider',
    scope: projectScope,
  };
  expect(await isAudioJobSender(editorSender)).toBe(true);
  expect(await isAudioJobSender(editorSender, projectScope)).toBe(false);
  expect(await isAudioJobSender(sender, projectScope)).toBe(false);
  const galleryScope = {
    workspaceId: 'w',
    workspaceRevision: 1,
    target: { kind: 'original' as const },
    assetId: 'source',
    nativeStart: 0,
    nativeEnd: 1,
  };
  expect(await isAudioJobSender(editorSender, galleryScope)).toBe(true);
  expect(await isAudioJobSender(sender, galleryScope)).toBe(true);
  const accepted = connectedPort(editorSender);
  const current = { ...start, scope: galleryScope };
  accepted.onMessage.emit(current);
  await vi.waitFor(() =>
    expect(accepted.connection.receive).toHaveBeenCalledExactlyOnceWith(current)
  );
  expect(accepted.connect.mock.calls[0]?.[1]).toEqual({ workspaceId: 'w' });
  for (const scope of [projectScope, { ...galleryScope, workspaceId: 'another' }]) {
    const other = connectedPort(editorSender);
    other.onMessage.emit({ ...start, scope });
    await vi.waitFor(() => expect(other.disconnect).toHaveBeenCalledOnce());
    expect(other.connection.receive).not.toHaveBeenCalled();
  }
  const wrongGallery = connectedPort();
  wrongGallery.onMessage.emit(start);
  expect(wrongGallery.disconnect).toHaveBeenCalledOnce();
  expect(wrongGallery.connection.receive).not.toHaveBeenCalled();
  for (const patch of [
    { documentLifecycle: 'cached' },
    { frameId: 1 },
    { documentId: '' },
    { url: editorSender.url.replace('workspaceId', 'project') },
  ]) {
    const rejected = connectedPort({ ...editorSender, ...patch });
    await vi.waitFor(() => expect(rejected.disconnect).toHaveBeenCalledOnce());
    expect(rejected.connect).not.toHaveBeenCalled();
  }
});

it('rechecks the active editor for each audio connection and forgets cancelled starts', async () => {
  const lookup = Promise.withResolvers<unknown[]>();
  const getContexts = vi.fn(() => lookup.promise);
  const owner = { ...reviewPortOwner(getContexts), url: editorUrl };
  const start = {
    type: 'start',
    operation: 'transcription',
    requestId: 'live',
    modelId: 'model',
    approvedProviderId: 'provider',
    scope: {
      workspaceId: 'w',
      workspaceRevision: 1,
      target: { kind: 'original' },
      assetId: 'source',
      nativeStart: 0,
      nativeEnd: 1,
    },
  };
  const active = connectedPort(owner);
  const closed = connectedPort(owner);
  const cancelled = connectedPort(owner);
  const duplicate = connectedPort(owner);
  const stale = connectedPort({ ...owner, documentId: 'previous' });
  for (const fixture of [active, closed, cancelled, duplicate, stale]) {
    fixture.onMessage.emit(start);
    expect(fixture.connect).not.toHaveBeenCalled();
  }
  closed.onDisconnect.emit(closed.port);
  cancelled.onMessage.emit({ type: 'cancel', requestId: start.requestId });
  duplicate.onMessage.emit(start);
  lookup.resolve([editorPage]);
  await vi.waitFor(() => expect(active.connection.receive).toHaveBeenCalledExactlyOnceWith(start));
  expect(active.connect.mock.calls[0]?.[1]).toEqual({ workspaceId: 'w' });
  for (const fixture of [closed, cancelled, duplicate, stale]) {
    expect(fixture.connect).not.toHaveBeenCalled();
    expect(fixture.connection.receive).not.toHaveBeenCalled();
  }
  active.onDisconnect.emit(active.port);
  getContexts.mockResolvedValueOnce([{ ...editorPage, documentId: 'replacement' }]);
  const retry = connectedPort(owner);
  retry.onMessage.emit(start);
  await vi.waitFor(() => expect(retry.disconnect).toHaveBeenCalledOnce());
  expect(retry.connect).not.toHaveBeenCalled();
});

it('refuses Montage speech and malformed scope at ingress', async () => {
  const editorSender = reviewPortOwner();
  const message = {
    type: 'start',
    operation: 'speech',
    requestId: 'speech',
    modelId: 'model',
    approvedProviderId: 'provider',
    phraseId: 'phrase',
    textRevision: 0,
    text: 'Authored narration',
    profile: { voiceId: 'voice', responseFormat: 'mp3' },
    scope: {
      projectId: 'project',
      projectRevision: 3,
      projectUpdatedAt: 10,
      target: { kind: 'project-text' as const, documentId: 'script', fragmentId: 'phrase' },
      basisHash: `sha256:${'a'.repeat(64)}`,
    },
  };
  expect(await isAudioJobSender(editorSender, message.scope)).toBe(false);
  expect(await isAudioJobSender(sender, message.scope)).toBe(false);
  const denied = connectedPort(editorSender);
  denied.onMessage.emit(message);
  await vi.waitFor(() => expect(denied.disconnect).toHaveBeenCalledOnce());
  expect(denied.connection.receive).not.toHaveBeenCalled();
  const gallery = connectedPort();
  gallery.onMessage.emit(message);
  expect(gallery.disconnect).toHaveBeenCalledOnce();
  expect(gallery.connection.receive).not.toHaveBeenCalled();
  for (const scope of [
    { ...message.scope, basisHash: 'not-a-digest' },
    { ...message.scope, assetId: 'unrelated-bytes' },
    { ...message.scope, target: { ...message.scope.target, documentId: '' } },
  ]) {
    const malformed = connectedPort(editorSender);
    malformed.onMessage.emit({ ...message, scope });
    expect(malformed.disconnect).toHaveBeenCalledOnce();
    expect(malformed.connection.receive).not.toHaveBeenCalled();
  }
  denied.stop();
  gallery.stop();
});

const scenarioStart = {
  type: 'start',
  requestId: 'scenario',
  operation: 'speech',
  modelId: 'model',
  approvedProviderId: 'provider',
  text: 'Saved action',
  profile: { voiceId: 'voice', responseFormat: 'mp3' },
  scope: {
    workspaceId: 'scenario',
    workspaceRevision: 1,
    target: { kind: 'scenario-text', slideId: 'slide', objectId: 'action' },
    sourceTextHash: 'a'.repeat(64),
  },
};

it('binds the exact owned top-level Scenario document to its consumer', () => {
  const scenarioSender = {
    ...sender,
    url: 'chrome-extension://extension/apps/extension/src/scenario-editor/index.html',
  };
  expect(getAudioJobSenderConsumer(sender)).toBe('gallery');
  expect(getAudioJobSenderConsumer(scenarioSender)).toBe('scenario');
  expect(
    getAudioJobSenderConsumer({ id: scenarioSender.id, frameId: 0, url: scenarioSender.url })
  ).toBeNull();
  for (const patch of [
    { frameId: 1 },
    { id: 'other' },
    { url: 'chrome-extension://extension/apps/extension/src/scenario-editor/index.html.extra' },
    { url: 'https://example.test/apps/extension/src/scenario-editor/index.html' },
    { url: 'chrome-extension://other/apps/extension/src/scenario-editor/index.html' },
  ])
    expect(getAudioJobSenderConsumer({ ...scenarioSender, ...patch })).toBeNull();
  const fixture = connectedPort('scenario');
  expect(fixture.connect.mock.calls[0]?.[1]).toBe('scenario');
  fixture.onMessage.emit(scenarioStart);
  expect(fixture.connection.receive).toHaveBeenCalledExactlyOnceWith(scenarioStart);
});

it.each(['gallery', 'editor'] as const)(
  'refuses Scenario scope from %s before service dispatch',
  async (consumer) => {
    const fixture = consumer === 'editor' ? connectedPort(reviewPortOwner()) : connectedPort();
    fixture.onMessage.emit(scenarioStart);
    await vi.waitFor(() => expect(fixture.disconnect).toHaveBeenCalledOnce());
    expect(fixture.connection.receive).not.toHaveBeenCalled();
  }
);

it.each(['speech', 'transcription'] as const)(
  'refuses video %s from Scenario before service dispatch',
  (operation) => {
    const fixture = connectedPort('scenario');
    fixture.onMessage.emit({
      type: 'start',
      requestId: 'video',
      operation,
      modelId: 'model',
      ...(operation === 'speech'
        ? { phraseId: 'phrase', textRevision: 1, text: 'hello', profile: scenarioStart.profile }
        : {}),
      scope: {
        workspaceId: 'video',
        workspaceRevision: 1,
        target: { kind: 'original' },
        assetId: 'asset',
        nativeStart: 0,
        nativeEnd: 1,
      },
    });
    expect(fixture.disconnect).toHaveBeenCalledOnce();
    expect(fixture.connection.receive).not.toHaveBeenCalled();
  }
);

it('holds one Scenario speech start until both Library documents match and honours early disconnect', async () => {
  const url =
    'chrome-extension://extension/apps/extension/src/scenario-editor/index.html?projectId=scenario';
  const owner = {
    ...sender,
    url,
    frameId: 3,
    documentLifecycle: 'active',
    tab: { id: 7, url: sender.url },
  };
  const lookup = Promise.withResolvers<unknown[]>();
  const getContexts = vi.fn(() => lookup.promise);
  vi.stubGlobal('chrome', {
    runtime: { getURL: (path: string) => 'chrome-extension://extension/' + path, getContexts },
  });
  const active = connectedPort(owner);
  const closed = connectedPort(owner);
  const cancelled = connectedPort(owner);
  const refused = connectedPort({ ...owner, documentId: 'old' });
  for (const fixture of [active, closed, cancelled, refused]) {
    fixture.onMessage.emit(scenarioStart);
    expect(fixture.connect).not.toHaveBeenCalled();
  }
  closed.onDisconnect.emit(closed.port);
  cancelled.onMessage.emit({ type: 'cancel', requestId: 'scenario' });
  const base = { contextType: 'TAB', tabId: 7 };
  lookup.resolve([
    { ...base, documentId: 'gallery', documentUrl: sender.url, frameId: 0 },
    { ...base, documentId: sender.documentId, documentUrl: url, frameId: 3 },
  ]);
  await vi.waitFor(() =>
    expect(active.connection.receive).toHaveBeenCalledExactlyOnceWith(scenarioStart)
  );
  expect(active.connect.mock.calls[0]?.[1]).toBe('scenario');
  expect(closed.connect).not.toHaveBeenCalled();
  expect(cancelled.connect).not.toHaveBeenCalled();
  expect(refused.disconnect).toHaveBeenCalledOnce();
  expect(refused.connect).not.toHaveBeenCalled();
});
