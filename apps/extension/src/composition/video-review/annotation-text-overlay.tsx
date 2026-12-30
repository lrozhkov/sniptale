import {
  previewHandles,
  PreviewGrip,
  selectionBorder,
  selectionColor,
  type BoxGrip,
} from './preview-selection';
import { rotateTitle, textPose } from './preview-transform';
import { graphicContours } from './graphic-transform';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent,
} from 'react';
import { translate } from '../../platform/i18n';
import { projectQuickEditPoint } from '../../features/video/composition/motion/spatial-geometry';
import { legacyReviewTextAppearance } from '../../features/video/review/annotation-effects/text-appearance';
import { sampleReviewAnnotationText } from '../../features/video/review/annotation-effects/text-animation';
import type { ReviewAnnotationEffectTransform } from '../../features/video/review/annotation-effects/types';
import { reviewAnnotationTextFont } from '../../features/video/composition/draw/annotation-text-fonts';
import { prepareReviewTitleFonts } from '../../workflows/video-review/render-fonts';
import {
  prepareReviewAnnotationTextLayout,
  reviewAnnotationTextSelectionBounds,
} from '../../features/video/composition/draw/annotation-text-layout';
import type { CameraScreenPanel } from '../../features/video/project/camera/split';
import {
  isPointInReviewAnnotationSplitClip,
  reviewAnnotationCanonicalPointer,
  reviewAnnotationLayerStep,
  reviewAnnotationClipPolygons,
  reviewAnnotationPlanePoint,
  reviewAnnotationSplitScreenTransform,
  reviewAnnotationTextAttachment,
  reviewTitlePlacement,
  reviewTextBodyBounds,
  unprojectReviewAnnotationSplitPoint,
  type ReviewAnnotationGeometry,
} from './annotation-effects-geometry';
import type { ReviewAnnotationControls } from './annotation-effects-editor';
import { deferReviewGesture } from './note-transitions';
import { listenForOverlayDragKeys } from './timeline-drag';

type Point = { x: number; y: number };
type Size = { width: number; height: number };
type Drag = {
  node: SVGGeometryElement;
  grip?: { kind: BoxGrip; corners: Point[]; fontSize: number; offset: Point };
  modifiers?: { ctrlKey: boolean; shiftKey: boolean };
  pointerId: number;
  start: Point;
  delta: Point;
  transform: ReviewAnnotationEffectTransform;
  size: Size;
  splitScreen?: CameraScreenPanel | null | undefined;
  content?: {
    geometry: ReviewAnnotationGeometry;
    plane: 'content' | 'viewport';
    startPlane: Point;
    point: Point;
    valid: boolean;
  };
  ready: boolean;
  ended: boolean;
  moved: boolean;
  admission?: ReturnType<typeof deferReviewGesture>;
};

function move(transform: ReviewAnnotationEffectTransform, x: number, y: number) {
  return {
    ...transform,
    x: Math.max(-16, Math.min(16, transform.x + x)),
    y: Math.max(-16, Math.min(16, transform.y + y)),
  };
}

/** Selected native text uses its attachment plane and the annotation gesture transaction. */
export function ReviewAnnotationTextOverlay({
  binding,
  geometry,
  size,
  splitScreen,
  bodyId,
  controlsOnly,
}: {
  bodyId?: string;
  controlsOnly?: boolean;
  binding: ReviewAnnotationControls;
  geometry: ReviewAnnotationGeometry;
  size: Size;
  splitScreen?: CameraScreenPanel | null | undefined;
}) {
  const clipPathId = useId();
  const drag = useRef<Drag | null>(null);
  const [active, setActive] = useState<BoxGrip | 'move' | null>(null);
  const measurement = useRef<CanvasRenderingContext2D | null | undefined>(undefined);
  const editorRef = useRef(binding.editor);
  editorRef.current = binding.editor;
  const authored = binding.editor.previewLane?.textClips?.find(
    (item) => item.id === (bodyId ?? binding.selectedId)
  );
  const clip =
    authored &&
    reviewTitlePlacement(
      authored,
      binding.editor.previewLane?.shapeClips,
      binding.time,
      binding.segments,
      geometry.viewport
    );
  const enabled = clip?.enabled ?? false;
  const text = clip?.text ?? '';
  const appearance = clip?.appearance ?? legacyReviewTextAppearance;
  const measuredFont = reviewAnnotationTextFont(appearance, 1);
  const [, setFontVersion] = useState(0);
  useEffect(() => {
    if (!enabled || !text.trim() || appearance.family === 'legacy') return;
    const controller = new AbortController();
    void prepareReviewTitleFonts([{ enabled, text, appearance }], controller.signal).then(
      () => {
        if (!controller.signal.aborted && reviewAnnotationTextFont(appearance, 1) !== measuredFont)
          setFontVersion((version) => version + 1);
      },
      () => undefined
    );
    return () => controller.abort();
  }, [appearance, enabled, measuredFont, text]);
  const clipId = clip?.id;
  const previewLatest = useRef<(current: Drag) => void>(() => undefined);
  const cancel = useCallback(() => {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    setActive(null);
    current.admission?.cancel();
    if (current.ready) editorRef.current.cancelGesture();
    if (current.node.hasPointerCapture(current.pointerId))
      current.node.releasePointerCapture(current.pointerId);
  }, []);
  useEffect(() => {
    if (!clipId) return;
    return listenForOverlayDragKeys(drag, cancel, (current, event) => {
      if (current.grip?.kind !== 'rotate') return;
      current.modifiers = { ctrlKey: event.ctrlKey || event.metaKey, shiftKey: event.shiftKey };
      previewLatest.current(current);
    });
  }, [clipId, cancel]);
  const { window: windowClip, crop: cropClip } = useMemo(
    () => reviewAnnotationClipPolygons(geometry),
    [geometry]
  );
  const sample = clip && sampleReviewAnnotationText(clip, binding.time, binding.segments);
  if (!clip || !sample) return null;
  const locked = clip.graphicTrack === null && !!binding.editor.lane?.canvasGraphics?.locked;
  const placement = clip.parent ? { parent: clip.parent, fontSize: clip.fontSize } : {};
  const attachment = reviewAnnotationTextAttachment(clip);
  const { viewport } = geometry;
  const splitTransform = reviewAnnotationSplitScreenTransform(viewport, splitScreen);
  const textPlane = geometry[attachment];
  const { transform } = clip;
  if (text.trim() && measurement.current === undefined)
    measurement.current = document.createElement('canvas').getContext('2d');
  const context = measurement.current;
  const measure = (title: NonNullable<typeof clip>) => {
    const fontSize = title.fontSize * textPlane.height;
    const measured = (context &&
      reviewAnnotationTextSelectionBounds(
        prepareReviewAnnotationTextLayout(
          context,
          title,
          title.transform.width * textPlane.width,
          fontSize,
          appearance
        ),
        appearance,
        fontSize
      )) ?? { x: -fontSize / 2, y: -fontSize / 2, width: fontSize, height: fontSize };
    return reviewTextBodyBounds(title, measured, sample.motion, geometry);
  };
  const visual = measure(clip);
  if (!visual) return null;
  const {
    center: { x: centerX, y: centerY },
    area: bounds,
    rotation,
    offset,
    corners,
    ink,
  } = visual;
  const localCorners = corners
    .map((corner) => reviewAnnotationPlanePoint(geometry, attachment, corner))
    .filter((point): point is Point => !!point);
  const plane = previewHandles(viewport, {
    width: size.width * (splitTransform?.sx ?? 1),
    height: size.height * (splitTransform?.sy ?? 1),
  });
  const gripPose = (...args: Parameters<typeof textPose>) => {
    const pose = textPose(...args);
    const [, , , originalCorners, grip] = args;
    if (grip === 'rotate' || pose.fontSize === undefined || !context) return pose;
    // Glyph bounds round independently at each font size. Keep the actual opposite
    // corner fixed even when the new ink is not an exact scale of the original.
    const opposite = (grip + 2) % 4;
    const anchor = originalCorners[opposite]!;
    const projected = measure({ ...clip, ...pose })?.corners[opposite];
    const actual = projected && reviewAnnotationPlanePoint(geometry, attachment, projected);
    if (!actual) return pose;
    return {
      ...pose,
      transform: move(
        pose.transform,
        (anchor.x - actual.x) / textPlane.width,
        (anchor.y - actual.y) / textPlane.height
      ),
    };
  };
  const preview = (current: Drag) => {
    if (!current.ready || !current.moved) return;
    if (current.content) {
      if (!current.content.valid) return;
      if (current.grip) {
        const { startPlane, point, geometry, plane } = current.content;
        const { corners, fontSize, kind, offset } = current.grip;
        editorRef.current.previewGesture({
          ...placement,
          ...gripPose(
            current.transform,
            fontSize,
            geometry[plane],
            corners,
            kind,
            startPlane,
            point,
            current.modifiers,
            offset
          ),
        });
        return;
      }
      editorRef.current.previewGesture({
        ...(current.content.plane === 'viewport' ? placement : {}),
        transform: move(
          current.transform,
          (current.content.point.x - current.content.startPlane.x) /
            current.content.geometry[current.content.plane].width,
          (current.content.point.y - current.content.startPlane.y) /
            current.content.geometry[current.content.plane].height
        ),
      });
      return;
    }
    editorRef.current.previewGesture({
      ...placement,
      transform: move(
        current.transform,
        current.delta.x / current.size.width,
        current.delta.y / current.size.height
      ),
    });
  };
  previewLatest.current = preview;
  const update = (event: PointerEvent<SVGGeometryElement>, current: Drag) => {
    const x = event.clientX - current.start.x;
    const y = event.clientY - current.start.y;
    current.delta = { x, y };
    current.modifiers = { ctrlKey: event.ctrlKey || event.metaKey, shiftKey: event.shiftKey };
    if (current.content) {
      const svg = current.node.ownerSVGElement;
      const raw = svg && reviewAnnotationCanonicalPointer(svg, current.content.geometry, event);
      const canonical =
        raw &&
        unprojectReviewAnnotationSplitPoint(
          current.content.geometry.viewport,
          current.splitScreen,
          raw
        );
      const projected =
        canonical &&
        reviewAnnotationPlanePoint(current.content.geometry, current.content.plane, canonical);
      if (!projected) {
        current.content.valid = false;
        return;
      }
      current.content.valid = true;
      current.content.point = projected;
    }
    if (Math.hypot(x, y) >= 2) current.moved = true;
    preview(current);
  };
  const finish = (event: PointerEvent<SVGGeometryElement>, cancelled: boolean) => {
    const current = drag.current;
    if (!current || current.ended || current.pointerId !== event.pointerId) return;
    current.ended = true;
    setActive(null);
    if (!cancelled) update(event, current);
    const invalid = Boolean(current.content && !current.content.valid);
    if (cancelled || invalid || !current.moved) {
      drag.current = null;
      current.admission?.cancel();
      if (current.ready) editorRef.current.cancelGesture();
    } else {
      current.admission?.commit(() => {
        if (drag.current !== current) return;
        drag.current = null;
        if (current.ready) void editorRef.current.commitGesture();
      });
    }
    if (current.node.hasPointerCapture(current.pointerId))
      current.node.releasePointerCapture(current.pointerId);
  };
  const interactiveProps = {
    ref: (node: SVGGeometryElement | null) => {
      if (node) graphicContours.set(node, ink);
    },
    fill: 'transparent',
    'data-graphic-text': clip.id,
    stroke: clip.id === binding.selectedId ? selectionColor : 'transparent',
    strokeWidth: selectionBorder,
    vectorEffect: 'non-scaling-stroke' as const,
    className: binding.busy ? undefined : 'pointer-events-auto touch-none',
    style: { cursor: locked ? 'default' : active === 'move' ? 'grabbing' : 'grab' },
    role: 'button' as const,
    tabIndex: binding.busy ? -1 : 0,
    'aria-label': translate('gallery.videoReview.annotationTextMove'),
    'aria-disabled': binding.busy || locked,
    onPointerDown: (event: PointerEvent<SVGGeometryElement>, grip?: BoxGrip) => {
      if (binding.busy || locked || event.button !== 0) return;
      const pending = drag.current;
      if (pending && !pending.ended) return;
      // Save admission can drop an ended gesture without invoking its continuation.
      pending?.admission?.cancel();
      drag.current = null;
      const node = event.currentTarget;
      const svg = node.ownerSVGElement;
      const rectBounds = svg?.getBoundingClientRect();
      if (!svg || !rectBounds?.width || !rectBounds.height) return;
      const raw = reviewAnnotationCanonicalPointer(svg, geometry, event);
      if (!raw || !isPointInReviewAnnotationSplitClip(geometry.viewport, splitScreen, raw)) return;
      const canonical = unprojectReviewAnnotationSplitPoint(geometry.viewport, splitScreen, raw);
      if (!canonical) return;
      let content: Drag['content'];
      if (grip !== undefined || attachment === 'content' || geometry.layer) {
        const startPlane = reviewAnnotationPlanePoint(geometry, attachment, canonical);
        if (!startPlane) return;
        content = { geometry, plane: attachment, startPlane, point: startPlane, valid: true };
      }
      event.preventDefault();
      event.stopPropagation();
      const current: Drag = {
        node,
        pointerId: event.pointerId,
        start: { x: event.clientX, y: event.clientY },
        delta: { x: 0, y: 0 },
        transform,
        size: {
          width: rectBounds.width * (splitTransform?.sx ?? 1),
          height: rectBounds.height * (splitTransform?.sy ?? 1),
        },
        splitScreen,
        ...(content ? { content } : {}),
        ...(grip === undefined
          ? {}
          : { grip: { kind: grip, corners: localCorners, fontSize: clip.fontSize, offset } }),
        ready: false,
        ended: false,
        moved: false,
      };
      drag.current = current;
      setActive(grip ?? 'move');
      node.setPointerCapture(event.pointerId);
      current.admission = deferReviewGesture(binding.beforeAction, () => {
        if (drag.current !== current) return;
        const interrupt = () => {
          if (drag.current === current && !current.ended) cancel();
        };
        current.ready = editorRef.current.beginGesture(clip.id, 'placement', interrupt);
        preview(current);
      });
    },
    onPointerMove: (event: PointerEvent<SVGGeometryElement>) => {
      const current = drag.current;
      if (current?.pointerId === event.pointerId && !current.ended) update(event, current);
    },
    onPointerUp: (event: PointerEvent<SVGGeometryElement>) => finish(event, false),
    onPointerCancel: (event: PointerEvent<SVGGeometryElement>) => finish(event, true),
    onLostPointerCapture: (event: PointerEvent<SVGGeometryElement>) => finish(event, true),
    onKeyDown: (event: ReactKeyboardEvent<SVGGeometryElement>) => {
      const delta = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
      };
      const key = event.key;
      if (
        binding.busy ||
        locked ||
        !(key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown')
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (!(size.width > 0 && size.height > 0)) return;
      const step = event.shiftKey ? 10 : 1;
      const [x, y] = delta[key];
      let nextTransform: ReviewAnnotationEffectTransform;
      if (attachment === 'content' || geometry.layer) {
        const center =
          attachment === 'content'
            ? projectQuickEditPoint(geometry.contentToViewport, {
                x: centerX,
                y: centerY,
              })
            : { x: centerX, y: centerY };
        if (!center) return;
        const startPlane = reviewAnnotationPlanePoint(geometry, attachment, center);
        const end = geometry.layer
          ? reviewAnnotationLayerStep(geometry.layer, center, { x: x! * step, y: y! * step })
          : {
              x: center.x + (x! * step * geometry.viewport.width) / size.width,
              y: center.y + (y! * step * geometry.viewport.height) / size.height,
            };
        const endPlane = end && reviewAnnotationPlanePoint(geometry, attachment, end);
        if (!startPlane || !endPlane) return;
        nextTransform = move(
          transform,
          (endPlane.x - startPlane.x) / textPlane.width,
          (endPlane.y - startPlane.y) / textPlane.height
        );
      } else {
        nextTransform = move(transform, (x! * step) / size.width, (y! * step) / size.height);
      }
      const apply = () => {
        if (!editorRef.current.beginGesture(clip.id)) return;
        editorRef.current.previewGesture({ ...placement, transform: nextTransform });
        void editorRef.current.commitGesture();
      };
      if (binding.beforeAction) binding.beforeAction(apply);
      else apply();
    },
  };
  const body =
    attachment === 'content' && corners ? (
      <g clipPath={windowClip ? `url(#${clipPathId}${cropClip ? '-crop' : ''})` : undefined}>
        <polygon
          points={corners.map((point) => `${point.x},${point.y}`).join(' ')}
          {...interactiveProps}
        />
      </g>
    ) : (
      <rect
        x={centerX + bounds.x}
        y={centerY + bounds.y}
        width={bounds.width}
        height={bounds.height}
        transform={`rotate(${(rotation * 180) / Math.PI} ${centerX} ${centerY})`}
        {...interactiveProps}
      />
    );
  const textBody = (
    <>
      {!controlsOnly && body}
      {!bodyId &&
        !locked &&
        !binding.busy &&
        !binding.editor.pending &&
        localCorners.length === 4 && (
          <g
            clipPath={
              attachment === 'content' && windowClip
                ? `url(#${clipPathId}${cropClip ? '-crop' : ''})`
                : undefined
            }
          >
            {plane.box(corners, 'uniform').map(({ point, grip, style, cursor, angle, hit }) => (
              <PreviewGrip
                key={grip}
                plane={plane}
                point={point}
                kind={style}
                hit={hit}
                cursor={cursor}
                angle={angle}
                data-handle={grip === 'rotate' ? grip : 'resize-' + grip}
                active={active === grip}
                tabIndex={0}
                name={translate(
                  grip === 'rotate'
                    ? 'gallery.videoReview.annotationRotate'
                    : 'gallery.videoReview.annotationResize'
                )}
                onPointerDown={(event) => interactiveProps.onPointerDown(event, grip)}
                onPointerMove={interactiveProps.onPointerMove}
                onPointerUp={interactiveProps.onPointerUp}
                onPointerCancel={interactiveProps.onPointerCancel}
                onLostPointerCapture={interactiveProps.onLostPointerCapture}
                onKeyDown={(event) => {
                  if (!['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(event.key))
                    return;
                  event.preventDefault();
                  event.stopPropagation();
                  const step =
                    (event.shiftKey ? 10 : 1) *
                    (['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1);
                  const start = localCorners[grip === 'rotate' ? 0 : grip]!;
                  const opposite = localCorners[grip === 'rotate' ? 2 : (grip + 2) % 4]!;
                  const patch =
                    grip === 'rotate'
                      ? {
                          transform: rotateTitle(
                            transform,
                            textPlane,
                            localCorners,
                            (transform.rotation + (step * Math.PI) / 180) % (2 * Math.PI),
                            offset
                          ),
                        }
                      : gripPose(transform, clip.fontSize, textPlane, localCorners, grip, start, {
                          x: start.x + ((start.x - opposite.x) * step) / 100,
                          y: start.y + ((start.y - opposite.y) * step) / 100,
                        });
                  const apply = () => {
                    if (!editorRef.current.beginGesture(clip.id)) return;
                    editorRef.current.previewGesture({ ...placement, ...patch });
                    void editorRef.current.commitGesture();
                  };
                  if (binding.beforeAction) binding.beforeAction(apply);
                  else apply();
                }}
              />
            ))}
          </g>
        )}
    </>
  );
  return (
    <svg
      className="pointer-events-none absolute inset-0 h-full w-full"
      viewBox={`0 0 ${viewport.width} ${viewport.height}`}
      preserveAspectRatio="none"
      data-ui={
        controlsOnly
          ? undefined
          : clip.id === binding.selectedId
            ? 'gallery.videoReview.annotationTextOverlay'
            : undefined
      }
    >
      {(attachment === 'content' && windowClip) || splitTransform ? (
        <defs>
          {attachment === 'content' && windowClip ? (
            <>
              <clipPath id={clipPathId}>
                <polygon points={windowClip} />
              </clipPath>
              {cropClip ? (
                <clipPath id={`${clipPathId}-crop`}>
                  <polygon points={cropClip} clipPath={`url(#${clipPathId})`} />
                </clipPath>
              ) : null}
            </>
          ) : null}
          {splitTransform ? (
            <clipPath id={`${clipPathId}-split`}>
              <rect
                x={splitTransform.clipRect.x}
                y={splitTransform.clipRect.y}
                width={splitTransform.clipRect.width}
                height={splitTransform.clipRect.height}
              />
            </clipPath>
          ) : null}
        </defs>
      ) : null}
      {splitTransform ? (
        <g
          data-ui="gallery.videoReview.annotationTextSplitPane"
          clipPath={`url(#${clipPathId}-split)`}
        >
          <g
            data-ui="gallery.videoReview.annotationTextSplitTransform"
            transform={splitTransform.svgTransform}
          >
            {textBody}
          </g>
        </g>
      ) : (
        textBody
      )}
    </svg>
  );
}
