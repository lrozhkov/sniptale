import type {
  NativeHistoryInboundMessage,
  NativeHistoryOutboundMessage,
} from '../../../contracts/native-app/attachment-message-types';
import type {
  NativeRecordingSetInboundMessage as Inbound,
  NativeRecordingSetOutboundMessage as Outbound,
} from '../../../contracts/native-app/recording-set-message-types';
import type {
  SetDelivery,
  SetPublication,
} from '../../../composition/persistence/recordings/native-set/identity';
import type { SetPermit } from '../../../composition/persistence/recordings/native-set/pending';
import {
  dispatchSetHistory,
  recordingSetHistoryScope,
} from '../../../composition/persistence/recordings/native-set/publication';
import { sameReviewValue } from '../../../features/video/review/history-value';
import { createNativeRecordingHistoryIngestion } from './history-ingestion';
import { runNativeBestEffort } from './commit-failures';

type History = Extract<Inbound, { type: 'app.recording.set.history' }>;
type Kind = 'cursor' | 'events';
function stream(message: NativeHistoryInboundMessage | NativeHistoryOutboundMessage): Kind {
  return 'trajectoryId' in message ? 'cursor' : 'events';
}

/** One live media receipt grants access to the primary's two independent v1 streams. */
export function createSetHistory(
  delivery: SetDelivery,
  saved: SetPublication,
  permit: SetPermit,
  cancel: AbortController,
  post: (message: Outbound) => void
) {
  const scope = recordingSetHistoryScope(delivery, saved, permit);
  const { recordingId, videoSha256, controllerLeaseId } = scope.offer;
  const { manifestSha256, manifest } = delivery;
  const { deliveryId, primaryKey, cursor, events } = manifest;
  const { acceptId } = saved;
  const pending = new Map<Kind, string>();
  const ingestion = createNativeRecordingHistoryIngestion({
    scope,
    currentLeaseId() {
      permit.assertCurrent();
      return controllerLeaseId;
    },
    enabled: (kind) => !!(kind === 'cursor' ? cursor : events),
  });

  function matches(message: Inbound) {
    return (
      message.controllerLeaseId === controllerLeaseId &&
      message.deliveryId === deliveryId &&
      message.manifestSha256 === manifestSha256 &&
      message.acceptId === acceptId
    );
  }

  function admitted(raw: History) {
    const { message } = raw;
    if (
      !matches(raw) ||
      raw.key !== primaryKey ||
      message.recordingId !== recordingId ||
      message.controllerLeaseId !== controllerLeaseId
    )
      return false;
    const valid =
      'trajectoryId' in message
        ? message.trajectoryId === cursor?.trajectoryId
        : message.eventStreamId === events?.eventStreamId;
    if (!valid) return false;
    if (
      'descriptor' in message &&
      !sameReviewValue(message.descriptor, stream(message) === 'cursor' ? cursor : events)
    )
      return false;
    return 'videoSha256' in message
      ? message.videoSha256 === videoSha256
      : pending.get(stream(message)) === message.requestId;
  }

  async function send(messages: NativeHistoryOutboundMessage[]) {
    if (!messages.length) return;
    await dispatchSetHistory(delivery, saved, permit, () => {
      for (const message of messages) {
        permit.assertCurrent();
        const kind = stream(message);
        if ('receipt' in message) pending.delete(kind);
        else pending.set(kind, message.requestId);
        post({
          type: 'extension.recording.set.history',
          protocolVersion: 2,
          revision: 1,
          deliveryId,
          manifestSha256,
          acceptId,
          controllerLeaseId,
          key: primaryKey,
          message,
        });
      }
    });
  }

  // A single owner serializes the shared revision. Buffer at most one answer per stream.
  let tail = Promise.resolve();
  const waiting = new Set<Kind>();
  return {
    matches,
    close: () => cancel.abort(),
    start() {
      tail = runNativeBestEffort(async () => {
        await permit.verify();
        await send(await ingestion.resume(recordingId, controllerLeaseId, true));
      });
      return tail;
    },
    accept(raw: History) {
      const kind = stream(raw.message);
      if (waiting.has(kind) || !admitted(raw)) return;
      waiting.add(kind);
      tail = tail.then(() =>
        runNativeBestEffort(async () => {
          waiting.delete(kind);
          await permit.verify();
          if (admitted(raw)) await send(await ingestion.handle(raw.message));
        })
      );
      return tail;
    },
  };
}
