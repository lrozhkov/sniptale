import type { VoiceInputPreferences } from '@sniptale/runtime-contracts/voice-input';
type EditorRecording = {
  audio: Blob;
  durationSeconds: number;
  preferences: VoiceInputPreferences;
  signal: AbortSignal;
};
export function recognizeEditorVoice(input: EditorRecording) {
  const connected = Reflect.get(window, 'sniptaleConnectedGallery') as
    | { dictate(input: EditorRecording): Promise<string> }
    | undefined;
  if (import.meta.env.MODE === 'standalone' && connected && window === window.top)
    return connected.dictate(input);
  if (!services || window !== window.top) return unavailable();
  return services.recognize(input);
}
type AudioConnection = { receive(message: unknown): void; disconnect(): Promise<void> };
type EditorServices = {
  recognize(input: EditorRecording): Promise<string>;
  request(raw: unknown, fromSettings: boolean): Promise<unknown>;
  audio(send: (message: unknown) => void): AudioConnection;
};

let services: EditorServices | undefined;
const settingsPath = '/apps/extension/src/settings/index.html';

function unavailable(): never {
  throw new Error('Extension service unavailable in standalone Gallery.');
}

/** Settings and Gallery share one service lifetime. Never expose this channel to sandbox frames. */
export function installEditorServices(owner: EditorServices) {
  if (services || window !== window.top) return unavailable();
  services = owner;
  const stop = installSettingsBridge(owner.request);
  return () => {
    services = undefined;
    stop();
  };
}

export function requestEditorConfiguration(raw: unknown, settings: boolean) {
  if (!services || window !== window.top || !Reflect.has(window, 'sniptaleProjectHost'))
    return unavailable();
  return services.request(raw, settings);
}

export function installSettingsBridge(
  request: (raw: unknown, settings: boolean, frame: Window) => Promise<unknown>
) {
  const receive = (event: MessageEvent<unknown>) => {
    const frame = document.querySelector<HTMLIFrameElement>('iframe[data-editor-settings]');
    const reply = event.ports[0];
    if (
      !reply ||
      !frame?.contentWindow ||
      event.origin !== location.origin ||
      event.source !== frame.contentWindow ||
      frame.contentWindow.location.pathname !== settingsPath
    )
      return;
    void request(event.data, true, frame.contentWindow)
      .then(
        (value) => reply.postMessage(value),
        () => reply.postMessage({ success: false, error: 'unavailable' })
      )
      .finally(() => reply.close());
  };
  window.addEventListener('message', receive);
  return () => {
    window.removeEventListener('message', receive);
  };
}

export async function sendEditorMessage(raw: unknown): Promise<unknown> {
  if (services) return services.request(raw, false);
  if (typeof window !== 'undefined' && window === window.top) {
    const connected = Reflect.get(window, 'sniptaleConnectedGallery') as
      | { configure(input: unknown): Promise<unknown> }
      | undefined;
    if (connected) return connected.configure({ action: 'ai', settings: false, message: raw });
  }
  if (typeof window === 'undefined' || window === window.top || location.pathname !== settingsPath)
    return unavailable();
  const { port1, port2 } = new MessageChannel();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('unavailable')), 120000);
      port1.onmessage = (event: MessageEvent<unknown>) => resolve(event.data);
      window.parent.postMessage(raw, location.origin, [port2]);
    });
  } finally {
    clearTimeout(timer);
    port1.close();
  }
}

export function editorAudioPort() {
  if (!services) return unavailable();
  let receive: ((message: unknown) => void) | undefined;
  let closed: (() => void) | undefined;
  const connection = services.audio((message) => receive?.(message));
  return {
    onMessage: {
      addListener(listener: (message: unknown) => void) {
        receive = listener;
      },
    },
    onDisconnect: {
      addListener(listener: () => void) {
        closed = listener;
      },
    },
    postMessage: connection.receive,
    disconnect() {
      receive = undefined;
      void connection.disconnect().catch(() => closed?.());
    },
  };
}

/** Only the paired top-level editor can use local file and provider routes. */
export async function fetchEditorResource(
  input: RequestInfo | URL,
  init?: RequestInit,
  transport = globalThis.fetch
) {
  const token: unknown = Reflect.get(globalThis, 'sniptaleResourceToken');
  if (token === undefined) return transport(input, init);
  const lifetime: unknown = Reflect.get(globalThis, 'sniptaleResourceSignal');
  if (typeof token !== 'string' || !(lifetime instanceof AbortSignal) || lifetime.aborted)
    return unavailable();
  const signal = init?.signal ? AbortSignal.any([lifetime, init.signal]) : lifetime;
  const url = new URL(input instanceof Request ? input.url : input, location.origin);
  if (url.origin !== location.origin || !/^\/(audio|media|output|provider)\//.test(url.pathname))
    return unavailable();
  const headers = new Headers(init?.headers);
  headers.set('x-sniptale-session', token);
  return transport(input, { ...init, signal, headers, credentials: 'omit', redirect: 'error' });
}
