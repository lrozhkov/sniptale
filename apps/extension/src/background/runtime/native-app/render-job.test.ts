import { readFileSync } from 'node:fs';
import { serverOffer } from '@sniptale/runtime-contracts/video/render-server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  renderOfferSchema,
  renderRequestSchema,
  type RenderCommand,
  type RenderReply,
  type RenderReceipt,
} from '@sniptale/runtime-contracts/video/render-jobs';
import type { DesktopJob } from '../../../composition/persistence/recordings/render-publication';
import type { NativeRenderChannel } from './render-session';
import type { NativeRenderAction } from '../../../contracts/native-app/render';
import {
  interruptNativeRender,
  revokeNativeRender,
  runNativeRender,
  serverJobs,
} from './render-job';

const storage = vi.hoisted(() => ({
  beginDesktopConsent: vi.fn(),
  hasDesktopConsent: vi.fn(),
  invalidateDesktopConsent: vi.fn(),
  claimDesktopJob: vi.fn(),
  checkDesktopSource: vi.fn(),
  readDesktopJob: vi.fn<() => Promise<DesktopJob | null>>(),
  updateDesktopJob: vi.fn(),
  revokeDesktopJob: vi.fn(),
  publishDesktopResult: vi.fn(),
  dispatchPublishedCommand: vi.fn(),
}));
const io = vi.hoisted(() => ({
  access: vi.fn(),
  upload: vi.fn(),
  download: vi.fn(),
  discard: vi.fn(),
  load: vi.fn(),
  prepare: vi.fn(),
}));
vi.mock('../../../composition/persistence/recordings/render-publication', () => storage);
vi.mock('../../../composition/persistence/review-workspaces/store', () => ({
  readVideoWorkspace: io.load,
}));
vi.mock('../../../composition/persistence/assets', () => ({ discardPreparedAsset: io.discard }));
vi.mock('../../../workflows/media-hub/store', () => ({ saveRecordingsBatchSafely: vi.fn() }));
vi.mock('@sniptale/platform/browser/permissions', () => ({
  browserPermissions: { contains: io.access },
}));
vi.mock('./render-transfer', () => ({
  DESKTOP_MAX_BYTES: 16_777_216,
  allowedRenderTransfer: io.access,
  uploadRenderInputs: io.upload,
  downloadRenderResult: io.download,
}));
vi.mock('../../../workflows/video-review/background-recipe', () => ({
  prepareServerExport: io.prepare,
  prepareBackgroundRecipe: io.prepare,
}));

const root = 'packages/runtime-contracts/src/video/render-jobs/fixtures/';
const example = JSON.parse(readFileSync(root + 'examples.json', 'utf8'));
const offer = renderOfferSchema.parse(example.offer);
const prepare = renderRequestSchema.parse(
  JSON.parse(readFileSync(root + 'prepare.json', 'utf8'))
).request;
if (prepare.op !== 'prepare') throw new Error();
const { key, snapshot } = prepare;
const jobId = '12345678-1234-4234-8333-123456789abc';
const mediaId = 'recording:local';
const sourceAssetId = 'file';
const target = {
  aggregateId: 'project',
  generation: snapshot.generation,
  revision: snapshot.revision,
};
const start = { op: 'start', target, sha256: snapshot.resources[0]!.sha256 } as const;
const resume = { op: 'resume' } as const;
const result: RenderReceipt = {
  container: 'mp4',
  video: 'avc',
  audio: 'aac',
  bytes: 42,
  sha256: 'b'.repeat(64),
  width: 160,
  height: 90,
  durationUs: 12_000_000,
  audioReencoded: true,
  videoReencoded: true,
};

type Reply = RenderReply['reply'];
const accepted: Reply = {
  op: 'state',
  state: { phase: 'running', jobId, progressPermille: 20, sequence: 1 },
};
function ready(): Reply {
  return {
    op: 'state',
    state: {
      phase: 'ready',
      jobId,
      progressPermille: 1000,
      sequence: 5,
      result,
      expiresAtEpochMs: Date.now() + 60000,
    },
  };
}

let retained: DesktopJob | null;
let queued = new Array<Reply | Error>();
function channel(owner = 'sender') {
  const request = vi.fn(async (value: RenderCommand): Promise<Reply> => {
    if (value.op === 'capabilities')
      return { op: 'capabilities', offer: owner === 'server' ? serverOffer : offer };
    const next = queued.shift();
    if (next instanceof Error) throw next;
    if (!next) throw new Error('Unplanned command ' + value.op);
    return next;
  });
  return {
    owner,
    signal: new AbortController().signal,
    request,
    offer,
    assertLive: vi.fn(),
  } satisfies NativeRenderChannel;
}
function prepared(): Reply {
  return { op: 'prepared', jobId, key: retained?.prepare.key ?? key, missing: [] };
}

beforeEach(() => {
  vi.clearAllMocks();
  retained = null;
  queued = [];
  let permission: string | undefined;
  storage.beginDesktopConsent.mockImplementation(async () => {
    permission = crypto.randomUUID();
    return permission;
  });
  storage.hasDesktopConsent.mockImplementation(
    async (job: DesktopJob) => permission === job.consentGeneration
  );
  storage.invalidateDesktopConsent.mockImplementation(async () => {
    permission = undefined;
  });
  io.access.mockResolvedValue(true);
  io.load.mockResolvedValue({ workspace: target });
  io.prepare.mockImplementation(async (_workspace, receivedKey: string) => ({
    mediaId,
    sourceAssetId,
    source: new Blob(),
    recipe: new Blob(),
    prepare: { ...prepare, key: receivedKey },
  }));
  io.download.mockResolvedValue({ ref: { assetId: jobId } });
  storage.readDesktopJob.mockImplementation(async () => retained);
  storage.claimDesktopJob.mockImplementation(
    async (claim) =>
      (retained = {
        ...claim,
        originalGeneration: null,
        stage: 'preparing',
        sequence: -1,
        progress: 0,
        createdAt: Date.now(),
      })
  );
  storage.updateDesktopJob.mockImplementation(
    async (job, patch) => (retained = { ...job, ...patch })
  );
  storage.revokeDesktopJob.mockImplementation(async () => {
    retained = null;
  });
  storage.publishDesktopResult.mockImplementation(
    async (job) =>
      (retained = {
        ...job,
        stage: 'published',
        outputAssetId: jobId,
      })
  );
  storage.dispatchPublishedCommand.mockImplementation(async (_job, _signal, send) => send());
});
afterEach(() => interruptNativeRender());

async function acceptedJob(host: NativeRenderChannel) {
  queued.push(prepared(), accepted);
  const started = await runNativeRender(start, host);
  expect(started).toMatchObject({ success: true, view: { phase: 'running', progress: 20 } });
  if (!started.success || !started.view) throw new Error();
  return started.view.key;
}

async function download(host: NativeRenderChannel): Promise<NativeRenderAction> {
  queued.push(ready());
  const reply = await runNativeRender(resume, host);
  if (!reply.success || !reply.view?.delivery) throw new Error('Delivery was not staged');
  return { op: 'confirm', key: reply.view.key, token: reply.view.delivery.token, accepted: true };
}

it('recovers on a fresh same-owner lease after a lost ACK without publishing twice', async () => {
  const first = channel();
  await acceptedJob(first);
  interruptNativeRender();
  const next = channel();
  const confirmation = await download(next);
  expect(storage.publishDesktopResult).not.toHaveBeenCalled();
  queued.push(new Error('offline'));
  expect(await runNativeRender(confirmation, next)).toEqual({ success: false, error: 'offline' });
  expect(retained?.stage).toBe('published');
  interruptNativeRender();
  const last = channel();
  queued.push({ op: 'acknowledged', jobId }, { op: 'released', jobId });
  expect(await runNativeRender(resume, last)).toMatchObject({
    success: true,
    view: { phase: 'saved' },
  });
  expect(storage.publishDesktopResult).toHaveBeenCalledOnce();
  expect(last.request.mock.calls.map(([value]) => value.op)).toEqual([
    'capabilities',
    'ack',
    'release',
  ]);
  expect(retained).toBeNull();
  expect(await runNativeRender(resume, last)).toEqual({ success: true });
});

it('preserves the single job after an unknown start and repeats prepare only on user retry', async () => {
  const host = channel();
  queued.push(prepared(), new Error('offline'));
  expect(await runNativeRender(start, host)).toEqual({ success: false, error: 'offline' });
  const first = retained?.prepare;
  expect(first).toBeDefined();
  expect(await runNativeRender(resume, host)).toMatchObject({ view: { phase: 'paused' } });
  queued.push(prepared(), accepted);
  await expect(runNativeRender({ op: 'retry', key: first!.key }, host)).resolves.toMatchObject({
    success: true,
    view: { phase: 'running' },
  });
  expect(
    host.request.mock.calls.map(([value]) => value).filter(({ op }) => op === 'prepare')
  ).toEqual([first, first]);
  expect(storage.claimDesktopJob).toHaveBeenCalledOnce();
});

it('rejects a changed profile, a stale sequence and a replacement source before publication', async () => {
  const host = channel();
  await acceptedJob(host);
  const foreign = channel('other');
  expect(await runNativeRender(resume, foreign)).toMatchObject({ view: { phase: 'paused' } });
  expect(foreign.request).not.toHaveBeenCalled();
  queued.push({
    op: 'state',
    state: { phase: 'running', jobId, sequence: 0, progressPermille: 21 },
  });
  expect(await runNativeRender(resume, host)).toEqual({ success: false, error: 'stale' });
  const confirmation = await download(host);
  storage.publishDesktopResult.mockRejectedValueOnce(new Error('stale'));
  expect(await runNativeRender(confirmation, host)).toEqual({ success: false, error: 'stale' });
  expect(storage.dispatchPublishedCommand).not.toHaveBeenCalled();
});

it('cannot adopt an unverified result or reuse a previous confirmation token', async () => {
  const host = channel();
  await acceptedJob(host);
  const confirmation = await download(host);
  if (confirmation.op !== 'confirm') throw new Error();
  expect(await runNativeRender({ ...confirmation, accepted: false }, host)).toEqual({
    success: false,
    error: 'integrity',
  });
  expect(io.discard).toHaveBeenCalledOnce();
  expect(await runNativeRender(confirmation, host)).toEqual({ success: false, error: 'stale' });
  expect(storage.publishDesktopResult).not.toHaveBeenCalled();
});

it('revocation blocks immediate regrant and same-owner restart', async () => {
  const host = channel();
  await acceptedJob(host);
  await download(host);
  let allow!: () => void;
  let entered!: () => void;
  const withdrawing = new Promise<void>((resolve) => {
    entered = resolve;
  });
  storage.revokeDesktopJob.mockImplementationOnce(async () => {
    entered();
    await new Promise<void>((resolve) => {
      allow = resolve;
    });
    retained = null;
  });
  const removed = revokeNativeRender();
  const opened = runNativeRender(resume, channel());
  await withdrawing;
  expect(io.discard).toHaveBeenCalledOnce();
  allow();
  await removed;
  expect(await opened).toEqual({ success: true });
  expect(storage.publishDesktopResult).not.toHaveBeenCalled();
});

it('releases only a confirmed cancellation and does not acknowledge the result', async () => {
  const host = channel();
  const key = await acceptedJob(host);
  queued.push(
    { op: 'state', state: { jobId, sequence: 2, phase: 'cancelled', progressPermille: 20 } },
    { op: 'released', jobId }
  );
  await expect(runNativeRender({ op: 'cancel', key }, host)).resolves.toMatchObject({
    view: { phase: 'cancelled' },
  });
  expect(host.request.mock.calls.map(([command]) => command.op).slice(-2)).toEqual([
    'cancel',
    'release',
  ]);
  expect(storage.dispatchPublishedCommand).not.toHaveBeenCalled();
});

it('never reauthorizes an expired receipt on a routine Gallery open', async () => {
  const host = channel();
  const key = await acceptedJob(host);
  queued.push({ op: 'error', retryable: false, code: 'expired' });
  for (const action of [resume, resume])
    expect(await runNativeRender(action, host)).toMatchObject({ view: { phase: 'expired' } });
  queued.push(prepared(), ready());
  expect(await runNativeRender({ op: 'retry', key }, host)).toMatchObject({
    view: { phase: 'verifying' },
  });
  expect(storage.claimDesktopJob).toHaveBeenCalledOnce();
});

it('cannot start if a source changes while a block is in flight', async () => {
  const host = channel();
  io.upload.mockImplementationOnce(async () => {
    storage.checkDesktopSource.mockRejectedValueOnce(new Error('stale'));
  });
  queued.push(prepared());
  expect(await runNativeRender(start, host)).toEqual({ success: false, error: 'stale' });
  expect(host.request.mock.calls.some(([value]) => value.op === 'start')).toBe(false);
});

it('retries a failed withdrawal before opening a saved job for the same owner', async () => {
  const host = channel();
  await acceptedJob(host);
  storage.revokeDesktopJob.mockRejectedValueOnce(new Error('storage'));
  await expect(revokeNativeRender()).rejects.toThrow('storage');
  const reopened = channel();
  expect(await runNativeRender(resume, reopened)).toEqual({ success: true });
  expect(storage.revokeDesktopJob).toHaveBeenCalledTimes(2);
  expect(reopened.request).not.toHaveBeenCalled();
  expect(retained).toBeNull();
});

function cancelled() {
  queued.push(
    { op: 'state', state: { jobId, phase: 'cancelled', sequence: 6, progressPermille: 1000 } },
    { op: 'released', jobId }
  );
}

it.each(['upload', 'download'] as const)(
  'cancels the matching transfer during %s',
  async (step) => {
    const host = channel();
    const entered = Promise.withResolvers<AbortSignal>();
    io[step].mockImplementationOnce(async ({ signal }: { signal: AbortSignal }) => {
      entered.resolve(signal);
      await new Promise<void>((_, reject) => {
        signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
      });
    });
    if (step === 'download') {
      await acceptedJob(host);
      queued.push(ready());
    } else queued.push(prepared());
    const pending = runNativeRender(step === 'upload' ? start : resume, host);
    const signal = await entered.promise;
    const local = await runNativeRender({ op: 'inspect' }, host);
    if (!local.success || !local.view) throw new Error('Pending job not visible');
    const key = local.view.key;
    expect(local.view.phase).toBe(step === 'upload' ? 'preparing' : 'verifying');
    expect(local.view.delivery).toBeUndefined();
    expect(await runNativeRender({ op: 'cancel', key: crypto.randomUUID() }, host)).toEqual({
      success: false,
      error: 'stale',
    });
    expect(await runNativeRender({ op: 'cancel', key }, channel('other'))).toEqual({
      success: false,
      error: 'busy',
    });
    expect(signal.aborted).toBe(false);
    cancelled();
    expect(await runNativeRender({ op: 'cancel', key }, host)).toMatchObject({
      view: { phase: 'cancelled' },
    });
    expect(signal.aborted).toBe(true);
    expect((await pending).success).toBe(false);
    expect(storage.publishDesktopResult).not.toHaveBeenCalled();
    expect(storage.dispatchPublishedCommand).not.toHaveBeenCalled();
    expect(retained).toBeNull();
  }
);

it.each(['uncommitted', 'committed'])(
  'serializes cancellation with %s publication',
  async (phase) => {
    const host = channel();
    const key = await acceptedJob(host);
    const confirmation = await download(host);
    const entered = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const committed = phase === 'committed';
    storage.publishDesktopResult.mockImplementationOnce(
      async (job: DesktopJob, _asset, signal: AbortSignal) => {
        if (committed) retained = { ...job, stage: 'published', outputAssetId: jobId };
        signal.addEventListener('abort', () => finish.resolve(), { once: true });
        entered.resolve();
        await finish.promise;
        if (!committed) signal.throwIfAborted();
        return retained;
      }
    );
    const pending = runNativeRender(confirmation, host);
    await entered.promise;
    if (committed) queued.push({ op: 'acknowledged', jobId }, { op: 'released', jobId });
    else cancelled();
    const result = await runNativeRender({ op: 'cancel', key }, host);
    await pending;
    expect(result).toMatchObject({ view: { phase: committed ? 'saved' : 'cancelled' } });
    expect(host.request.mock.calls.map(([command]) => command.op).slice(-2)).toEqual([
      committed ? 'ack' : 'cancel',
      'release',
    ]);
    expect(storage.publishDesktopResult).toHaveBeenCalledOnce();
    expect(retained).toBeNull();
  }
);

it('lets a fresh Gallery forget a removed result after a lost ACK', async () => {
  const first = channel();
  const key = await acceptedJob(first);
  const confirmation = await download(first);
  queued.push(new Error('offline'));
  expect(await runNativeRender(confirmation, first)).toEqual({ success: false, error: 'offline' });
  const current = channel();
  storage.dispatchPublishedCommand.mockRejectedValueOnce(new Error('stale'));
  expect(await runNativeRender(resume, current)).toEqual({ success: false, error: 'stale' });
  expect(await runNativeRender({ op: 'inspect' }, current)).toEqual({
    success: true,
    view: { phase: 'paused', progress: 1000, key },
  });
  expect(current.request.mock.calls.map(([value]) => value.op)).toEqual(['capabilities']);
  expect(await runNativeRender({ op: 'forget', key }, current)).toEqual({ success: true });
  expect(storage.publishDesktopResult).toHaveBeenCalledOnce();
  expect(await acceptedJob(current)).not.toBe(key);
});

it('does not offer cancellation before Desktop assigns the job ID', async () => {
  const host = channel();
  queued.push(new Error('offline'));
  expect(await runNativeRender(start, host)).toEqual({ success: false, error: 'offline' });
  const reply = await runNativeRender(resume, host);
  expect(reply).toEqual({
    success: true,
    view: { key: retained?.prepare.key, phase: 'paused', progress: 0 },
  });
});

it('does not recover withdrawn consent in a new worker after a failed database deletion', async () => {
  const host = channel();
  await acceptedJob(host);
  storage.revokeDesktopJob.mockRejectedValueOnce(new Error('storage'));
  await expect(revokeNativeRender()).rejects.toThrow('storage');
  expect(retained?.stage).toBe('running');
  vi.resetModules();
  const worker = await import('./render-job');
  const current = channel();
  expect(await worker.runNativeRender(resume, current)).toEqual({ success: true });
  expect(current.request).not.toHaveBeenCalled();
  expect(io.download).not.toHaveBeenCalled();
  expect(storage.dispatchPublishedCommand).not.toHaveBeenCalled();
  expect(retained).toBeNull();
  // Settle the interrupted worker's separate retry barrier for test isolation.
  await runNativeRender(resume, null);
});

it('refuses other providers before discovery or publication', async () => {
  const desktop = channel();
  const server = { ...desktop, server: { exchangeBlock: vi.fn(), prepareCommand: vi.fn() } };
  const denied = { success: false, error: 'denied' };
  expect(await serverJobs.runNativeRender({ op: 'check' }, desktop)).toEqual(denied);
  expect(await runNativeRender({ op: 'resume' }, server)).toEqual(denied);
  expect(desktop.request).not.toHaveBeenCalled();
  expect(storage.publishDesktopResult).not.toHaveBeenCalled();
});

it('checks both offers before reading a workspace or sending render inputs', async () => {
  const native = channel();
  const paired = {
    ...channel('server'),
    server: { exchangeBlock: vi.fn(), prepareCommand: vi.fn() },
    offer: serverOffer,
  };
  const serverStart = { ...start, binding: crypto.randomUUID(), fps: 30 } as const;
  const unsupported = { success: false, error: 'unsupported' };
  for (const host of [native, paired]) {
    const run = host === native ? runNativeRender : serverJobs.runNativeRender;
    const action = host === native ? start : serverStart;
    const otherProfile = host === native ? serverOffer : offer;
    const otherEngine = { ...host.offer, engine: 'other' };
    expect(await run(action, { ...host, offer: otherEngine })).toEqual(unsupported);
    expect(host.request).not.toHaveBeenCalled();
    for (const mismatch of [null, otherProfile, otherEngine, { ...host.offer, features: [] }]) {
      host.request.mockResolvedValueOnce({ op: 'capabilities', offer: mismatch });
      expect(await run(action, host)).toEqual(unsupported);
    }
    expect(await run({ op: 'check' }, host)).toMatchObject({ success: true });
    for (const [request] of host.request.mock.calls) {
      expect(request).toEqual({ op: 'capabilities' });
    }
  }
  expect(io.load).not.toHaveBeenCalled();
  expect(storage.claimDesktopJob).not.toHaveBeenCalled();
  expect(io.upload).not.toHaveBeenCalled();
  expect(paired.server.exchangeBlock).not.toHaveBeenCalled();
});

it('reports a compatibility refusal before upload and allows the next job', async () => {
  const host = channel();
  queued.push({ op: 'error', code: 'incompatible', retryable: false });
  expect(await runNativeRender(start, host)).toEqual({ success: false, error: 'unsupported' });
  expect(io.upload).not.toHaveBeenCalled();
  expect(retained).toBeNull();
  await acceptedJob(host);
});

it('recovers the lost MP4 start reply and publishes once without rechecking the encoder', async () => {
  const checkMp4 = vi.fn().mockResolvedValue(Date.now() + 30000);
  const base = channel('server');
  const host = {
    ...base,
    offer: serverOffer,
    server: {
      checkMp4,
      exchangeBlock: vi.fn(),
      prepareCommand: vi.fn(async (command: RenderCommand) => () => base.request(command)),
    },
  };
  const request = { ...start, mp4: true, fps: 10, binding: crypto.randomUUID() } as const;
  const run = serverJobs.runNativeRender;
  checkMp4.mockRejectedValueOnce(Error('unsupported'));
  expect(await run(request, host)).toMatchObject({ error: 'unsupported' });
  expect(io.prepare).not.toHaveBeenCalled();
  expect(storage.claimDesktopJob).not.toHaveBeenCalled();
  if (prepare.op !== 'prepare') throw Error();
  io.prepare.mockImplementation(async (_workspace, receivedKey: string) => ({
    mediaId,
    sourceAssetId,
    source: new Blob(),
    recipe: new Blob(),
    prepare: {
      ...prepare,
      key: receivedKey,
      plan: {
        ...prepare.plan,
        profileId: 'ffmpeg-avc-aac',
        fps: { numerator: 10, denominator: 1 },
        audioMode: 'copy',
      },
    },
  }));
  queued.push(prepared(), Error('offline'));
  expect(await run(request, host)).toMatchObject({ error: 'offline' });
  expect(io.prepare).toHaveBeenCalledWith(
    expect.anything(),
    expect.any(String),
    expect.anything(),
    false,
    10,
    'mp4'
  );
  const job = await storage.readDesktopJob();
  if (!job) throw Error();
  checkMp4.mockRejectedValue(Error('unsupported'));
  const readyMp4 = ready();
  if (readyMp4.op !== 'state' || readyMp4.state.phase !== 'ready') throw Error();
  readyMp4.state.result = { ...result, audioReencoded: false };
  queued.push(readyMp4);
  const delivery = await run({ op: 'retry', key: job.prepare.key }, host);
  if (!delivery.success || !delivery.view?.delivery) throw Error('Missing MP4');
  expect(delivery.view.delivery).toMatchObject({
    fps: 10,
    source: { assetId: sourceAssetId, ...snapshot.resources[0] },
  });
  queued.push({ op: 'acknowledged', jobId }, { op: 'released', jobId });
  expect(
    await run(
      { op: 'confirm', key: job.prepare.key, token: delivery.view.delivery.token, accepted: true },
      host
    )
  ).toMatchObject({ view: { phase: 'saved' } });
  expect(checkMp4).toHaveBeenCalledTimes(2);
  expect(io.upload).toHaveBeenCalledOnce();
  expect(storage.publishDesktopResult).toHaveBeenCalledOnce();
  expect(retained).toBeNull();
});

it('recovers the exact sized upload, then a lost start reply without a second encoder check', async () => {
  const base = channel('server');
  const size = {
    op: 'probe-size',
    plan: {
      profileId: 'webcodecs-avc-aac',
      width: 1920,
      height: 1080,
      durationUs: 30000000,
      fps: { numerator: 30, denominator: 1 },
      videoMode: 'render',
      audioMode: 'copy',
      preset: 'size',
      presetVersion: 1,
      targetBytes: 8874171,
    },
    bitrate: 2190973,
  } as const;
  const checkMp4 = vi.fn().mockResolvedValue(Date.now() + 30000);
  const dispatch = vi.fn(
    async (command: RenderCommand, _bitrate?: number) => () => base.request(command)
  );
  const host = {
    ...base,
    offer: serverOffer,
    server: { checkMp4, exchangeBlock: vi.fn(), prepareCommand: dispatch },
  };
  const run = serverJobs.runNativeRender;
  io.prepare.mockImplementation(async (_workspace, receivedKey: string) => ({
    mediaId,
    sourceAssetId,
    source: new Blob(),
    recipe: new Blob(),
    prepare: { ...prepare, key: receivedKey, plan: size.plan },
  }));
  io.upload.mockRejectedValueOnce(Error('offline'));
  queued.push(prepared());
  const request = { ...start, size, fps: 30, binding: crypto.randomUUID() } as const;
  expect(await run(request, host)).toMatchObject({ error: 'offline' });
  expect(checkMp4).not.toHaveBeenCalled();
  const job = await storage.readDesktopJob();
  if (!job) throw Error();
  expect(job.bitrate).toBe(size.bitrate);
  expect(dispatch).toHaveBeenCalledWith(job.prepare, size.bitrate);
  expect(await run(resume, host)).toMatchObject({ view: { phase: 'paused' } });
  const retry = { op: 'retry', key: job.prepare.key } as const;
  queued.push(
    { op: 'state', state: { jobId, sequence: 0, progressPermille: 0, phase: 'preparing' } },
    prepared(),
    Error('offline')
  );
  expect(await run(retry, host)).toMatchObject({ error: 'offline' });
  expect(checkMp4).toHaveBeenCalledExactlyOnceWith(expect.anything(), size);
  expect(io.prepare).toHaveBeenLastCalledWith(
    expect.anything(),
    job.prepare.key,
    expect.anything(),
    false,
    30,
    size
  );
  const response = ready();
  if (response.op !== 'state' || response.state.phase !== 'ready') throw Error();
  response.state.result = {
    ...result,
    width: 1920,
    height: 1080,
    durationUs: 30000000,
    audioReencoded: false,
  };
  queued.push(response);
  const delivery = await run(retry, host);
  if (!delivery.success || !delivery.view?.delivery) throw Error('Missing delivery');
  expect(delivery.view.delivery).toMatchObject({
    fps: 30,
    size: size.plan,
    source: { assetId: sourceAssetId },
  });
  queued.push({ op: 'acknowledged', jobId }, { op: 'released', jobId });
  expect(
    await run(
      { op: 'confirm', key: job.prepare.key, token: delivery.view.delivery.token, accepted: true },
      host
    )
  ).toMatchObject({ view: { phase: 'saved' } });
  expect(checkMp4).toHaveBeenCalledOnce();
  expect(io.upload).toHaveBeenCalledTimes(2);
  expect(storage.publishDesktopResult).toHaveBeenCalledOnce();
  expect(retained).toBeNull();
});

it('checks only the paired HTTPS host before capability discovery and refuses a missing grant', async () => {
  const base = channel('server');
  const httpsOrigin = 'https://render.example:9443';
  const remote = {
    ...base,
    offer: serverOffer,
    server: { httpsOrigin, exchangeBlock: vi.fn(), prepareCommand: vi.fn() },
  };
  io.access.mockResolvedValueOnce(false);
  expect(await serverJobs.runNativeRender({ op: 'check' }, remote)).toMatchObject({
    error: 'denied',
  });
  expect(io.access).toHaveBeenCalledExactlyOnceWith(true, httpsOrigin);
  expect(base.request).not.toHaveBeenCalled();
});

it('expires the staged verification token at the sixty second boundary', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  try {
    const host = channel();
    await acceptedJob(host);
    const confirmation = await download(host);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(io.discard).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(io.discard).toHaveBeenCalledExactlyOnceWith(jobId);
    expect(await runNativeRender(confirmation, host)).toEqual({ success: false, error: 'stale' });
    expect(storage.publishDesktopResult).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
