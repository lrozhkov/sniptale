import { parseEffectRuntimeGpuScenePlan } from '../../features/video/composition/effect-runtime/runtime/gpu-plan-boundary';
import { closeEffectRuntimeGpuSceneResources } from '../../features/video/composition/effect-runtime/runtime/resource-limits';
import { matchesEffectRuntimeRetryInputs } from '../../contracts/effect-runtime/retry-inputs';
import { closeEffectRuntimeBitmaps } from '../../contracts/effect-runtime/bitmap-lifetime';
import {
  createEffectRuntimeFailure,
  sameEffectRuntimeIdentity,
} from '../../contracts/effect-runtime/identity';
import {
  parseEffectRuntimeFrameResult,
  parseEffectRuntimeModelPreparationResult,
  parseEffectRuntimeModelVerificationResult,
} from '../../contracts/effect-runtime/result-boundary';
import {
  EFFECT_RUNTIME_SANDBOX_CANCEL_MODEL,
  EFFECT_RUNTIME_SANDBOX_MODEL_AWAITING_ADMISSION,
  EFFECT_RUNTIME_SANDBOX_RENDER_MESSAGE,
  EFFECT_RUNTIME_SANDBOX_RUN_MODEL,
  isEffectRuntimeModelRequestKind,
  type EffectRuntimeFrameResult,
  type EffectRuntimeCommandResult,
  type EffectRuntimeRenderMessage,
} from '../../contracts/effect-runtime/types';

export interface EffectRuntimeSandboxConnection {
  controlPort: MessagePort | null;
}

export class PendingEffectRuntimeRequest {
  private readonly channel = new MessageChannel();
  private resolve!: (result: EffectRuntimeCommandResult) => void;
  private settled = false;
  private modelGranted = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly args: {
      active: Set<PendingEffectRuntimeRequest>;
      clearSession(): void;
      current: EffectRuntimeSandboxConnection;
      request: EffectRuntimeRenderMessage;
      timeoutMs: number;
      signal?: AbortSignal;
      canAuthorizeModel?(): boolean;
    }
  ) {}

  get request(): EffectRuntimeRenderMessage {
    return this.args.request;
  }

  start(): Promise<EffectRuntimeCommandResult> {
    const promise = new Promise<EffectRuntimeCommandResult>((resolve) => {
      this.resolve = resolve;
    });
    this.args.active.add(this);
    this.timer = setTimeout(() => {
      this.cancelModel();
      this.finish(createEffectRuntimeFailure(this.request, 'timeout'));
      this.clearRequiredConnection();
    }, this.args.timeoutMs);
    this.channel.port1.onmessageerror = () => {
      this.finish(createEffectRuntimeFailure(this.request, 'malformed'));
      this.clearRequiredConnection();
    };
    this.channel.port1.onmessage = (event) => this.handleMessage(event);
    this.channel.port1.start();
    this.args.signal?.addEventListener('abort', this.cancelModel, { once: true });
    this.postRequest();
    return promise;
  }

  private clearRequiredConnection(): void {
    if (!isEffectRuntimeModelRequestKind(this.request.kind)) this.args.clearSession();
  }

  private readonly cancelModel = (): void => {
    if (this.settled || !isEffectRuntimeModelRequestKind(this.request.kind)) return;
    try {
      this.channel.port1.postMessage(EFFECT_RUNTIME_SANDBOX_CANCEL_MODEL);
    } catch {
      // The reply deadline still releases the request.
    }
  };

  /** Settle a retired session now; drain late transferred resources until reply or deadline. */
  retire(): void {
    if (this.settled) return;
    this.settled = true;
    this.resolve(createEffectRuntimeFailure(this.request, 'crashed'));
  }

  finish(result: EffectRuntimeCommandResult): void {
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
    this.args.signal?.removeEventListener('abort', this.cancelModel);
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
    if (
      this.request.kind === 'prepareModel' &&
      event.data === EFFECT_RUNTIME_SANDBOX_MODEL_AWAITING_ADMISSION
    ) {
      this.authorizeModel();
      return;
    }
    const result =
      this.request.kind === 'prepareModel'
        ? parseEffectRuntimeModelPreparationResult(event.data, { allowRendererReset: true })
        : this.request.kind === 'verifyModelInputs'
          ? parseEffectRuntimeModelVerificationResult(event.data, { allowRendererReset: true })
          : (parseEffectRuntimeFrameResult(event.data, { allowRendererReset: true }) ??
            parseEffectRuntimeGpuScenePlan(event.data, this.request));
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
    if (result.kind === 'model-ready' && (!this.modelGranted || this.args.signal?.aborted)) {
      this.finish(
        createEffectRuntimeFailure(this.request, this.modelGranted ? 'stale' : 'outputRejected')
      );
      return;
    }
    if (result.kind === 'model-inputs-verified' && this.args.signal?.aborted) {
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

  private authorizeModel(): void {
    if (this.settled) return;
    try {
      if (this.args.signal?.aborted || this.args.canAuthorizeModel?.() === false) {
        this.cancelModel();
        return;
      }
    } catch {
      this.cancelModel();
      return;
    }
    if (this.modelGranted) {
      this.finish(createEffectRuntimeFailure(this.request, 'malformed'));
      return;
    }
    this.modelGranted = true;
    try {
      this.channel.port1.postMessage(EFFECT_RUNTIME_SANDBOX_RUN_MODEL);
    } catch {
      this.finish(createEffectRuntimeFailure(this.request, 'crashed'));
    }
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
      this.clearRequiredConnection();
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
