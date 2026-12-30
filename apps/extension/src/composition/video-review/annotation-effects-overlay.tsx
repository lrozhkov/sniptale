import { ReviewAnnotationTextOverlay } from './annotation-text-overlay';
import { graphicContours, graphicPlanes } from './graphic-transform';
import {
  previewHandles,
  PreviewGrip,
  selectionBorder,
  selectionColor,
  type BoxGrip,
} from './preview-selection';
import { shapePose } from './preview-transform';
import { measureReviewAnnotationBody } from '../../workflows/video-review/annotation-body-bounds';
import { createEffectRuntimeSandboxExecutor } from '../../workflows/video/effect-runtime-sandbox';
import { resolveReviewAnnotationEffectControls } from '../../features/video/review/annotation-effects/layout';
import { animationRuntimeDuration } from '../../contracts/effect-runtime/animation';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type PointerEvent,
} from 'react';
import { type AnimationTemplate } from '@sniptale/runtime-contracts/animation-template';
import { resolveEffectLocaleText } from '@sniptale/runtime-contracts/effect-controls';
import { translate, useAppLocale } from '../../platform/i18n';
import {
  graphicAttachment,
  type ReviewAnnotationEffect,
  type ReviewAnnotationEffectSnapshot,
  type ReviewShapeClip,
} from '../../features/video/review/annotation-effects/types';
import { readReviewAnnotationEffectDocument } from '../../features/video/review/annotation-effects/validation';
import {
  projectReviewAnnotationEffect,
  resolveReviewAnnotationTextTime,
  sampleReviewAnnotationEffect,
} from '../../features/video/review/annotation-effects/timing';
import { sampleRectangle } from '../../features/video/project/motion/rectangle';
import { graphicName } from './graphic-kind';
import { deferReviewGesture } from './note-transitions';
import { listenForOverlayDragKeys } from './timeline-drag';
import type { CameraScreenPanel } from '../../features/video/project/camera/split';
import {
  applyShapePose,
  applyReviewShapeMove,
  isPointInReviewAnnotationSplitClip,
  reviewAnnotationCanonicalPointer,
  reviewAnnotationLayerStep,
  reviewAnnotationBodyGeometry,
  reviewAnnotationClipPolygons,
  reviewAnnotationSplitScreenTransform,
  reviewShapeSelectionBounds,
  reviewShapeMagnetTargets,
  setReviewAnnotationBodyBounds,
  reviewAnnotationBodyMeasurementKey,
  previewReviewAnnotationDrag,
  reviewAnnotationPlanePoint,
  snapReviewShapeMove,
  unprojectReviewAnnotationSplitPoint,
  type ReviewAnnotationGeometry,
} from './annotation-effects-geometry';
import { LiveRegionArea, type LiveAreaView } from './live-region-area';
import type { ReviewAnnotationControls } from './annotation-effects-editor';

import {
  reviewAnnotationMagnetTargets,
  snapReviewAnnotation,
  type AnnotationMagnetGuide,
  type AnnotationMagnetLocks,
} from './annotation-effects-magnets';

type Point = { x: number; y: number };
export type ReviewAnnotationEditing = ReviewAnnotationControls & {
  liveView?: LiveAreaView;
  snapshots: readonly ReviewAnnotationEffectSnapshot[];
  magnetEnabled?: boolean;
  onSelect(id: string): void;
};
type InstanceDrag = {
  target: 'instance';
  instance: ReviewAnnotationEffect;
  document: AnimationTemplate;
  geometry: ReviewAnnotationGeometry;
  splitScreen?: CameraScreenPanel | null | undefined;
  start: Point;
  point: Point;
  kind: Parameters<typeof previewReviewAnnotationDrag>[0]['kind'];
  node: SVGSVGElement;
  pointerId: number;
  admission: ReturnType<typeof deferReviewGesture> | null;
  ended: boolean;
  ready: boolean;
  moved: boolean;
  modifiers?: { ctrlKey: boolean; shiftKey: boolean };
  disableSnap?: boolean;
  targets: ReturnType<typeof reviewAnnotationMagnetTargets>;
  locks: AnnotationMagnetLocks;
};

type ShapeDrag = {
  target: 'shape';
  clip: ReviewShapeClip;
  at: number;
  geometry: ReviewAnnotationGeometry;
  splitScreen?: CameraScreenPanel | null | undefined;
  start: Point;
  startClient: Point;
  point: Point;
  kind: 'move' | BoxGrip;
  node: SVGSVGElement;
  pointerId: number;
  admission: ReturnType<typeof deferReviewGesture> | null;
  ended: boolean;
  ready: boolean;
  moved: boolean;
  modifiers?: { ctrlKey: boolean; shiftKey: boolean };
  disableSnap?: boolean;
  targets: { x: number[]; y: number[] };
  locks: AnnotationMagnetLocks;
};

type Drag = InstanceDrag | ShapeDrag;

function readKeyboardNudgeStep(
  event: ReactKeyboardEvent<SVGElement>
): { step: number; delta: Point } | null {
  const step = event.shiftKey ? 10 : 1;
  switch (event.key) {
    case 'ArrowLeft':
      return { step, delta: { x: -step, y: 0 } };
    case 'ArrowRight':
      return { step, delta: { x: step, y: 0 } };
    case 'ArrowUp':
      return { step, delta: { x: 0, y: -step } };
    case 'ArrowDown':
      return { step, delta: { x: 0, y: step } };
    default:
      return null;
  }
}

const SHAPE_DRAG_THRESHOLD_PX = 3;

type BodyBounds = { x: number; y: number; width: number; height: number };

const BODY_MEASUREMENT_COALESCE_MS = 120;

function sameBodyBounds(first: BodyBounds, second: BodyBounds): boolean {
  return (
    first.x === second.x &&
    first.y === second.y &&
    first.width === second.width &&
    first.height === second.height
  );
}

/** Only interaction geometry is SVG; the existing prepared compositor owns effect pixels. */
export function ReviewAnnotationOverlay({
  binding,
  geometry,
  size,
  splitScreen,
}: {
  binding: ReviewAnnotationEditing;
  geometry: ReviewAnnotationGeometry;
  size: { width: number; height: number };
  splitScreen?: CameraScreenPanel | null | undefined;
}) {
  const locale = useAppLocale();
  const clipId = useId();
  const latest = useRef(binding);
  latest.current = binding;
  const drag = useRef<Drag | null>(null);
  const [movement, setMovement] = useState<ReviewAnnotationEffect | null>(null);
  const channel = binding.editor.movement;
  useEffect(
    () =>
      channel?.subscribe((value) => {
        setMovement(value);
      }),
    [channel]
  );
  const [guides, setGuides] = useState<AnnotationMagnetGuide[]>([]);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragCursor, setDragCursor] = useState('grabbing');
  const [activeGrip, setActiveGrip] = useState<Drag['kind'] | null>(null);
  const previewLatest = useRef<(current: Drag) => void>(() => undefined);
  const parsedDocuments = useRef(
    new Map<string, { source: string; document: AnimationTemplate | null }>()
  );
  const documents = useMemo(() => {
    const result = new Map<string, AnimationTemplate | null>();
    for (const snapshot of binding.snapshots) {
      let cached = parsedDocuments.current.get(snapshot.id);
      if (!cached || cached.source !== snapshot.source) {
        cached = {
          source: snapshot.source,
          document: readReviewAnnotationEffectDocument(snapshot.source, snapshot.sha256),
        };
        parsedDocuments.current.set(snapshot.id, cached);
      }
      result.set(snapshot.id, cached.document);
    }
    for (const id of parsedDocuments.current.keys())
      if (!result.has(id)) parsedDocuments.current.delete(id);
    return result;
  }, [binding.snapshots]);
  const [, refreshBody] = useState(0);
  const bodyCache = useRef(binding.editor.bodyMeasurements);
  bodyCache.current = binding.editor.bodyMeasurements;
  const bodyExecutor = useRef<ReturnType<typeof createEffectRuntimeSandboxExecutor> | null>(null);
  const appliedBodyBounds = useRef(
    new Map<string, { document: AnimationTemplate; bounds: BodyBounds }>()
  );
  useEffect(
    () => () => {
      bodyExecutor.current?.dispose();
      bodyExecutor.current = null;
    },
    []
  );
  const selectedBody = binding.editor.previewLane?.instances.find(
    (item) => item.id === binding.selectedId
  );
  const bodyDocument = selectedBody && documents.get(selectedBody.snapshotId);
  const bodyControls =
    selectedBody && bodyDocument
      ? resolveReviewAnnotationEffectControls(
          bodyDocument,
          selectedBody,
          geometry[selectedBody.attachment]
        )
      : null;
  const bodyKey =
    selectedBody && bodyControls
      ? reviewAnnotationBodyMeasurementKey(selectedBody, bodyControls)
      : null;
  const cachedBody = bodyKey ? bodyCache.current.get(bodyKey) : undefined;
  if (selectedBody && bodyDocument && cachedBody)
    setReviewAnnotationBodyBounds(bodyDocument, selectedBody.id, cachedBody);
  const bodyId = selectedBody?.id;
  const bodyGesture = binding.editor.gestureId;
  const bodyRequest = useRef({
    instance: selectedBody,
    document: bodyDocument,
    controls: bodyControls,
    key: bodyKey,
    snapshot: binding.snapshots.find((item) => item.id === selectedBody?.snapshotId),
  });
  bodyRequest.current = {
    instance: selectedBody,
    document: bodyDocument,
    controls: bodyControls,
    key: bodyKey,
    snapshot: binding.snapshots.find((item) => item.id === selectedBody?.snapshotId),
  };
  useEffect(() => {
    // Content key, immutable document, identity and gesture phase own this asynchronous measurement.
    // Root rerenders must not abort/restart it merely because their binding objects changed.
    const { instance, document, controls, key, snapshot } = bodyRequest.current;
    if (
      !instance ||
      !document ||
      !controls ||
      !key ||
      bodyGesture ||
      typeof OffscreenCanvas === 'undefined'
    )
      return;
    const applyMeasuredBounds = (bounds: BodyBounds, notifyEditor: boolean) => {
      const previous = appliedBodyBounds.current.get(instance.id);
      const unchanged =
        previous !== undefined &&
        previous.document === document &&
        sameBodyBounds(previous.bounds, bounds);
      appliedBodyBounds.current.set(instance.id, { document, bounds });
      setReviewAnnotationBodyBounds(document, instance.id, bounds);
      if (unchanged) return;
      refreshBody((value) => value + 1);
      if (notifyEditor) latest.current.editor.refreshBodyGeometry();
    };
    const cached = bodyCache.current.get(key);
    if (cached) {
      applyMeasuredBounds(cached, false);
      return;
    }
    if (!snapshot) return;
    const controller = new AbortController();
    // Coalesce rapid committed control edits and reuse one lazily created overlay sandbox executor.
    const timer = window.setTimeout(() => {
      if (controller.signal.aborted) return;
      const executor = (bodyExecutor.current ??= createEffectRuntimeSandboxExecutor({
        compositionBackend: 'gpu-preview',
      }));
      void measureReviewAnnotationBody({
        executor,
        snapshot,
        document,
        controls,
        signal: controller.signal,
      })
        .then((bounds) => {
          if (!bounds || controller.signal.aborted) return;
          if (bodyCache.current.size >= 32) bodyCache.current.clear();
          bodyCache.current.set(key, bounds);
          applyMeasuredBounds(bounds, true);
        })
        .catch(() => undefined);
    }, BODY_MEASUREMENT_COALESCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [bodyDocument, bodyKey, bodyId, bodyGesture]);

  const cancel = () => {
    const current = drag.current;
    drag.current = null;
    setDraggingId(null);
    setActiveGrip(null);
    setGuides([]);
    current?.admission?.cancel();
    if (current?.ready) latest.current.editor.cancelGesture();
    if (current?.node.hasPointerCapture(current.pointerId))
      current.node.releasePointerCapture(current.pointerId);
  };
  useEffect(() => {
    return listenForOverlayDragKeys(drag, cancel, (current, event) => {
      const bypass = (event.key === 'Control' || event.key === 'Meta') && event.type === 'keydown';
      current.modifiers = {
        ctrlKey: event.ctrlKey || event.metaKey || bypass,
        shiftKey: event.shiftKey,
      };
      previewLatest.current(current);
    });
  }, []);
  const magnetEnabled = Boolean(binding.magnetEnabled);
  useEffect(() => {
    const current = drag.current;
    if (!current || !current.ready || current.ended || current.kind !== 'move') return;
    previewLatest.current(current);
  }, [magnetEnabled]);
  const preview = (current: Drag) => {
    if (!current.ready) return;
    const dragSplit = reviewAnnotationSplitScreenTransform(
      current.geometry.viewport,
      current.splitScreen
    );
    const effectiveSize = dragSplit
      ? { width: size.width * dragSplit.sx, height: size.height * dragSplit.sy }
      : size;
    if (current.target === 'shape') {
      if (!current.moved) return;
      const plane = current.geometry[graphicAttachment(current.clip)];
      if (current.kind !== 'move') {
        const { clip, at, kind, start, point, modifiers } = current;
        const pose = shapePose(
          sampleRectangle(clip, clip, at),
          plane,
          kind,
          start,
          point,
          clip.kind === 'line' || clip.kind === 'arrow',
          modifiers
        );
        latest.current.editor.previewGesture(applyShapePose(clip, at, pose));
        return;
      }
      const dx = (current.point.x - current.start.x) / plane.width;
      const dy = (current.point.y - current.start.y) / plane.height;
      if (!current.disableSnap) {
        const snapped = snapReviewShapeMove({
          clip: current.clip,
          at: current.at,
          dx,
          dy,
          geometry: current.geometry,
          size: effectiveSize,
          targets: current.targets,
          locks: current.locks,
          active: Boolean(latest.current.magnetEnabled) && !current.modifiers?.ctrlKey,
        });
        current.locks = snapped.locks;
        setGuides((previous) =>
          previous.length === 0 && snapped.guides.length === 0 ? previous : snapped.guides
        );
        latest.current.editor.previewGesture(snapped.clip);
      } else {
        latest.current.editor.previewGesture(
          applyReviewShapeMove(current.clip, current.at, dx, dy)
        );
      }
      return;
    }
    const movement = previewReviewAnnotationDrag(current);
    if (movement) current.moved = true;
    if (!movement && typeof current.kind === 'object' && 'anchor' in current.kind) {
      if (
        current.moved &&
        current.point.x === current.start.x &&
        current.point.y === current.start.y &&
        current.instance.anchors
      ) {
        current.moved = false;
        latest.current.editor.previewGesture({ anchors: current.instance.anchors });
      }
      return;
    }
    const patch =
      movement ?? (current.moved ? { transform: current.instance.transform } : undefined);
    if (patch?.transform && current.kind === 'move' && !current.disableSnap) {
      const snapped = snapReviewAnnotation({
        instance: { ...current.instance, transform: patch.transform },
        document: current.document,
        geometry: current.geometry,
        size: effectiveSize,
        targets: current.targets,
        locks: current.locks,
        enabled: Boolean(latest.current.magnetEnabled) && !current.modifiers?.ctrlKey,
      });
      current.locks = snapped.locks;
      setGuides((previous) =>
        previous.length === 0 && snapped.guides.length === 0 ? previous : snapped.guides
      );
      patch.transform = snapped.transform;
    }
    if (patch) {
      const editor = latest.current.editor;
      if (!(patch.transform && editor.previewMovement?.(patch.transform)))
        editor.previewGesture(patch);
    }
  };
  previewLatest.current = preview;
  const readActiveInstances = () =>
    (binding.editor.previewLane?.instances ?? []).flatMap((peer) => {
      const doc = documents.get(peer.snapshotId);
      return doc &&
        sampleReviewAnnotationEffect(
          projectReviewAnnotationEffect(peer, binding.segments),
          animationRuntimeDuration(doc),
          binding.time
        )
        ? [{ instance: peer, document: doc }]
        : [];
    });
  const selectByKeyboard = (event: ReactKeyboardEvent<SVGElement>, id: string): boolean => {
    if (event.key !== 'Enter' && event.key !== ' ') return false;
    event.preventDefault();
    if (binding.beforeAction) binding.beforeAction(() => binding.onSelect(id));
    else binding.onSelect(id);
    return true;
  };
  const startOverlayDrag = (
    current: Drag,
    id: string,
    kind: Drag['kind'],
    event: PointerEvent<SVGElement>
  ) => {
    drag.current = current;
    setDraggingId(id);
    setActiveGrip(kind);
    setDragCursor(
      kind === 'move' || kind === 'rotate' ? 'grabbing' : event.currentTarget.style.cursor
    );
    current.node.setPointerCapture(event.pointerId);
    current.admission = deferReviewGesture(binding.beforeAction, () => {
      if (drag.current !== current) return;
      latest.current.onSelect(id);
      const interrupt = () => {
        if (drag.current === current && !current.ended) cancel();
      };
      if (!latest.current.editor.beginGesture(id, 'placement', interrupt)) {
        cancel();
        return;
      }
      current.ready = true;
      preview(current);
    });
  };
  const prepareOverlayDrag = (
    event: PointerEvent<SVGElement>,
    attachment: ReviewAnnotationEffect['attachment']
  ) => {
    if (event.button !== 0 || binding.busy || binding.editor.pending || drag.current) return null;
    const node = event.currentTarget.ownerSVGElement;
    if (!node) return null;
    const raw = reviewAnnotationCanonicalPointer(node, geometry, event);
    if (!raw || !isPointInReviewAnnotationSplitClip(geometry.viewport, splitScreen, raw))
      return null;
    const canonical = unprojectReviewAnnotationSplitPoint(geometry.viewport, splitScreen, raw);
    const start = canonical && reviewAnnotationPlanePoint(geometry, attachment, canonical);
    if (!start) return null;
    event.preventDefault();
    event.stopPropagation();
    return {
      geometry,
      splitScreen,
      start,
      point: start,
      node,
      pointerId: event.pointerId,
      admission: null,
      ended: false,
      ready: false,
      moved: false,
      modifiers: { ctrlKey: event.ctrlKey || event.metaKey, shiftKey: event.shiftKey },
      locks: {},
    };
  };
  const begin = (
    event: PointerEvent<SVGElement>,
    instance: ReviewAnnotationEffect,
    document: AnimationTemplate,
    kind: InstanceDrag['kind']
  ) => {
    const pointer = prepareOverlayDrag(event, instance.attachment);
    if (!pointer) return;
    const current: InstanceDrag = {
      ...pointer,
      target: 'instance',
      instance: structuredClone(instance),
      document,
      kind,
      targets: reviewAnnotationMagnetTargets(instance, readActiveInstances(), geometry),
    };
    startOverlayDrag(current, instance.id, kind, event);
  };
  const beginShape = (
    event: PointerEvent<SVGElement>,
    clip: ReviewShapeClip,
    at: number,
    kind: ShapeDrag['kind'] = 'move'
  ) => {
    if (clip.fullFrame) return;
    const pointer = prepareOverlayDrag(event, graphicAttachment(clip));
    if (!pointer) return;
    const activeShapes = (binding.editor.previewLane?.shapeClips ?? []).flatMap((peer) => {
      if (!peer.enabled || peer.fullFrame) return [];
      const clock = resolveReviewAnnotationTextTime(peer, binding.time, binding.segments);
      if (!clock) return [];
      const frame = sampleRectangle(peer, peer, clock.elapsed);
      return frame.opacity > 0 ? [{ clip: peer, frame }] : [];
    });
    const activeInstances = readActiveInstances();
    const current: ShapeDrag = {
      ...pointer,
      target: 'shape',
      clip: structuredClone(clip),
      at,
      startClient: { x: event.clientX, y: event.clientY },
      kind,
      targets: reviewShapeMagnetTargets(clip, activeShapes, activeInstances, geometry),
    };
    startOverlayDrag(current, clip.id, kind, event);
  };
  const keyboard = (
    event: ReactKeyboardEvent<SVGElement>,
    instance: ReviewAnnotationEffect,
    document: AnimationTemplate,
    kind: InstanceDrag['kind'],
    point: Point
  ) => {
    if (binding.busy || binding.editor.pending) return;
    if (selectByKeyboard(event, instance.id)) return;
    const nudge = readKeyboardNudgeStep(event);
    if (!nudge) return;
    const node = event.currentTarget.ownerSVGElement;
    const start = reviewAnnotationPlanePoint(geometry, instance.attachment, point);
    if (!node || !start) return;
    event.preventDefault();
    event.stopPropagation();
    const { step, delta } = nudge;
    let next = { x: start.x + delta.x, y: start.y + delta.y };
    if (geometry.layer && kind !== 'rotate') {
      const end = reviewAnnotationLayerStep(geometry.layer, point, delta);
      const plane = end && reviewAnnotationPlanePoint(geometry, instance.attachment, end);
      if (!plane) return;
      next = plane;
    }
    if (kind === 'rotate') {
      const center = reviewAnnotationBodyGeometry(instance, document, geometry)?.center;
      if (!center) return;
      const cx = center.x,
        cy = center.y;
      const angle =
        ((event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -step : step) * Math.PI) / 180;
      const dx = start.x - cx,
        dy = start.y - cy;
      next = {
        x: cx + dx * Math.cos(angle) - dy * Math.sin(angle),
        y: cy + dx * Math.sin(angle) + dy * Math.cos(angle),
      };
    }
    const current: InstanceDrag = {
      target: 'instance',
      instance: structuredClone(instance),
      document,
      geometry,
      start,
      point: next,
      kind,
      node,
      pointerId: 0,
      admission: null,
      ended: true,
      ready: true,
      moved: true,
      disableSnap: true,
      locks: {},
      targets: { x: [], y: [] },
    };
    const edit = () => {
      if (!latest.current.editor.beginGesture(instance.id)) return;
      latest.current.onSelect(instance.id);
      preview(current);
      void latest.current.editor.commitGesture();
    };
    (binding.beforeAction ?? ((action) => action()))(edit);
  };
  const keyboardShape = (
    event: ReactKeyboardEvent<SVGElement>,
    clip: ReviewShapeClip,
    at: number,
    center: Point,
    grip?: BoxGrip
  ) => {
    if (binding.busy || binding.editor.pending) return;
    if (selectByKeyboard(event, clip.id)) return;
    if (clip.fullFrame) return;
    const nudge = readKeyboardNudgeStep(event);
    if (!nudge) return;
    event.preventDefault();
    event.stopPropagation();
    const { delta } = nudge;
    const attachment = graphicAttachment(clip);
    const plane = geometry[attachment];
    const end = geometry.layer
      ? reviewAnnotationLayerStep(geometry.layer, center, delta)
      : { x: center.x + delta.x, y: center.y + delta.y };
    const start = reviewAnnotationPlanePoint(geometry, attachment, center);
    const point = end && reviewAnnotationPlanePoint(geometry, attachment, end);
    if (!start || !point) return;
    const dx = (point.x - start.x) / plane.width;
    const dy = (point.y - start.y) / plane.height;
    const frame = sampleRectangle(clip, clip, at);
    const nextClip =
      grip === undefined
        ? applyReviewShapeMove(clip, at, dx, dy)
        : applyShapePose(
            clip,
            at,
            grip === 'rotate'
              ? { rotation: frame.rotation + (delta.x || delta.y) }
              : shapePose(
                  frame,
                  plane,
                  grip,
                  start,
                  point,
                  clip.kind === 'line' || clip.kind === 'arrow'
                )
          );
    const edit = () => {
      if (!latest.current.editor.beginGesture(clip.id)) return;
      latest.current.onSelect(clip.id);
      latest.current.editor.previewGesture(nextClip);
      void latest.current.editor.commitGesture();
    };
    (binding.beforeAction ?? ((action) => action()))(edit);
  };
  const updatePointer = (event: PointerEvent<SVGSVGElement>) => {
    const current = drag.current;
    if (!current || current.ended || current.pointerId !== event.pointerId) return false;
    const raw = reviewAnnotationCanonicalPointer(current.node, current.geometry, event);
    const canonical =
      raw &&
      unprojectReviewAnnotationSplitPoint(current.geometry.viewport, current.splitScreen, raw);
    if (!canonical) return false;
    const clip = current.target === 'shape' ? current.clip : current.instance;
    const point = reviewAnnotationPlanePoint(current.geometry, graphicAttachment(clip), canonical);
    if (!point) return false;
    const ctrlKey = event.ctrlKey || event.metaKey;
    if (
      point.x === current.point.x &&
      point.y === current.point.y &&
      !!current.modifiers?.ctrlKey === ctrlKey &&
      !!current.modifiers?.shiftKey === event.shiftKey
    )
      return true;
    current.point = point;
    current.modifiers = { ctrlKey, shiftKey: event.shiftKey };
    if (current.target === 'shape' && !current.moved)
      current.moved =
        Math.hypot(event.clientX - current.startClient.x, event.clientY - current.startClient.y) >=
        SHAPE_DRAG_THRESHOLD_PX;
    preview(current);
    return true;
  };
  const finish = () => {
    const current = drag.current;
    if (!current || current.ended) return;
    current.ended = true;
    setDraggingId(null);
    setActiveGrip(null);
    setGuides([]);
    if (current.node.hasPointerCapture(current.pointerId))
      current.node.releasePointerCapture(current.pointerId);
    current.admission?.commit(() => {
      if (drag.current !== current) return;
      drag.current = null;
      if (!current.moved) latest.current.editor.cancelGesture();
      else void latest.current.editor.commitGesture();
    });
  };
  const { window: clip, crop: cropClip } = useMemo(
    () => reviewAnnotationClipPolygons(geometry),
    [geometry]
  );
  const contentClipPath = `url(#${clipId}${cropClip ? '-crop' : ''})`;
  const splitTransform = reviewAnnotationSplitScreenTransform(geometry.viewport, splitScreen);
  const displayWidth = Math.max(1, size.width * (splitTransform?.sx ?? 1));
  const displayHeight = Math.max(1, size.height * (splitTransform?.sy ?? 1));
  const plane = previewHandles(geometry.viewport, { width: displayWidth, height: displayHeight });
  const overlayBody = (
    <>
      <g
        data-ui="gallery.videoReview.annotationMagnetGuides"
        stroke="var(--sniptale-color-canvas-magnet, #9854d8)"
        strokeWidth={1}
        strokeDasharray="4 3"
      >
        {guides.map((guide, index) => (
          <line
            key={index}
            x1={guide.start.x}
            y1={guide.start.y}
            x2={guide.end.x}
            y2={guide.end.y}
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </g>
      {(() => {
        const disabled = binding.busy || binding.editor.pending;
        const items: Array<
          | { kind: 'text'; order: number; id: string; viewport: boolean }
          | { kind: 'instance'; order: number; entry: ReviewAnnotationEffect }
          | {
              kind: 'shape';
              order: number;
              clip: ReviewShapeClip;
              at: number;
              frame: ReturnType<typeof sampleRectangle>;
            }
        > = [];
        for (const entry of binding.editor.previewLane?.instances ?? []) {
          items.push({ kind: 'instance', order: entry.order, entry });
        }
        if (binding.editor.previewLane?.enabled && !binding.liveView?.source) {
          for (const clip of binding.editor.previewLane.textClips ?? []) {
            if (
              clip.enabled &&
              resolveReviewAnnotationTextTime(clip, binding.time, binding.segments)
            )
              items.push({
                kind: 'text',
                order: clip.order,
                id: clip.id,
                viewport: clip.attachment !== 'content',
              });
          }
          for (const entry of binding.editor.previewLane.shapeClips ?? []) {
            if (!entry.enabled || entry.fullFrame) continue;
            const clock = resolveReviewAnnotationTextTime(entry, binding.time, binding.segments);
            if (!clock) continue;
            const frame = sampleRectangle(entry, entry, clock.elapsed);
            if (frame.opacity <= 0) continue;
            items.push({
              kind: 'shape',
              order: entry.order,
              clip: entry,
              at: clock.elapsed,
              frame,
            });
          }
        }
        // Cover is always above blur. Both are part of the recording below all other graphics.
        const layer = (item: (typeof items)[number]) => {
          if (item.kind === 'shape' && item.clip.privacy)
            return item.clip.privacy.mode === 'blur' ? 0 : 1;
          const viewport =
            item.kind === 'text'
              ? item.viewport
              : item.kind === 'shape' || item.entry.attachment === 'viewport';
          return viewport ? 3 : 2;
        };
        items.sort((a, b) => layer(a) - layer(b) || a.order - b.order);
        let controls: ReactNode = null;
        const bodies = items.map((item) => {
          if (item.kind === 'text')
            return (
              <ReviewAnnotationTextOverlay
                key={item.id}
                binding={binding}
                geometry={geometry}
                size={size}
                bodyId={item.id}
              />
            );
          if (item.kind === 'shape') {
            const { clip: shapeClip, at, frame } = item;
            const shapeBounds = reviewShapeSelectionBounds(shapeClip, frame, geometry);
            if (!shapeBounds) return null;
            const { box, center, arrowSize, radius, strokeWidth, corners } = shapeBounds;
            const clipPath = shapeClip.privacy ? contentClipPath : undefined;
            const connector = shapeClip.kind === 'line' || shapeClip.kind === 'arrow';
            const selected = binding.selectedId === shapeClip.id;
            const points =
              selected || shapeClip.privacy ? corners.map((p) => p.x + ',' + p.y).join(' ') : '';
            const liveBox = selected && shapeClip.sourceX !== undefined && !!binding.liveView;
            const shapeLocked =
              shapeClip.graphicTrack === null && !!binding.editor.lane?.canvasGraphics?.locked;
            const cursor =
              disabled || shapeLocked
                ? 'default'
                : draggingId === shapeClip.id
                  ? 'grabbing'
                  : 'grab';
            const sharedProps = {
              ref: (node: SVGElement | null) => {
                if (node) graphicContours.set(node, shapeBounds.ink);
              },
              'data-shape-id': shapeClip.id,
              'data-shape-kind': shapeClip.kind,
              role: 'button' as const,
              tabIndex: binding.busy ? -1 : 0,
              'aria-label': graphicName(shapeClip),
              'aria-pressed': selected,
              'aria-disabled': disabled || shapeLocked,
              style: { cursor },
              onPointerDown: (event: PointerEvent<SVGElement>) => beginShape(event, shapeClip, at),
              onKeyDown: (event: ReactKeyboardEvent<SVGElement>) =>
                keyboardShape(event, shapeClip, at, center),
            };
            const halfW = box.width / 2;
            const halfH = box.height / 2;
            const connectorHitWidth = Math.max(
              14,
              (strokeWidth * displayHeight) / Math.max(1, geometry.viewport.height) + 8
            );
            const arrowTailX = halfW - arrowSize;
            const arrowPoints = `${halfW},0 ${arrowTailX},${-arrowSize / 2} ${arrowTailX},${arrowSize / 2}`;
            const shaftEnd =
              shapeClip.kind === 'arrow' ? Math.max(-halfW, halfW - arrowSize * 0.65) : halfW;
            if (selected)
              controls = (
                <g clipPath={clipPath}>
                  {!liveBox && !connector && (
                    <polygon
                      points={points}
                      fill="none"
                      stroke={selectionColor}
                      strokeWidth={selectionBorder}
                      vectorEffect="non-scaling-stroke"
                      pointerEvents="none"
                    />
                  )}
                  {!disabled &&
                    !shapeLocked &&
                    plane
                      .box(corners, connector ? 'connector' : 'shape')
                      .filter((handle) => !liveBox || handle.grip === 'rotate')
                      .map((handle) => (
                        <PreviewGrip
                          key={handle.grip}
                          plane={plane}
                          point={handle.point}
                          kind={handle.style}
                          hit={handle.hit}
                          angle={handle.angle}
                          cursor={handle.cursor}
                          data-handle={
                            handle.grip === 'rotate' ? 'rotate' : 'resize-' + handle.grip
                          }
                          name={translate(
                            handle.grip === 'rotate'
                              ? 'gallery.videoReview.annotationRotate'
                              : 'gallery.videoReview.annotationResize'
                          )}
                          active={draggingId === shapeClip.id && activeGrip === handle.grip}
                          tabIndex={0}
                          onPointerDown={(event) => beginShape(event, shapeClip, at, handle.grip)}
                          onKeyDown={(event) =>
                            keyboardShape(event, shapeClip, at, handle.point, handle.grip)
                          }
                        />
                      ))}
                </g>
              );
            if (shapeClip.privacy)
              return (
                <g key={shapeClip.id} clipPath={clipPath}>
                  <polygon
                    {...sharedProps}
                    points={points}
                    fill="transparent"
                    className="pointer-events-auto"
                  />
                </g>
              );
            return (
              <g key={shapeClip.id}>
                {!liveBox && (
                  <g transform={`translate(${center.x} ${center.y}) rotate(${box.rotation})`}>
                    {shapeClip.kind === 'ellipse' ? (
                      <ellipse
                        {...sharedProps}
                        cx={0}
                        cy={0}
                        rx={halfW}
                        ry={halfH}
                        fill="transparent"
                        stroke="transparent"
                        strokeWidth={selectionBorder}
                        vectorEffect="non-scaling-stroke"
                        className="pointer-events-auto"
                      />
                    ) : shapeClip.kind === 'line' || shapeClip.kind === 'arrow' ? (
                      <g {...sharedProps}>
                        <line
                          data-shape-hit="shaft"
                          x1={-halfW}
                          y1={0}
                          x2={halfW}
                          y2={0}
                          stroke="transparent"
                          strokeLinecap="round"
                          strokeWidth={connectorHitWidth}
                          vectorEffect="non-scaling-stroke"
                          className="pointer-events-auto"
                        />
                        {shapeClip.kind === 'arrow' ? (
                          <polygon
                            data-shape-hit="head"
                            points={arrowPoints}
                            fill="transparent"
                            stroke="transparent"
                            strokeWidth={8}
                            strokeLinejoin="round"
                            vectorEffect="non-scaling-stroke"
                            className="pointer-events-auto"
                          />
                        ) : null}
                        {selected ? (
                          <>
                            <line
                              x1={-halfW}
                              y1={0}
                              x2={shaftEnd}
                              y2={0}
                              stroke={selectionColor}
                              strokeWidth={selectionBorder}
                              vectorEffect="non-scaling-stroke"
                              className="pointer-events-none"
                            />
                            {shapeClip.kind === 'arrow' ? (
                              <polygon
                                points={arrowPoints}
                                fill="none"
                                stroke={selectionColor}
                                strokeWidth={selectionBorder}
                                vectorEffect="non-scaling-stroke"
                                className="pointer-events-none"
                              />
                            ) : null}
                          </>
                        ) : null}
                      </g>
                    ) : (
                      <rect
                        {...sharedProps}
                        x={-halfW}
                        y={-halfH}
                        width={box.width}
                        height={box.height}
                        rx={radius}
                        ry={radius}
                        fill="transparent"
                        stroke="transparent"
                        strokeWidth={selectionBorder}
                        vectorEffect="non-scaling-stroke"
                        className="pointer-events-auto"
                      />
                    )}
                  </g>
                )}
              </g>
            );
          }
          const entry = item.entry;
          const instance = movement?.id === entry.id ? movement : entry;
          const document = documents.get(instance.snapshotId);
          if (
            !document ||
            !sampleReviewAnnotationEffect(
              projectReviewAnnotationEffect(instance, binding.segments),
              animationRuntimeDuration(document),
              binding.time
            )
          )
            return null;
          const body = reviewAnnotationBodyGeometry(instance, document, geometry);
          if (!body) return null;
          const selected = binding.selectedId === instance.id;
          const instanceLocked =
            instance.graphicTrack === null && !!binding.editor.lane?.canvasGraphics?.locked;
          const label = resolveEffectLocaleText(document.label, locale);
          const handle = (
            point: Point,
            kind: InstanceDrag['kind'],
            name: string,
            key: string,
            cursor: string,
            angle = 0,
            hit?: number
          ) => (
            <PreviewGrip
              key={key}
              data-handle={key}
              plane={plane}
              point={point}
              name={name}
              kind={
                kind === 'rotate'
                  ? 'rotate'
                  : typeof kind === 'object' && 'anchor' in kind
                    ? 'point'
                    : 'corner'
              }
              active={
                draggingId === instance.id && JSON.stringify(activeGrip) === JSON.stringify(kind)
              }
              angle={angle}
              cursor={cursor}
              hit={hit}
              tabIndex={0}
              onPointerDown={(event) => begin(event, instance, document, kind)}
              onKeyDown={(event) => keyboard(event, instance, document, kind, point)}
            />
          );
          if (selected && !instanceLocked && !disabled)
            controls = (
              <g
                clipPath={
                  instance.attachment === 'content'
                    ? `url(#${clipId}${cropClip ? '-crop' : ''})`
                    : undefined
                }
              >
                {plane.box(body.corners, 'uniform').map(({ point, grip, cursor, angle, hit }) => {
                  if (grip === 'rotate')
                    return handle(
                      point,
                      grip,
                      translate('gallery.videoReview.annotationRotate'),
                      'rotate',
                      cursor
                    );
                  if (grip === 4 || grip === 5 || grip === 6 || grip === 7) return null;
                  return handle(
                    point,
                    grip === 2 ? 'resize' : { resize: grip },
                    translate('gallery.videoReview.annotationResize'),
                    grip === 2 ? 'resize' : 'resize-' + grip,
                    cursor,
                    angle,
                    hit
                  );
                })}
                {body.handles.map(
                  (item) =>
                    item.point &&
                    handle(
                      item.point,
                      { anchor: item.id },
                      resolveEffectLocaleText(item.label, locale),
                      item.id,
                      'move'
                    )
                )}
              </g>
            );
          return (
            <g
              key={instance.id}
              clipPath={instance.attachment === 'content' ? contentClipPath : undefined}
            >
              <polygon
                ref={(node) => {
                  if (node) {
                    graphicContours.set(node, [
                      ...body.corners,
                      ...body.handles.flatMap((handle) => handle.point ?? []),
                    ]);
                  }
                }}
                data-annotation-id={instance.id}
                role="button"
                tabIndex={binding.busy ? -1 : 0}
                aria-label={label}
                aria-pressed={selected}
                aria-disabled={disabled || instanceLocked}
                points={body.corners.map((point) => `${point.x},${point.y}`).join(' ')}
                fill="transparent"
                stroke={selected ? selectionColor : 'transparent'}
                strokeWidth={selectionBorder}
                vectorEffect="non-scaling-stroke"
                className="pointer-events-auto"
                style={{
                  cursor:
                    disabled || instanceLocked
                      ? 'default'
                      : draggingId === instance.id
                        ? 'grabbing'
                        : 'grab',
                }}
                onPointerDown={(event) => begin(event, instance, document, 'move')}
                onKeyDown={(event) => {
                  const point = body.corners[0];
                  if (point) keyboard(event, instance, document, 'move', point);
                }}
              />
            </g>
          );
        });
        return (
          <>
            {bodies}
            {controls}
          </>
        );
      })()}
    </>
  );
  return (
    <>
      {' '}
      <svg
        ref={(node) => {
          if (node) graphicPlanes.set(node, { geometry, splitScreen });
        }}
        data-ui="gallery.videoReview.annotationOverlay"
        className="pointer-events-none absolute inset-0 h-full w-full"
        style={draggingId ? { cursor: dragCursor } : undefined}
        viewBox={`0 0 ${geometry.viewport.width} ${geometry.viewport.height}`}
        preserveAspectRatio="none"
        onPointerMove={updatePointer}
        onPointerUp={(event) => {
          if (drag.current?.pointerId !== event.pointerId || drag.current.ended) return;
          if (updatePointer(event)) finish();
          else cancel();
        }}
        onPointerCancel={cancel}
        onLostPointerCapture={() => {
          if (drag.current && !drag.current.ended) cancel();
        }}
      >
        <defs>
          <clipPath id={clipId}>
            <polygon points={clip} />
          </clipPath>
          {cropClip ? (
            <clipPath id={`${clipId}-crop`}>
              <polygon points={cropClip} clipPath={`url(#${clipId})`} />
            </clipPath>
          ) : null}
          {splitTransform ? (
            <clipPath id={`${clipId}-split`}>
              <rect
                x={splitTransform.clipRect.x}
                y={splitTransform.clipRect.y}
                width={splitTransform.clipRect.width}
                height={splitTransform.clipRect.height}
              />
            </clipPath>
          ) : null}
        </defs>
        {splitTransform ? (
          <g data-ui="gallery.videoReview.annotationSplitPane" clipPath={`url(#${clipId}-split)`}>
            <g
              data-ui="gallery.videoReview.annotationSplitTransform"
              transform={splitTransform.svgTransform}
            >
              {overlayBody}
            </g>
          </g>
        ) : (
          overlayBody
        )}
      </svg>
      {binding.selectedId && binding.editor.previewLane?.shapeClips?.length ? (
        <LiveRegionArea
          key={binding.selectedId}
          binding={binding}
          geometry={geometry}
          size={size}
          splitScreen={splitScreen}
        />
      ) : null}
    </>
  );
}
