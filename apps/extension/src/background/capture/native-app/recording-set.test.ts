import {
  data,
  db,
  delivery,
  digest,
  histories,
  limits,
  makeOffer,
  permit,
  recipient,
  setupSetStorage,
} from '../../../composition/persistence/recordings/native-set/fixtures.test-support';
import { expect, it, vi } from 'vitest';
import type { NativeRecordingSetOutboundMessage as Outbound } from '../../../contracts/native-app/recording-set-message-types';
import { openVideoEditorPage } from '../../../platform/navigation/extension-pages';
import { publishMediaHubLibraryChanged } from '../../../features/media-hub/events';
import { inspectRecordingSetSource } from '../../../workflows/video-review/recording-set';
import {
  STORE_NAME,
  NATIVE_TRANSFER_CHUNKS_STORE,
} from '../../../composition/persistence/infrastructure/indexed-db/core';
import { createSetReceiver } from './recording-set';

vi.mock('../../../workflows/video-review/recording-set', () => ({
  inspectRecordingSetSource: vi.fn(async () => 'video/mp4; codecs="avc1.4d4028"'),
}));
vi.mock('../../../features/media-hub/events', () => ({ publishMediaHubLibraryChanged: vi.fn() }));
vi.mock('../../../platform/navigation/extension-pages', () => ({
  openVideoEditorPage: vi.fn(async () => undefined),
}));
setupSetStorage();

function channel(history = false) {
  const sent: Outbound[] = [];
  const receive = createSetReceiver({
    recipient,
    limits,
    permit,
    historyEnabled: () => history,
    post: (reply) => sent.push(reply),
  });
  function chunk(ordinal: number) {
    const last = sent.at(-1);
    if (last?.type !== 'extension.recording.set.chunkRequest') throw new Error('No request.');
    const bytes = data[ordinal]!;
    return {
      ...last,
      type: 'app.recording.set.chunk' as const,
      base64: btoa(bytes),
      chunkByteOffset: last.chunkIndex * 4,
      chunkRawBytes: bytes.length,
      chunkSha256: digest(bytes),
    };
  }
  return { receive, sent, chunk };
}

it('opens one saved project, never a partial group, and replays only the complete receipt', async () => {
  vi.clearAllMocks();
  const { receive, sent, chunk } = channel();
  const offer = makeOffer();
  await receive(offer);
  const first = chunk(0);
  await receive({ ...first, key: 'f'.repeat(32) });
  await receive({ ...first, requestId: 'b'.repeat(32) });
  await receive({ ...first, chunkRawBytes: 2 });
  await receive(makeOffer({ deliveryId: 'f'.repeat(32) }));
  expect(sent).toHaveLength(1);
  await receive(first);
  await receive(first);
  expect(sent).toHaveLength(2);
  await receive(chunk(1));
  await receive(chunk(2));
  expect(await db.count(STORE_NAME)).toBe(0);
  await receive(chunk(3));
  expect(await db.count(STORE_NAME)).toBe(2);
  expect(sent[4]).toMatchObject({
    type: 'extension.recording.set.ack',
    acceptId: first.acceptId,
    manifestSha256: delivery.manifestSha256,
    receipt: {
      version: 1,
      durable: true,
      totalBytes: 12,
      members: delivery.manifest.members.map(({ key, sha256, totalBytes }) => ({
        key,
        sha256,
        totalBytes,
      })),
    },
  });
  const retry = channel();
  await retry.receive({ ...offer, acceptId: first.acceptId });
  expect(retry.sent).toEqual([sent[4]]);
  expect(publishMediaHubLibraryChanged).toHaveBeenCalledOnce();
  expect(openVideoEditorPage).toHaveBeenCalledWith({ kind: 'workspace', id: expect.any(String) });
  expect(openVideoEditorPage).toHaveBeenCalledOnce();
});

it('does not disclose stale acceptance and rejects mismatched hashes without advancing', async () => {
  const { receive, sent, chunk } = channel();
  const offer = makeOffer();
  await receive({ ...offer, acceptId: '1'.repeat(32) });
  expect(sent).toEqual([]);
  await receive({ ...offer, manifestSha256: digest('bad') });
  expect(sent.pop()).toMatchObject({
    type: 'extension.recording.set.reject',
    reason: 'hash-mismatch',
  });
  await receive(offer);
  const first = chunk(0);
  await receive({ ...first, chunkSha256: digest('bad') });
  expect(sent.at(-1)).toMatchObject({
    type: 'extension.recording.set.reject',
    reason: 'hash-mismatch',
  });
  expect(await db.count(NATIVE_TRANSFER_CHUNKS_STORE)).toBe(0);
  await receive({ ...offer, acceptId: first.acceptId });
  expect(chunk(0).chunkIndex).toBe(0);
  await receive({ ...offer, type: 'app.recording.set.withdraw', acceptId: first.acceptId });
  await receive(first);
  await receive(offer);
  expect(sent).toHaveLength(3);
});

it('lets withdrawal interrupt preparation without waiting behind media or sending a rejection', async () => {
  const { receive, sent, chunk } = channel();
  const offer = makeOffer();
  await receive(offer);
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  vi.mocked(inspectRecordingSetSource).mockImplementationOnce(async () => {
    entered.resolve();
    await resume.promise;
    return 'video/mp4; codecs="avc1.4d4028"';
  });
  for (let i = 0; i < 3; i++) await receive(chunk(i));
  const last = chunk(3);
  const result = receive(last);
  await entered.promise;
  try {
    const unrelated = receive({
      ...offer,
      deliveryId: '5'.repeat(32),
      type: 'app.recording.set.withdraw',
      acceptId: null,
    });
    await receive({ ...offer, type: 'app.recording.set.withdraw', acceptId: last.acceptId });
    await unrelated;
  } finally {
    resume.resolve();
  }
  await result;
  expect(sent).toHaveLength(4);
  expect(await db.count(STORE_NAME)).toBe(0);
  expect(await db.count(NATIVE_TRANSFER_CHUNKS_STORE)).toBe(0);
});

it('starts history only after all members and never redirects withdrawal to the singleton', async () => {
  const { offer, group, events } = histories();
  const disabled = channel();
  await disabled.receive(offer);
  expect(disabled.sent).toMatchObject([
    { type: 'extension.recording.set.reject', reason: 'unsupported-capability' },
  ]);
  const { receive, sent, chunk } = channel(true);
  await receive(offer);
  const { acceptId } = chunk(0);
  const available = {
    type: 'app.recording.set.history' as const,
    protocolVersion: offer.protocolVersion,
    controllerLeaseId: offer.controllerLeaseId,
    revision: offer.revision,
    deliveryId: offer.deliveryId,
    manifestSha256: offer.manifestSha256,
    key: group.manifest.primaryKey,
    acceptId,
    message: {
      type: 'app.recording.events.available' as const,
      protocolVersion: offer.protocolVersion,
      controllerLeaseId: offer.controllerLeaseId,
      recordingId: group.recordingIds[0]!,
      videoSha256: group.manifest.members[0]!.sha256,
      eventStreamId: events.eventStreamId,
      descriptor: events,
    },
  };
  await receive(available);
  expect(sent).toHaveLength(1);
  for (let i = 0; i < 4; i++) await receive(chunk(i));
  expect(sent.slice(4).map((reply) => reply.type)).toEqual([
    'extension.recording.set.ack',
    'extension.recording.set.history',
    'extension.recording.set.history',
  ]);
  await receive({ ...available, message: { ...available.message, videoSha256: 'f'.repeat(64) } });
  expect(sent).toHaveLength(7);
  await receive(available);
  expect(sent).toHaveLength(8);
  expect(sent.at(-1)).toEqual(sent[6]);
  await receive({ ...offer, type: 'app.recording.set.withdraw', acceptId });
  await receive(available);
  await receive({ ...offer, acceptId });
  expect(sent).toHaveLength(8);
  expect(await db.count(STORE_NAME)).toBe(2);
});

it('refuses quota exhaustion before requesting any data', async () => {
  const { receive, sent } = channel();
  vi.spyOn(navigator.storage, 'estimate').mockResolvedValue({ quota: 4, usage: 0 });
  await receive(makeOffer());
  expect(sent).toMatchObject([
    { type: 'extension.recording.set.reject', reason: 'quota-exceeded' },
  ]);
});
