import { parseEffectRuntimeGpuScenePlan } from '../../features/video/composition/effect-runtime/runtime/gpu-plan-boundary';
import { closeEffectRuntimeGpuSceneResources } from '../../features/video/composition/effect-runtime/runtime/resource-limits';
import { matchesEffectRuntimeRetryInputs } from '../../contracts/effect-runtime/retry-inputs';
import { closeEffectRuntimeBitmaps } from '../../contracts/effect-runtime/bitmap-lifetime';
import {
  createEffectRuntimeFailure,
  sameEffectRuntimeIdentity,
} from '../../contracts/effect-runtime/identity';
import { parseEffectRuntimeFrameResult } from '../../contracts/effect-runtime/result-boundary';
import {
  EFFECT_RUNTIME_SANDBOX_RENDER_MESSAGE,
  type EffectRuntimeFrameResult,
  type EffectRuntimeSceneResult,
  type EffectRuntimeRenderMessage,
} from '../../contracts/effect-runtime/types';

export interface EffectRuntimeSandboxConnection {
  controlPort: MessagePort | null;
}

export class PendingEffectRuntimeRequest {
  private readonly channel = new MessageChannel();
  private resolve!: (result: EffectRuntimeSceneResult) => void;
  private settled = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly args: {
      active: Set<PendingEffectRuntimeRequest>;
      clearSession(): void;
      current: EffectRuntimeSandboxConnection;
      request: EffectRuntimeRenderMessage;
      timeoutMs: number;
    }
  ) {}

  get request(): EffectRuntimeRenderMessage {
    return this.args.request;
  }

  start(): Promise<EffectRuntimeSceneResult> {
    const promise = new Promise<EffectRuntimeSceneResult>((resolve) => {
      this.resolve = resolve;
    });
    this.args.active.add(this);
    this.timer = setTimeout(() => {
      this.finish(createEffectRuntimeFailure(this.request, 'timeout'));
      this.args.clearSession();
    }, this.args.timeoutMs);
    this.channel.port1.onmessageerror = () => {
      this.finish(createEffectRuntimeFailure(this.request, 'malformed'));
      this.args.clearSession();
    };
    this.channel.port1.onmessage = (event) => this.handleMessage(event);
    this.channel.port1.start();
    this.postRequest();
    return promise;
  }

  /** Settle a retired session now; drain late transferred resources until reply or deadline. */
  retire(): void {
    if (this.settled) return;
    this.settled = true;
    this.resolve(createEffectRuntimeFailure(this.request, 'crashed'));
  }

  finish(result: EffectRuntimeSceneResult): void {
    if (this.settled) {
      closeEffectRuntimeGpuSceneResources(result);
      this.closeReply();
      return;
    }
    this.settled = true;
    this.closeReply();
    this.resolve(result);
  }

  private closeReply(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.args.active.delete(this);
    this.channel.port1.onmessage = null;
    this.channel.port1.onmessageerror = null;
    this.channel.port1.close();
  }

  private handleMessage(event: MessageEvent<unknown>): void {
    if (event.ports.length !== 0) {
      for (const port of event.ports) port.close();
      closeEffectRuntimeGpuSceneResources(event.data);
      this.finish(createEffectRuntimeFailure(this.request, 'malformed'));
      return;
    }
    const result =
      parseEffectRuntimeFrameResult(event.data, { allowRendererReset: true }) ??
      parseEffectRuntimeGpuScenePlan(event.data, this.request);
    if (!result) {
      closeEffectRuntimeGpuSceneResources(event.data);
      this.finish(createEffectRuntimeFailure(this.request, 'malformed'));
      return;
    }
    if (!sameEffectRuntimeIdentity(this.request, result)) {
      closeEffectRuntimeGpuSceneResources(result);
      this.finish(createEffectRuntimeFailure(this.request, 'stale'));
      return;
    }
    if (
      !matchesEffectRuntimeRetryInputs(this.request.inputFrames, result) ||
      (result.kind === 'frame' && !hasExpectedDimensions(this.request, result))
    ) {
      closeEffectRuntimeGpuSceneResources(result);
      this.finish(createEffectRuntimeFailure(this.request, 'outputRejected'));
      return;
    }
    this.finish(result);
  }

  private postRequest(): void {
    try {
      this.args.current.controlPort!.postMessage(
        { request: this.request, type: EFFECT_RUNTIME_SANDBOX_RENDER_MESSAGE },
        [this.channel.port2, ...collectParentTransferables(this.request)]
      );
    } catch {
      closeEffectRuntimeBitmaps(this.request.inputFrames);
      this.finish(createEffectRuntimeFailure(this.request, 'crashed'));
      this.args.clearSession();
    }
  }
}

function hasExpectedDimensions(
  request: EffectRuntimeRenderMessage,
  result: Extract<EffectRuntimeFrameResult, { kind: 'frame' }>
): boolean {
  return result.width === request.renderWidth && result.height === request.renderHeight;
}

function collectParentTransferables(request: EffectRuntimeRenderMessage): Transferable[] {
  return [
    ...(request.assetSelectionRef.assets ?? []).map(({ bytes }) => bytes),
    ...Object.values(request.inputFrames).map(({ bitmap }) => bitmap),
  ];
}
