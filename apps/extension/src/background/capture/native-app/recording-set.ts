import type { NativeAppCapabilities } from '../../../contracts/native-app';
import type {
  NativeRecordingSetInboundMessage as Inbound,
  NativeRecordingSetOutboundMessage as Outbound,
} from '../../../contracts/native-app/recording-set-message-types';
import { assertAssetWriteAdmission } from '../../../composition/persistence/assets';
import {
  identifyRecordingSet,
  randomSetKey,
  setDigest,
  SetRefusal,
  type SetRecipient,
  type SetDelivery,
  type SetPublication,
} from '../../../composition/persistence/recordings/native-set/identity';
import {
  beginRecordingSet,
  readSetPart,
  saveSetPart,
  setPart,
  withdrawRecordingSet,
  type SetPermit,
  type SetTransfer,
} from '../../../composition/persistence/recordings/native-set/pending';
import {
  dispatchSetReceipt,
  publishRecordingSet,
} from '../../../composition/persistence/recordings/native-set/publication';
import { publishMediaHubLibraryChanged } from '../../../features/media-hub/events';
import { createRecordingMediaId } from '../../../features/media-hub/media-id';
import { openVideoEditorPage } from '../../../platform/navigation/extension-pages';
import { inspectRecordingSetSource } from '../../../workflows/video-review/recording-set';
import { createSetHistory } from './recording-set-history';
import { runNativeBestEffort } from './commit-failures';
import { decodeNativeBase64Chunk } from './hash';

interface Channel {
  recipient: SetRecipient;
  limits: NativeAppCapabilities['limits'];
  historyEnabled?(kind: 'cursor' | 'events'): boolean;
  permit: SetPermit;
  post(message: Outbound): void;
}

type Offer = Extract<Inbound, { type: 'app.recording.set.offer' }>;
type Chunk = Extract<Inbound, { type: 'app.recording.set.chunk' }>;
type Withdrawal = Extract<Inbound, { type: 'app.recording.set.withdraw' }>;

interface Attempt {
  offer: Offer;
  permit: SetPermit;
  cancel: AbortController;
  accepted: string | null;
  received: boolean;
  confirmed?: { delivery: SetDelivery; saved: SetPublication };
  request?: {
    transfer: SetTransfer;
    part: NonNullable<ReturnType<typeof setPart>>;
    requestId: string;
  };
}

function envelope(message: Inbound) {
  const { controllerLeaseId, deliveryId, manifestSha256, revision, protocolVersion } = message;
  return { controllerLeaseId, deliveryId, manifestSha256, revision, protocolVersion };
}

function matches(attempt: Attempt, message: Inbound) {
  return (
    attempt.offer.deliveryId === message.deliveryId &&
    attempt.offer.manifestSha256 === message.manifestSha256 &&
    attempt.offer.controllerLeaseId === message.controllerLeaseId
  );
}

function createAttempt(offer: Offer, parent: SetPermit): Attempt {
  const cancel = new AbortController();
  const signal = AbortSignal.any([parent.signal, cancel.signal]);
  const assertCurrent = () => {
    signal.throwIfAborted();
    parent.assertCurrent();
  };
  return {
    offer,
    cancel,
    accepted: offer.acceptId,
    received: false,
    permit: {
      signal,
      assertCurrent,
      async verify() {
        assertCurrent();
        await parent.verify();
        assertCurrent();
      },
    },
  };
}

async function confirm(
  channel: Channel,
  attempt: Attempt,
  delivery: SetDelivery,
  saved: SetPublication
) {
  const { members } = delivery.manifest;
  await dispatchSetReceipt(delivery, saved, attempt.permit, () => {
    channel.post({
      type: 'extension.recording.set.ack',
      ...envelope(attempt.offer),
      acceptId: saved.acceptId,
      receipt: {
        version: 1,
        durable: true,
        totalBytes: delivery.totalBytes,
        members: members.map(({ key, totalBytes, sha256 }) => ({ key, totalBytes, sha256 })),
      },
    });
    attempt.confirmed = { delivery, saved };
  });
}

async function advance(channel: Channel, attempt: Attempt, transfer: SetTransfer, start: number) {
  const { permit } = attempt;
  const { delivery, claim } = transfer;
  let ordinal = start;
  while (await readSetPart(transfer, ordinal, permit)) ordinal++;
  const part = setPart(delivery, ordinal);
  if (part) {
    await assertAssetWriteAdmission(delivery.totalBytes + part.remainingBytes);
    await permit.verify();
    const requestId = randomSetKey();
    attempt.request = { transfer, part, requestId };
    channel.post({
      type: 'extension.recording.set.chunkRequest',
      ...envelope(attempt.offer),
      acceptId: claim.acceptId,
      requestId,
      key: part.key,
      chunkIndex: part.chunkIndex,
    });
    return;
  }
  const saved = await publishRecordingSet(transfer, permit, inspectRecordingSetSource);
  await runNativeBestEffort(async () =>
    publishMediaHubLibraryChanged('create', delivery.recordingIds.map(createRecordingMediaId))
  );
  if (delivery.manifest.openEditor) {
    await permit.verify();
    await runNativeBestEffort(() =>
      openVideoEditorPage({ kind: 'workspace', id: saved.projectId })
    );
  }
  await confirm(channel, attempt, delivery, saved);
}

async function accept(channel: Channel, attempt: Attempt) {
  const { offer, permit } = attempt;
  await permit.verify();
  const delivery = identifyRecordingSet(
    channel.recipient,
    offer,
    channel.limits,
    channel.historyEnabled
  );
  const accepted = await beginRecordingSet(delivery, offer.acceptId, permit);
  if (!('progress' in accepted)) {
    attempt.received = true;
    return confirm(channel, attempt, delivery, accepted);
  }
  attempt.accepted = accepted.claim.acceptId;
  attempt.received = accepted.claim.received;
  await advance(channel, attempt, accepted, 0);
}

async function receivePart(channel: Channel, attempt: Attempt, message: Chunk) {
  const request = attempt.request;
  if (
    !request ||
    !matches(attempt, message) ||
    message.acceptId !== attempt.accepted ||
    message.requestId !== request.requestId ||
    message.key !== request.part.key ||
    message.chunkIndex !== request.part.chunkIndex
  )
    return;
  const { part, transfer } = request;
  if (
    part.chunkByteOffset !== message.chunkByteOffset ||
    part.chunkRawBytes !== message.chunkRawBytes
  )
    return;
  delete attempt.request;
  attempt.received = true;
  await attempt.permit.verify();
  const blob = new Blob([new Uint8Array(decodeNativeBase64Chunk(message.base64))]);
  const next = await saveSetPart(transfer, part.ordinal, blob, message.chunkSha256, attempt.permit);
  await advance(channel, attempt, next, part.ordinal + 1);
}

async function refuse(channel: Channel, attempt: Attempt, error: unknown) {
  if (attempt.permit.signal.aborted) return;
  // Do not reveal whether a different recipient or a retired generation exists.
  if (error instanceof SetRefusal && error.reason === 'duplicate-or-replay') return;
  await attempt.permit.verify();
  const reason =
    error instanceof SetRefusal
      ? error.reason
      : error instanceof DOMException && error.name === 'QuotaExceededError'
        ? 'quota-exceeded'
        : 'storage-failed';
  channel.post({
    ...envelope(attempt.offer),
    acceptId: attempt.accepted,
    type: 'extension.recording.set.reject',
    reason,
  });
}

/** One in-flight response per lease. A matching withdrawal bypasses the data operation. */
export function createSetReceiver(channel: Channel) {
  let active: Attempt | undefined;
  let history: ReturnType<typeof createSetHistory> | undefined;
  let busy = false;
  let withdrawing = 0;

  async function withdraw(message: Withdrawal) {
    if (history?.matches(message)) {
      history.close();
      history = undefined;
    }
    if (active && matches(active, message)) {
      if (
        message.acceptId === null
          ? active.received || active.offer.acceptId !== null
          : active.accepted !== message.acceptId
      )
        return;
      active.cancel.abort();
      active = undefined;
    }
    withdrawing++;
    try {
      await withdrawRecordingSet(
        setDigest(channel.recipient, message.deliveryId),
        message.manifestSha256,
        message.acceptId,
        channel.permit
      );
    } finally {
      withdrawing--;
    }
  }

  return async (message: Inbound) => {
    channel.permit.assertCurrent();
    if (message.type === 'app.recording.set.withdraw') return withdraw(message);
    if (message.type === 'app.recording.set.history') return history?.accept(message);
    if (busy || withdrawing) return;
    if (message.type === 'app.recording.set.offer') {
      if (
        active &&
        (!matches(active, message) ||
          (message.acceptId === null ? active.received : active.accepted !== message.acceptId))
      )
        return;
      active = createAttempt(message, channel.permit);
    }
    if (!active) return;
    const attempt = active;
    busy = true;
    try {
      if (message.type === 'app.recording.set.offer') await accept(channel, attempt);
      else await receivePart(channel, attempt, message);
    } catch (error) {
      delete attempt.request;
      await refuse(channel, attempt, error);
    } finally {
      busy = false;
      if (!attempt.request) active = undefined;
      if (attempt.confirmed && !attempt.permit.signal.aborted) {
        history?.close();
        history = undefined;
        const { delivery, saved } = attempt.confirmed;
        if (saved.historyId && channel.historyEnabled) {
          history = createSetHistory(delivery, saved, attempt.permit, attempt.cancel, channel.post);
          await runNativeBestEffort(history.start);
        }
      }
    }
  };
}
