import { browserRuntime } from '@sniptale/platform/browser/runtime';
import { isOwnedExtensionPagePath } from '../../../platform/navigation/extension-pages/sender-url';
import {
  AGGREGATE_EDITOR_PRESENCE_PORT,
  parseAggregateEditorClientMessage,
} from '../../../contracts/aggregate-promotion';
import { registerAggregateEditorPresence } from './presence-registry';

function senderOwnsAggregate(
  aggregate: { id: string; kind: 'image' | 'scenario' | 'video-project' },
  senderUrl: string
): boolean {
  if (aggregate.kind === 'video-project') return false;
  const image = aggregate.kind === 'image';
  const path = image
    ? 'apps/extension/src/editor/index.html'
    : 'apps/extension/src/scenario-editor/index.html';
  if (!isOwnedExtensionPagePath(senderUrl, path)) return false;
  const search = new URL(senderUrl).searchParams;
  return search.get(image ? 'assetId' : 'projectId') === aggregate.id;
}

export function registerAggregateEditorPresencePorts(): () => void {
  const stopPorts = new Set<() => void>();
  const unsubscribe = browserRuntime.subscribeToConnections((port) => {
    if (port.name !== AGGREGATE_EDITOR_PRESENCE_PORT) return;
    let unregister: (() => void) | null = null;
    let stopped = false;
    const stop = (disconnect: boolean) => {
      if (stopped) return;
      stopped = true;
      unregister?.();
      unregister = null;
      port.onMessage.removeListener(onMessage);
      port.onDisconnect.removeListener(onDisconnect);
      stopPorts.delete(stopForShutdown);
      if (disconnect) port.disconnect();
    };
    const stopForShutdown = () => stop(true);
    const onMessage = (rawMessage: unknown) => {
      if (stopped) return;
      const message = parseAggregateEditorClientMessage(rawMessage);
      if (message?.type !== 'register') return;
      const documentId = port.sender?.documentId;
      const senderUrl = port.sender?.url;
      if (!documentId || !senderUrl || !senderOwnsAggregate(message.aggregate, senderUrl)) {
        stop(true);
        return;
      }
      unregister?.();
      unregister = registerAggregateEditorPresence({
        aggregate: message.aggregate,
        documentId,
        port,
        senderUrl,
      });
    };
    const onDisconnect = () => stop(false);
    port.onMessage.addListener(onMessage);
    port.onDisconnect.addListener(onDisconnect);
    stopPorts.add(stopForShutdown);
  });
  return () => {
    unsubscribe();
    for (const stop of [...stopPorts]) stop();
  };
}
