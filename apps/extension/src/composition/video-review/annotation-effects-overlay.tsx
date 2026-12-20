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
  type PointerEvent,
} from 'react';
import { type AnimationTemplate } from '@sniptale/runtime-contracts/animation-template';
import { resolveEffectLocaleText } from '@sniptale/runtime-contracts/effect-controls';
import { translate, useAppLocale } from '../../platform/i18n';
import type {
  ReviewAnnotationEffect,
  ReviewAnnotationEffectSnapshot,
  ReviewShapeClip,
} from '../../features/video/review/annotation-effects/types';
import type { ReviewTimeSegment } from '../../features/video/review/timeline';
import { readReviewAnnotationEffectDocument } from '../../features/video/review/annotation-effects/validation';
import {
  projectReviewAnnotationEffect,
  resolveReviewAnnotationTextTime,
  sampleReviewAnnotationEffect,
} from '../../features/video/review/annotation-effects/timing';
import { sampleRectangle } from '../../features/video/project/motion/rectangle';
import { graphicName } from './graphic-kind';
import { deferReviewGesture, type ReviewBeforeAction } from './note-transitions';
import type { CameraScreenPanel } from '../../features/video/project/camera/split';
import {
  applyReviewShapeMove,
  isPointInReviewAnnotationSplitClip,
  reviewAnnotationCanonicalPointer,
  reviewAnnotationLayerStep,
  reviewAnnotationBodyGeometry,
  reviewAnnotationClipPolygons,
  reviewAnnotationSplitScreenTransform,
  reviewShapeBodyBounds,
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
import type { useReviewAnnotationEffects } from './annotation-effects-editor';

import {
  isReviewAnnotationMagnetActive,
  reviewAnnotationMagnetTargets,
  snapReviewAnnotation,
  type AnnotationMagnetGuide,
  type AnnotationMagnetLocks,
} from './annotation-effects-magnets';

type Editor = ReturnType<typeof useReviewAnnotationEffects>;
type Point = { x: number; y: number };
export type ReviewAnnotationEditing = {
  editor: Editor;
  liveView?: LiveAreaView;
  selectedId: string | null;
  snapshots: readonly ReviewAnnotationEffectSnapshot[];
  segments: readonly ReviewTimeSegment[];
  time: number;
  busy: boolean;
  magnetEnabled?: boolean;
  beforeAction?: ReviewBeforeAction | undefined;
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
  bypass: boolean;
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
  kind: 'move';
  node: SVGSVGElement;
  pointerId: number;
  admission: ReturnType<typeof deferReviewGesture> | null;
  ended: boolean;
  ready: boolean;
  moved: boolean;
  bypass: boolean;
  disableSnap?: boolean;
  targets: { x: number[]; y: number[] };
  locks: AnnotationMagnetLocks;
};

type Drag = InstanceDrag | ShapeDrag;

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
    setGuides([]);
    current?.admission?.cancel();
    if (current?.ready) latest.current.editor.cancelGesture();
    if (current?.node.hasPointerCapture(current.pointerId))
      current.node.releasePointerCapture(current.pointerId);
  };
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Alt' && drag.current) {
        drag.current.bypass = event.type === 'keydown';
        previewLatest.current(drag.current);
      }
      if (event.key === 'Escape' && drag.current) {
        event.preventDefault();
        event.stopPropagation();
        cancel();
      }
    };
    window.addEventListener('keydown', escape, true);
    window.addEventListener('keyup', escape, true);
    return () => {
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('keyup', escape, true);
      cancel();
    };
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
      const dx = (current.point.x - current.start.x) / current.geometry.viewport.width;
      const dy = (current.point.y - current.start.y) / current.geometry.viewport.height;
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
          active: isReviewAnnotationMagnetActive(
            Boolean(latest.current.magnetEnabled),
            current.bypass
          ),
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
    const patch =
      movement ??
      (current.moved && current.kind === 'move'
        ? { transform: current.instance.transform }
        : undefined);
    if (patch?.transform && current.kind === 'move' && !current.disableSnap) {
      const snapped = snapReviewAnnotation({
        instance: { ...current.instance, transform: patch.transform },
        document: current.document,
        geometry: current.geometry,
        size: effectiveSize,
        targets: current.targets,
        locks: current.locks,
        enabled: Boolean(latest.current.magnetEnabled),
        bypass: current.bypass,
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
  const begin = (
    event: PointerEvent<SVGElement>,
    instance: ReviewAnnotationEffect,
    document: AnimationTemplate,
    kind: InstanceDrag['kind']
  ) => {
    if (event.button !== 0 || binding.busy || binding.editor.pending || drag.current) return;
    const node = event.currentTarget.ownerSVGElement;
    const raw = node && reviewAnnotationCanonicalPointer(node, geometry, event);
    if (!node || !raw || !isPointInReviewAnnotationSplitClip(geometry.viewport, splitScreen, raw))
      return;
    const canonical = unprojectReviewAnnotationSplitPoint(geometry.viewport, splitScreen, raw);
    const start = canonical && reviewAnnotationPlanePoint(geometry, instance.attachment, canonical);
    if (!start) return;
    event.preventDefault();
    event.stopPropagation();
    const current: InstanceDrag = {
      target: 'instance',
      instance: structuredClone(instance),
      document,
      geometry,
      splitScreen,
      start,
      point: start,
      kind,
      node,
      pointerId: event.pointerId,
      admission: null,
      ended: false,
      ready: false,
      moved: false,
      bypass: event.altKey,
      locks: {},
      targets: reviewAnnotationMagnetTargets(
        instance,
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
        }),
        geometry
      ),
    };
    drag.current = current;
    if (kind === 'move') setDraggingId(instance.id);
    node.setPointerCapture(event.pointerId);
    current.admission = deferReviewGesture(binding.beforeAction, () => {
      if (drag.current !== current) return;
      latest.current.onSelect(instance.id);
      if (!latest.current.editor.beginGesture(instance.id)) {
        cancel();
        return;
      }
      current.ready = true;
      preview(current);
    });
  };
  const beginShape = (event: PointerEvent<SVGElement>, clip: ReviewShapeClip, at: number) => {
    if (
      event.button !== 0 ||
      binding.busy ||
      binding.editor.pending ||
      drag.current ||
      clip.fullFrame
    )
      return;
    const node = event.currentTarget.ownerSVGElement;
    const raw = node && reviewAnnotationCanonicalPointer(node, geometry, event);
    if (!node || !raw || !isPointInReviewAnnotationSplitClip(geometry.viewport, splitScreen, raw))
      return;
    const start = unprojectReviewAnnotationSplitPoint(geometry.viewport, splitScreen, raw);
    if (!start) return;
    event.preventDefault();
    event.stopPropagation();
    const activeShapes = (binding.editor.previewLane?.shapeClips ?? []).flatMap((peer) => {
      if (!peer.enabled || peer.fullFrame) return [];
      const clock = resolveReviewAnnotationTextTime(peer, binding.time, binding.segments);
      if (!clock) return [];
      const frame = sampleRectangle(peer, peer, clock.elapsed);
      return frame.opacity > 0 ? [{ clip: peer, frame }] : [];
    });
    const activeInstances = (binding.editor.previewLane?.instances ?? []).flatMap((peer) => {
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
    const current: ShapeDrag = {
      target: 'shape',
      clip: structuredClone(clip),
      at,
      geometry,
      splitScreen,
      start,
      startClient: { x: event.clientX, y: event.clientY },
      point: start,
      kind: 'move',
      node,
      pointerId: event.pointerId,
      admission: null,
      ended: false,
      ready: false,
      moved: false,
      bypass: event.altKey,
      locks: {},
      targets: reviewShapeMagnetTargets(clip.id, activeShapes, activeInstances, geometry),
    };
    drag.current = current;
    setDraggingId(clip.id);
    node.setPointerCapture(event.pointerId);
    current.admission = deferReviewGesture(binding.beforeAction, () => {
      if (drag.current !== current) return;
      latest.current.onSelect(clip.id);
      if (!latest.current.editor.beginGesture(clip.id)) {
        cancel();
        return;
      }
      current.ready = true;
      preview(current);
    });
  };
  const keyboard = (
    event: ReactKeyboardEvent<SVGElement>,
    instance: ReviewAnnotationEffect,
    document: AnimationTemplate,
    kind: InstanceDrag['kind'],
    point: Point
  ) => {
    if (binding.busy || binding.editor.pending) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (binding.beforeAction) binding.beforeAction(() => binding.onSelect(instance.id));
      else binding.onSelect(instance.id);
      return;
    }
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    const node = event.currentTarget.ownerSVGElement;
    const start = reviewAnnotationPlanePoint(geometry, instance.attachment, point);
    if (!node || !start) return;
    event.preventDefault();
    event.stopPropagation();
    const step = event.shiftKey ? 10 : 1;
    const delta = {
      x: event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0,
      y: event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0,
    };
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
      bypass: false,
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
    center: Point
  ) => {
    if (binding.busy || binding.editor.pending) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (binding.beforeAction) binding.beforeAction(() => binding.onSelect(clip.id));
      else binding.onSelect(clip.id);
      return;
    }
    if (clip.fullFrame || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key))
      return;
    event.preventDefault();
    event.stopPropagation();
    const step = event.shiftKey ? 10 : 1;
    const delta = {
      x: event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0,
      y: event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0,
    };
    const end = geometry.layer
      ? reviewAnnotationLayerStep(geometry.layer, center, delta)
      : undefined;
    if (geometry.layer && !end) return;
    const dx = (end ? end.x - center.x : delta.x) / geometry.viewport.width;
    const dy = (end ? end.y - center.y : delta.y) / geometry.viewport.height;
    const nextClip = applyReviewShapeMove(clip, at, dx, dy);
    const edit = () => {
      if (!latest.current.editor.beginGesture(clip.id)) return;
      latest.current.onSelect(clip.id);
      latest.current.editor.previewGesture(nextClip);
      void latest.current.editor.commitGesture();
    };
    (binding.beforeAction ?? ((action) => action()))(edit);
  };
  const finish = () => {
    const current = drag.current;
    if (!current || current.ended) return;
    current.ended = true;
    setDraggingId(null);
    setGuides([]);
    if (current.node.hasPointerCapture(current.pointerId))
      current.node.releasePointerCapture(current.pointerId);
    current.admission?.commit(() => {
      if (drag.current !== current) return;
      drag.current = null;
      if (current.target === 'shape' && !current.moved) latest.current.editor.cancelGesture();
      else void latest.current.editor.commitGesture();
    });
  };
  const { window: clip, crop: cropClip } = useMemo(
    () => reviewAnnotationClipPolygons(geometry),
    [geometry]
  );
  const splitTransform = reviewAnnotationSplitScreenTransform(geometry.viewport, splitScreen);
  const displayWidth = Math.max(1, size.width * (splitTransform?.sx ?? 1));
  const displayHeight = Math.max(1, size.height * (splitTransform?.sy ?? 1));
  const rx = (5 * geometry.viewport.width) / displayWidth,
    ry = (5 * geometry.viewport.height) / displayHeight;
  const overlayBody = (
    <>
      <g
        data-ui="gallery.videoReview.annotationMagnetGuides"
        stroke="var(--sniptale-color-accent)"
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
          for (const entry of binding.editor.previewLane.shapeClips ?? []) {
            if (
              !entry.enabled ||
              entry.fullFrame ||
              (entry.sourceX !== undefined && binding.selectedId === entry.id && binding.liveView)
            )
              continue;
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
        const onScreen = (item: (typeof items)[number]) =>
          item.kind === 'shape' || item.entry.attachment === 'viewport';
        items.sort((a, b) => Number(onScreen(a)) - Number(onScreen(b)) || a.order - b.order);
        return items.map((item) => {
          if (item.kind === 'shape') {
            const { clip: shapeClip, at, frame } = item;
            const shapeBounds = reviewShapeBodyBounds(shapeClip, frame, geometry.viewport);
            const { box, center, arrowSize, radius, strokeWidth } = shapeBounds;
            const selected = binding.selectedId === shapeClip.id;
            const cursor = disabled ? 'default' : draggingId === shapeClip.id ? 'grabbing' : 'grab';
            const sharedProps = {
              'data-shape-id': shapeClip.id,
              'data-shape-kind': shapeClip.kind,
              role: 'button' as const,
              tabIndex: binding.busy ? -1 : 0,
              'aria-label': graphicName(shapeClip.kind),
              'aria-pressed': selected,
              'aria-disabled': disabled,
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
            return (
              <g
                key={shapeClip.id}
                transform={`translate(${center.x} ${center.y}) rotate(${box.rotation})`}
              >
                {shapeClip.kind === 'ellipse' ? (
                  <ellipse
                    {...sharedProps}
                    cx={0}
                    cy={0}
                    rx={halfW}
                    ry={halfH}
                    fill="transparent"
                    stroke={selected ? 'var(--sniptale-color-accent)' : 'transparent'}
                    strokeWidth={1.5}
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
                          stroke="var(--sniptale-color-accent)"
                          strokeWidth={1.5}
                          vectorEffect="non-scaling-stroke"
                          className="pointer-events-none"
                        />
                        {shapeClip.kind === 'arrow' ? (
                          <polygon
                            points={arrowPoints}
                            fill="none"
                            stroke="var(--sniptale-color-accent)"
                            strokeWidth={1.5}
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
                    stroke={selected ? 'var(--sniptale-color-accent)' : 'transparent'}
                    strokeWidth={1.5}
                    vectorEffect="non-scaling-stroke"
                    className="pointer-events-auto"
                  />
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
          const top = body.corners[0],
            right = body.corners[1];
          const rotate =
            top && right ? { x: (top.x + right.x) / 2, y: (top.y + right.y) / 2 - ry * 4 } : null;
          const label = resolveEffectLocaleText(document.label, locale);
          const handle = (point: Point, kind: InstanceDrag['kind'], name: string, key: string) => {
            const resizing = kind === 'resize' || (typeof kind === 'object' && 'resize' in kind);
            const anchor = typeof kind === 'object' && 'anchor' in kind;
            let display = point;
            if (resizing) {
              const center = {
                x: body.corners.reduce((sum, p) => sum + p.x, 0) / 4,
                y: body.corners.reduce((sum, p) => sum + p.y, 0) / 4,
              };
              const dx = ((point.x - center.x) * displayWidth) / geometry.viewport.width;
              const dy = ((point.y - center.y) * displayHeight) / geometry.viewport.height;
              const length = Math.hypot(dx, dy);
              if (length > 0)
                display = {
                  x: point.x + ((dx / length) * 6 * geometry.viewport.width) / displayWidth,
                  y: point.y + ((dy / length) * 6 * geometry.viewport.height) / displayHeight,
                };
            }
            const Tag = resizing ? 'rect' : 'ellipse';
            return (
              <Tag
                key={key}
                data-handle={key}
                role="button"
                tabIndex={binding.busy ? -1 : 0}
                aria-label={name}
                aria-disabled={disabled}
                {...(resizing
                  ? {
                      x: display.x - rx * 0.8,
                      y: display.y - ry * 0.8,
                      width: rx * 1.6,
                      height: ry * 1.6,
                    }
                  : { cx: display.x, cy: display.y })}
                rx={resizing ? rx / 5 : rx}
                ry={resizing ? ry / 5 : ry}
                fill={
                  anchor ? 'var(--sniptale-color-accent)' : 'var(--sniptale-color-surface-panel)'
                }
                stroke={
                  anchor ? 'var(--sniptale-color-surface-panel)' : 'var(--sniptale-color-accent)'
                }
                vectorEffect="non-scaling-stroke"
                className="pointer-events-auto"
                style={{
                  cursor:
                    kind === 'rotate'
                      ? 'grab'
                      : anchor
                        ? 'move'
                        : typeof kind === 'object' && (kind.resize === 1 || kind.resize === 3)
                          ? 'nesw-resize'
                          : 'nwse-resize',
                }}
                onPointerDown={(event) => begin(event, instance, document, kind)}
                onKeyDown={(event) => keyboard(event, instance, document, kind, display)}
              >
                <title>{name}</title>
              </Tag>
            );
          };
          return (
            <g
              key={instance.id}
              clipPath={
                instance.attachment === 'content'
                  ? `url(#${clipId}${cropClip ? '-crop' : ''})`
                  : undefined
              }
            >
              <polygon
                data-annotation-id={instance.id}
                role="button"
                tabIndex={binding.busy ? -1 : 0}
                aria-label={label}
                aria-pressed={selected}
                aria-disabled={disabled}
                points={body.corners.map((point) => `${point.x},${point.y}`).join(' ')}
                fill="transparent"
                stroke={selected ? 'var(--sniptale-color-accent)' : 'transparent'}
                strokeWidth={1.5}
                vectorEffect="non-scaling-stroke"
                className="pointer-events-auto"
                style={{
                  cursor: disabled ? 'default' : draggingId === instance.id ? 'grabbing' : 'grab',
                }}
                onPointerDown={(event) => begin(event, instance, document, 'move')}
                onKeyDown={(event) => {
                  const point = body.corners[0];
                  if (point) keyboard(event, instance, document, 'move', point);
                }}
              />
              {selected &&
                body.corners.map((point, index) => {
                  if (index === 2)
                    return handle(
                      point,
                      'resize',
                      translate('gallery.videoReview.annotationResize'),
                      'resize'
                    );
                  if (index !== 0 && index !== 1 && index !== 3) return null;
                  return handle(
                    point,
                    { resize: index },
                    translate('gallery.videoReview.annotationResize'),
                    `resize-${index}`
                  );
                })}
              {selected && rotate && top && right ? (
                <line
                  x1={(top.x + right.x) / 2}
                  y1={(top.y + right.y) / 2}
                  x2={rotate.x}
                  y2={rotate.y}
                  stroke="var(--sniptale-color-accent)"
                  vectorEffect="non-scaling-stroke"
                />
              ) : null}
              {selected &&
                rotate &&
                handle(
                  rotate,
                  'rotate',
                  translate('gallery.videoReview.annotationRotate'),
                  'rotate'
                )}
              {selected &&
                body.handles.map(
                  (item) =>
                    item.point &&
                    handle(
                      item.point,
                      { anchor: item.id },
                      resolveEffectLocaleText(item.label, locale),
                      item.id
                    )
                )}
            </g>
          );
        });
      })()}
    </>
  );
  return (
    <>
      {' '}
      <svg
        data-ui="gallery.videoReview.annotationOverlay"
        className="pointer-events-none absolute inset-0 h-full w-full"
        style={draggingId ? { cursor: 'grabbing' } : undefined}
        viewBox={`0 0 ${geometry.viewport.width} ${geometry.viewport.height}`}
        preserveAspectRatio="none"
        onPointerMove={(event) => {
          const current = drag.current;
          if (!current || current.ended || current.pointerId !== event.pointerId) return;
          const raw = reviewAnnotationCanonicalPointer(current.node, current.geometry, event);
          const canonical =
            raw &&
            unprojectReviewAnnotationSplitPoint(
              current.geometry.viewport,
              current.splitScreen,
              raw
            );
          if (!canonical) return;
          if (current.target === 'shape') {
            current.point = canonical;
            current.bypass = event.altKey;
            if (
              !current.moved &&
              Math.hypot(
                event.clientX - current.startClient.x,
                event.clientY - current.startClient.y
              ) >= SHAPE_DRAG_THRESHOLD_PX
            )
              current.moved = true;
            preview(current);
            return;
          }
          const point = reviewAnnotationPlanePoint(
            current.geometry,
            current.instance.attachment,
            canonical
          );
          if (point) {
            current.point = point;
            current.bypass = event.altKey;
            preview(current);
          }
        }}
        onPointerUp={(event) => {
          if (drag.current?.pointerId === event.pointerId) finish();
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
