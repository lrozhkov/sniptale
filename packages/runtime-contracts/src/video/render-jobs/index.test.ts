import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import examples from './fixtures/examples.json';
import invalidBindings from './fixtures/semantic-invalid.json';
import recipe from './fixtures/recipe.json';
import prepare from './fixtures/prepare.json';
import blocks from './fixtures/blocks.json';
import {
  backgroundRecipeSchema,
  isolatedExchangeSchema,
  localRenderRequestSchema,
  localPreparationSchema,
  sizeProbeSchema,
  sizeRecipeSchema,
  sizeWindowSchema,
  sizeMp4PlanSchema,
  matchesSizeVerification,
  localRenderReplySchema,
  isolatedPreparationSchema,
  isolatedRenderProfile,
  managedMp4Profile,
  managedPreparationSchema,
  parseIsolatedRecipe,
  matchesBackgroundRecipe,
  matchesRenderReceipt,
  matchesRenderReply,
  offeredRenderProfile,
  prepareRenderSchema,
  renderBlockFits,
  renderIntentSchema,
  renderOfferSchema,
  renderReplySchema,
  renderRequestSchema,
} from './index';

const approved = {
  'blocks.json': '237e175635361b38b439d11ef599747a82693dacc1d1328d18cbb5531c30e678',
  'examples.json': '939966f1759efb50950c334da29324f6c850b52182c25136562ffaad1d1f074b',
  'prepare.json': 'ea97d5f10b60d2a7052e1093b352194825802ddc7e513e5610bc4e963fb74cf4',
  'recipe.json': '143da0c0910c5d0c37643fdf13689298acb23064f4cf384d4a5c7bc00c6d771b',
  'recipe.schema.json': 'd06cb3328714c4ad8cda1330870fa13747a1799d646241187516ec8de855a237',
  'schema.json': 'ff3f9b51c9ab5e51fde65a009b4954278a1d6ca4b629e1ca098da3a4c0a24142',
  'semantic-invalid.json': '958494de9908cf59b2750fbfd3cd71188fafbddfd892c8c32a23cab9a93ceb31',
};
const fixture = (name: string) => readFileSync(new URL('./fixtures/' + name, import.meta.url));
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const blockDigest = (bytes: Uint8Array) =>
  'sha-256=:' + createHash('sha256').update(bytes).digest('base64') + ':';

it('retains the approved TS and Rust bytes, including independent resumable block digests', () => {
  for (const [file, hash] of Object.entries(approved))
    expect(digest(fixture(file)), file).toBe(hash);
  const bytes = fixture('recipe.json');
  const media = readFileSync('tooling/test/e2e/fixtures/review-avc-aac.mp4');
  const { snapshot } = prepareRenderSchema.parse(prepare.request);
  expect(snapshot.recipe).toEqual({ sha256: digest(bytes), bytes: bytes.length });
  expect(snapshot.resources).toEqual([{ sha256: digest(media), bytes: media.length }]);
  const probe = Buffer.from(blocks.probe.bodyBase64, 'base64');
  expect(blocks.probe.object).toEqual({ sha256: digest(probe), bytes: probe.length });
  for (const object of [probe, bytes, media]) {
    const slices = [...blocks.prepareBlocks, ...blocks.probe.blocks].filter(
      (item) => item.sha256 === digest(object)
    );
    let offset = 0;
    for (const block of slices) {
      expect(block.offset).toBe(offset);
      offset += block.length;
      expect(blockDigest(object.subarray(block.offset, offset))).toBe(block.contentDigest);
    }
    expect(offset).toBe(object.length);
  }
  for (const bad of blocks.probe.badFirstBlock)
    expect(blockDigest(probe.subarray(0, bad.length))).not.toBe(bad.contentDigest);
});

it('matches all agreed requests and responses, rejecting malformed messages and unpaired size targets', () => {
  for (const pair of examples.pairs) {
    const request = renderRequestSchema.parse(pair.request);
    const reply = renderReplySchema.parse(pair.reply);
    expect(request).toMatchObject({ protocol: 'render-jobs-v1', protocolVersion: 2 });
    expect(renderRequestSchema.safeParse({ ...request, protocolVersion: 3 }).success).toBe(false);
    expect(renderReplySchema.safeParse({ ...reply, protocolVersion: 3 }).success).toBe(false);
    expect(matchesRenderReply(request, reply)).toBe(true);
    expect(matchesRenderReply(request, { ...reply, connectionId: 'other-session' })).toBe(false);
    expect(matchesRenderReply(request, { ...reply, requestId: crypto.randomUUID() })).toBe(false);
  }
  for (const invalid of examples.invalid) {
    expect(renderRequestSchema.safeParse(invalid).success).toBe(false);
    expect(renderReplySchema.safeParse(invalid).success).toBe(false);
  }
  for (const intent of [examples.intent, ...examples.validIntents])
    expect(renderIntentSchema.parse(intent)).toEqual(intent);
  for (const invalid of examples.invalidIntents)
    expect(renderIntentSchema.safeParse(invalid).success).toBe(false);
  expect(
    renderIntentSchema.safeParse({ provider: 'desktop', sourcePath: 'forbidden' }).success
  ).toBe(false);
  expect(
    renderRequestSchema.safeParse({ ...prepare, requestId: 'A1111111-1111-4111-8111-000000000003' })
      .success
  ).toBe(false);
});

it('binds the background recipe and grant to the selected snapshot, source and offer', () => {
  const offer = renderOfferSchema.parse(examples.offer);
  const job = prepareRenderSchema.parse(prepare.request);
  const original = backgroundRecipeSchema.parse(recipe);
  expect(matchesBackgroundRecipe(job, original)).toBe(true);
  expect(matchesBackgroundRecipe(job, { ...original, revision: original.revision + 1 })).toBe(
    false
  );
  expect(
    backgroundRecipeSchema.safeParse({ ...recipe, review: { ...recipe.review, extra: {} } }).success
  ).toBe(false);
  expect(offeredRenderProfile(offer, job)).toEqual(offer.profiles[0]);
  expect(offeredRenderProfile({ ...offer, features: [] }, job)).toBeNull();
  expect(
    offeredRenderProfile({ ...offer, maxBytes: job.snapshot.resources[0]!.bytes }, job)
  ).toBeNull();
  const synthetic = prepareRenderSchema.parse(examples.pairs[1]!.request.request);
  const block = renderRequestSchema.parse(examples.pairs[2]!.request).request;
  if (block.op !== 'grant') throw new Error('Expected grant fixture');
  expect(renderBlockFits(block, synthetic.snapshot.recipe, offer)).toBe(true);
  expect(
    renderBlockFits(block, synthetic.snapshot.recipe, { ...offer, maxChunkBytes: block.length - 1 })
  ).toBe(false);
  expect(renderBlockFits(block, job.snapshot.recipe, offer)).toBe(false);
  for (const { reason, value } of invalidBindings) {
    const parsedRecipe = backgroundRecipeSchema.safeParse(value);
    const parsedRequest = renderRequestSchema.safeParse(value);
    const command = parsedRequest.data?.request;
    expect(renderOfferSchema.safeParse(value).success, reason).toBe(false);
    expect(parsedRecipe.success && matchesBackgroundRecipe(job, parsedRecipe.data), reason).toBe(
      false
    );
    expect(
      command &&
        (command.op !== 'grant' || renderBlockFits(command, synthetic.snapshot.recipe, offer)),
      reason
    ).toBeFalsy();
  }
});

it('rejects mismatched grants, foreign missing resources, false audio claims and incompatible profiles', () => {
  const pair = examples.pairs[1]!;
  const request = renderRequestSchema.parse(pair.request);
  const response = renderReplySchema.parse(pair.reply);
  const reply = response.reply;
  const job = request.request;
  if (reply.op !== 'prepared' || job.op !== 'prepare') throw new Error('Expected prepare fixture');
  for (const missing of [
    [{ sha256: '0'.repeat(64), offset: 0 }],
    [{ sha256: job.snapshot.recipe.sha256, offset: job.snapshot.recipe.bytes }],
  ])
    expect(matchesRenderReply(request, { ...response, reply: { ...reply, missing } })).toBe(false);
  const grant = renderRequestSchema.parse(examples.pairs[2]!.request);
  const granted = renderReplySchema.parse(examples.pairs[2]!.reply);
  if (granted.reply.op !== 'granted') throw new Error('Expected grant fixture');
  expect(
    matchesRenderReply(grant, { ...granted, reply: { ...granted.reply, direction: 'download' } })
  ).toBe(false);
  const state = renderReplySchema.parse(examples.pairs[5]!.reply).reply;
  if (state.op !== 'state' || state.state.phase !== 'ready')
    throw new Error('Expected ready fixture');
  const receipt = state.state.result;
  const offer = renderOfferSchema.parse(examples.offer);
  expect(matchesRenderReceipt(offer, job, receipt)).toBe(true);
  expect(matchesRenderReceipt(offer, job, { ...receipt, audioReencoded: true })).toBe(false);
  expect(matchesRenderReceipt(offer, job, { ...receipt, durationUs: receipt.durationUs + 1 })).toBe(
    false
  );
  expect(
    matchesRenderReceipt(offer, { ...job, plan: { ...job.plan, profileId: 'missing' } }, receipt)
  ).toBe(false);
  expect(
    offeredRenderProfile(offer, {
      ...job,
      plan: { ...job.plan, fps: { numerator: 60001, denominator: 1000 } },
    })
  ).toBeNull();
  expect(
    prepareRenderSchema.safeParse({
      ...job,
      plan: { ...job.plan, fps: { numerator: 0.1, denominator: 1 } },
    }).success
  ).toBe(false);
});

it('refuses oversized offers before inspecting untrusted list items', () => {
  const profiles = Array(33);
  Object.defineProperty(profiles, 0, {
    get() {
      throw new Error('Inspected oversized input');
    },
  });
  expect(renderOfferSchema.safeParse({ ...examples.offer, profiles }).success).toBe(false);
  expect(
    renderOfferSchema.safeParse({ ...examples.offer, features: Array(65).fill('unknown') }).success
  ).toBe(false);
});

it('accepts a ready receipt only at complete progress', () => {
  const reply = examples.pairs[5]!.reply;
  expect(renderReplySchema.parse(reply).reply.op).toBe('state');
  const incomplete = {
    ...reply,
    reply: { ...reply.reply, state: { ...reply.reply.state, progressPermille: 999 } },
  };
  expect(renderReplySchema.safeParse(incomplete).success).toBe(false);
});

it('binds the private WebCodecs profile to one immutable background recipe', () => {
  const request = structuredClone(prepare.request);
  expect(isolatedPreparationSchema.safeParse(request).success).toBe(false);
  request.plan.profileId = isolatedRenderProfile.id;
  const accepted = isolatedPreparationSchema.parse(request);
  expect(parseIsolatedRecipe(accepted, fixture('recipe.json'))).toEqual(recipe);
  const stale = { ...accepted, snapshot: { ...accepted.snapshot, revision: 2 } };
  expect(() => parseIsolatedRecipe(stale, fixture('recipe.json'))).toThrow();
  for (const change of [
    { fps: { numerator: 29, denominator: 1 } },
    { width: 320 },
    { preset: 'compact' },
    { quality: 'LOW' },
    { videoMode: 'copy' },
    { audioMode: 'none' },
  ]) {
    expect(
      isolatedPreparationSchema.safeParse({
        ...request,
        plan: { ...request.plan, ...change },
      }).success
    ).toBe(false);
  }
  const { snapshot } = request;
  for (const change of [
    { features: ['background', 'privacy'] },
    { engine: 'sniptale-2' },
    { recipe: { ...snapshot.recipe, bytes: 4097 } },
    { resources: [{ ...snapshot.resources[0], bytes: isolatedRenderProfile.maxBytes }] },
  ]) {
    expect(
      isolatedPreparationSchema.safeParse({
        ...request,
        snapshot: { ...snapshot, ...change },
      }).success
    ).toBe(false);
  }
});

it('limits the private binding to typed blocks, offsets and known operations', () => {
  const write = { op: 'write', offset: 0, data: new Uint8Array(isolatedRenderProfile.maxBlock) };
  expect(isolatedExchangeSchema.safeParse(write).success).toBe(true);
  for (const input of [
    { ...write, data: new Uint8Array(0) },
    { ...write, data: new Uint8Array(isolatedRenderProfile.maxBlock + 1) },
    { ...write, data: [1] },
    { ...write, offset: isolatedRenderProfile.maxBytes },
    { op: 'open', path: '/private' },
    { op: 'read', role: 'asset', offset: 0 },
    { op: 'read', role: 'source', offset: -1 },
    { op: 'complete' },
    { op: 'failed', error: 'private' },
    { op: 'command' },
  ])
    expect(isolatedExchangeSchema.safeParse(input).success).toBe(false);
});

it('binds local blocks to a private ticket and checks decoded output before publishing a path', () => {
  const ticket = prepare.request.key;
  const valid = {
    op: 'prepare',
    ticket,
    requestId: prepare.requestId,
    version: ticket,
    prepare: {
      ...prepare.request,
      plan: {
        ...prepare.request.plan,
        profileId: isolatedRenderProfile.id,
        fps: { numerator: 10, denominator: 1 },
      },
    },
  };
  expect(localRenderRequestSchema.safeParse(valid).success).toBe(true);
  for (const input of [
    { ...valid, ticket: 'bad' },
    { ...valid, path: 'file' },
    { op: 'status' },
    { op: 'read', ticket },
    { op: 'write', ticket, role: 'output', offset: 0, data: new Uint8Array(1) },
    {
      op: 'write',
      ticket,
      role: 'source',
      offset: 0,
      data: new Uint8Array(isolatedRenderProfile.maxBlock + 1),
    },
  ])
    expect(localRenderRequestSchema.safeParse(input).success).toBe(false);
  const verification = { audio: true, samples: [0, 6, 11.8], duration: 12.02 };
  const reply = { state: 'ready', file: 'result.webm', verification };
  expect(localRenderReplySchema.safeParse(reply).success).toBe(true);
  for (const change of [{ audio: false }, { samples: [0, 0, 0] }, { duration: 12.03 }])
    expect(
      localRenderReplySchema.safeParse({ ...reply, verification: { ...verification, ...change } })
        .success
    ).toBe(false);
});

it('keeps managed AVC and its copy plan out of paired WebM and Desktop', () => {
  const request = structuredClone(prepare.request);
  const plan = {
    ...request.plan,
    profileId: managedMp4Profile.id,
    audioMode: 'copy',
    fps: { numerator: 10, denominator: 1 },
  };
  const mp4 = managedPreparationSchema.parse({ ...request, plan });
  const parsed = parseIsolatedRecipe(mp4, fixture('recipe.json'));
  expect(matchesBackgroundRecipe(mp4, parsed)).toBe(false);
  expect(isolatedPreparationSchema.safeParse(mp4).success).toBe(false);
  for (const change of [
    { audioMode: 'process' },
    { videoMode: 'copy' },
    { fps: { numerator: 30, denominator: 1 } },
    { preset: 'compact' },
    { profileId: isolatedRenderProfile.id },
    { profileId: 'avc-mf' },
  ])
    expect(
      managedPreparationSchema.safeParse({ ...request, plan: { ...plan, ...change } }).success
    ).toBe(false);
});

it('bounds all AVC messages to the admitted frame and bitstream sizes', () => {
  const frame = { op: 'frame', index: 119, data: new Uint8Array(57600) };
  const read = { op: 'avc', offset: 65536 };
  for (const value of [frame, read])
    expect(isolatedExchangeSchema.safeParse(value).success).toBe(true);
  for (const value of [
    { ...frame, index: 120 },
    { ...frame, index: -1 },
    { ...frame, data: frame.data.subarray(1) },
    { ...frame, data: new Uint8Array(57601) },
    { ...read, offset: 1048576 },
    { ...read, file: 'local' },
  ])
    expect(isolatedExchangeSchema.safeParse(value).success).toBe(false);
  const probe = { op: 'probe', ticket: prepare.request.key };
  expect(localRenderRequestSchema.safeParse(probe).success).toBe(true);
  expect(localRenderRequestSchema.safeParse({ ...probe, args: [] }).success).toBe(false);
});

it('binds a size job to its own projection and keeps it out of older paired grants', () => {
  const shape = { width: 1920, height: 1080, durationUs: 30000000 };
  const plan = sizeMp4PlanSchema.parse({
    ...shape,
    profileId: 'webcodecs-avc-aac',
    fps: { numerator: 30, denominator: 1 },
    preset: 'size',
    presetVersion: 1,
    targetBytes: 8874171,
    videoMode: 'render',
    audioMode: 'copy',
  });
  const value = {
    ...recipe,
    source: { ...recipe.source, ...shape },
    range: { startUs: 0, endUs: shape.durationUs },
  };
  const ticket = crypto.randomUUID();
  const probe = { op: 'probe-size', plan, bitrate: 2190973 };
  expect(sizeProbeSchema.parse(probe)).toEqual(probe);
  expect(sizeProbeSchema.safeParse({ ...probe, ticket }).success).toBe(false);
  expect(localRenderRequestSchema.safeParse({ ...probe, ticket }).success).toBe(true);
  const placement = { x: 0.05, y: 0.05, width: 0.9, height: 0.9 };
  const window = { layout: { kind: 'window' }, placement };
  const layout = { padding: 0, cornerRadius: 0 };
  const background = { ...value.review.background, layout };
  for (const dimensions of [
    { width: 1 / 1920, height: 1 / 1080 },
    { width: 0.95 + 1e-10, height: 0.95 + 1e-10 },
  ]) {
    expect(
      sizeWindowSchema.safeParse({ ...window, placement: { ...placement, ...dimensions } }).success
    ).toBe(true);
  }
  for (const change of [
    { width: 0.99 / 1920 },
    { height: 0.99 / 1080 },
    { x: -0.01 },
    { x: NaN },
    { y: Infinity },
    { width: 0.95 + 2e-9 },
    { height: 0.95 + 2e-9 },
    { zoom: 1 },
  ]) {
    expect(
      sizeWindowSchema.safeParse({ ...window, placement: { ...placement, ...change } }).success
    ).toBe(false);
  }
  for (const position of [
    { ...window, layout: { kind: 'full' } },
    { ...window, crop: {} },
    { ...window, id: 'other' },
  ])
    expect(sizeRecipeSchema.safeParse({ ...value, review: { background, position } }).success).toBe(
      false
    );
  for (const change of [
    { padding: 40 },
    { cornerRadius: 12 },
    { shadow: { color: '#181828cc', intensity: 55 } },
  ])
    expect(
      sizeRecipeSchema.safeParse({
        ...value,
        review: { background: { ...background, layout: { ...layout, ...change } } },
      }).success
    ).toBe(false);
  for (const position of [undefined, window]) {
    const encoded = new TextEncoder().encode(
      JSON.stringify({ ...value, review: { background, position } })
    );
    const snapshot = {
      ...prepare.request.snapshot,
      recipe: {
        bytes: encoded.byteLength,
        sha256: createHash('sha256').update(encoded).digest('hex'),
      },
      features: position ? ['background', 'window'] : ['background'],
    };
    const request = localPreparationSchema.parse({ ...prepare.request, snapshot, plan });
    expect(managedPreparationSchema.safeParse(request).success).toBe(false);
    expect(isolatedPreparationSchema.safeParse(request).success).toBe(false);
    expect(parseIsolatedRecipe(request, encoded)).toEqual({
      ...value,
      review: position ? { background, position } : { background },
    });
    expect(() =>
      parseIsolatedRecipe(
        {
          ...request,
          snapshot: {
            ...request.snapshot,
            features: position ? ['background'] : ['background', 'window'],
          },
        },
        encoded
      )
    ).toThrow();
    for (const change of [
      { profileId: managedMp4Profile.id },
      { durationUs: 29999999 },
      { width: 160 },
      { quality: 'LOW' },
      { preset: 'balanced' },
      { targetBytes: 16777217 },
      { audioMode: 'process' },
      { fps: { numerator: 10, denominator: 1 } },
    ])
      expect(
        localPreparationSchema.safeParse({ ...request, plan: { ...plan, ...change } }).success
      ).toBe(false);
    for (const change of [
      { features: ['background', 'privacy'] },
      { engine: 'sniptale-2' },
      { resources: [{ ...snapshot.resources[0], bytes: 16777216 }] },
    ])
      expect(
        localPreparationSchema.safeParse({ ...request, snapshot: { ...snapshot, ...change } })
          .success
      ).toBe(false);
  }
  const verification = { duration: 30, audio: true, samples: [0, 15, 29.7] };
  expect(matchesSizeVerification(plan, verification)).toBe(true);
  for (const change of [
    { duration: 12, samples: [0, 6, 11.86] },
    { audio: false },
    { samples: [0, 15, 29] },
  ])
    expect(matchesSizeVerification(plan, { ...verification, ...change })).toBe(false);
});
