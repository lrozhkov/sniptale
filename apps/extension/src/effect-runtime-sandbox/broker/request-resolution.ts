import {
  ANIMATION_TEMPLATE_LIMITS,
  type AnimationTemplate,
} from '@sniptale/runtime-contracts/animation-template';

import {
  parseRuntimeAnimationFrame,
  verifyRuntimeAnimationSource,
} from '../../contracts/effect-runtime/animation';
import { createEffectRuntimeAssetSelectionId } from '../../contracts/effect-runtime/immutable-refs';
import {
  createEffectRuntimeFailure,
  getEffectRuntimeIdentity,
  type parseEffectRuntimeIdentity,
} from '../../contracts/effect-runtime/identity';
import {
  EFFECT_RUNTIME_PROTOCOL_VERSION,
  type EffectRuntimeCacheMissFailure,
  type EffectRuntimeErrorCode,
  type EffectRuntimeFrameFailure,
  type EffectRuntimeFrameInputs,
  type EffectRuntimeRenderRequest,
  type EffectRuntimeStartupFailureCode,
} from '../../contracts/effect-runtime/types';
import type { EffectRuntimeAssetSelectionCache } from './cache/asset-selections';
import type { EffectRuntimeDocumentCache } from './cache/documents';
import type { EffectRuntimeDocumentVerifier } from './document-verifier';
import { parseRenderDimensions } from './request-fields';

export type EffectRuntimeRequestParseResult =
  | { ok: true; request: EffectRuntimeRenderRequest }
  | { failure: EffectRuntimeCacheMissFailure | EffectRuntimeFrameFailure; ok: false };

interface ResolveEffectRuntimeRequestPayloadParams {
  assetSelectionCache: EffectRuntimeAssetSelectionCache;
  assetSelectionRef: { assets?: unknown; id: string };
  documentCache: EffectRuntimeDocumentCache;
  documentRef: { id: string; source?: string };
  documentVerifier?: EffectRuntimeDocumentVerifier;
  getCacheEpoch?: () => number;
  identity: ReturnType<typeof parseEffectRuntimeIdentity> & {};
  value: Record<string, unknown>;
}

type DocumentResolution =
  | { document: AnimationTemplate; ok: true }
  | { code: 'cacheMiss'; ok: false }
  | {
      code: Exclude<EffectRuntimeErrorCode, 'cacheMiss'>;
      ok: false;
      startupFailureCode?: EffectRuntimeStartupFailureCode;
    };

function reject(
  value: unknown,
  code: Exclude<EffectRuntimeErrorCode, 'cacheMiss'> = 'inputRejected',
  startupFailureCode?: EffectRuntimeStartupFailureCode
): EffectRuntimeRequestParseResult {
  const failure = createEffectRuntimeFailure(value, code);
  return {
    failure: startupFailureCode ? { ...failure, startupFailureCode } : failure,
    ok: false,
  };
}

function createCacheMiss(
  value: unknown,
  missingRef: EffectRuntimeCacheMissFailure['missingRef']
): EffectRuntimeCacheMissFailure {
  return { ...getEffectRuntimeIdentity(value), code: 'cacheMiss', kind: 'error', missingRef };
}

async function resolveDocument(
  ref: { id: string; source?: string },
  cache: EffectRuntimeDocumentCache,
  verifier: EffectRuntimeDocumentVerifier | undefined,
  getCacheEpoch: (() => number) | undefined,
  epoch: number | undefined
): Promise<DocumentResolution> {
  if (ref.source === undefined) {
    const cached = cache.get(ref.id);
    return cached ? { document: cached.document, ok: true } : { code: 'cacheMiss', ok: false };
  }
  const existing = cache.get(ref.id);
  if (existing?.source === ref.source) {
    return { document: existing.document, ok: true };
  }
  if (ref.source.length > ANIMATION_TEMPLATE_LIMITS.jsonBytes) {
    return { code: 'inputRejected', ok: false };
  }
  let document: AnimationTemplate | null;
  if (verifier) {
    const verified = await verifier.verify(ref.source, ref.id);
    if (!verified.ok) return verified;
    document = verified.document;
  } else {
    document = await verifyRuntimeAnimationSource(ref.source, ref.id);
  }
  if (getCacheEpoch && getCacheEpoch() !== epoch) {
    return { code: 'stale', ok: false };
  }
  if (!document || !cache.set({ document, id: ref.id, source: ref.source })) {
    return { code: 'inputRejected', ok: false };
  }
  return { document, ok: true };
}

async function resolveAssetSelection(params: {
  cache: EffectRuntimeAssetSelectionCache;
  document: AnimationTemplate;
  epoch: number | undefined;
  getCacheEpoch: (() => number) | undefined;
  identity: ResolveEffectRuntimeRequestPayloadParams['identity'];
  ref: { assets?: unknown; id: string };
}): Promise<
  | { assets: EffectRuntimeRenderRequest['assets']; payloadIncluded: boolean }
  | EffectRuntimeRequestParseResult
> {
  const expectedId = await createEffectRuntimeAssetSelectionId(
    params.document.resources.map(({ path, sha256 }) => ({ id: path, sha256 }))
  );
  if (params.getCacheEpoch && params.getCacheEpoch() !== params.epoch) {
    return reject(params.identity, 'stale');
  }
  if (params.ref.id !== expectedId) return reject(params.identity);
  if (params.ref.assets === undefined && !params.cache.has(params.ref.id)) {
    return { failure: createCacheMiss(params.identity, 'assetSelection'), ok: false };
  }
  if (
    params.ref.assets !== undefined &&
    (!Array.isArray(params.ref.assets) || params.ref.assets.length !== 0)
  ) {
    return reject(params.identity);
  }
  const assets: EffectRuntimeRenderRequest['assets'] = [];
  if (params.ref.assets !== undefined) params.cache.set(params.ref.id);
  return { assets, payloadIncluded: params.ref.assets !== undefined };
}

function createAcceptedRequest(args: {
  assetSelectionId: string;
  assetSelectionPayloadIncluded: boolean;
  assets: EffectRuntimeRenderRequest['assets'];
  controls: EffectRuntimeRenderRequest['controls'];
  dimensions: { height: number; width: number };
  document: AnimationTemplate;
  documentId: string;
  documentPayloadIncluded: boolean;
  identity: ResolveEffectRuntimeRequestPayloadParams['identity'];
  inputFrames: EffectRuntimeFrameInputs;
  renderDimensions: { height: number; width: number };
  sceneScale?: EffectRuntimeRenderRequest['sceneScale'];
  kind: EffectRuntimeRenderRequest['kind'];
  timing: Pick<EffectRuntimeRenderRequest, 'duration' | 'fps' | 'frameIndex' | 'progress' | 'time'>;
}): EffectRuntimeRequestParseResult {
  return {
    ok: true,
    request: {
      ...args.identity,
      assets: args.assets,
      assetSelectionId: args.assetSelectionId,
      assetSelectionPayloadIncluded: args.assetSelectionPayloadIncluded,
      controls: args.controls,
      document: args.document,
      documentId: args.documentId,
      documentPayloadIncluded: args.documentPayloadIncluded,
      height: args.dimensions.height,
      inputFrames: args.inputFrames,
      kind: args.kind,
      protocolVersion: EFFECT_RUNTIME_PROTOCOL_VERSION,
      renderHeight: args.renderDimensions.height,
      renderWidth: args.renderDimensions.width,
      ...(args.sceneScale ? { sceneScale: args.sceneScale } : {}),
      width: args.dimensions.width,
      ...args.timing,
    },
  };
}

function parseResolvedRequestFields(value: Record<string, unknown>, document: AnimationTemplate) {
  const frame = parseRuntimeAnimationFrame(value, document);
  if (!frame) return null;
  const renderDimensions = parseRenderDimensions(
    value['renderWidth'],
    value['renderHeight'],
    frame.dimensions
  );
  return renderDimensions ? { ...frame, inputFrames: frame.inputs, renderDimensions } : null;
}

export async function resolveEffectRuntimeRequestPayload(
  params: ResolveEffectRuntimeRequestPayloadParams
): Promise<EffectRuntimeRequestParseResult> {
  const epoch = params.getCacheEpoch?.();
  const resolved = await resolveDocument(
    params.documentRef,
    params.documentCache,
    params.documentVerifier,
    params.getCacheEpoch,
    epoch
  );
  if (!resolved.ok) {
    if (resolved.code === 'cacheMiss') {
      return { failure: createCacheMiss(params.identity, 'document'), ok: false };
    }
    return reject(params.identity, resolved.code, resolved.startupFailureCode);
  }
  const selection = await resolveAssetSelection({
    cache: params.assetSelectionCache,
    document: resolved.document,
    epoch,
    getCacheEpoch: params.getCacheEpoch,
    identity: params.identity,
    ref: params.assetSelectionRef,
  });
  if ('ok' in selection) return selection;
  const fields = parseResolvedRequestFields(params.value, resolved.document);
  if (!fields) return reject(params.identity);
  const kind = params.value['kind'];
  if (
    kind !== 'renderFrame' &&
    kind !== 'prepareGpuFrame' &&
    kind !== 'prepareModel' &&
    kind !== 'verifyModelInputs'
  )
    return reject(params.identity, 'malformed');
  return createAcceptedRequest({
    kind,
    assetSelectionId: params.assetSelectionRef.id,
    assetSelectionPayloadIncluded: selection.payloadIncluded,
    assets: selection.assets,
    document: resolved.document,
    documentId: params.documentRef.id,
    documentPayloadIncluded: params.documentRef.source !== undefined,
    identity: params.identity,
    ...fields,
  });
}
