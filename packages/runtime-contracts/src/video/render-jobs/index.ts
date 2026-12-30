import { z } from 'zod';

const renderProtocolId = 'render-jobs-v1';
export { renderProtocolId as RENDER_JOBS_PROTOCOL };
/** The v1 render envelope has its own wire version, independent of Native Messaging. */
export const RENDER_JOBS_ENVELOPE_VERSION = 2;
const maxBytes = 8 * 1024 ** 3;
const maxBlock = 8 * 1024 ** 2;
const positive = z.int().positive();
const count = z.int().nonnegative();
const id = z.string().regex(/^[A-Za-z0-9_-]{1,96}$/);
const uuid = z.uuidv4().lowercase();
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const object = { sha256, bytes: positive.max(maxBytes) };
const video = z.enum(['avc', 'hevc', 'vp9', 'vp8', 'av1']);
const media = { video, audio: z.enum(['aac', 'opus', 'none']), container: z.enum(['mp4', 'webm']) };
const dimension = positive.max(16384);
const geometry = { width: dimension, height: dimension, durationUs: positive };
const version = { protocol: z.literal(renderProtocolId) };
// Enforce list limits before parsing any untrusted elements or collecting per-item errors.
function boundedList<T extends z.ZodType>(item: T, limit: number) {
  return z.preprocess(
    (input) => (Array.isArray(input) && input.length > limit ? null : input),
    z.array(item)
  );
}

const recipe = {
  engine: id,
  recipeVersion: z.literal(1),
  features: boundedList(id, 64).refine((items) => new Set(items).size === items.length),
};
const profile = z.strictObject({
  profileId: id,
  ...media,
  encoder: id,
  maxWidth: dimension,
  maxHeight: dimension,
  maxFps: positive.max(120),
  control: z.enum(['quantizer', 'vbr', 'crf', 'cq', 'copy', 'lossless']),
});

export const renderOfferSchema = z.strictObject({
  ...version,
  ...recipe,
  profiles: boundedList(profile, 32).refine(
    (items) =>
      items.length > 0 && new Set(items.map((item) => item.profileId)).size === items.length
  ),
  maxBytes: positive.max(maxBytes),
  maxChunkBytes: positive.max(maxBlock),
  resume: z.boolean(),
});

const preset = z.enum(['balanced', 'fast', 'compact', 'quality', 'compatible', 'size']);
const targetBytes = positive.max(maxBytes).optional();
function pairedSize(value: { preset?: string | undefined; targetBytes?: number | undefined }) {
  return (value.preset === 'size') === (value.targetBytes !== undefined);
}

export const renderIntentSchema = z
  .strictObject({
    provider: z.enum(['auto', 'browser', 'desktop', 'server']).optional(),
    preset: preset.optional(),
    codec: video.optional(),
    targetBytes,
  })
  .refine(pairedSize);

const generation = { generation: uuid, revision: count };
const snapshot = z
  .strictObject({
    ...generation,
    ...recipe,
    recipe: z.strictObject(object),
    resources: boundedList(z.strictObject(object), 1024),
  })
  .refine((value) => {
    const sources = [value.recipe, ...value.resources];
    return (
      new Set(sources.map((source) => source.sha256)).size === sources.length &&
      sources.reduce((sum, source) => sum + source.bytes, 0) <= maxBytes
    );
  });

const fps = z.strictObject({ numerator: positive, denominator: positive });
function withinFps(rate: z.infer<typeof fps>, limit: number) {
  return BigInt(rate.numerator) <= BigInt(limit) * BigInt(rate.denominator);
}

const plan = z
  .strictObject({
    ...geometry,
    profileId: id,
    fps: fps.refine((value) => withinFps(value, 120)),
    videoMode: z.enum(['copy', 'render']),
    audioMode: z.enum(['copy', 'process', 'none']),
    preset,
    presetVersion: z.literal(1),
    quality: z.enum(['LOW', 'MEDIUM', 'HIGH', 'ULTRA']).optional(),
    targetBytes,
  })
  .refine(pairedSize);

export const renderReceiptSchema = z
  .strictObject({
    ...object,
    ...media,
    ...geometry,
    videoReencoded: z.boolean(),
    audioReencoded: z.boolean(),
  })
  .refine((value) => value.audio !== 'none' || !value.audioReencoded);

const failure = z.enum([
  'denied',
  'unsupported',
  'incompatible',
  'invalid',
  'stale',
  'conflict',
  'busy',
  'missing',
  'integrity',
  'quota',
  'expired',
  'cancelled',
  'failed',
]);
const job = { jobId: uuid };
const state = { ...job, sequence: count, progressPermille: count.max(1000) };
const phases = z.discriminatedUnion('phase', [
  z.strictObject({
    ...state,
    phase: z.enum(['preparing', 'queued', 'running', 'verifying', 'cancelled']),
  }),
  z.strictObject({
    ...state,
    phase: z.literal('ready'),
    progressPermille: z.literal(1000),
    result: renderReceiptSchema,
    expiresAtEpochMs: positive,
  }),
  z.strictObject({ ...state, phase: z.literal('failed'), code: failure }),
]);

const offset = count.max(maxBytes - 1);
const block = {
  ...job,
  direction: z.enum(['upload', 'download']),
  sha256,
  offset,
  length: positive.max(maxBlock),
};
function boundedBlock(value: { offset: number; length: number }) {
  return value.length <= maxBytes - value.offset;
}

export const prepareRenderSchema = z.strictObject({
  op: z.literal('prepare'),
  key: uuid,
  snapshot,
  plan,
});
export const renderCommandSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('capabilities') }),
  prepareRenderSchema,
  z.strictObject({ op: z.literal('grant'), ...block }).refine(boundedBlock),
  z.strictObject({ op: z.literal('start'), ...job }),
  z.strictObject({ op: z.literal('status'), ...job }),
  z.strictObject({ op: z.literal('cancel'), ...job }),
  z.strictObject({ op: z.literal('release'), ...job }),
  z.strictObject({ op: z.literal('ack'), ...job, ...object, durable: z.literal(true) }),
]);

const renderResponseSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('capabilities'), offer: renderOfferSchema }),
  z.strictObject({
    op: z.literal('prepared'),
    key: uuid,
    ...job,
    missing: boundedList(z.strictObject({ sha256, offset }), 1025).refine(
      (objects) => new Set(objects.map((item) => item.sha256)).size === objects.length
    ),
  }),
  z
    .strictObject({
      op: z.literal('granted'),
      ...block,
      port: z.int().min(1024).max(65535),
      // 32 bytes, unpadded base64url. The final two padding bits must be zero.
      ticket: z.string().regex(/^[a-zA-Z0-9_-]{42}[AEIMQUYcgkosw048]$/),
      expiresAtEpochMs: positive,
    })
    .refine(boundedBlock),
  z.strictObject({ op: z.literal('state'), state: phases }),
  z.strictObject({ op: z.literal('acknowledged'), ...job }),
  z.strictObject({ op: z.literal('released'), ...job }),
  z.strictObject({ op: z.literal('error'), code: failure, retryable: z.boolean() }),
]);

const session = {
  ...version,
  protocolVersion: z.literal(RENDER_JOBS_ENVELOPE_VERSION),
  requestId: uuid,
  connectionId: id,
};
const desktopCommandEnvelopeSchema = z.strictObject({
  ...session,
  type: z.literal('extension.render.request'),
  request: renderCommandSchema,
});
export { desktopCommandEnvelopeSchema as renderRequestSchema };
export const renderReplySchema = z.strictObject({
  ...session,
  type: z.literal('app.render.reply'),
  reply: renderResponseSchema,
});

/** After the exact offer fails, discard its contents and preserve the request kind. */
export const unavailableRenderOfferSchema = renderOfferSchema
  .extend({ protocol: id.regex(/^render-jobs-v[1-9][0-9]*$/), recipeVersion: positive })
  .transform(() => null);

/** Keep version refusals local to discovery. Null is internal and never valid on the wire. */
export const incomingRenderReplySchema = renderReplySchema.extend({
  reply: z.union([
    renderResponseSchema,
    z.strictObject({ op: z.literal('capabilities'), offer: unavailableRenderOfferSchema }),
  ]),
});

export type RenderOffer = z.infer<typeof renderOfferSchema>;
export type RenderIntent = z.infer<typeof renderIntentSchema>;
export type RenderPreparation = z.infer<typeof prepareRenderSchema>;
export type RenderCommand = z.infer<typeof renderCommandSchema>;
export type RenderRequest = z.infer<typeof desktopCommandEnvelopeSchema>;
export type RenderReply = z.infer<typeof incomingRenderReplySchema>;
export type RenderReceipt = z.infer<typeof renderReceiptSchema>;

export function renderBlockFits(
  request: Extract<RenderCommand, { op: 'grant' }>,
  source: RenderPreparation['snapshot']['recipe'],
  offer: RenderOffer
) {
  return (
    source.bytes <= offer.maxBytes &&
    request.sha256 === source.sha256 &&
    request.offset < source.bytes &&
    request.length <= Math.min(offer.maxChunkBytes, source.bytes - request.offset)
  );
}

/** Correlation never grants permission. The caller still owns the live connection and job. */
export function matchesRenderReply(message: RenderRequest, response: RenderReply): boolean {
  if (message.requestId !== response.requestId || message.connectionId !== response.connectionId)
    return false;
  const { request } = message;
  const { reply } = response;
  if (reply.op === 'error') return true;
  switch (request.op) {
    case 'capabilities':
      return reply.op === 'capabilities';
    case 'prepare': {
      if (reply.op !== 'prepared' || request.key !== reply.key) return false;
      const objects = [request.snapshot.recipe, ...request.snapshot.resources];
      const sizes = new Map(objects.map((resource) => [resource.sha256, resource.bytes]));
      return reply.missing.every((item) => item.offset < (sizes.get(item.sha256) ?? 0));
    }
    case 'grant':
      return (
        reply.op === 'granted' &&
        reply.jobId === request.jobId &&
        reply.direction === request.direction &&
        reply.sha256 === request.sha256 &&
        reply.offset === request.offset &&
        reply.length === request.length
      );
    case 'ack':
      return reply.op === 'acknowledged' && reply.jobId === request.jobId;
    case 'release':
      return reply.op === 'released' && reply.jobId === request.jobId;
    case 'start':
    case 'cancel':
    case 'status':
      return reply.op === 'state' && reply.state.jobId === request.jobId;
  }
}

/** Structural limits for a negotiated profile. Encoder policy belongs to the export planner. */
export function offeredRenderProfile(offer: RenderOffer, request: RenderPreparation) {
  const { snapshot, plan } = request;
  const profile = offer.profiles.find((item) => item.profileId === plan.profileId);
  if (
    !profile ||
    offer.engine !== snapshot.engine ||
    offer.recipeVersion !== snapshot.recipeVersion ||
    !snapshot.features.every((feature) => offer.features.includes(feature)) ||
    snapshot.resources.reduce((sum, item) => sum + item.bytes, snapshot.recipe.bytes) >
      offer.maxBytes ||
    plan.width > profile.maxWidth ||
    plan.height > profile.maxHeight ||
    !withinFps(plan.fps, profile.maxFps) ||
    (profile.audio === 'none') !== (plan.audioMode === 'none')
  )
    return null;
  return profile;
}

export function matchesRenderReceipt(
  offer: RenderOffer,
  request: RenderPreparation,
  value: RenderReceipt
) {
  const profile = offeredRenderProfile(offer, request);
  const { plan } = request;
  return (
    !!profile &&
    value.bytes <= offer.maxBytes &&
    value.container === profile.container &&
    value.video === profile.video &&
    value.audio === profile.audio &&
    value.width === plan.width &&
    value.height === plan.height &&
    value.durationUs === plan.durationUs &&
    value.videoReencoded === (plan.videoMode === 'render') &&
    value.audioReencoded === (plan.audioMode === 'process')
  );
}

const layout = z.strictObject({ padding: count.max(4096), cornerRadius: count.max(4096) });
export const backgroundRecipeSchema = z
  .strictObject({
    ...generation,
    recipeVersion: z.literal(1),
    engine: z.literal('sniptale-1'),
    source: z.strictObject({
      ...geometry,
      sha256,
      container: z.literal('mp4'),
      video: z.literal('avc'),
      audio: z.literal('aac'),
    }),
    range: z.strictObject({ startUs: z.literal(0), endUs: positive }),
    review: z.strictObject({
      background: z.strictObject({
        enabled: z.literal(true),
        type: z.literal('solid'),
        color: z.string().regex(/^#[0-9a-f]{6}$/),
        layout,
      }),
    }),
  })
  .refine((value) => value.source.durationUs === value.range.endUs);
export type BackgroundRecipe = z.infer<typeof backgroundRecipeSchema>;

export function matchesBackgroundRecipe(request: RenderPreparation, value: BackgroundRecipe) {
  return request.plan.audioMode === 'process' && matchesProjection(request, value);
}

function matchesProjection(request: RenderPreparation, value: BackgroundRecipe, featureCount = 1) {
  const { snapshot, plan } = request;
  return (
    value.generation === snapshot.generation &&
    value.revision === snapshot.revision &&
    value.engine === snapshot.engine &&
    value.recipeVersion === snapshot.recipeVersion &&
    snapshot.resources.length === 1 &&
    snapshot.resources[0]?.sha256 === value.source.sha256 &&
    snapshot.features.length === featureCount &&
    snapshot.features[0] === 'background' &&
    plan.videoMode === 'render' &&
    plan.durationUs === value.range.endUs
  );
}

/** Private, single-job exchange for the installed editor. Never a Desktop or public CLI command. */
export const isolatedRenderProfile = Object.freeze({
  id: 'webcodecs-vp9-opus',
  video: 'vp9',
  audio: 'opus',
  container: 'webm',
  width: 160,
  height: 90,
  fps: 30,
  sourceFps: 10,
  seconds: 12,
  maxBytes: 16 * 1024 * 1024,
  maxBlock: 64 * 1024,
  maxRecipe: 4096,
});

const isolated = isolatedRenderProfile;
/** Fixed system encoder. A paired server requires separate MP4 admission. */
export const managedMp4Profile = Object.freeze({
  ...isolated,
  id: 'ffmpeg-avc-aac',
  video: 'avc',
  audio: 'aac',
  container: 'mp4',
  fps: isolated.sourceFps,
  frameBytes: isolated.width * isolated.height * 4,
  frames: isolated.seconds * isolated.sourceFps,
  maxVideoBytes: 1024 * 1024,
});

/** Full-rate software or hardware WebCodecs, only after this job's explicit size check. */
export const sizeMp4Profile = Object.freeze({
  id: 'webcodecs-avc-aac',
  video: 'avc',
  audio: 'aac',
  container: 'mp4',
  width: 1920,
  height: 1080,
  fps: 30,
  sourceFps: 30,
  maxFrames: 900,
  maxBytes: isolated.maxBytes,
});

const sized = sizeMp4Profile;
export function sizeVideoFrames(durationUs: number) {
  return Math.round((durationUs * sized.fps) / 1_000_000);
}

const sizeInterval = positive.max(30_000_000).refine((value) => {
  const count = sizeVideoFrames(value);
  return (
    count >= 1 && count <= sized.maxFrames && value === Math.round((count * 1_000_000) / sized.fps)
  );
});
export const sizeMp4PlanSchema = plan.safeExtend({
  profileId: z.literal(sized.id),
  width: z.literal(sized.width),
  height: z.literal(sized.height),
  durationUs: sizeInterval,
  fps: z.strictObject({ numerator: z.literal(sized.fps), denominator: z.literal(1) }),
  videoMode: z.literal('render'),
  audioMode: z.literal('copy'),
  preset: z.literal('size'),
  targetBytes: positive.max(sized.maxBytes),
  quality: z.never().optional(),
});
export type SizeMp4Plan = z.infer<typeof sizeMp4PlanSchema>;

/** Only numeric encoder parameters. A probe cannot name a source, grant a file or run a command. */
export const sizeProbeSchema = z.strictObject({
  op: z.literal('probe-size'),
  plan: sizeMp4PlanSchema,
  bitrate: positive.max(0xffffffff),
});
export type SizeProbe = z.infer<typeof sizeProbeSchema>;

export const managedPreparationSchema = prepareRenderSchema.refine(({ snapshot, plan }) => {
  const source = snapshot.resources[0];
  return (
    !!source &&
    snapshot.resources.length === 1 &&
    snapshot.engine === 'sniptale-1' &&
    snapshot.features.length === 1 &&
    snapshot.features[0] === 'background' &&
    snapshot.recipe.bytes <= isolated.maxRecipe &&
    snapshot.recipe.bytes + source.bytes <= isolated.maxBytes &&
    (plan.profileId === isolated.id
      ? plan.audioMode === 'process'
      : plan.profileId === managedMp4Profile.id &&
        plan.audioMode === 'copy' &&
        plan.fps.numerator === managedMp4Profile.fps) &&
    plan.preset === 'balanced' &&
    plan.quality === undefined &&
    plan.videoMode === 'render' &&
    plan.width === isolated.width &&
    plan.height === isolated.height &&
    plan.durationUs === isolated.seconds * 1_000_000 &&
    (plan.fps.numerator === isolated.fps || plan.fps.numerator === isolated.sourceFps) &&
    plan.fps.denominator === 1
  );
});

export const isolatedPreparationSchema = managedPreparationSchema.refine(
  ({ plan }) => plan.profileId === isolated.id
);

export function matchesManagedRecipe(request: RenderPreparation, value: BackgroundRecipe) {
  return managedPreparationSchema.safeParse(request).success && matchesProjection(request, value);
}

const solid = backgroundRecipeSchema.shape.review.shape.background;
// Account only for floating point addition at the far edges of the normalized canvas.
export const sizeWindowSchema = z.strictObject({
  layout: z.strictObject({ kind: z.literal('window') }),
  placement: z
    .strictObject({
      x: z.number().min(0).max(1),
      y: z.number().min(0).max(1),
      width: z
        .number()
        .min(1 / sized.width)
        .max(1),
      height: z
        .number()
        .min(1 / sized.height)
        .max(1),
    })
    .refine(({ x, y, width, height }) => x + width <= 1 + 1e-9 && y + height <= 1 + 1e-9),
});

export const sizeRecipeSchema = backgroundRecipeSchema.safeExtend({
  review: z.strictObject({
    background: solid.extend({
      layout: z.strictObject({ padding: z.literal(0), cornerRadius: z.literal(0) }),
    }),
    position: sizeWindowSchema.optional(),
  }),
});
export type SizeRecipe = z.infer<typeof sizeRecipeSchema>;

// The old paired service still requires managedPreparationSchema. Never broaden that grant.
export const localPreparationSchema = prepareRenderSchema.refine((request) => {
  const { snapshot, plan } = request;
  if (plan.profileId !== sized.id) return managedPreparationSchema.safeParse(request).success;
  const source = snapshot.resources[0];
  return (
    sizeMp4PlanSchema.safeParse(plan).success &&
    !!source &&
    snapshot.resources.length === 1 &&
    snapshot.engine === 'sniptale-1' &&
    snapshot.recipe.bytes <= isolated.maxRecipe &&
    source.bytes + snapshot.recipe.bytes <= sized.maxBytes &&
    snapshot.features[0] === 'background' &&
    (snapshot.features.length === 1 ||
      (snapshot.features.length === 2 && snapshot.features[1] === 'window'))
  );
});

/** The isolated page must use exactly the bitrate that the session checked. */
export const sizeOpeningSchema = z.strictObject({
  prepare: localPreparationSchema.refine(({ plan }) => plan.profileId === sized.id),
  bitrate: sizeProbeSchema.shape.bitrate,
});

export function matchesSizeRecipe(request: RenderPreparation, value: SizeRecipe) {
  return (
    request.plan.profileId === sized.id &&
    localPreparationSchema.safeParse(request).success &&
    value.source.width === request.plan.width &&
    value.source.height === request.plan.height &&
    matchesProjection(request, value, value.review.position ? 2 : 1)
  );
}

/** Admit only the original full-size background projection bound to this exact revision. */
export function parseIsolatedRecipe(
  request: RenderPreparation,
  bytes: Uint8Array
): BackgroundRecipe | SizeRecipe {
  if (bytes.length !== request.snapshot.recipe.bytes || bytes.length > isolated.maxRecipe)
    throw new Error('Invalid recipe length');
  const json: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  if (request.plan.profileId === sized.id) {
    const value = sizeRecipeSchema.parse(json);
    if (!matchesSizeRecipe(request, value)) throw new Error('Invalid recipe binding');
    return value;
  }
  const value = backgroundRecipeSchema.parse(json);
  if (
    !matchesManagedRecipe(request, value) ||
    value.source.width !== request.plan.width ||
    value.source.height !== request.plan.height
  )
    throw new Error('Invalid recipe binding');
  return value;
}

export const isolatedBlockSchema = z
  .instanceof(Uint8Array)
  .refine((bytes) => bytes.length > 0 && bytes.length <= isolated.maxBlock);
const isolatedOffset = offset.max(isolated.maxBytes - 1);
// Decode the first, middle and near-end picture. Allow one source frame and one WebM tick.
const sampleAt = (fraction: number) =>
  z
    .number()
    .min(0)
    .lt(isolated.seconds)
    .refine(
      (time) => Math.abs(time - fraction * isolated.seconds) <= 1 / isolated.sourceFps + 0.001
    );
const verification = z.strictObject({
  duration: z
    .number()
    .min(isolated.seconds - 0.021)
    .max(isolated.seconds + 0.021),
  audio: z.literal(true),
  samples: z.tuple([sampleAt(0), sampleAt(0.5), sampleAt(0.99)]),
});
export const sizeVerificationSchema = z
  .strictObject({
    duration: z.number().positive().max(30.000001),
    audio: z.literal(true),
    samples: z.tuple([z.number(), z.number(), z.number()]),
  })
  .refine(({ duration, samples }) => {
    const count = Math.round(duration * sized.fps);
    return (
      count >= 1 &&
      count <= sized.maxFrames &&
      Math.abs(count / sized.fps - duration) <= 1e-6 &&
      [0, 0.5, 0.99].every((fraction, i) => {
        const time = samples[i]!;
        return (
          time >= 0 &&
          time < duration &&
          time <= duration * fraction + 1e-6 &&
          duration * fraction - time <= 1 / sized.fps + 1e-6
        );
      })
    );
  });

export function matchesSizeVerification(plan: RenderPreparation['plan'], value: unknown) {
  const parsed = sizeVerificationSchema.safeParse(value);
  return parsed.success && Math.abs(parsed.data.duration - plan.durationUs / 1_000_000) <= 1e-6;
}

export const isolatedExchangeSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('open') }),
  z.strictObject({ op: z.literal('checked-size') }),
  z.strictObject({ op: z.literal('progress'), frames: positive.max(sized.maxFrames) }),
  z.strictObject({
    op: z.literal('complete-size'),
    verification: sizeVerificationSchema,
    receipt: renderReceiptSchema.safeExtend({
      width: z.literal(sized.width),
      height: z.literal(sized.height),
      durationUs: sizeInterval,
      bytes: positive.max(sized.maxBytes),
      container: z.literal(sized.container),
      video: z.literal(sized.video),
      audio: z.literal(sized.audio),
      videoReencoded: z.literal(true),
      audioReencoded: z.literal(false),
    }),
  }),
  z.strictObject({
    op: z.literal('read'),
    role: z.enum(['recipe', 'source']),
    offset: isolatedOffset,
  }),
  z.strictObject({
    op: z.literal('frame'),
    index: count.max(managedMp4Profile.frames - 1),
    data: isolatedBlockSchema.refine((data) => data.length === managedMp4Profile.frameBytes),
  }),
  z.strictObject({ op: z.literal('avc'), offset: offset.max(managedMp4Profile.maxVideoBytes - 1) }),
  z.strictObject({ op: z.literal('write'), offset: isolatedOffset, data: isolatedBlockSchema }),
  z.strictObject({
    op: z.literal('complete'),
    verification,
    receipt: renderReceiptSchema.refine(
      (value) =>
        (value.container === isolated.container
          ? value.video === isolated.video && value.audio === isolated.audio && value.audioReencoded
          : value.container === managedMp4Profile.container &&
            value.video === managedMp4Profile.video &&
            value.audio === managedMp4Profile.audio &&
            !value.audioReencoded) &&
        value.videoReencoded &&
        value.bytes <= isolated.maxBytes &&
        value.width === isolated.width &&
        value.height === isolated.height &&
        value.durationUs === isolated.seconds * 1_000_000
    ),
  }),
  z.strictObject({ op: z.literal('failed') }),
]);
export type IsolatedRenderExchange = z.infer<typeof isolatedExchangeSchema>;

// Only the managed editor document and its local host use this channel. The isolated renderer
// never sees a ticket or an output path. A ticket identifies a grant, not an external request.
const localTransportMessageSchema = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('prepare'),
    ticket: uuid,
    requestId: z.uuid(),
    version: z.uuid(),
    prepare: localPreparationSchema,
  }),
  sizeProbeSchema.extend({ ticket: uuid }),
  z.strictObject({
    op: z.literal('write'),
    ticket: uuid,
    role: z.enum(['recipe', 'source']),
    offset: isolatedOffset,
    data: isolatedBlockSchema,
  }),
  z.strictObject({ op: z.enum(['probe', 'start', 'status', 'cancel', 'ack']), ticket: uuid }),
]);
export { localTransportMessageSchema as localRenderRequestSchema };
export const localRenderReplySchema = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('verified') }),
  z.strictObject({ state: z.literal('receiving'), offset: count.max(isolated.maxBytes) }),
  z.strictObject({ state: z.literal('running') }),
  z.strictObject({
    state: z.literal('ready'),
    file: z.string().min(1).max(32768),
    verification: verification.or(sizeVerificationSchema),
  }),
  z.strictObject({
    state: z.literal('failed'),
    code: z.enum(['unsupported', 'render-failed', 'output-failed', 'cancelled']),
  }),
  z.strictObject({ state: z.literal('acknowledged') }),
]);
export type LocalRenderRequest = z.infer<typeof localTransportMessageSchema>;
export type LocalRenderReply = z.infer<typeof localRenderReplySchema>;
export const isolatedVerificationSchema = verification;
