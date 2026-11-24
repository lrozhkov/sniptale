import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import {
  ANIMATION_TEMPLATE_LIMITS,
  parseAnimationTemplateSource,
  validateAnimationTemplate,
  verifyAnimationResource,
  resolveAnimationObjectRenderBounds,
  type AnimationTemplate,
} from '@sniptale/runtime-contracts/animation-template';
import { parseEffectControlValues } from '@sniptale/runtime-contracts/effect-controls';
import { isEffectRuntimeImmutableId } from './immutable-refs';
import { parseEffectLogicalDimensions } from './dimensions';
import { hasExactKeys, isRecord } from './identity';
import type { EffectRuntimeSceneScale } from './types';

/** The source clock is intrinsic to the immutable animation, including a nonzero in-point. */
export function animationRuntimeDuration(document: AnimationTemplate): number {
  return (document.animation.op - document.animation.ip) / document.animation.fr;
}

/** Stabilize integer boundaries within eight arithmetic ULPs, without rounding real subframes. */
export function effectRuntimeFrameIndex(time: number, fps: number): number {
  const frame = time * fps;
  const integer = Math.round(frame);
  const tolerance = Number.EPSILON * Math.max(1, Math.abs(frame)) * 8;
  return Math.max(0, Math.floor(Math.abs(frame - integer) <= tolerance ? integer : frame));
}

/** dotLottie takes a frame relative to ip; its core applies the source in-point. */
export function animationRuntimeFrameIndex(
  animation: Pick<AnimationTemplate['animation'], 'fr' | 'ip' | 'op'>,
  time: number
): number {
  return Math.min(
    Math.max(0, Math.ceil(animation.op - animation.ip) - 1),
    effectRuntimeFrameIndex(time, animation.fr)
  );
}

export function parseRuntimeAnimationDocument(value: unknown): AnimationTemplate | null {
  const result = validateAnimationTemplate(value);
  return result.ok ? result.template : null;
}

export interface VerifiedRuntimeAnimationSourceProof {
  readonly document: AnimationTemplate;
  readonly byteLength: number;
}

const verifiedPackages = new WeakMap<
  AnimationTemplate,
  { source: string; digest: string; proof: VerifiedRuntimeAnimationSourceProof }
>();
const verifiedIndex = new Map<string, WeakRef<AnimationTemplate>>();
const MAX_VERIFIED_IDENTITIES = 512;

/** Reuse only a completely verified, immutable package and its exact UTF-8 byte length. */
export function readVerifiedRuntimeAnimationSourceProof(
  source: unknown,
  digest: string
): VerifiedRuntimeAnimationSourceProof | null {
  if (typeof source !== 'string' || !isEffectRuntimeImmutableId(digest)) return null;
  const document = verifiedIndex.get(digest)?.deref();
  if (!document) {
    verifiedIndex.delete(digest);
    return null;
  }
  const entry = verifiedPackages.get(document);
  return entry?.source === source && entry.digest === digest ? entry.proof : null;
}

/** Reuse only a completely verified, immutable package with exactly the same source bytes. */
export function readVerifiedRuntimeAnimationSource(
  source: unknown,
  digest: string
): AnimationTemplate | null {
  return readVerifiedRuntimeAnimationSourceProof(source, digest)?.document ?? null;
}
function freezeVerifiedPackage(value: unknown): void {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return;
  for (const child of Object.values(value)) freezeVerifiedPackage(child);
  Object.freeze(value);
}

/** Verify all package-local bytes before any image or font decoder can observe them. */
export async function verifyRuntimeAnimationSource(
  source: unknown,
  expectedSha256: string,
  signal?: AbortSignal
): Promise<AnimationTemplate | null> {
  signal?.throwIfAborted();
  const retained = readVerifiedRuntimeAnimationSource(source, expectedSha256);
  if (retained) return retained;
  if (typeof source !== 'string' || !isEffectRuntimeImmutableId(expectedSha256)) return null;
  const result = parseAnimationTemplateSource(source);
  if (!result.ok) return null;
  const bytes = new TextEncoder().encode(source);
  if (bytes.byteLength > ANIMATION_TEMPLATE_LIMITS.jsonBytes) return null;
  if (bytesToHex(sha256(bytes)) !== expectedSha256) return null;
  for (const resource of result.template.resources) {
    signal?.throwIfAborted();
    if (!(await verifyAnimationResource(resource))) return null;
  }
  signal?.throwIfAborted();
  const completed = readVerifiedRuntimeAnimationSource(source, expectedSha256);
  if (completed) return completed;
  freezeVerifiedPackage(result.template);
  const proof: VerifiedRuntimeAnimationSourceProof = Object.freeze({
    document: result.template,
    byteLength: bytes.byteLength,
  });
  verifiedPackages.set(result.template, { source, digest: expectedSha256, proof });
  if (!verifiedIndex.has(expectedSha256) && verifiedIndex.size >= MAX_VERIFIED_IDENTITIES) {
    const oldest = verifiedIndex.keys().next().value;
    if (oldest !== undefined) verifiedIndex.delete(oldest);
  }
  // Only weak document references and bounded digest metadata survive an owner's disposal.
  verifiedIndex.set(expectedSha256, new WeakRef(result.template));
  return result.template;
}

const MAX_RUNTIME_SCENE_SCALE = ANIMATION_TEMPLATE_LIMITS.dimension;
const MIN_RUNTIME_SCENE_SCALE = 1 / ANIMATION_TEMPLATE_LIMITS.dimension;

/**
 * Derive and saturate trusted host sceneScale to [1 / dimension, dimension] for scene-px arrows.
 * Subpixel placements below 1 / dimension saturate to the lower wire bound without weakening receiving validation.
 */
export function resolveRuntimeAnimationSceneScale(
  document: AnimationTemplate,
  placement: { width: number; height: number }
): EffectRuntimeSceneScale | undefined {
  if (document.objectLayout?.arrow?.widthSpace !== 'scene-px') return undefined;
  const rawX = placement.width / document.animation.w;
  const rawY = placement.height / document.animation.h;
  if (!Number.isFinite(rawX) || !Number.isFinite(rawY) || rawX <= 0 || rawY <= 0) return undefined;
  return {
    x: Math.min(MAX_RUNTIME_SCENE_SCALE, Math.max(MIN_RUNTIME_SCENE_SCALE, rawX)),
    y: Math.min(MAX_RUNTIME_SCENE_SCALE, Math.max(MIN_RUNTIME_SCENE_SCALE, rawY)),
  };
}

function parseRuntimeSceneScale(value: unknown): EffectRuntimeSceneScale | null {
  if (!isRecord(value) || !hasExactKeys(value, ['x', 'y'])) return null;
  const x = value['x'],
    y = value['y'];
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    x < MIN_RUNTIME_SCENE_SCALE ||
    y < MIN_RUNTIME_SCENE_SCALE ||
    x > MAX_RUNTIME_SCENE_SCALE ||
    y > MAX_RUNTIME_SCENE_SCALE
  )
    return null;
  return { x, y };
}

/** Both receiving runtimes use the same complete control set, logical bounds and frame clock. */
export function parseRuntimeAnimationFrame(
  value: Record<string, unknown>,
  document: AnimationTemplate
) {
  const controls = parseEffectControlValues(document, value['controls']);
  const dimensions = parseEffectLogicalDimensions(value['width'], value['height']);
  if (
    !controls ||
    !dimensions ||
    !isRecord(value['inputFrames']) ||
    !hasExactKeys(value['inputFrames'], [])
  )
    return null;
  let sceneScale: EffectRuntimeSceneScale | undefined;
  if ('sceneScale' in value) {
    const parsed = parseRuntimeSceneScale(value['sceneScale']);
    if (!parsed) return null;
    sceneScale = parsed;
  }
  const bounds = resolveAnimationObjectRenderBounds(document, controls, sceneScale);
  if (dimensions.width !== bounds.width || dimensions.height !== bounds.height) return null;
  const duration = animationRuntimeDuration(document);
  const time = value['time'],
    progress = value['progress'],
    fps = value['fps'],
    frameIndex = value['frameIndex'];
  if (
    value['duration'] !== duration ||
    typeof time !== 'number' ||
    !Number.isFinite(time) ||
    time < 0 ||
    time > duration ||
    typeof progress !== 'number' ||
    !Number.isFinite(progress) ||
    progress < 0 ||
    progress > 1 ||
    Math.abs(progress - time / duration) > 1e-7 ||
    typeof fps !== 'number' ||
    !Number.isFinite(fps) ||
    fps <= 0 ||
    fps > 240 ||
    typeof frameIndex !== 'number' ||
    !Number.isSafeInteger(frameIndex) ||
    frameIndex < 0
  )
    return null;
  const parsed: {
    controls: typeof controls;
    dimensions: typeof dimensions;
    inputs: Record<string, never>;
    sceneScale?: EffectRuntimeSceneScale;
    timing: {
      duration: number;
      time: number;
      progress: number;
      fps: number;
      frameIndex: number;
    };
  } = {
    controls,
    dimensions,
    inputs: {},
    timing: { duration, time, progress, fps, frameIndex },
  };
  if (sceneScale) parsed.sceneScale = sceneScale;
  return parsed;
}
