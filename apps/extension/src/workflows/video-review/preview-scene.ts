import type { PresentationSequencePlan } from '../../features/video/review/presentation-sequence';
import type {
  QuickEditSourceAppearance,
  QuickEditSourceStyleSlice,
} from '../../features/video/review/advanced/source-style';
import type {
  QuickEditAdvancedState,
  QuickEditSourceStyle,
  QuickEditZoomRegion,
} from '../../features/video/review/advanced/types';
import type { ReviewCursorRecordedFacts } from '../../features/video/review/advanced/cursor-appearance';
import type { CanvasCommentExport } from '../../features/video/review/comments';
import type { ReviewClickCue } from '../../features/video/review/click-animation';
import type { ReviewKeyCue } from '../../features/video/review/key-animation';
import type { ReviewTimeSegment } from '../../features/video/review/time-segment';
import type {
  ReviewAnnotationTextClip,
  ReviewShapeClip,
} from '../../features/video/review/annotation-effects/types';
import type { ReviewAnnotationScene } from './annotation-scene';

type Size = { width: number; height: number };

export type PreviewSceneDimensions = { canonical: Size; backing: Size };
export type PreviewScene = {
  cursorAppearance?: QuickEditAdvancedState['cursorAppearance'];
  cursorMotions?: QuickEditAdvancedState['cursorMotions'];
  /** Bounded recorded cursor window; identity-tracked without serializing raw samples. */
  recordedCursor?: ReviewCursorRecordedFacts | null | undefined;
  annotationEffects?: Omit<ReviewAnnotationScene, 'planes'> | undefined;
  captions?:
    | {
        document: QuickEditAdvancedState['text'];
        settings: QuickEditAdvancedState['captions'];
        segments: readonly ReviewTimeSegment[];
      }
    | undefined;
  outerFadePlan?: PresentationSequencePlan | undefined;
  source: Size;
  canvas?: QuickEditAdvancedState['canvas'];
  background: QuickEditAdvancedState['background'];
  sourceFilters?: QuickEditAdvancedState['sourceFilters'];
  sourceStyles?: readonly QuickEditSourceStyleSlice[] | undefined;
  windowHeader?: QuickEditAdvancedState['windowHeader'];
  watermark?: QuickEditAdvancedState['watermark'];
  webcam?: QuickEditAdvancedState['webcam'];
  webcamDuration?: number | undefined;
  zoomRegions: readonly QuickEditZoomRegion[];
  comments: readonly CanvasCommentExport[];
  /** Gallery-only overlays remain visible without altering their burn-in flags. */
  showEditorComments?: boolean;
  keys: readonly ReviewKeyCue[];
  clicks: readonly ReviewClickCue[];
};

type CursorContext = NonNullable<QuickEditZoomRegion['cursorFocus']>;
type CursorPath = CursorContext['path'];
type AnnotationSnapshot = NonNullable<PreviewScene['annotationEffects']>['snapshots'][number];
type AnnotationTextClips = NonNullable<
  NonNullable<PreviewScene['annotationEffects']>['lane']['textClips']
>;
type CapturedFieldCache<T extends object> = { input: T; captured: T };

const MAX_STRUCTURED_COMPARE_DEPTH = 32;
const MAX_RETAINED_SNAPSHOTS = 64;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Reflect.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Verify plain JSON-like scene values before reusing an isolated capture; fall back to cloning otherwise. */
function sameStructuredValue(left: unknown, right: unknown, depth = 0): boolean {
  if (Object.is(left, right)) return true;
  if (
    depth >= MAX_STRUCTURED_COMPARE_DEPTH ||
    left === null ||
    right === null ||
    typeof left !== 'object' ||
    typeof right !== 'object'
  ) {
    return false;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    const leftKeys = Object.keys(left);
    if (leftKeys.length !== Object.keys(right).length) return false;
    for (let index = 0; index < left.length; index++) {
      const leftDescriptor = Object.getOwnPropertyDescriptor(left, index);
      const rightDescriptor = Object.getOwnPropertyDescriptor(right, index);
      if (Boolean(leftDescriptor) !== Boolean(rightDescriptor)) return false;
      if (!leftDescriptor) continue;
      if (
        leftDescriptor.get ||
        leftDescriptor.set ||
        rightDescriptor!.get ||
        rightDescriptor!.set
      ) {
        return false;
      }
      if (!sameStructuredValue(leftDescriptor.value, rightDescriptor!.value, depth + 1)) {
        return false;
      }
    }
    for (const key of leftKeys) {
      const index = Number(key);
      if (Number.isInteger(index) && index >= 0 && index < left.length && String(index) === key) {
        continue;
      }
      return false;
    }
    return true;
  }
  if (!isPlainObject(left) || !isPlainObject(right)) {
    return false;
  }
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) {
    const leftDescriptor = Object.getOwnPropertyDescriptor(left, key);
    const rightDescriptor = Object.getOwnPropertyDescriptor(right, key);
    if (
      !leftDescriptor ||
      !rightDescriptor ||
      leftDescriptor.get ||
      leftDescriptor.set ||
      rightDescriptor.get ||
      rightDescriptor.set
    ) {
      return false;
    }
    if (!sameStructuredValue(leftDescriptor.value, rightDescriptor.value, depth + 1)) {
      return false;
    }
  }
  return true;
}

function createVerifiedFieldCapture<T extends object>(): (value: T) => T {
  let last: CapturedFieldCache<T> | null = null;
  return (value) => {
    if (
      last &&
      last.input === value &&
      value !== last.captured &&
      sameStructuredValue(value, last.captured)
    ) {
      return last.captured;
    }
    const captured = structuredClone(value);
    last = { input: value, captured };
    return captured;
  };
}

function createVerifiedOptionalCapture<T extends object>(): (
  value: T | undefined
) => T | undefined {
  let last: CapturedFieldCache<T> | null = null;
  return (value) => {
    if (value === undefined) {
      last = null;
      return undefined;
    }
    if (
      last &&
      last.input === value &&
      value !== last.captured &&
      sameStructuredValue(value, last.captured)
    ) {
      return last.captured;
    }
    const captured = structuredClone(value);
    last = { input: value, captured };
    return captured;
  };
}

function sameSnapshotMetadata(input: AnnotationSnapshot, captured: AnnotationSnapshot): boolean {
  if (!isPlainObject(input) || !isPlainObject(captured)) return false;
  const inputKeys = Object.keys(input);
  if (inputKeys.length !== Object.keys(captured).length) return false;
  for (const key of inputKeys) {
    const inputDescriptor = Object.getOwnPropertyDescriptor(input, key);
    const capturedDescriptor = Object.getOwnPropertyDescriptor(captured, key);
    if (
      !inputDescriptor ||
      !capturedDescriptor ||
      inputDescriptor.get ||
      inputDescriptor.set ||
      capturedDescriptor.get ||
      capturedDescriptor.set
    ) {
      return false;
    }
    if (key === 'assets') {
      if (!sameStructuredValue(inputDescriptor.value, capturedDescriptor.value)) return false;
      continue;
    }
    if (!Object.is(inputDescriptor.value, capturedDescriptor.value)) return false;
  }
  return true;
}

/** Capture isolated scenes while retaining verified unchanged collections and immutable snapshots within one renderer. */
export function createReviewPreviewSceneCapture(): (scene: PreviewScene) => PreviewScene {
  const contexts = new WeakMap<CursorContext, CursorContext>();
  const segments = new WeakMap<CursorPath['segments'], CursorPath['segments']>();
  const captureSourceStyles =
    createVerifiedOptionalCapture<NonNullable<PreviewScene['sourceStyles']>>();
  const captureCaptions = createVerifiedOptionalCapture<NonNullable<PreviewScene['captions']>>();
  const captureKeys = createVerifiedFieldCapture<PreviewScene['keys']>();
  const captureClicks = createVerifiedFieldCapture<PreviewScene['clicks']>();
  const captureComments = createVerifiedFieldCapture<PreviewScene['comments']>();
  const captureAnnotationSegments =
    createVerifiedOptionalCapture<NonNullable<PreviewScene['annotationEffects']>['segments']>();
  let previousSnapshots = new Map<AnnotationSnapshot, AnnotationSnapshot>();
  let lastTextClips: AnnotationTextClips | null = null;
  const captureTextClips = (
    clips: AnnotationTextClips | undefined
  ): AnnotationTextClips | undefined => {
    if (clips === undefined) {
      lastTextClips = null;
      return undefined;
    }
    if (lastTextClips && clips !== lastTextClips && sameStructuredValue(clips, lastTextClips)) {
      return lastTextClips;
    }
    const captured = structuredClone([...clips]);
    lastTextClips = captured;
    return captured;
  };
  const captureSnapshots = (snapshots: readonly AnnotationSnapshot[]): AnnotationSnapshot[] => {
    const nextSnapshots = new Map<AnnotationSnapshot, AnnotationSnapshot>();
    const capturedList = snapshots.map((snapshot) => {
      const previous = previousSnapshots.get(snapshot);
      const captured =
        previous && snapshot !== previous && sameSnapshotMetadata(snapshot, previous)
          ? previous
          : structuredClone(snapshot);
      if (nextSnapshots.size < MAX_RETAINED_SNAPSHOTS) {
        nextSnapshots.set(snapshot, captured);
      }
      return captured;
    });
    previousSnapshots = nextSnapshots;
    return capturedList;
  };
  const capturePath = (path: CursorPath): CursorPath => {
    let captured = segments.get(path.segments);
    if (!captured) {
      captured = structuredClone(path.segments);
      segments.set(path.segments, captured);
    }
    return { ...structuredClone({ ...path, segments: [] }), segments: captured };
  };
  const captureContext = (context: CursorContext): CursorContext => {
    let captured = contexts.get(context);
    if (!captured) {
      const { path, observed, ...metadata } = context;
      captured = {
        ...structuredClone(metadata),
        path: capturePath(path),
        ...(observed ? { observed: capturePath(observed) } : {}),
      };
      contexts.set(context, captured);
    }
    return captured;
  };
  return (scene) => {
    const {
      zoomRegions,
      recordedCursor,
      annotationEffects,
      sourceStyles,
      captions,
      keys,
      clicks,
      comments,
      ...rest
    } = scene;
    let capturedAnnotations: PreviewScene['annotationEffects'];
    if (annotationEffects !== undefined) {
      const capturedTextClips = captureTextClips(annotationEffects.lane.textClips);
      capturedAnnotations = {
        lane: {
          enabled: annotationEffects.lane.enabled,
          instances: structuredClone(annotationEffects.lane.instances),
          ...(annotationEffects.lane.shapeClips
            ? { shapeClips: structuredClone(annotationEffects.lane.shapeClips) }
            : {}),
          ...(capturedTextClips !== undefined ? { textClips: capturedTextClips } : {}),
        },
        segments: captureAnnotationSegments(annotationEffects.segments)!,
        snapshots: captureSnapshots(annotationEffects.snapshots),
      };
    } else {
      previousSnapshots = new Map();
      captureAnnotationSegments(undefined);
      captureTextClips(undefined);
    }
    const capturedSourceStyles = captureSourceStyles(sourceStyles);
    const capturedCaptions = captureCaptions(captions);
    return {
      ...structuredClone(rest),
      ...(recordedCursor !== undefined ? { recordedCursor } : {}),
      ...(capturedAnnotations !== undefined ? { annotationEffects: capturedAnnotations } : {}),
      ...(capturedSourceStyles !== undefined ? { sourceStyles: capturedSourceStyles } : {}),
      ...(capturedCaptions !== undefined ? { captions: capturedCaptions } : {}),
      keys: captureKeys(keys),
      clicks: captureClicks(clicks),
      comments: captureComments(comments),
      zoomRegions: zoomRegions.map(({ cursorFocus, ...region }) => ({
        ...structuredClone(region),
        ...(cursorFocus ? { cursorFocus: captureContext(cursorFocus) } : {}),
      })),
    };
  };
}

type PathKey = { metadata: string; segments: string };
type CameraKey = {
  value: string;
  paths: readonly ({ path: PathKey; observed: PathKey | undefined } | null)[];
};
const cameraKeys = new WeakMap<readonly QuickEditZoomRegion[], CameraKey>();
const cursorSegments = new WeakMap<CursorPath['segments'], string>();

/** Native segments are immutable derived inputs; scalar authoring changes use a separate key. */
function cursorPathKey(path: CursorPath): PathKey {
  let key = cursorSegments.get(path.segments);
  if (key === undefined) {
    key = JSON.stringify(path.segments, orderedSceneValue);
    cursorSegments.set(path.segments, key);
  }
  const { segments: _segments, ...metadata } = path;
  return { metadata: JSON.stringify(metadata, orderedSceneValue), segments: key };
}

function samePathKey(left: PathKey | undefined, right: PathKey | undefined): boolean {
  return left?.metadata === right?.metadata && left?.segments === right?.segments;
}

function sameCameraKey(left: CameraKey, right: CameraKey): boolean {
  return (
    left === right ||
    (left.value === right.value &&
      left.paths.length === right.paths.length &&
      left.paths.every((path, index) => {
        const other = right.paths[index];
        return samePathKey(path?.path, other?.path) && samePathKey(path?.observed, other?.observed);
      }))
  );
}

function orderedSceneValue(_key: string, value: unknown): unknown {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right)))
    : value;
}

type CompactSourceStyleSlice =
  | readonly [
      styleIndex: number,
      appearanceIndex: number,
      start: number,
      end: number,
      sourceStart: number,
      sourceEnd: number,
    ]
  | readonly [
      styleIndex: number,
      appearanceIndex: number,
      start: number,
      end: number,
      sourceStart: number,
      sourceEnd: number,
      freezeIndex: number | null,
      continuity: 0 | 1,
    ];

type CompactSourceStyleEdgeConfig = {
  enter?: QuickEditSourceStyle['enter'];
  exit?: QuickEditSourceStyle['exit'];
  inheritBackground?: true;
  inheritSourceFilters?: true;
};

type CompactSourceStyles = {
  appearances: readonly QuickEditSourceAppearance[];
  edges?: readonly (CompactSourceStyleEdgeConfig | null)[];
  freezeIds?: readonly string[];
  slices: readonly CompactSourceStyleSlice[];
  styleIds: readonly string[];
};

function internCompactString(
  values: string[],
  indices: Map<string, number>,
  value: string
): number {
  let index = indices.get(value);
  if (index === undefined) {
    index = values.length;
    values.push(value);
    indices.set(value, index);
  }
  return index;
}

/**
 * Encode rendered slice geometry, scope, order, deduplicated appearance values, and
 * edge transition / inheritance-routing metadata. Excludes raw `visualAnchor` payloads.
 */
function compactSourceStyles(
  slices: readonly QuickEditSourceStyleSlice[] | undefined
): CompactSourceStyles | undefined {
  if (!slices?.length) return undefined;
  const appearances: QuickEditSourceAppearance[] = [];
  const appearanceIndexByObject = new Map<QuickEditSourceAppearance, number>();
  const appearanceIndexByKey = new Map<string, number>();
  const styleIds: string[] = [];
  const styleIdIndices = new Map<string, number>();
  const edges: (CompactSourceStyleEdgeConfig | null)[] = [];
  let hasAnyEdgeConfig = false;
  const freezeIds: string[] = [];
  const freezeIdIndices = new Map<string, number>();
  const compactSlices: CompactSourceStyleSlice[] = [];

  for (const slice of slices) {
    const styleIndex = internCompactString(styleIds, styleIdIndices, slice.styleId);
    if (styleIndex === edges.length) {
      const { enter, exit, inherit } = slice.style;
      const inheritBackground = inherit?.background === true;
      const inheritSourceFilters = inherit?.sourceFilters === true;
      if (enter !== undefined || exit !== undefined || inheritBackground || inheritSourceFilters) {
        hasAnyEdgeConfig = true;
        edges.push({
          ...(enter !== undefined ? { enter } : {}),
          ...(exit !== undefined ? { exit } : {}),
          ...(inheritBackground ? { inheritBackground: true } : {}),
          ...(inheritSourceFilters ? { inheritSourceFilters: true } : {}),
        });
      } else {
        edges.push(null);
      }
    }
    let appearanceIndex = appearanceIndexByObject.get(slice.appearance);
    if (appearanceIndex === undefined) {
      const appearanceKey = JSON.stringify(slice.appearance, orderedSceneValue);
      appearanceIndex = appearanceIndexByKey.get(appearanceKey);
      if (appearanceIndex === undefined) {
        appearanceIndex = appearances.length;
        appearances.push(slice.appearance);
        appearanceIndexByKey.set(appearanceKey, appearanceIndex);
      }
      appearanceIndexByObject.set(slice.appearance, appearanceIndex);
    }
    if (slice.freezeId === undefined && !slice.continuity) {
      compactSlices.push([
        styleIndex,
        appearanceIndex,
        slice.start,
        slice.end,
        slice.sourceStart,
        slice.sourceEnd,
      ]);
    } else {
      const freezeIndex =
        slice.freezeId !== undefined
          ? internCompactString(freezeIds, freezeIdIndices, slice.freezeId)
          : null;
      compactSlices.push([
        styleIndex,
        appearanceIndex,
        slice.start,
        slice.end,
        slice.sourceStart,
        slice.sourceEnd,
        freezeIndex,
        slice.continuity ? 1 : 0,
      ]);
    }
  }

  return {
    appearances,
    ...(hasAnyEdgeConfig ? { edges } : {}),
    ...(freezeIds.length ? { freezeIds } : {}),
    slices: compactSlices,
    styleIds,
  };
}

/** Camera projection emits immutable region arrays; replacement invalidates their retained key. */
export type PreviewSceneKey = {
  content: string;
  camera: CameraKey;
  context: string;
  annotationSources: readonly string[];
  recordedCursor: ReviewCursorRecordedFacts | null;
};

export function reviewPreviewSceneKey(scene: PreviewScene, context?: unknown): PreviewSceneKey {
  let cameraKey = cameraKeys.get(scene.zoomRegions);
  if (cameraKey === undefined) {
    cameraKey = {
      value: JSON.stringify(
        scene.zoomRegions.map(({ cursorFocus, ...region }) => ({
          ...region,
          ...(cursorFocus
            ? { cursorFocus: { ...cursorFocus, path: undefined, observed: undefined } }
            : {}),
        })),
        orderedSceneValue
      ),
      paths: scene.zoomRegions.map((region) =>
        region.cursorFocus
          ? {
              path: cursorPathKey(region.cursorFocus.path),
              observed: region.cursorFocus.observed
                ? cursorPathKey(region.cursorFocus.observed)
                : undefined,
            }
          : null
      ),
    };
    cameraKeys.set(scene.zoomRegions, cameraKey);
  }
  const annotations = scene.annotationEffects;
  return {
    content: JSON.stringify(
      {
        ...scene,
        zoomRegions: undefined,
        recordedCursor: undefined,
        sourceStyles: compactSourceStyles(scene.sourceStyles),
        ...(annotations
          ? {
              annotationEffects: {
                ...annotations,
                snapshots: annotations.snapshots.map(
                  ({ source: _source, ...metadata }) => metadata
                ),
              },
            }
          : {}),
      },
      orderedSceneValue
    ),
    // Source strings already contain the complete resources; compare them without JSON escaping.
    annotationSources: annotations?.snapshots.map((snapshot) => snapshot.source) ?? [],
    camera: cameraKey,
    context: JSON.stringify(context, orderedSceneValue) ?? '',
    recordedCursor: scene.recordedCursor ?? null,
  };
}

/** Compare complete scene inputs without joining retained camera text on each frame. */
export function sameReviewPreviewSceneKey(left: PreviewSceneKey, right: PreviewSceneKey): boolean {
  return (
    sameCameraKey(left.camera, right.camera) &&
    left.content === right.content &&
    left.context === right.context &&
    left.recordedCursor === right.recordedCursor &&
    left.annotationSources.length === right.annotationSources.length &&
    left.annotationSources.every((source, index) => source === right.annotationSources[index])
  );
}

function sameCursorPathMetadata(
  left: CursorPath | undefined,
  right: CursorPath | undefined
): boolean {
  if (left === right) return true;
  if (!left || !right || left.segments !== right.segments) return false;
  const { segments: _leftSegments, ...leftMeta } = left;
  const { segments: _rightSegments, ...rightMeta } = right;
  return sameStructuredValue(leftMeta, rightMeta);
}

/** Compare camera region keys without re-serializing unchanged zoom regions. */
export function sameReviewPreviewCameraKey(left: PreviewSceneKey, right: PreviewSceneKey): boolean {
  return sameCameraKey(left.camera, right.camera);
}

/** Detect in-place zoom region scalar mutations without traversing immutable cursor segments. */
export function sameReviewPreviewZoomRegionScalars(
  left: PreviewScene['zoomRegions'],
  right: PreviewScene['zoomRegions']
): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    const { cursorFocus: leftFocus, ...leftRegion } = left[index]!;
    const { cursorFocus: rightFocus, ...rightRegion } = right[index]!;
    if (!sameStructuredValue(leftRegion, rightRegion)) return false;
    if (leftFocus === rightFocus) continue;
    if (!leftFocus || !rightFocus) return false;
    const { path: leftPath, observed: leftObserved, ...leftMeta } = leftFocus;
    const { path: rightPath, observed: rightObserved, ...rightMeta } = rightFocus;
    if (
      !sameStructuredValue(leftMeta, rightMeta) ||
      !sameCursorPathMetadata(leftPath, rightPath) ||
      !sameCursorPathMetadata(leftObserved, rightObserved)
    ) {
      return false;
    }
  }
  return true;
}

/** Admit recorder refreshes only when the path delta carries a changed observation. */
export function isRecordedCameraPathRefresh(
  left: PreviewSceneKey,
  right: PreviewSceneKey
): boolean {
  if (
    left.content !== right.content ||
    left.context !== right.context ||
    left.camera.value !== right.camera.value ||
    left.camera.paths.length !== right.camera.paths.length ||
    left.annotationSources.length !== right.annotationSources.length ||
    !left.annotationSources.every((source, index) => source === right.annotationSources[index])
  )
    return false;
  let observationsChanged = left.recordedCursor !== right.recordedCursor;
  for (let index = 0; index < left.camera.paths.length; index++) {
    const previous = left.camera.paths[index];
    const next = right.camera.paths[index];
    if (previous === next) continue;
    if (!previous || !next) return false;
    if (previous.path.metadata !== next.path.metadata) return false;
    if ((previous.observed === undefined) !== (next.observed === undefined)) return false;
    if (previous.observed && next.observed && previous.observed.metadata !== next.observed.metadata)
      return false;
    const observedChanged = previous.observed?.segments !== next.observed?.segments;
    if (previous.path.segments !== next.path.segments && !observedChanged) return false;
    if (observedChanged) observationsChanged = true;
  }
  return observationsChanged;
}

/** Disabled annotation instances do not participate in preparation or scene identity. */
export function activeReviewPreviewScene(source: PreviewScene): PreviewScene {
  const annotations = source.annotationEffects;
  const instances = annotations?.lane.enabled
    ? annotations.lane.instances.filter((instance) => instance.enabled)
    : [];
  const shapeClips = annotations?.lane.enabled
    ? annotations.lane.shapeClips?.filter((clip) => clip.enabled)
    : undefined;
  const textClips = annotations?.lane.enabled
    ? annotations.lane.textClips?.filter((clip) => clip.enabled && clip.text.trim())
    : undefined;
  const ids = new Set(instances.map((instance) => instance.snapshotId));
  return {
    ...source,
    ...(annotations
      ? {
          annotationEffects: {
            ...annotations,
            lane: {
              enabled: annotations.lane.enabled,
              instances,
              ...(shapeClips?.length ? { shapeClips } : {}),
              ...(textClips?.length ? { textClips } : {}),
            },
            snapshots: annotations.snapshots.filter((snapshot) => ids.has(snapshot.id)),
          },
        }
      : {}),
  };
}

/** Compare authored source-filter stacks using the scene key's canonical object ordering. */
function sameReviewPreviewSourceFilters(
  left: PreviewScene['sourceFilters'],
  right: PreviewScene['sourceFilters']
): boolean {
  return (
    left === right ||
    JSON.stringify(left ?? null, orderedSceneValue) ===
      JSON.stringify(right ?? null, orderedSceneValue)
  );
}

type NativeGraphic = ReviewAnnotationTextClip | ReviewShapeClip;

function sameGraphicLayer(original: NativeGraphic, next: NativeGraphic) {
  if (
    original.id !== next.id ||
    original.order !== next.order ||
    original.graphicTrack !== next.graphicTrack ||
    original.binding !== next.binding ||
    original.start !== next.start ||
    original.end !== next.end ||
    original.layerStyle ||
    next.layerStyle
  )
    return false;
  if ('kind' in next)
    return (
      'kind' in original &&
      original.kind === next.kind &&
      original.fill === next.fill &&
      original.opacity === next.opacity &&
      original.sourceX === undefined &&
      next.sourceX === undefined
    );
  return (
    !('kind' in original) &&
    !original.parent &&
    !next.parent &&
    original.attachment === next.attachment &&
    original.text === next.text &&
    original.color === next.color &&
    sameStructuredValue(original.appearance, next.appearance)
  );
}

/** A position change need not clone a long unchanged motion curve or its time anchors. */
function captureGraphicLayers<T extends NativeGraphic>(
  originals: T[] = [],
  prepared: T[] = [],
  drafts: T[] = []
) {
  if (drafts.length !== originals.length || drafts.length !== prepared.length) return null;
  const result: T[] = [];
  for (const [index, next] of drafts.entries()) {
    const original = originals[index]!;
    const snapshot = prepared[index]!;
    if (next.id !== snapshot.id || !sameGraphicLayer(original, next)) return null;
    if (next === original) {
      result.push(snapshot);
      continue;
    }
    const pose: T = { ...next };
    for (const key of Object.keys(next) as (keyof T)[]) {
      const value = next[key];
      if (value && typeof value === 'object')
        pose[key] = value === original[key] ? snapshot[key] : structuredClone(value);
    }
    result.push(pose);
  }
  return result;
}

/** Keep the captured camera and media isolated while rebinding native graphics. */
export function captureReviewGraphicsMove(
  baseline: PreviewScene,
  captured: PreviewScene,
  next: PreviewScene
): PreviewScene | null {
  const { annotationEffects: before, ...context } = baseline;
  const { annotationEffects: after, ...nextContext } = next;
  const annotations = captured.annotationEffects;
  if (
    !before?.lane.enabled ||
    !after?.lane.enabled ||
    !annotations?.lane.enabled ||
    before.lane.trackMattes?.size ||
    after.lane.trackMattes?.size ||
    before.segments !== after.segments ||
    before.snapshots !== after.snapshots ||
    !sameStructuredValue(context, nextContext) ||
    !sameStructuredValue(before.lane.instances, after.lane.instances)
  )
    return null;

  const originals = activeReviewPreviewScene(baseline).annotationEffects!.lane;
  const draft = activeReviewPreviewScene(next).annotationEffects!.lane;
  if (
    !sameStructuredValue(originals.instances, annotations.lane.instances) ||
    originals.instances.some((instance) => instance.layerStyle)
  )
    return null;
  const shapeClips = captureGraphicLayers(
    originals.shapeClips,
    annotations.lane.shapeClips,
    draft.shapeClips
  );
  const textClips = captureGraphicLayers(
    originals.textClips,
    annotations.lane.textClips,
    draft.textClips
  );
  if (!shapeClips || !textClips || (!shapeClips.length && !textClips.length)) return null;
  return {
    ...captured,
    annotationEffects: {
      ...annotations,
      lane: {
        ...annotations.lane,
        ...(shapeClips.length ? { shapeClips } : {}),
        ...(textClips.length ? { textClips } : {}),
      },
    },
  };
}

/** Compare base and interval source-filter stacks without re-preparing unchanged bitmaps. */
export function sameReviewPreviewSceneSourceFilters(
  left: Pick<PreviewScene, 'sourceFilters' | 'sourceStyles'>,
  right: Pick<PreviewScene, 'sourceFilters' | 'sourceStyles'>
): boolean {
  if (!sameReviewPreviewSourceFilters(left.sourceFilters, right.sourceFilters)) return false;
  const leftSlices = left.sourceStyles ?? [];
  const rightSlices = right.sourceStyles ?? [];
  if (leftSlices.length !== rightSlices.length) return false;
  return leftSlices.every((slice, index) =>
    sameReviewPreviewSourceFilters(
      slice.appearance.sourceFilters,
      rightSlices[index]?.appearance.sourceFilters
    )
  );
}

/** Scene edits can keep the prepared base assets and annotation runtime. */
export function reviewPreviewPreparationKey(
  scene: PreviewScene,
  dimensions: PreviewSceneDimensions,
  spatial: boolean
): string {
  const annotationEffects = scene.annotationEffects;
  return JSON.stringify(
    [
      {
        ...scene,
        // The window shadow is painted per frame. Its color and strength do not
        // change the prepared image, layout, fonts or annotation programs.
        background: scene.background.enabled
          ? { ...scene.background, layout: { ...scene.background.layout, shadow: undefined } }
          : scene.background,
        sourceFilters: undefined,
        sourceStyles: undefined,
        recordedCursor: undefined,
        zoomRegions: [],
        ...(annotationEffects
          ? {
              annotationEffects: {
                ...annotationEffects,
                snapshots: annotationEffects.snapshots.map(
                  ({ source: _source, ...metadata }) => metadata
                ),
                lane: {
                  enabled: annotationEffects.lane.enabled,
                  instances: annotationEffects.lane.instances.map(
                    ({ transform: _transform, controls: _controls, anchors: _anchors, ...rest }) =>
                      rest
                  ),
                },
              },
            }
          : {}),
      },
      dimensions,
      spatial,
    ],
    orderedSceneValue
  );
}
