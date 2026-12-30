import { z } from 'zod';
import {
  isolatedRenderProfile as profile,
  managedMp4Profile as mp4,
  sizeMp4Profile as sized,
  sizeProbeSchema,
  RENDER_JOBS_PROTOCOL,
  incomingRenderReplySchema,
  renderOfferSchema,
  renderReplySchema,
  renderRequestSchema,
  unavailableRenderOfferSchema,
} from './index.ts';

/** Both listener modes use the paired channel. Desktop uses a separate ticket URL. */
export const renderServerLimits = Object.freeze({
  pair: '/render-jobs-v1/pair',
  exchange: '/render-jobs-v1/exchange',
  pairingMs: 60_000,
  messageMs: 30_000,
  mp4Ms: 60_000,
  maxEnvelope: 128 * 1024,
  maxHandshake: 1024,
  portMin: 1024,
});

const uuid = z.uuidv4().lowercase();
const time = z.int().positive();
const port = z.int().min(renderServerLimits.portMin).max(65535);
const publicKey = z.string().regex(/^B[A-Za-z0-9_-]{85}[AEIMQUYcgkosw048]$/);
const ticket = z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const bytes = z
  .string()
  .min(2)
  .max(Math.ceil((profile.maxBlock * 4) / 3))
  .regex(/^[A-Za-z0-9_-]+$/);

function validHostLabel(label: string) {
  return /^[a-z0-9-]{1,63}$/.test(label) && !label.startsWith('-') && !label.endsWith('-');
}

/** Use the same literal HTTPS origin for CLI input, permissions, consent and recovery. */
export const renderHttpsOriginSchema = z
  .string()
  .max(267)
  .refine((value) => {
    if (value.length > 267 || !value.startsWith('https://') || !URL.canParse(value)) return false;
    const { origin, hostname, port } = new URL(value);
    return (
      value === origin &&
      port !== '0' &&
      hostname.length <= 253 &&
      hostname.split('.').every(validHostLabel)
    );
  });

const localHello = z.strictObject({
  protocol: z.literal(RENDER_JOBS_PROTOCOL),
  extensionId: z.string().regex(/^[a-p]{32}$/),
  port,
  challenge: uuid,
  clientPublic: publicKey,
});

export const serverHelloSchema = z.union([
  localHello,
  localHello.omit({ port: true }).extend({ httpsOrigin: renderHttpsOriginSchema }),
]);

export const serverPairSchema = localHello.extend({
  httpsOrigin: renderHttpsOriginSchema.exactOptional(),
  serverId: uuid,
  serverPublic: publicKey,
  connectionId: uuid,
  expiresAt: time,
});

export const sealedRenderSchema = z.strictObject({
  connectionId: uuid,
  iv: z.string().regex(/^[A-Za-z0-9_-]{16}$/),
  data: z
    .string()
    .min(24)
    .max(renderServerLimits.maxEnvelope - 100)
    .regex(/^[A-Za-z0-9_-]+$/),
});

const serverCommandEnvelopeSchema = z.strictObject({
  id: uuid,
  expiresAt: time,
  body: z.discriminatedUnion('op', [
    z.strictObject({ op: z.enum(['approve', 'decline', 'revoke']) }),
    z.strictObject({ op: z.literal('mp4-v1') }),
    sizeProbeSchema.extend({ op: z.literal('size-v1') }),
    z
      .strictObject({
        op: z.literal('command'),
        message: renderRequestSchema,
        bitrate: sizeProbeSchema.shape.bitrate.exactOptional(),
      })
      .refine(
        ({ message, bitrate }) =>
          bitrate === undefined ||
          (message.request.op === 'prepare' && message.request.plan.profileId === sized.id)
      ),
    z.strictObject({ op: z.literal('upload'), ticket, bytes, digest }),
    z.strictObject({ op: z.literal('download'), ticket }),
  ]),
});

export const serverResponseSchema = z.strictObject({
  id: uuid,
  body: z.discriminatedUnion('op', [
    z.strictObject({ op: z.enum(['approved', 'waiting', 'revoked', 'denied', 'stored']) }),
    z.strictObject({
      op: z.literal('mp4-v1'),
      offer: renderOfferSchema.refine(supportsMp4Offer),
      expiresAt: time,
    }),
    z.strictObject({
      op: z.literal('size-v1'),
      offer: renderOfferSchema.refine(supportsSizeOffer),
      expiresAt: time,
    }),
    z.strictObject({ op: z.literal('reply'), message: renderReplySchema }),
    z.strictObject({ op: z.literal('block'), bytes, digest }),
  ]),
});

/** Decode refusals only on the client. A server must still emit its exact approved profiles. */
export const incomingServerResponseSchema = serverResponseSchema.extend({
  body: z.union([
    serverResponseSchema.shape.body,
    z.strictObject({ op: z.literal('reply'), message: incomingRenderReplySchema }),
    z.strictObject({
      op: z.enum(['mp4-v1', 'size-v1']),
      offer: unavailableRenderOfferSchema,
      expiresAt: time,
    }),
  ]),
});

export type ServerHello = z.infer<typeof serverHelloSchema>;
export type ServerPair = z.infer<typeof serverPairSchema>;
export { serverCommandEnvelopeSchema as serverRequestSchema };
export type ServerRequest = z.infer<typeof serverCommandEnvelopeSchema>;
export type ServerResponse = z.infer<typeof incomingServerResponseSchema>;
export type SealedRender = z.infer<typeof sealedRenderSchema>;

export const serverOffer = renderOfferSchema.parse({
  protocol: RENDER_JOBS_PROTOCOL,
  engine: 'sniptale-1',
  recipeVersion: 1,
  features: ['background'],
  maxBytes: profile.maxBytes,
  maxChunkBytes: profile.maxBlock,
  resume: true,
  profiles: [
    {
      profileId: profile.id,
      video: profile.video,
      audio: profile.audio,
      container: profile.container,
      encoder: 'webcodecs',
      control: 'vbr',
      maxWidth: profile.width,
      maxHeight: profile.height,
      maxFps: profile.fps,
    },
  ],
});

/** A separate answer for an explicit check. Never include it in the legacy offer. */
export const serverMp4Offer = renderOfferSchema.parse({
  ...serverOffer,
  profiles: [
    {
      profileId: mp4.id,
      video: mp4.video,
      audio: mp4.audio,
      container: mp4.container,
      encoder: 'libx264',
      control: 'crf',
      maxWidth: mp4.width,
      maxHeight: mp4.height,
      maxFps: mp4.fps,
    },
  ],
});

/** Numeric size checks never change the normal WebM or the system encoder offer. */
export const serverSizeOffer = renderOfferSchema.parse({
  ...serverOffer,
  features: ['background', 'window'],
  profiles: [
    {
      profileId: sized.id,
      video: sized.video,
      audio: sized.audio,
      container: sized.container,
      encoder: 'webcodecs',
      control: 'vbr',
      maxWidth: sized.width,
      maxHeight: sized.height,
      maxFps: sized.fps,
    },
  ],
});

function supportsSizeOffer(value: typeof serverSizeOffer) {
  return JSON.stringify(value) === JSON.stringify(serverSizeOffer);
}

function supportsMp4Offer(value: typeof serverMp4Offer) {
  return JSON.stringify(value) === JSON.stringify(serverMp4Offer);
}

/** Ordinary connection checks accept exactly the previous WebM profile. */
export function supportsServerOffer(value: unknown): boolean {
  const parsed = renderOfferSchema.safeParse(value);
  return parsed.success && JSON.stringify(parsed.data) === JSON.stringify(serverOffer);
}
