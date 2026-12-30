import { isLibraryToolSender } from '../../../platform/navigation/extension-pages/library-frame';
import { isScenarioEditorSenderUrl } from '../../../platform/navigation/extension-pages/sender-url';
import type { AudioJobConsumer } from './authorization';
import { browserRuntime } from '@sniptale/platform/browser/runtime';
import {
  AUDIO_JOB_PORT_NAME,
  parseAudioJobClientMessage,
  type AudioJobStart,
} from '../../../contracts/ai/audio';
import { getAudioJobSenderConsumer, isAudioJobAllowedForConsumer } from './authorization';
import type { AudioJobService } from './service';

/** Consumer-bound one-shot Port. Disconnect is cancellation, including worker termination. */
export function registerAudioJobPorts(service: AudioJobService): () => void {
  return browserRuntime.subscribeToConnections((port) => {
    if (port.name !== AUDIO_JOB_PORT_NAME) return;
    const consumer = getAudioJobSenderConsumer(port.sender);
    if (consumer instanceof Promise) awaitAudioConsumer(service, port, consumer);
    else if (consumer) bindAudioPort(service, port, consumer);
    else if (port.sender?.frameId && isScenarioEditorSenderUrl(port.sender.url)) {
      const admission = isLibraryToolSender(port.sender, 'scenario').then((allowed) =>
        allowed ? ('scenario' as const) : null
      );
      awaitAudioConsumer(service, port, admission);
    } else port.disconnect();
  });
}

// A client sends start immediately. Hold at most one start and let disconnect
// or cancellation win while Chrome resolves the owning documents.
function awaitAudioConsumer(
  service: AudioJobService,
  port: chrome.runtime.Port,
  admission: Promise<AudioJobConsumer | null>
) {
  let active = true;
  let start: AudioJobStart | null = null;
  function detach() {
    active = false;
    port.onMessage.removeListener(receive);
    port.onDisconnect.removeListener(detach);
  }
  function receive(raw: unknown) {
    const message = parseAudioJobClientMessage(raw);
    if (start || message?.type !== 'start') {
      detach();
      port.disconnect();
      return;
    }
    start = message;
  }
  port.onMessage.addListener(receive);
  port.onDisconnect.addListener(detach);
  void admission.then((consumer) => {
    if (!active) return;
    detach();
    if (!consumer || (start && !isAudioJobAllowedForConsumer(start, consumer))) {
      port.disconnect();
      return;
    }
    const deliver = bindAudioPort(service, port, consumer);
    if (start) deliver(start);
  });
}

function bindAudioPort(
  service: AudioJobService,
  port: chrome.runtime.Port,
  consumer: AudioJobConsumer
) {
  const connection = service.connect((message) => {
    try {
      port.postMessage(message);
    } catch {
      void connection.disconnect().catch(() => undefined);
      // A failed send leaves the staged handle with the coordinator for cleanup.
      if (message.type === 'audio') throw new Error('interrupted');
    }
  }, consumer);
  const onMessage = (raw: unknown) => {
    const message = parseAudioJobClientMessage(raw);
    if (
      !message ||
      (message.type === 'start' && !isAudioJobAllowedForConsumer(message, consumer))
    ) {
      port.disconnect();
      void connection.disconnect().catch(() => undefined);
      return;
    }
    connection.receive(message);
  };
  const onDisconnect = () => {
    port.onMessage.removeListener(onMessage);
    port.onDisconnect.removeListener(onDisconnect);
    void connection.disconnect().catch(() => undefined);
  };
  port.onMessage.addListener(onMessage);
  port.onDisconnect.addListener(onDisconnect);
  return onMessage;
}
