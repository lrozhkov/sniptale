import {
  VOICE_INPUT_HISTORY_PORT_NAME,
  parseVoiceHistoryRequest,
  type VoiceHistoryServerEvent,
} from '@sniptale/runtime-contracts/voice-input';
import type { SettingsExample } from './dev-surface-settings-scenarios';
import { ChromeEvent } from './browser-mocks/browser-mocks.shared';

type RuntimeWithConnect = {
  connect?: (connectInfo?: chrome.runtime.ConnectInfo) => chrome.runtime.Port;
};

type ChromeGlobalHost = {
  chrome?: {
    runtime?: RuntimeWithConnect;
  };
};

const wrappedConnects = new WeakSet<NonNullable<RuntimeWithConnect['connect']>>();

function exampleEntries(
  example: SettingsExample
): Extract<VoiceHistoryServerEvent, { type: 'list' }>['entries'] {
  const count = example === 'studio' ? 8 : example === 'compact' ? 1 : 0;
  return Array.from({ length: count }, (_, i) => {
    const text =
      i % 2 ? 'Studio · Review captions and update the chapter titles.' : 'Studio · Introduction';
    return {
      entryId: `sample-${i}`,
      incarnation: `sample-instance-${i}`,
      epoch: 'example',
      revision: 1,
      sequence: count - i,
      createdAt: 1760000000000 - i * 120000,
      audioDigest: `sha256:${'a'.repeat(64)}`,
      backend: 'model',
      language: 'en-US',
      durationSeconds: 4 + i,
      byteLength: 64000,
      mimeType: 'audio/wav',
      rawTranscript: text,
      transcript: text,
      status: 'ready',
      correctionStatus: 'off',
      failureCode: null,
    };
  });
}

export function handleSettingsDevVoiceHistoryRequest(
  raw: unknown,
  example: SettingsExample = 'default'
): VoiceHistoryServerEvent | null {
  const request = parseVoiceHistoryRequest(raw);
  if (!request) return null;

  switch (request.type) {
    case 'list':
      return { type: 'list', requestId: request.requestId, entries: exampleEntries(example) };
    case 'retry':
      return { type: 'failure', requestId: request.requestId, code: 'model-unavailable' };
    case 'delete':
      return { type: 'failure', requestId: request.requestId, code: 'stale' };
  }
}

/** Create a settings-scoped mock port that returns sample history without audio/network. */
export function createSettingsDevVoiceHistoryPort(
  example: SettingsExample = 'default'
): chrome.runtime.Port {
  const onDisconnect = new ChromeEvent<[chrome.runtime.Port]>();
  const onMessage = new ChromeEvent<[unknown, chrome.runtime.Port]>();
  let disconnected = false;

  const port = {
    name: VOICE_INPUT_HISTORY_PORT_NAME,
    onDisconnect,
    onMessage,
    postMessage: (message: unknown) => {
      if (disconnected) return;
      const event = handleSettingsDevVoiceHistoryRequest(message, example);
      if (!event) return;
      queueMicrotask(() => {
        if (!disconnected) onMessage.emit(event, port);
      });
    },
    disconnect: () => {
      if (disconnected) return;
      disconnected = true;
      onDisconnect.emit(port);
    },
  } as chrome.runtime.Port;

  return port;
}

/** Wrap chrome.runtime.connect after harnessReady for the settings voice history port only. */
export function installSettingsDevVoiceHistoryPortMock(
  host: ChromeGlobalHost = globalThis as ChromeGlobalHost,
  example: SettingsExample = 'default'
): void {
  const runtime = host.chrome?.runtime;
  if (!runtime || typeof runtime.connect !== 'function') return;
  const baseConnect = runtime.connect;
  if (wrappedConnects.has(baseConnect)) return;

  const wrappedConnect = (connectInfo?: chrome.runtime.ConnectInfo): chrome.runtime.Port => {
    if (connectInfo?.name === VOICE_INPUT_HISTORY_PORT_NAME) {
      return createSettingsDevVoiceHistoryPort(example);
    }
    return baseConnect.call(runtime, connectInfo);
  };
  wrappedConnects.add(wrappedConnect);

  Object.defineProperty(runtime, 'connect', {
    configurable: true,
    writable: true,
    value: wrappedConnect,
  });
}
