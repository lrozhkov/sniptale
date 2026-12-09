import type { AnimationTemplate } from '@sniptale/runtime-contracts/animation-template';
import { createEffectRuntimeAssetSelectionId } from '../../../../../contracts/effect-runtime/immutable-refs';
import {
  readVerifiedRuntimeAnimationSourceProof,
  verifyRuntimeAnimationSource,
} from '../../../../../contracts/effect-runtime/animation';
import type {
  EffectRuntimeFrameInputs,
  EffectRuntimeRenderCommand,
} from '../../../../../contracts/effect-runtime/types';
import { readEffectPresentationDocument } from '../../../project/effect-bundle/presentation-document';
import type { EffectRuntimeFramePlan } from './types';

export async function createEffectRuntimeRenderMessage(args: {
  inputFrames: EffectRuntimeFrameInputs;
  verifiedDocument?: { source: string; sha256: string; document: AnimationTemplate };
  plan: EffectRuntimeFramePlan;
  requestId: string;
  sequenceId: number;
}): Promise<EffectRuntimeRenderCommand> {
  const { plan } = args;
  if (plan.assets.length !== 0 || Object.keys(args.inputFrames).length !== 0)
    throw new Error('EFFECT_RUNTIME_ANIMATION_INPUT_REJECTED');
  const prepared = args.verifiedDocument;
  if (
    prepared &&
    (prepared.source !== plan.documentSource || prepared.sha256 !== plan.documentSha256)
  )
    throw new Error('EFFECT_RUNTIME_ANIMATION_SOURCE_REJECTED');
  const document =
    prepared?.document ??
    readVerifiedRuntimeAnimationSourceProof(plan.documentSource, plan.documentSha256)?.document ??
    readEffectPresentationDocument(plan.documentSource).document;
  if (!document) throw new Error('EFFECT_RUNTIME_ANIMATION_SOURCE_REJECTED');
  const assetSelectionId = await createEffectRuntimeAssetSelectionId(
    document.resources.map(({ path, sha256 }) => ({ id: path, sha256 }))
  );
  return {
    assetSelectionRef: { id: assetSelectionId },
    controls: { ...plan.controls },
    documentRef: { id: plan.documentSha256 },
    duration: plan.duration,
    effectInstanceId: plan.effectInstanceId,
    fps: plan.fps,
    frameIndex: plan.frameIndex,
    height: plan.dimensions.height,
    inputFrames: {},
    async materializeImmutablePayloads() {
      if (!(await verifyRuntimeAnimationSource(plan.documentSource, plan.documentSha256)))
        throw new Error('EFFECT_RUNTIME_ANIMATION_INTEGRITY_FAILED');
      return { assets: [], documentSource: plan.documentSource };
    },
    progress: plan.progress,
    renderHeight: plan.renderDimensions.height,
    renderWidth: plan.renderDimensions.width,
    requestId: args.requestId,
    ...(plan.sceneScale ? { sceneScale: { x: plan.sceneScale.x, y: plan.sceneScale.y } } : {}),
    sequenceId: args.sequenceId,
    snapshotId: plan.snapshotId,
    time: plan.time,
    width: plan.dimensions.width,
  };
}
