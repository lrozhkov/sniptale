import {
  db,
  histories,
  limits,
  permit,
  recipient,
  setPermit,
  setupSetStorage,
  staged,
} from '../../../composition/persistence/recordings/native-set/fixtures.test-support';
import { bytesToHex } from '@noble/hashes/utils.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { expect, it, vi } from 'vitest';
import { parseRecordingSetMessage } from '../../../contracts/native-app/parser-recording-set';
import type { NativeRecordingSetOutboundMessage as Outbound } from '../../../contracts/native-app/recording-set-message-types';
import { createNativeRecordingHistoryStore } from '../../../composition/persistence/recordings/native-history/store';
import {
  getRecordingTelemetry,
  saveNativeRecordingHistory,
} from '../../../composition/persistence/recordings/telemetry';
import {
  publishRecordingSet,
  recordingSetHistoryScope,
} from '../../../composition/persistence/recordings/native-set/publication';
import { withdrawRecordingSet } from '../../../composition/persistence/recordings/native-set/pending';
import {
  STORE_NAME,
  NATIVE_TRANSFER_SESSIONS_STORE,
  VIDEO_WORKSPACES_STORE,
} from '../../../composition/persistence/infrastructure/indexed-db/core.stores';
import { createSetReceiver } from './recording-set';
import { createSetHistory } from './recording-set-history';
import { getNativeTransferSession, listNativeTransferSessions } from './persistence/staging';

setupSetStorage();

type Envelope = Extract<Outbound, { type: 'extension.recording.set.history' }>;

function port() {
  const close = new AbortController();
  const messages: Outbound[] = [];
  const receive = createSetReceiver({
    recipient,
    limits,
    permit: setPermit(close.signal),
    historyEnabled: () => true,
    post: (message) => messages.push(message),
  });
  const reply = async (value: unknown) => {
    const parsed = parseRecordingSetMessage(value);
    if (!parsed.ok) throw new Error('Rejected test input ' + parsed.error);
    await receive(parsed.value);
  };
  return { receive, reply, messages, close };
}

async function setup() {
  const materials = histories();
  const { group, offer } = materials;
  const saved = await publishRecordingSet(
    await staged(group),
    permit,
    async () => 'video/mp4; codecs="avc1.4d4028"'
  );
  const recordingId = group.recordingIds[0]!;
  const accepted = { ...offer, acceptId: saved.acceptId };
  const scope = recordingSetHistoryScope(group, saved, permit);
  return { ...materials, recordingId, saved, accepted, scope };
}

function answer(packet: Envelope, fixture: ReturnType<typeof histories>) {
  const { message } = packet;
  const isCursor = 'trajectoryId' in message;
  const blocks = isCursor ? fixture.cursorBlocks : fixture.eventBlocks;
  const prefix = isCursor ? 'app.recording.attachment.' : 'app.recording.events.';
  const outer = { ...packet, type: 'app.recording.set.history' };
  if ('nextSequence' in message) {
    const { nextSequence, prefixSha256: _prefix, ...identity } = message;
    return {
      ...outer,
      message: {
        ...identity,
        type: prefix + 'manifest',
        descriptor: isCursor ? fixture.cursor : fixture.events,
        fromSequence: nextSequence,
        nextSequence: null,
        entries: blocks.slice(nextSequence).map(({ entry }) => entry),
      },
    };
  }
  if (!('chunkIndex' in message)) throw new Error('Unexpected receipt');
  const { bytes, entry } = blocks[message.sequence]!;
  const offset = message.chunkIndex * 32768;
  const part = bytes.slice(offset, offset + 32768);
  return {
    ...outer,
    message: {
      ...message,
      type: prefix + 'chunk',
      blockBytes: bytes.length,
      blockSha256: entry.blockSha256,
      chunkCount: Math.ceil(bytes.length / 32768),
      chunkByteOffset: offset,
      chunkRawBytes: part.length,
      chunkSha256: bytesToHex(sha256(part)),
      base64: btoa(String.fromCharCode(...part)),
    },
  };
}

function latest(messages: Outbound[], kind: 'cursor' | 'events') {
  const found = messages.findLast(
    (x): x is Envelope =>
      x.type === 'extension.recording.set.history' &&
      'trajectoryId' in x.message === (kind === 'cursor')
  );
  if (!found) throw new Error('Missing ' + kind + ' response.');
  return found;
}

async function finishStream(
  channel: ReturnType<typeof port>,
  fixture: ReturnType<typeof histories>,
  kind: 'cursor' | 'events'
) {
  for (let turn = 0; turn < 12; turn++) {
    const current = latest(channel.messages, kind);
    if ('receipt' in current.message) return current;
    await channel.reply(answer(current, fixture));
  }
  throw new Error('Missing ' + kind + ' receipt.');
}

it('resumes a lost events request on the same lease without replaying media', async () => {
  const fixture = await setup();
  const channel = port();
  await channel.receive(fixture.accepted);
  const ack = channel.messages[0];
  expect(ack).toMatchObject({
    type: 'extension.recording.set.ack',
    acceptId: fixture.saved.acceptId,
  });
  const lost = latest(channel.messages, 'events');
  expect(lost.message.type).toBe('extension.recording.events.manifest.request');
  const cursor = await finishStream(channel, fixture, 'cursor');
  expect(cursor.message.type).toBe('extension.recording.attachment.ack');

  const before = channel.messages.length;
  await channel.receive(fixture.accepted);
  expect(channel.messages.slice(before)).toEqual([
    ack,
    { ...cursor, message: { ...cursor.message, requestId: expect.any(String) } },
    lost,
  ]);
  const events = await finishStream(channel, fixture, 'events');
  expect(events.message).toMatchObject({
    type: 'extension.recording.events.ack',
    receipt: { durable: true, streamSha256: fixture.events.streamSha256 },
  });
  const telemetry = await getRecordingTelemetry(fixture.recordingId);
  expect(telemetry?.cursorTrajectorySnapshot).toBeDefined();
  expect(telemetry?.recordingEventsSnapshot).toBeDefined();
  expect(await db.count(VIDEO_WORKSPACES_STORE)).toBe(1);
  expect(await db.count(STORE_NAME)).toBe(2);
});

it('resumes primary history only after the current set receipt', async () => {
  const fixture = await setup();
  const { recordingId, accepted, group } = fixture;
  const first = port();
  await first.receive(accepted);
  expect(first.messages.map((m) => m.type)).toEqual([
    'extension.recording.set.ack',
    'extension.recording.set.history',
    'extension.recording.set.history',
  ]);
  const cursor = latest(first.messages, 'cursor');
  const events = latest(first.messages, 'events');
  const manifest = answer(cursor, fixture);
  const next = port();
  await next.reply(manifest);
  expect(next.messages).toEqual([]);
  await first.reply({ ...manifest, key: group.manifest.members[1]!.key });
  await first.reply({ ...manifest, acceptId: '4'.repeat(32) });
  await first.reply({
    ...manifest,
    message: { ...manifest.message, recordingId: group.recordingIds[1] },
  });
  await first.reply({ ...manifest, message: { ...manifest.message, requestId: 'stale' } });
  await first.reply({
    ...manifest,
    message: {
      ...manifest.message,
      descriptor: { ...fixture.cursor, streamSha256: 'a'.repeat(64) },
    },
  });
  expect(first.messages).toHaveLength(3);
  await Promise.all([first.reply(manifest), first.reply(answer(events, fixture))]);
  const part = latest(first.messages, 'cursor');
  expect(part.message.type).toBe('extension.recording.attachment.chunk.request');
  await first.reply(answer(part, fixture));
  const pending = latest(first.messages, 'cursor');
  expect(pending.message).toMatchObject({ chunkIndex: 1 });
  first.close.abort();

  expect(await getNativeTransferSession(recordingId)).toBeUndefined();
  expect(await listNativeTransferSessions()).toEqual([]);
  const legacy = createNativeRecordingHistoryStore();
  expect(await legacy.read(recordingId)).toBeNull();
  await expect(legacy.videoReceipt(recordingId)).rejects.toThrow();
  await expect(saveNativeRecordingHistory(recordingId, 'events')).rejects.toThrow();
  expect(await getRecordingTelemetry(recordingId)).toBeUndefined();

  const renewed = { ...accepted, controllerLeaseId: 'lease-2' };
  await next.receive(renewed);
  expect(next.messages[0]?.type).toBe('extension.recording.set.ack');
  expect(latest(next.messages, 'cursor').message).toMatchObject({
    chunkIndex: 1,
    controllerLeaseId: 'lease-2',
    requestId: pending.message.requestId,
  });
  await next.reply(answer(pending, fixture));
  expect(next.messages).toHaveLength(3);
  for (const kind of ['events', 'cursor'] as const) {
    const last = await finishStream(next, fixture, kind);
    expect(last.message).toMatchObject({
      controllerLeaseId: renewed.controllerLeaseId,
      recordingId,
      receipt: { durable: true, streamSha256: fixture[kind].streamSha256 },
    });
    if (kind === 'events')
      expect((await getRecordingTelemetry(recordingId))?.cursorTrajectory).toBeUndefined();
  }
  const telemetry = await getRecordingTelemetry(recordingId);
  expect(telemetry?.recordingEventsSnapshot).toBeDefined();
  expect(telemetry?.cursorTrajectorySnapshot).toBeDefined();
  const replay = port();
  await replay.receive(renewed);
  expect(replay.messages[0]?.type).toBe('extension.recording.set.ack');
  expect(latest(replay.messages, 'cursor').message.type).toBe('extension.recording.attachment.ack');
  expect(latest(replay.messages, 'events').message.type).toBe('extension.recording.events.ack');
  expect(await db.count(VIDEO_WORKSPACES_STORE)).toBe(1);
  expect(await db.count(STORE_NAME)).toBe(2);
});

it('refuses detached history publication after withdrawal', async () => {
  const { group, saved, recordingId, scope } = await setup();
  const abort = new AbortController();
  const send = vi.fn();
  const current = createSetHistory(group, saved, setPermit(abort.signal), abort, send);
  await current.start();
  expect(send).toHaveBeenCalledTimes(2);
  const store = createNativeRecordingHistoryStore(undefined, scope);
  const intent = await store.read(recordingId);
  expect(intent?.phase).toBe('pending');
  await withdrawRecordingSet(group.binding, group.manifestSha256, saved.acceptId, permit);
  await expect(store.admit(intent!)).rejects.toThrow();
  await expect(
    saveNativeRecordingHistory(recordingId, 'events', undefined, scope)
  ).rejects.toThrow();
  expect(await db.get(NATIVE_TRANSFER_SESSIONS_STORE, recordingId)).toBeUndefined();
  await current.start();
  expect(send).toHaveBeenCalledTimes(2);
  expect(await db.count(STORE_NAME)).toBe(2);
  expect(await db.count(VIDEO_WORKSPACES_STORE)).toBe(1);
});
