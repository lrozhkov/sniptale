import { closeEffectRuntimeGpuSceneResources } from '../../features/video/composition/effect-runtime/runtime/resource-limits';
import { closeEffectRuntimeBitmaps } from '../../contracts/effect-runtime/bitmap-lifetime';
import { createEffectRuntimeFailure } from '../../contracts/effect-runtime/identity';
import {
  EFFECT_RUNTIME_PROTOCOL_VERSION,
  type EffectRuntimeCommandResult,
  type EffectRuntimeFrameFailure,
  type EffectRuntimeFrameInputs,
  type EffectRuntimeFrameResult,
  type EffectRuntimeSceneResult,
  isEffectRuntimeModelRequestKind,
  type EffectRuntimeModelPreparationResult,
  type EffectRuntimeModelVerificationResult,
  type EffectRuntimeRenderCommand,
  type EffectRuntimeRenderMessage,
} from '../../contracts/effect-runtime/types';
import {
  PendingEffectRuntimeRequest,
  type EffectRuntimeSandboxConnection,
} from './effect-runtime-sandbox-request';

export interface EffectRuntimeSandboxSession extends EffectRuntimeSandboxConnection {
  cancelLoad(): void;
  controlPort: MessagePort | null;
  iframe: HTMLIFrameElement;
  load: Promise<void>;
}

export interface EffectRuntimeSandboxRenderAuthority {
  active: Set<PendingEffectRuntimeRequest>;
  acknowledgedAssetSelections: Set<string>;
  acknowledgedDocuments: Set<string>;
  clearAcknowledgements(): void;
  clearSession(expected?: EffectRuntimeSandboxSession | null): void;
  ensureSession(): EffectRuntimeSandboxSession;
  isCurrentSession(session: EffectRuntimeSandboxSession): boolean;
  isDisposed(): boolean;
  isStartupUnavailable(): boolean;
  requestTimeoutMs: number;
}

function failUntransferredRequest(command: EffectRuntimeRenderCommand): EffectRuntimeFrameResult {
  closeEffectRuntimeBitmaps(command.inputFrames);
  return createEffectRuntimeFailure(command, 'crashed');
}

async function createRenderMessage(
  command: EffectRuntimeRenderCommand,
  options: {
    kind: EffectRuntimeRenderMessage['kind'];
    inputFrames: EffectRuntimeFrameInputs;
    sendFullAssets: boolean;
    sendFullDocument: boolean;
  }
): Promise<EffectRuntimeRenderMessage> {
  const payloads =
    options.sendFullAssets || options.sendFullDocument
      ? await command.materializeImmutablePayloads()
      : null;
  return {
    assetSelectionRef: {
      id: command.assetSelectionRef.id,
      ...(options.sendFullAssets ? { assets: payloads!.assets } : {}),
    },
    controls: command.controls,
    documentRef: {
      id: command.documentRef.id,
      ...(options.sendFullDocument ? { source: payloads!.documentSource } : {}),
    },
    duration: command.duration,
    effectInstanceId: command.effectInstanceId,
    fps: command.fps,
    frameIndex: command.frameIndex,
    height: command.height,
    inputFrames: options.inputFrames,
    kind: options.kind,
    progress: command.progress,
    protocolVersion: EFFECT_RUNTIME_PROTOCOL_VERSION,
    renderHeight: command.renderHeight,
    renderWidth: command.renderWidth,
    requestId: command.requestId,
    ...(command.sceneScale
      ? { sceneScale: { x: command.sceneScale.x, y: command.sceneScale.y } }
      : {}),
    sequenceId: command.sequenceId,
    snapshotId: command.snapshotId,
    time: command.time,
    width: command.width,
  };
}

function sendRenderRequest(
  authority: EffectRuntimeSandboxRenderAuthority,
  current: EffectRuntimeSandboxSession,
  request: EffectRuntimeRenderMessage,
  signal?: AbortSignal,
  canAuthorizeModel?: () => boolean
): Promise<EffectRuntimeCommandResult> {
  if (signal?.aborted) {
    closeEffectRuntimeBitmaps(request.inputFrames);
    return Promise.resolve(createEffectRuntimeFailure(request, 'stale'));
  }
  return new PendingEffectRuntimeRequest({
    active: authority.active,
    clearSession: () => authority.clearSession(current),
    current,
    request,
    timeoutMs: authority.requestTimeoutMs,
    ...(signal ? { signal } : {}),
    ...(canAuthorizeModel ? { canAuthorizeModel } : {}),
  }).start();
}

function rejectStaleSessionResult(
  authority: EffectRuntimeSandboxRenderAuthority,
  current: EffectRuntimeSandboxSession,
  command: EffectRuntimeRenderCommand,
  result: EffectRuntimeCommandResult
): EffectRuntimeFrameFailure | null {
  if (authority.isCurrentSession(current)) return null;
  closeEffectRuntimeGpuSceneResources(result);
  return createEffectRuntimeFailure(command, 'stale');
}

function forgetMissingRef(
  authority: EffectRuntimeSandboxRenderAuthority,
  command: EffectRuntimeRenderCommand,
  missingRef: 'assetSelection' | 'document'
): void {
  const acknowledged =
    missingRef === 'document'
      ? authority.acknowledgedDocuments
      : authority.acknowledgedAssetSelections;
  acknowledged.delete(
    missingRef === 'document' ? command.documentRef.id : command.assetSelectionRef.id
  );
}

async function requestFrameWithCacheRetry(
  authority: EffectRuntimeSandboxRenderAuthority,
  current: EffectRuntimeSandboxSession,
  command: EffectRuntimeRenderCommand,
  kind: EffectRuntimeRenderMessage['kind'],
  signal?: AbortSignal,
  canAuthorizeModel?: () => boolean,
  admitResidentFrame?: () => boolean
): Promise<EffectRuntimeCommandResult | undefined> {
  const sendFullDocument = !authority.acknowledgedDocuments.has(command.documentRef.id);
  const sendFullAssets = !authority.acknowledgedAssetSelections.has(command.assetSelectionRef.id);
  if (admitResidentFrame && (sendFullDocument || sendFullAssets || !admitResidentFrame())) return;
  let retryInputs: EffectRuntimeFrameInputs | null = null;
  try {
    const request = await createRenderMessage(command, {
      kind,
      inputFrames: command.inputFrames,
      sendFullAssets,
      sendFullDocument,
    });
    if (admitResidentFrame && !admitResidentFrame()) return;
    let result = await sendRenderRequest(authority, current, request, signal, canAuthorizeModel);
    const staleInitial = rejectStaleSessionResult(authority, current, command, result);
    if (staleInitial) return staleInitial;
    if (result.kind === 'error' && result.code === 'cacheMiss') {
      retryInputs = result.retryInputs ?? {};
      forgetMissingRef(authority, command, result.missingRef);
      if (admitResidentFrame) {
        // An advisory miss must not turn into a cold request on the presentation path.
        return { ...result, retryInputs: {} };
      }
      const retry = await createRenderMessage(command, {
        kind,
        inputFrames: retryInputs ?? {},
        sendFullAssets: true,
        sendFullDocument: true,
      });
      retryInputs = null;
      result = await sendRenderRequest(authority, current, retry, signal, canAuthorizeModel);
      const staleRetry = rejectStaleSessionResult(authority, current, command, result);
      if (staleRetry) return staleRetry;
      if (result.kind === 'error' && result.code === 'cacheMiss') {
        closeEffectRuntimeGpuSceneResources(result);
        if (!isEffectRuntimeModelRequestKind(kind)) authority.clearSession(current);
        return createEffectRuntimeFailure(command, 'inputRejected');
      }
    }
    return result;
  } finally {
    closeEffectRuntimeBitmaps(retryInputs);
  }
}

function rememberBounded(authority: Set<string>, id: string, maximum: number): void {
  authority.delete(id);
  while (authority.size >= maximum) {
    const oldest = authority.values().next().value;
    if (typeof oldest !== 'string') break;
    authority.delete(oldest);
  }
  authority.add(id);
}

function acceptRenderResult(
  authority: EffectRuntimeSandboxRenderAuthority,
  current: EffectRuntimeSandboxSession,
  command: EffectRuntimeRenderCommand,
  result: EffectRuntimeCommandResult,
  kind: EffectRuntimeRenderMessage['kind']
): EffectRuntimeCommandResult {
  if (result.kind !== 'error') {
    const expected =
      result.acknowledged.documentId === command.documentRef.id &&
      result.acknowledged.assetSelectionId === command.assetSelectionRef.id;
    if (!expected) {
      closeEffectRuntimeGpuSceneResources(result);
      if (!isEffectRuntimeModelRequestKind(kind)) authority.clearSession(current);
      return createEffectRuntimeFailure(command, 'outputRejected');
    }
    rememberBounded(authority.acknowledgedDocuments, result.acknowledged.documentId, 8);
    rememberBounded(
      authority.acknowledgedAssetSelections,
      result.acknowledged.assetSelectionId,
      64
    );
  } else if (result.code !== 'cacheMiss' && result.rendererReset === true) {
    return result;
  } else if (kind === 'verifyModelInputs') {
    // The verification operation cannot retire the physical renderer or other verified entries.
    return result;
  } else if (kind === 'prepareModel') {
    if (result.code !== 'stale') authority.clearAcknowledgements();
  } else if (['crashed', 'malformed', 'stale'].includes(result.code)) {
    authority.clearSession(current);
  } else if (result.code === 'timeout' || result.code === 'outputRejected') {
    authority.clearAcknowledgements();
  }
  return result;
}

export function renderEffectRuntimeSandboxFrame(
  authority: EffectRuntimeSandboxRenderAuthority,
  command: EffectRuntimeRenderCommand,
  kind: 'verifyModelInputs',
  signal?: AbortSignal
): Promise<EffectRuntimeModelVerificationResult>;
export function renderEffectRuntimeSandboxFrame(
  authority: EffectRuntimeSandboxRenderAuthority,
  command: EffectRuntimeRenderCommand,
  kind: 'prepareModel',
  signal?: AbortSignal,
  canAuthorizeModel?: () => boolean
): Promise<EffectRuntimeModelPreparationResult>;
export function renderEffectRuntimeSandboxFrame(
  authority: EffectRuntimeSandboxRenderAuthority,
  command: EffectRuntimeRenderCommand
): Promise<EffectRuntimeFrameResult>;
export function renderEffectRuntimeSandboxFrame(
  authority: EffectRuntimeSandboxRenderAuthority,
  command: EffectRuntimeRenderCommand,
  kind: 'prepareGpuFrame',
  signal?: AbortSignal,
  canAuthorizeModel?: undefined,
  admitResidentFrame?: () => boolean
): Promise<EffectRuntimeSceneResult>;
export async function renderEffectRuntimeSandboxFrame(
  authority: EffectRuntimeSandboxRenderAuthority,
  command: EffectRuntimeRenderCommand,
  kind: EffectRuntimeRenderMessage['kind'] = 'renderFrame',
  signal?: AbortSignal,
  canAuthorizeModel?: () => boolean,
  admitResidentFrame?: () => boolean
): Promise<EffectRuntimeCommandResult> {
  if (authority.isDisposed()) return failUntransferredRequest(command);
  if (authority.isStartupUnavailable()) {
    closeEffectRuntimeBitmaps(command.inputFrames);
    return createEffectRuntimeFailure(command, 'circuitOpen');
  }
  try {
    const current = authority.ensureSession();
    await current.load;
    if (authority.isDisposed() || !authority.isCurrentSession(current)) {
      return failUntransferredRequest(command);
    }
    const result = await requestFrameWithCacheRetry(
      authority,
      current,
      command,
      kind,
      signal,
      canAuthorizeModel,
      admitResidentFrame
    );
    if (!result) return createEffectRuntimeFailure(command, 'stale');
    const stale = rejectStaleSessionResult(authority, current, command, result);
    if (stale) return stale;
    if (admitResidentFrame && result.kind === 'error' && result.code === 'cacheMiss') return result;
    return acceptRenderResult(authority, current, command, result, kind);
  } catch {
    if (!isEffectRuntimeModelRequestKind(kind)) authority.clearSession();
    closeEffectRuntimeBitmaps(command.inputFrames);
    return createEffectRuntimeFailure(
      command,
      authority.isStartupUnavailable() ? 'circuitOpen' : 'crashed'
    );
  }
}
