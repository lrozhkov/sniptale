import { NATIVE_CHUNK_RAW_BYTES } from '@sniptale/runtime-contracts/native-app/constants';
import { sha256 } from '@noble/hashes/sha2.js';
import { z } from 'zod';
import type { NativeAppCapabilities } from '../../../../contracts/native-app';
import {
  isSetDigest,
  isSetKey,
  parseRecordingSetManifest,
  type RecordingSetManifest,
} from '../../../../contracts/native-app/recording-set-manifest';
import type { NativeRecordingSetInboundMessage } from '../../../../contracts/native-app/recording-set-message-types';
import { isAssetObjectName } from '../../assets/guards';

export interface SetRecipient {
  hostName: string;
  clientId: string;
  extensionId: string;
  browserFamily: string;
  profileKey: string;
}

/** Never persist the recipient or a transport envelope. */
function digest(text: string) {
  return Array.from(sha256(new TextEncoder().encode(text)), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
}

export function setDigest(recipient: SetRecipient, deliveryId: string) {
  const { hostName, clientId, extensionId, browserFamily, profileKey } = recipient;
  return digest(
    JSON.stringify([hostName, clientId, extensionId, browserFamily, profileKey, deliveryId])
  );
}

export function setIdentityKey(binding: string) {
  return JSON.stringify(['native-set-v1', binding]);
}

export function setMemberKey(recordingId: string) {
  return JSON.stringify(['native-set-member', recordingId]);
}

export interface SetDelivery {
  historyLease?: string;
  binding: string;
  manifestSha256: string;
  manifest: RecordingSetManifest;
  recordingIds: string[];
  totalBytes: number;
  negotiatedChunkBytes: number;
}

type SetFailure =
  | 'hash-mismatch'
  | 'oversized-payload'
  | 'unsupported-capability'
  | 'duplicate-or-replay'
  | 'malformed-message';

export class SetRefusal extends Error {
  constructor(readonly reason: SetFailure) {
    super('Recording set refused.');
  }
}

export function identifyRecordingSet(
  recipient: SetRecipient,
  offer: Extract<NativeRecordingSetInboundMessage, { type: 'app.recording.set.offer' }>,
  limits: NativeAppCapabilities['limits'],
  historyEnabled?: (kind: 'cursor' | 'events') => boolean
): SetDelivery {
  const manifest = parseRecordingSetManifest(offer.manifestJson, offer.deliveryId);
  if (!manifest) throw new SetRefusal('malformed-message');
  if (digest(offer.manifestJson) !== offer.manifestSha256) throw new SetRefusal('hash-mismatch');
  if (
    (manifest.cursor && !historyEnabled?.('cursor')) ||
    (manifest.events && !historyEnabled?.('events'))
  )
    throw new SetRefusal('unsupported-capability');
  const totalBytes = manifest.members.reduce((sum, member) => sum + member.totalBytes, 0);
  if (
    manifest.chunkBytes > limits.maxChunkBytes ||
    totalBytes > limits.maxRecordingBytes ||
    manifest.members.some(
      (item) =>
        item.width > limits.maxWidth ||
        item.height > limits.maxHeight ||
        item.fpsNum > limits.maxFps * item.fpsDen
    )
  )
    throw new SetRefusal('oversized-payload');
  return {
    ...(manifest.cursor || manifest.events ? { historyLease: offer.controllerLeaseId } : {}),
    binding: setDigest(recipient, offer.deliveryId),
    manifestSha256: offer.manifestSha256,
    manifest,
    negotiatedChunkBytes: Math.min(NATIVE_CHUNK_RAW_BYTES, limits.maxChunkBytes),
    recordingIds: manifest.members.map(({ key }) => 'recording-' + digest('ds1.' + key)),
    totalBytes,
  };
}

const uuid = z.uuidv4();
const key = z.string();
const hash = z.string().refine(isSetDigest);
const started = {
  key,
  manifestSha256: hash,
  acceptId: z.string().refine(isSetKey),
  createdAt: z.int().nonnegative(),
  groupId: uuid,
  projectId: z
    .string()
    .startsWith('recording:quick-project:')
    .refine((id) => uuid.safeParse(id.slice('recording:quick-project:'.length)).success),
};
const record = z.discriminatedUnion('stage', [
  z.strictObject({ ...started, stage: z.literal('pending'), received: z.boolean() }),
  z.strictObject({
    ...started,
    stage: z.literal('published'),
    historyId: z
      .string()
      .regex(/^recording-[a-f0-9]{64}$/)
      .optional(),
    generation: uuid,
    assetIds: z.array(z.string().max(256).refine(isAssetObjectName)).min(2).max(4),
  }),
  z.strictObject({ key, stage: z.literal('retired') }),
]);

export type SetClaim = Exclude<z.infer<typeof record>, { stage: 'retired' }>;
export type SetPublication = Extract<SetClaim, { stage: 'published' }>;

export function readSetClaim(value: unknown, binding: string) {
  if (value === undefined) return null;
  const parsed = record.safeParse(value);
  if (!parsed.success || parsed.data.key !== setIdentityKey(binding)) {
    throw new SetRefusal('duplicate-or-replay');
  }
  return parsed.data;
}

export function randomSetKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
}
