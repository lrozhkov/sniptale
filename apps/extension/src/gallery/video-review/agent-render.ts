import {
  localRenderProfile,
  type EditingRequest,
  type ExportCapabilities,
} from '@sniptale/runtime-contracts/video/editing';
import {
  isolatedRenderProfile as profile,
  managedMp4Profile as mp4,
  localRenderReplySchema,
  sizeMp4Profile as sized,
  isolatedVerificationSchema,
  matchesSizeVerification,
  type SizeProbe,
  type RenderPreparation,
  type LocalRenderRequest,
  type LocalRenderReply,
} from '@sniptale/runtime-contracts/video/render-jobs';
import { runWithAssetResourceRead } from '../../composition/persistence/assets/resource-sessions';
import { resolveSizePlan } from '../../composition/video-review/size-export';
import { reviewExportFacts } from '../../composition/video-review/export-projection';
import {
  projectBackground,
  prepareBackgroundRecipe,
} from '../../workflows/video-review/background-recipe';
import { planLocalRender } from '../../workflows/video-review/render-planner';
import { inspectDesktopSource } from '../../workflows/video-review/desktop-source';
import { inspectManagedAudio } from '../../workflows/video-review/server-mp4';
import type { AgentMediaContext } from './agent-media';

type State = ReturnType<AgentMediaContext['resource']['session']['getSnapshot']>;
type Request = Extract<EditingRequest, { type: 'export.start' }>;
type Ready = Extract<LocalRenderReply, { state: 'ready' }>;
type Send = (message: LocalRenderRequest) => Promise<LocalRenderReply>;

function isBinding(value: unknown): value is (request: LocalRenderRequest) => unknown {
  return typeof value === 'function';
}

function channel(): Send | null {
  const binding: unknown = Reflect.get(globalThis, '__sniptaleLocalRender');
  if (!isBinding(binding)) return null;
  return async (message) => {
    try {
      const result: unknown = await binding(message);
      return localRenderReplySchema.parse(result);
    } catch {
      throw new Error('render-failed');
    }
  };
}

async function resolvePlan(
  { resource, exporter }: AgentMediaContext,
  { snapshot, document }: State,
  fps: number,
  signal: AbortSignal,
  systemAvc?: () => Promise<boolean>
) {
  const index = exporter.index?.physical ?? exporter.index;
  if (!index || resource.telemetry || !projectBackground(snapshot)) return null;
  const { workspace } = snapshot;
  const facts = reviewExportFacts(
    document,
    workspace.advanced.ui,
    resource.telemetry,
    workspace.source.duration,
    exporter.index
  );
  return planLocalRender({ ...facts, index, signal }, true, fps, undefined, systemAvc);
}

// Only a private ticket can request the synthetic check. No media or project facts cross this call.
function encoderProbe(send: Send, ticket: string, signal: AbortSignal) {
  return async (settings: SizeProbe | { op: 'probe' } = { op: 'probe' }) => {
    signal.throwIfAborted();
    const cancel = () => {
      void send({ op: 'cancel', ticket }).catch(() => undefined);
    };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      const reply = await send({ ...settings, ticket });
      signal.throwIfAborted();
      return reply.state === 'verified';
    } finally {
      signal.removeEventListener('abort', cancel);
    }
  };
}

/** Use the saved projection and already loaded source. Never upload or open a new source. */
export async function localAgentProfile(
  context: AgentMediaContext,
  state: State,
  signal: AbortSignal,
  ticket?: string,
  targetBytes?: number
): Promise<ExportCapabilities['providers'][number]> {
  const send = channel();
  if (!send) return { provider: 'server', status: 'unavailable', reason: 'not-configured' };
  if (targetBytes !== undefined) {
    const plan =
      ticket &&
      (await resolveSizePlan(
        context,
        state,
        targetBytes,
        signal,
        encoderProbe(send, ticket, signal)
      ));
    return plan
      ? {
          provider: 'server',
          status: 'available',
          profiles: [{ container: sized.container, codec: sized.video, audio: sized.audio }],
        }
      : { provider: 'server', status: 'unavailable', reason: 'unsupported' };
  }
  const plan = await resolvePlan(context, state, profile.sourceFps, signal);
  const supported: (typeof profile | typeof mp4)[] = plan ? [profile] : [];
  if (ticket) {
    try {
      const confirmed = await resolvePlan(context, state, mp4.fps, signal, async () => {
        const file = context.resource.file;
        if (!(file instanceof Blob)) return false;
        await inspectDesktopSource(file, signal);
        await inspectManagedAudio(file, signal);
        return encoderProbe(send, ticket, signal)();
      });
      if (confirmed) supported.push(mp4);
    } catch {
      signal.throwIfAborted();
    }
  }
  return supported.length
    ? {
        provider: 'server',
        status: 'available',
        profiles: supported.map(({ container, video: codec, audio }) => ({
          container,
          codec,
          audio,
        })),
      }
    : { provider: 'server', status: 'unavailable', reason: 'unsupported' };
}

async function upload(
  send: Send,
  ticket: string,
  role: 'recipe' | 'source',
  file: Blob,
  signal: AbortSignal
) {
  for (let offset = 0; offset < file.size; offset += profile.maxBlock) {
    signal.throwIfAborted();
    const data = new Uint8Array(await file.slice(offset, offset + profile.maxBlock).arrayBuffer());
    signal.throwIfAborted();
    const ack = await send({ op: 'write', ticket, role, offset, data });
    if (ack.state !== 'receiving' || ack.offset !== offset + data.length)
      throw Error('render-failed');
  }
}

// The publication can outlive an individual reply. Never resubmit the bytes or repeat start.
async function outcome(send: Send, ticket: string, signal: AbortSignal) {
  let reply: LocalRenderReply;
  try {
    reply = await send({ op: signal.aborted ? 'cancel' : 'start', ticket });
  } catch {
    reply = await send({ op: 'status', ticket });
  }
  while (reply.state === 'running') {
    if (!signal.aborted) await new Promise((resolve) => setTimeout(resolve, 150));
    reply = await send({ op: signal.aborted ? 'cancel' : 'status', ticket });
  }
  return reply;
}

export async function renderAgentVideo(
  context: AgentMediaContext,
  state: State,
  request: Request,
  key: string,
  ticket: string | undefined,
  signal: AbortSignal,
  progress: (fraction: number) => void,
  accept: (result: Ready) => void
) {
  const send = channel();
  if (!send || !ticket) throw Error('unsupported');
  let reply: LocalRenderReply;
  let transferred = false;
  let admitted: RenderPreparation['plan'] | undefined;
  try {
    const selected = localRenderProfile(request);
    if (!selected) throw Error('unsupported');
    const plan =
      selected.profile === sized
        ? await resolveSizePlan(
            context,
            state,
            request.render?.targetBytes ?? 0,
            signal,
            encoderProbe(send, ticket, signal)
          )
        : await resolvePlan(
            context,
            state,
            selected.fps,
            signal,
            selected.profile === mp4 ? encoderProbe(send, ticket, signal) : undefined
          );
    if (!plan) throw Error('unsupported');
    admitted = plan;
    await runWithAssetResourceRead(async () => {
      const { prepare, recipe, source } = await prepareBackgroundRecipe(
        state.snapshot,
        key,
        signal,
        true,
        plan
      );
      signal.throwIfAborted();
      const ack = await send({
        op: 'prepare',
        ticket,
        requestId: request.requestId,
        version: request.version,
        prepare,
      });
      if (ack.state !== 'receiving' || ack.offset !== 0) throw Error('unsupported');
      await upload(send, ticket, 'recipe', recipe, signal);
      await upload(send, ticket, 'source', source, signal);
    });
    transferred = true;
    progress(0.25);
    reply = await outcome(send, ticket, signal);
  } catch (error) {
    const recovered = await send({ op: 'cancel', ticket }).catch(() => undefined);
    if (!transferred || recovered?.state !== 'ready') {
      if (transferred && recovered?.state === 'failed')
        await send({ op: 'ack', ticket }).catch(() => undefined);
      throw new Error(
        error instanceof Error && error.message === 'unsupported' ? 'unsupported' : 'render-failed',
        { cause: error }
      );
    }
    reply = recovered;
  }
  if (reply.state === 'ready') {
    if (
      !(admitted?.profileId === sized.id
        ? matchesSizeVerification(admitted, reply.verification)
        : isolatedVerificationSchema.safeParse(reply.verification).success)
    )
      throw Error('render-failed');
    accept(reply);
  }
  // Only release the writer's copy after the session owns the path.
  await send({ op: 'ack', ticket }).catch(() => send({ op: 'ack', ticket }).catch(() => undefined));
  if (reply.state !== 'ready')
    throw new Error(reply.state === 'failed' ? reply.code : 'render-failed');
}
