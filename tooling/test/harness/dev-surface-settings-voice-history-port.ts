import {
  VOICE_INPUT_HISTORY_PORT_NAME,
  parseVoiceHistoryRequest,
  type VoiceHistoryServerEvent,
} from '@sniptale/runtime-contracts/voice-input';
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

/** Produce a safe empty/refusal event for the settings development surface voice history port. */
export function handleSettingsDevVoiceHistoryRequest(raw: unknown): VoiceHistoryServerEvent | null {
  const request = parseVoiceHistoryRequest(raw);
  if (!request) return null;

  switch (request.type) {
    case 'list':
      return { type: 'list', requestId: request.requestId, entries: [] };
    case 'retry':
      return { type: 'failure', requestId: request.requestId, code: 'model-unavailable' };
    case 'delete':
      return { type: 'failure', requestId: request.requestId, code: 'stale' };
  }
}

/** Create a settings-scoped mock port that returns an empty voice history without audio/network. */
export function createSettingsDevVoiceHistoryPort(): chrome.runtime.Port {
  const onDisconnect = new ChromeEvent<[chrome.runtime.Port]>();
  const onMessage = new ChromeEvent<[unknown, chrome.runtime.Port]>();
  let disconnected = false;

  const port = {
    name: VOICE_INPUT_HISTORY_PORT_NAME,
    onDisconnect,
    onMessage,
    postMessage: (message: unknown) => {
      if (disconnected) return;
      const event = handleSettingsDevVoiceHistoryRequest(message);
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
  host: ChromeGlobalHost = globalThis as ChromeGlobalHost
): void {
  const runtime = host.chrome?.runtime;
  if (!runtime || typeof runtime.connect !== 'function') return;
  const baseConnect = runtime.connect;
  if (wrappedConnects.has(baseConnect)) return;

  const wrappedConnect = (connectInfo?: chrome.runtime.ConnectInfo): chrome.runtime.Port => {
    if (connectInfo?.name === VOICE_INPUT_HISTORY_PORT_NAME) {
      return createSettingsDevVoiceHistoryPort();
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
