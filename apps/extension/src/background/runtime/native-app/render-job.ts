import {
  serverMp4Offer,
  serverSizeOffer,
  supportsServerOffer,
} from '@sniptale/runtime-contracts/video/render-server';
import { prepareServerExport } from '../../../workflows/video-review/background-recipe';
import { browserPermissions } from '@sniptale/platform/browser/permissions';
import {
  matchesRenderReceipt,
  managedMp4Profile,
  sizeMp4Profile,
  sizeMp4PlanSchema,
  sizeProbeSchema,
  type SizeProbe,
  offeredRenderProfile,
  type RenderCommand,
  type RenderOffer,
  type RenderReply,
} from '@sniptale/runtime-contracts/video/render-jobs';
import { requirePolicyStateTtlMs } from '../../routing-contracts/capabilities/policy/ttl';
import { acquireNativeIngestionPermit } from '../../capture/native-app/lifecycle-gate';
import {
  type DesktopJob,
  beginDesktopConsent,
  hasDesktopConsent,
  invalidateDesktopConsent,
  checkDesktopSource,
  claimDesktopJob,
  dispatchPublishedCommand,
  publishDesktopResult,
  readDesktopJob,
  revokeDesktopJob,
  updateDesktopJob,
} from '../../../composition/persistence/recordings/render-publication';
import { readVideoWorkspace } from '../../../composition/persistence/review-workspaces/store';
import {
  discardPreparedAsset,
  type PreparedAssetObject,
} from '../../../composition/persistence/assets';
import { runWithAssetResourceRead } from '../../../composition/persistence/assets/resource-sessions';
import type {
  DesktopTarget,
  NativeRenderAction,
  ServerRenderAction,
  NativeRenderResponse,
  NativeRenderView,
} from '../../../contracts/native-app/render';
import { saveRecordingsBatchSafely } from '../../../workflows/media-hub/store';
import {
  desktopProfileAvailable,
  prepareDesktopExport,
} from '../../../workflows/video-review/desktop-export';
import type { NativeRenderChannel } from './render-session';
import {
  DESKTOP_MAX_BYTES,
  allowedRenderTransfer,
  downloadRenderResult,
  uploadRenderInputs,
} from './render-transfer';

type ErrorCode = Extract<NativeRenderResponse, { success: false }>['error'];
type Reply = RenderReply['reply'];
type Operation = {
  controller: AbortController;
  channel: NativeRenderChannel | null;
  op: NativeRenderAction['op'];
  bound: PromiseWithResolvers<string | undefined>;
  done: PromiseWithResolvers<NativeRenderResponse>;
  committed: boolean;
};
type Connection = {
  channel: NativeRenderChannel;
  offer: RenderOffer;
  signal: AbortSignal;
  operation: Operation;
};
type Verification = {
  token: string;
  job: DesktopJob;
  channel: NativeRenderChannel;
  asset: PreparedAssetObject;
  deadline: number;
  timer: ReturnType<typeof setTimeout>;
  release: () => void;
};

class RenderRefusal extends Error {
  constructor(readonly code: ErrorCode) {
    super(code);
  }
}

function requireJob(ok: unknown, code: ErrorCode = 'stale'): asserts ok {
  if (!ok) throw new RenderRefusal(code);
}

function checkLive({ channel, signal }: Connection) {
  signal.throwIfAborted();
  channel.assertLive();
}

function response(
  job: DesktopJob,
  phase: NativeRenderView['phase'],
  canCancel = false
): NativeRenderResponse {
  return {
    success: true,
    view: {
      phase,
      key: job.prepare.key,
      progress: job.progress,
      ...(canCancel ? { canCancel: true as const } : {}),
      ...(phase === 'saved' ? { outputId: job.outputId } : {}),
    },
  };
}

const verificationPolicy = { policyStateId: 'native-render-capabilities' } as const;

// One installed profile can accept one project. No bearer or media bytes survive a port change.
/** The same job protocol runs independently under each transport's grant and revocation boundary. */
function createJobController(server: boolean) {
  let active: Operation | undefined;
  let staged: Verification | undefined;
  let withdrawal: Promise<void> = Promise.resolve();

  function takeVerification() {
    const item = staged;
    staged = undefined;
    if (item) clearTimeout(item.timer);
    return item;
  }

  async function discardVerification() {
    const item = takeVerification();
    if (!item) return;
    try {
      await discardPreparedAsset(item.asset.ref.assetId);
    } finally {
      item.release();
    }
  }

  function interruptNativeRender() {
    active?.controller.abort();
    void discardVerification().catch(() => undefined);
  }

  async function withdraw(job?: DesktopJob) {
    // Either store can fail. A surviving claim cannot resume without its matching generation.
    await invalidateDesktopConsent(server).catch(() => undefined);
    await revokeDesktopJob(job, server);
  }

  /** A prompt regrant cannot race ahead of withdrawal of a durable consent. */
  function revokeNativeRender() {
    interruptNativeRender();
    const release = acquireNativeIngestionPermit();
    withdrawal = withdrawal
      .catch(() => undefined)
      .then(async () => {
        requireJob(release, 'denied');
        try {
          await withdraw();
        } finally {
          release();
        }
      });
    return withdrawal;
  }

  async function capabilities(channel: NativeRenderChannel, signal: AbortSignal) {
    requireJob(!!channel.server === server, 'denied');
    const supports = server ? supportsServerOffer : desktopProfileAvailable;
    requireJob(supports(channel.offer), 'unsupported');
    requireJob(
      server
        ? await allowedRenderTransfer(true, channel.server?.httpsOrigin)
        : await browserPermissions.contains({ permissions: ['nativeMessaging'] }),
      'denied'
    );
    signal.throwIfAborted();
    channel.assertLive();
    const reply = await channel.request({ op: 'capabilities' });
    requireJob(reply.op === 'capabilities' && reply.offer && supports(reply.offer), 'unsupported');
    signal.throwIfAborted();
    return {
      ...reply.offer,
      maxBytes: Math.min(channel.offer.maxBytes, reply.offer.maxBytes, DESKTOP_MAX_BYTES),
      maxChunkBytes: Math.min(channel.offer.maxChunkBytes, reply.offer.maxChunkBytes),
    };
  }

  async function command(connection: Connection, value: RenderCommand, bitrate?: number) {
    requireJob(
      await allowedRenderTransfer(server, connection.channel.server?.httpsOrigin),
      'denied'
    );
    checkLive(connection);
    const { channel } = connection;
    const dispatch =
      bitrate === undefined ? undefined : await channel.server?.prepareCommand(value, bitrate);
    requireJob(bitrate === undefined || dispatch, 'unsupported');
    checkLive(connection);
    const answer = await (dispatch ? dispatch() : channel.request(value));
    checkLive(connection);
    return answer;
  }

  function hostError(reply: Extract<Reply, { op: 'error' }>): ErrorCode {
    switch (reply.code) {
      case 'incompatible':
        return 'unsupported';
      case 'unsupported':
      case 'stale':
      case 'integrity':
      case 'expired':
      case 'busy':
      case 'cancelled':
      case 'denied':
        return reply.code;
      case 'conflict':
      case 'failed':
      case 'invalid':
      case 'missing':
      case 'quota':
        return 'failed';
    }
  }

  async function finishPublication(connection: Connection, job: DesktopJob) {
    connection.operation.committed = true;
    const { signal, channel } = connection;
    const { receipt, jobId } = job;
    requireJob(receipt && jobId);
    const send = async (target: DesktopJob, value: RenderCommand) => {
      requireJob(await allowedRenderTransfer(server, channel.server?.httpsOrigin), 'denied');
      const dispatch = await channel.server?.prepareCommand(value);
      return dispatchPublishedCommand(target, signal, () => {
        checkLive(connection);
        return dispatch ? dispatch() : channel.request(value);
      });
    };
    if (job.stage === 'published') {
      const ack = await send(job, {
        op: 'ack',
        jobId,
        durable: true,
        sha256: receipt.sha256,
        bytes: receipt.bytes,
      });
      requireJob(ack.op === 'acknowledged', 'offline');
      job = await updateDesktopJob(job, { stage: 'acknowledged' }, signal);
    }
    requireJob(job.stage === 'acknowledged');
    const release = await send(job, { op: 'release', jobId });
    requireJob(release.op === 'released', 'offline');
    await withdraw(job);
    return response(job, 'saved');
  }

  async function confirm(
    connection: Connection,
    job: DesktopJob,
    action: Extract<NativeRenderAction, { op: 'confirm' }>
  ) {
    requireJob(
      staged &&
        staged.job.prepare.key === job.prepare.key &&
        staged.channel === connection.channel &&
        staged.token === action.token &&
        Date.now() < staged.deadline
    );
    if (!action.accepted) {
      await discardVerification();
      throw new RenderRefusal('integrity');
    }
    checkLive(connection);
    const item = takeVerification();
    requireJob(item);
    try {
      const published = await publishDesktopResult(
        item.job,
        item.asset,
        connection.signal,
        saveRecordingsBatchSafely
      );
      return await finishPublication(connection, published);
    } finally {
      item.release();
    }
  }

  async function stage(connection: Connection, job: DesktopJob): Promise<NativeRenderResponse> {
    const { receipt, jobId } = job;
    requireJob(receipt && jobId && job.expiresAt && job.expiresAt > Date.now(), 'expired');
    const release = acquireNativeIngestionPermit();
    requireJob(release, 'denied');
    try {
      const ttlMs = requirePolicyStateTtlMs(verificationPolicy.policyStateId);
      const token = crypto.randomUUID();
      const asset = await downloadRenderResult(connection, jobId, receipt);
      const deadline = Date.now() + ttlMs;
      const timer = setTimeout(() => {
        if (staged?.token === token) void discardVerification().catch(() => undefined);
      }, ttlMs);
      staged = { job, asset, channel: connection.channel, token, deadline, timer, release };
    } catch (error) {
      release();
      throw error;
    }
    const item = staged;
    try {
      checkLive(connection);
      return {
        success: true,
        view: {
          key: job.prepare.key,
          phase: 'verifying',
          progress: job.progress,
          delivery: {
            token: item.token,
            assetId: item.asset.ref.assetId,
            receipt,
            ...(server ? { fps: job.prepare.plan.fps.numerator } : {}),
            ...(job.bitrate !== undefined
              ? { size: sizeMp4PlanSchema.parse(job.prepare.plan) }
              : {}),
            ...(server && receipt.container === 'mp4'
              ? {
                  source: { assetId: job.sourceAssetId, ...job.prepare.snapshot.resources[0]! },
                }
              : {}),
          },
        },
      };
    } catch (error) {
      await discardVerification();
      throw error;
    }
  }

  async function releaseCancellation(connection: Connection, job: DesktopJob) {
    requireJob(job.jobId);
    const answer = await command(connection, { op: 'release', jobId: job.jobId });
    requireJob(answer.op === 'released', 'offline');
    await withdraw(job);
    return response(job, 'cancelled');
  }

  async function acceptState(connection: Connection, job: DesktopJob, reply: Reply) {
    const { signal, offer } = connection;
    if (reply.op === 'error') {
      if (reply.code === 'expired') {
        return response(await updateDesktopJob(job, { stage: 'expired' }, signal), 'expired');
      }
      throw new RenderRefusal(hostError(reply));
    }
    requireJob(reply.op === 'state');
    const state = reply.state;
    const { sequence, progressPermille: progress } = state;
    requireJob(
      state.jobId === job.jobId &&
        sequence >= job.sequence &&
        (sequence > job.sequence || progress === job.progress) &&
        (state.phase === 'failed' || state.phase === 'cancelled' || progress >= job.progress)
    );
    switch (state.phase) {
      case 'ready': {
        requireJob(
          matchesRenderReceipt(offer, job.prepare, state.result) &&
            (!job.receipt ||
              (job.receipt.sha256 === state.result.sha256 &&
                job.receipt.bytes === state.result.bytes)),
          'integrity'
        );
        const expiresAt = state.expiresAtEpochMs;
        const ready = await updateDesktopJob(
          job,
          { stage: 'ready', sequence, progress, receipt: state.result, expiresAt },
          signal
        );
        if (expiresAt <= Date.now())
          return response(await updateDesktopJob(ready, { stage: 'expired' }, signal), 'expired');
        return stage(connection, ready);
      }
      case 'cancelled':
        return releaseCancellation(
          connection,
          await updateDesktopJob(job, { stage: 'cancelled', sequence, progress }, signal)
        );
      case 'failed': {
        const phase = state.code === 'expired' ? 'expired' : 'failed';
        return response(
          await updateDesktopJob(job, { stage: phase, sequence, progress }, signal),
          phase
        );
      }
      case 'preparing':
      case 'queued':
      case 'running':
      case 'verifying':
        requireJob(job.stage === 'running' || job.stage === 'preparing');
        if (job.sequence !== sequence || job.stage !== 'running')
          job = await updateDesktopJob(job, { stage: 'running', sequence, progress }, signal);
        if (state.phase === 'preparing') return response(job, 'preparing');
        return response(job, state.phase === 'verifying' ? 'verifying' : 'running');
    }
  }

  async function inputs(
    target: DesktopTarget,
    key: string,
    sha256: string,
    signal: AbortSignal,
    fps: number,
    profile: 'mp4' | 'webm' | SizeProbe
  ) {
    const snapshot = await readVideoWorkspace(target.aggregateId);
    requireJob(
      snapshot &&
        snapshot.workspace.aggregateId === target.aggregateId &&
        snapshot.workspace.generation === target.generation &&
        snapshot.workspace.revision === target.revision
    );
    const input = server
      ? await prepareServerExport(snapshot, key, signal, false, fps, profile)
      : await prepareDesktopExport(snapshot, key, signal, false);
    requireJob(input.prepare.snapshot.resources[0]?.sha256 === sha256);
    return input;
  }

  type Start = Extract<NativeRenderAction | ServerRenderAction, { op: 'start' }>;

  function sizeSelection(
    job: DesktopJob | null,
    action: NativeRenderAction | ServerRenderAction | DesktopJob
  ) {
    if (!server) return;
    if (!job) return 'size' in action ? action.size : undefined;
    if (job.prepare.plan.profileId !== sizeMp4Profile.id) return;
    return sizeProbeSchema.parse({
      op: 'probe-size',
      plan: job.prepare.plan,
      bitrate: job.bitrate,
    });
  }

  async function prepareAndStart(
    connection: Connection,
    request: Start | DesktopJob
  ): Promise<NativeRenderResponse> {
    const { channel, offer, signal } = connection;
    const previous = 'prepare' in request ? request : null;
    const mp4 =
      server &&
      ('prepare' in request
        ? request.prepare.plan.profileId === managedMp4Profile.id
        : 'mp4' in request && !!request.mp4);
    const size = sizeSelection(previous, request);
    if (mp4 || size) {
      // A lost start reply can leave an accepted job. Never upload its inputs a second time.
      if (previous?.jobId) {
        const reply = await command(connection, { op: 'status', jobId: previous.jobId });
        if (reply.op !== 'state' || reply.state.phase !== 'preparing')
          return acceptState(connection, previous, reply);
        requireJob(reply.state.jobId === previous.jobId);
      }
      // A fresh size submission already holds a document-bound approval. Only Retry may renew it.
      if (!size || previous) {
        requireJob(channel.server?.checkMp4, 'unsupported');
        const until = size
          ? await channel.server.checkMp4(signal, size)
          : await channel.server.checkMp4(signal);
        requireJob(until > Date.now(), 'unsupported');
      }
      checkLive(connection);
    }
    const target =
      'target' in request
        ? request.target
        : {
            aggregateId: request.aggregateId,
            generation: request.prepare.snapshot.generation,
            revision: request.prepare.snapshot.revision,
          };
    const expected =
      'sha256' in request ? request.sha256 : request.prepare.snapshot.resources[0]?.sha256;
    requireJob(expected);
    const input = await inputs(
      target,
      previous?.prepare.key ?? crypto.randomUUID(),
      expected,
      signal,
      previous?.prepare.plan.fps.numerator ?? ('fps' in request ? request.fps : 30),
      size ?? (mp4 ? 'mp4' : 'webm')
    );
    const { mediaId, sourceAssetId, prepare, source, recipe } = input;
    requireJob(offeredRenderProfile(offer, prepare), 'unsupported');
    if (size) {
      const current = sizeMp4PlanSchema.parse(prepare.plan);
      requireJob(
        current.durationUs === size.plan.durationUs && current.targetBytes === size.plan.targetBytes
      );
    }
    if (previous) {
      requireJob(
        previous.owner === channel.owner &&
          previous.mediaId === mediaId &&
          previous.sourceAssetId === sourceAssetId &&
          previous.prepare.plan.profileId === prepare.plan.profileId &&
          previous.prepare.plan.fps.numerator === prepare.plan.fps.numerator &&
          previous.prepare.snapshot.recipe.sha256 === prepare.snapshot.recipe.sha256
      );
    }
    let job =
      previous ??
      (await claimDesktopJob(
        {
          owner: channel.owner,
          consentGeneration: await beginDesktopConsent(signal, server),
          aggregateId: target.aggregateId,
          mediaId,
          sourceAssetId,
          prepare,
          ...(size ? { bitrate: size.bitrate } : {}),
          outputId: crypto.randomUUID(),
        },
        signal
      ));
    connection.operation.bound.resolve(job.prepare.key);
    await checkDesktopSource(job, signal);
    const reply = await command(connection, job.prepare, job.bitrate);
    if (reply.op === 'error') {
      // A definite initial refusal created no host job. A lost reply must instead retain its key.
      if (!previous && !reply.retryable) await withdraw(job);
      throw new RenderRefusal(hostError(reply));
    }
    requireJob(reply.op === 'prepared' && (!job.jobId || job.jobId === reply.jobId));
    const { jobId } = reply;
    if (!job.jobId) job = await updateDesktopJob(job, { jobId }, signal);
    await checkDesktopSource(job, signal);
    if (job.stage === 'expired') {
      requireJob(!reply.missing.length, 'expired');
      return acceptState(connection, job, await command(connection, { op: 'status', jobId }));
    }
    await uploadRenderInputs(
      connection,
      reply,
      new Map([
        [prepare.snapshot.recipe.sha256, recipe],
        [expected, source],
      ])
    );
    await checkDesktopSource(job, signal);
    return acceptState(connection, job, await command(connection, { op: 'start', jobId }));
  }

  async function resume(
    connection: Connection,
    job: DesktopJob,
    action: NativeRenderAction
  ): Promise<NativeRenderResponse> {
    if (action.op === 'confirm') return confirm(connection, job, action);
    if (job.stage === 'published' || job.stage === 'acknowledged')
      return finishPublication(connection, job);
    if (job.stage === 'cancelled') return releaseCancellation(connection, job);
    if (action.op === 'cancel') {
      requireJob(job.jobId);
      await discardVerification();
      return acceptState(
        connection,
        job,
        await command(connection, { op: 'cancel', jobId: job.jobId })
      );
    }
    if (staged) return response(job, 'verifying');
    if (job.stage === 'expired' || job.stage === 'preparing') {
      if (action.op === 'retry') return prepareAndStart(connection, job);
      // Retrying prepare can display a new consent prompt. Never do so on page load.
      return job.stage === 'expired'
        ? response(job, 'expired')
        : response(job, 'paused', !!job.jobId);
    }
    if (job.stage === 'failed') return response(job, 'failed');
    requireJob(job.jobId);
    return acceptState(
      connection,
      job,
      await command(connection, { op: 'status', jobId: job.jobId })
    );
  }

  async function execute(
    action: NativeRenderAction | ServerRenderAction,
    operation: Operation,
    signal: AbortSignal
  ): Promise<NativeRenderResponse> {
    const { channel } = operation;
    const previous = withdrawal;
    try {
      await previous;
    } catch {
      // All callers already hold an ingestion permit. A failed deletion blocks reuse until it succeeds.
      if (previous === withdrawal) withdrawal = withdraw();
      await withdrawal;
    }
    signal.throwIfAborted();
    requireJob(!channel || !!channel.server === server, 'denied');
    if (action.op === 'check') {
      if (!channel) return { success: true };
      return { success: true, offer: await capabilities(channel, signal) };
    }
    const job = await readDesktopJob(server);
    signal.throwIfAborted();
    if (!job && (action.op === 'resume' || action.op === 'inspect')) return { success: true };
    if ('key' in action) requireJob(job?.prepare.key === action.key);
    if (job && action.op === 'forget') {
      await discardVerification();
      await withdraw(job);
      return { success: true };
    }
    if (action.op === 'inspect') {
      requireJob(job);
      const cancellable =
        !!job.jobId &&
        job.owner === channel?.owner &&
        (await hasDesktopConsent(job)) &&
        (job.stage === 'preparing' || job.stage === 'running' || job.stage === 'ready');
      if (!active || !cancellable) return response(job, 'paused', cancellable);
      return response(
        job,
        job.stage === 'ready' ? 'verifying' : job.stage === 'running' ? 'running' : 'preparing'
      );
    }
    if (job && !(await hasDesktopConsent(job))) {
      await revokeDesktopJob(job, server);
      if (action.op === 'resume') return { success: true };
      throw new RenderRefusal('denied');
    }
    if (job && !(await allowedRenderTransfer(server, channel?.server?.httpsOrigin))) {
      await withdraw(job);
      throw new RenderRefusal('denied');
    }
    if (job && action.op === 'start') throw new RenderRefusal('busy');
    if (job && action.op === 'resume' && (!channel || channel.owner !== job.owner))
      return response(job, 'paused');
    requireJob(channel, 'offline');
    requireJob(!job || job.owner === channel.owner, 'denied');
    requireJob(await allowedRenderTransfer(server, channel.server?.httpsOrigin), 'denied');
    if (job) operation.bound.resolve(job.prepare.key);
    const base = await capabilities(channel, signal);
    // Recovery validates the stored profile even after the host loses its encoder.
    const mp4 =
      server &&
      (job ? job.prepare.plan.profileId === managedMp4Profile.id : 'mp4' in action && action.mp4);
    const offer = sizeSelection(job, action) ? serverSizeOffer : mp4 ? serverMp4Offer : base;
    const connection = { channel, offer, signal, operation };
    if (action.op === 'start')
      return runWithAssetResourceRead(() => prepareAndStart(connection, action));
    requireJob(job);
    requireJob(offeredRenderProfile(offer, job.prepare), 'unsupported');
    if (job.receipt) requireJob(matchesRenderReceipt(offer, job.prepare, job.receipt), 'integrity');
    return runWithAssetResourceRead(() => resume(connection, job, action));
  }

  function failure(error: unknown): NativeRenderResponse {
    if (error instanceof RenderRefusal) return { success: false, error: error.code };
    if (error instanceof Error) {
      const code = error.message;
      if (
        code === 'denied' ||
        code === 'unsupported' ||
        code === 'stale' ||
        code === 'offline' ||
        code === 'integrity'
      )
        return { success: false, error: code };
    }
    return { success: false, error: 'failed' };
  }

  /** Gallery commands share a single native mutation permit and must not race recovery from another tab. */
  async function runNativeRender(
    action: NativeRenderAction | ServerRenderAction,
    channel: NativeRenderChannel | null
  ): Promise<NativeRenderResponse> {
    const readOnly = action.op === 'check' || action.op === 'inspect';
    const previous = readOnly ? undefined : active;
    if (previous) {
      if (
        action.op !== 'cancel' ||
        previous.op === 'cancel' ||
        previous.op === 'forget' ||
        !channel ||
        previous.channel !== channel
      )
        return { success: false, error: 'busy' };
      if ((await previous.bound.promise) !== action.key) return { success: false, error: 'stale' };
      if (previous.committed) return previous.done.promise;
      if (active && active !== previous) return { success: false, error: 'busy' };
    }
    const release = acquireNativeIngestionPermit();
    if (!release) return { success: false, error: 'denied' };
    const controller = new AbortController();
    const operation: Operation = {
      controller,
      channel,
      op: action.op,
      committed: false,
      bound: Promise.withResolvers<string | undefined>(),
      done: Promise.withResolvers<NativeRenderResponse>(),
    };
    if (!readOnly) active = operation;
    const signal = channel
      ? AbortSignal.any([controller.signal, channel.signal])
      : controller.signal;
    try {
      if (previous) {
        // Cancel only the matching transfer. A commit that won the race must still be acknowledged.
        previous.controller.abort();
        await previous.done.promise;
      }
      const result = await execute(action, operation, signal);
      operation.done.resolve(result);
      return result;
    } catch (error) {
      const result = failure(error);
      operation.done.resolve(result);
      return result;
    } finally {
      operation.bound.resolve(undefined);
      if (active === operation) active = undefined;
      release();
    }
  }
  return { runNativeRender, revokeNativeRender, interruptNativeRender };
}

export const { runNativeRender, revokeNativeRender, interruptNativeRender } =
  createJobController(false);
export const serverJobs = createJobController(true);
