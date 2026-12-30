import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
} from 'react';
import { Focus, RotateCw, Scan } from 'lucide-react';
import { useInspectorDisclosure } from '../inspector-disclosures/state';
import { SegmentedRow } from '../../ui/compact-inspector-controls';
import {
  findVisibleDisclosureControl,
  InspectorDisclosureView,
} from '../../ui/compact-inspector-controls/disclosure';
import { depthLabels, SpatialNumericField } from '../../ui/focus-appearance/spatial';
import { translate } from '../../platform/i18n';
import {
  DEFAULT_CAMERA_DEPTH as DEFAULT_QUICK_EDIT_DEPTH,
  DEFAULT_CAMERA_PERSPECTIVE as DEFAULT_QUICK_EDIT_PERSPECTIVE,
} from '../../features/video/project/motion/spatial';
import { defaultVirtualCamera } from '../../features/video/project/motion/virtual-camera';
import type { QuickEditZoomRegion } from '../../features/video/review/advanced/types';
import type { QuickEditZoomRegionPatch } from '../../features/video/review/advanced/zoom';
import { ReviewButton, reviewTextButtonClassName } from './controls';
import { ReviewSpatialToolContext } from './spatial-controls';
import type { SpatialTool } from './spatial-gesture';

type SpatialSection = 'orientation' | 'optics' | 'focus';

export type ReviewSpatialPreciseReveal = {
  field: 'x' | 'y' | 'width';
  seq: number;
};

type Props = {
  tool: Exclude<SpatialTool, 'position'>;
  section?: SpatialSection | undefined;
  onTool?: ((tool: Exclude<SpatialTool, 'position'>) => void) | undefined;
  region: QuickEditZoomRegion;
  previewRegion?: QuickEditZoomRegion | undefined;
  revealPreciseToken?: number | undefined;
  revealPrecise?: ReviewSpatialPreciseReveal | null | undefined;
  onRevealPreciseHandled?: ((seq: number) => void) | undefined;
  onChange(patch: QuickEditZoomRegionPatch): void;
  onPreview?: ((patch: QuickEditZoomRegionPatch | null) => void) | undefined;
};

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value));
}

function CameraFocusMap(props: {
  region: QuickEditZoomRegion;
  previewRegion?: QuickEditZoomRegion | undefined;
  disabled?: boolean | undefined;
  onChange(patch: QuickEditZoomRegionPatch): void;
  onPreview?: ((patch: QuickEditZoomRegionPatch | null) => void) | undefined;
}) {
  const depth =
    props.previewRegion?.depthOfField ?? props.region.depthOfField ?? DEFAULT_QUICK_EDIT_DEPTH;
  const committedDepth = props.region.depthOfField ?? DEFAULT_QUICK_EDIT_DEPTH;
  const perspective =
    props.previewRegion?.perspective ?? props.region.perspective ?? DEFAULT_QUICK_EDIT_PERSPECTIVE;
  const camera = perspective.camera ?? defaultVirtualCamera();
  const isArea = depth.enabled && depth.mode === 'area';
  const isDepth = depth.enabled && depth.mode === 'depth';
  const [draftPoint, setDraftPoint] = useState<{ x: number; y: number } | null>(null);
  const x = isArea
    ? (draftPoint?.x ?? depth.x) * 100
    : isDepth
      ? depth.x * 100
      : clampPercent(50 + (camera.focusDistance * 100 - 100) / 5);
  const y = isArea
    ? (draftPoint?.y ?? depth.y) * 100
    : isDepth
      ? depth.y * 100
      : camera.targetY * 100;
  const width = isArea || isDepth ? depth.width * 100 : camera.focusRange * 100;
  const blur = (isArea || isDepth ? depth.strength * 100 : camera.blur * 100) / 24;
  const softness = isArea || isDepth ? depth.softness * 100 : 30;
  const radius = width / 2;
  const linearAngle = 90 + perspective.rotateZ + (isDepth ? y - 50 : 0);
  const linearMask = [
    `${linearAngle}deg`,
    `transparent ${x - radius - softness / 2}%`,
    `black ${x - radius}% ${x + radius}%`,
    `transparent ${x + radius + softness / 2}%`,
  ].join(', ');
  const mask = isArea
    ? `radial-gradient(circle at ${x}% ${y}%, black ${radius}%, transparent ${radius + softness * 0.5}%)`
    : `linear-gradient(${linearMask})`;
  const mapRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ pointerId: number; point: { x: number; y: number } } | null>(null);
  const escapeHandlerRef = useRef<((event: KeyboardEvent) => void) | null>(null);
  const onPreviewRef = useRef(props.onPreview);
  useLayoutEffect(() => {
    onPreviewRef.current = props.onPreview;
  });
  const detachEscape = useCallback(() => {
    if (!escapeHandlerRef.current) return;
    window.removeEventListener('keydown', escapeHandlerRef.current, true);
    escapeHandlerRef.current = null;
  }, []);
  const cancelDrag = useCallback(
    (releaseCapture = true) => {
      const active = dragRef.current;
      if (!active) return;
      dragRef.current = null;
      detachEscape();
      setDraftPoint(null);
      const node = mapRef.current;
      if (releaseCapture && node?.hasPointerCapture?.(active.pointerId)) {
        node.releasePointerCapture(active.pointerId);
      }
      onPreviewRef.current?.(null);
    },
    [detachEscape]
  );
  useEffect(() => {
    if (!isArea || props.disabled) cancelDrag();
  }, [isArea, props.disabled, cancelDrag]);
  useEffect(
    () => () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      detachEscape();
      onPreviewRef.current?.(null);
    },
    [detachEscape]
  );
  const isMapDisabled = (node: HTMLElement | null) =>
    Boolean(props.disabled) || Boolean(node?.closest('fieldset:disabled, fieldset[disabled]'));
  const readPoint = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return null;
    return {
      x: clampPercent(Math.round((100 * (event.clientX - box.x)) / box.width)) / 100,
      y: clampPercent(Math.round((100 * (event.clientY - box.y)) / box.height)) / 100,
    };
  };
  return (
    <div
      ref={mapRef}
      className="review-spatial-focus-map"
      data-ui="focus.camera.focusMap"
      data-area={isArea || undefined}
      aria-hidden="true"
      onPointerDown={(event) => {
        if (!isArea || event.button !== 0 || dragRef.current || isMapDisabled(event.currentTarget))
          return;
        const point = readPoint(event);
        if (!point) return;
        dragRef.current = { pointerId: event.pointerId, point };
        escapeHandlerRef.current = (keyEvent) => {
          if (keyEvent.key !== 'Escape' || !dragRef.current) return;
          keyEvent.preventDefault();
          keyEvent.stopPropagation();
          cancelDrag();
        };
        window.addEventListener('keydown', escapeHandlerRef.current, true);
        setDraftPoint(point);
        event.currentTarget.setPointerCapture?.(event.pointerId);
        props.onPreview?.({ depthOfField: { ...committedDepth, enabled: true, ...point } });
      }}
      onPointerMove={(event) => {
        const active = dragRef.current;
        if (!active || active.pointerId !== event.pointerId) return;
        if (!isArea || isMapDisabled(event.currentTarget)) return cancelDrag();
        if (
          typeof event.currentTarget.hasPointerCapture === 'function' &&
          !event.currentTarget.hasPointerCapture(event.pointerId)
        )
          return;
        const point = readPoint(event);
        if (!point) return;
        dragRef.current = { pointerId: active.pointerId, point };
        setDraftPoint(point);
        props.onPreview?.({ depthOfField: { ...committedDepth, enabled: true, ...point } });
      }}
      onPointerUp={(event) => {
        const active = dragRef.current;
        if (!active || active.pointerId !== event.pointerId) return;
        if (!isArea || isMapDisabled(event.currentTarget)) return cancelDrag();
        dragRef.current = null;
        detachEscape();
        setDraftPoint(null);
        if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
        props.onPreview?.(null);
        if (active.point.x !== committedDepth.x || active.point.y !== committedDepth.y) {
          props.onChange({ depthOfField: { ...committedDepth, enabled: true, ...active.point } });
        }
      }}
      onPointerCancel={(event) => {
        if (dragRef.current?.pointerId !== event.pointerId) return;
        cancelDrag();
      }}
      onLostPointerCapture={(event) => {
        if (dragRef.current?.pointerId !== event.pointerId) return;
        cancelDrag(false);
      }}
    >
      <div style={{ filter: `blur(${blur}px)` }} />
      <div style={{ maskImage: mask, WebkitMaskImage: mask }} />
      {isArea ? <i style={{ left: `${x}%`, top: `${y}%` }} /> : null}
    </div>
  );
}

/** Exact fields follow the camera group or preview tool without enabling authored effects. */
export function ReviewSpatialInspector(props: Props) {
  const { onRevealPreciseHandled, revealPrecise, revealPreciseToken } = props;
  const spatial = useContext(ReviewSpatialToolContext);
  const hasSpatialToolbar = Boolean(spatial?.contextualToolbar);
  const perspective = props.region.perspective ?? DEFAULT_QUICK_EDIT_PERSPECTIVE;
  const depth = props.region.depthOfField ?? DEFAULT_QUICK_EDIT_DEPTH;
  const [preciseOpen, setPreciseOpen] = useInspectorDisclosure(
    'gallery.videoReview.depthOfField',
    false
  );
  const [pendingFocus, setPendingFocus] = useState<ReviewSpatialPreciseReveal | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const lastRevealSeq = useRef(0);
  const hasPrecisePosition = props.section === 'focus' ? depth.enabled : props.tool === 'focus';

  useLayoutEffect(() => {
    const seq = revealPrecise?.seq ?? revealPreciseToken ?? 0;
    if (seq === 0 || seq === lastRevealSeq.current) return;
    if (!hasPrecisePosition) {
      if (revealPrecise) {
        lastRevealSeq.current = seq;
        onRevealPreciseHandled?.(seq);
      }
      return;
    }
    lastRevealSeq.current = seq;
    if (!preciseOpen) setPreciseOpen(true);
    if (revealPrecise) setPendingFocus(revealPrecise);
  }, [
    revealPrecise,
    revealPreciseToken,
    onRevealPreciseHandled,
    hasPrecisePosition,
    preciseOpen,
    setPreciseOpen,
  ]);

  useEffect(() => {
    if (!pendingFocus) return;
    if (!hasPrecisePosition) {
      setPendingFocus(null);
      onRevealPreciseHandled?.(pendingFocus.seq);
      return;
    }
    if (!preciseOpen || !containerRef.current) return;
    const label = translate(depthLabels[pendingFocus.field]);
    const target = findVisibleDisclosureControl(containerRef.current, label);
    if (target) {
      target.focus({ preventScroll: false });
      target.scrollIntoView?.({ block: 'nearest' });
    }
    setPendingFocus(null);
    onRevealPreciseHandled?.(pendingFocus.seq);
  }, [pendingFocus, hasPrecisePosition, preciseOpen, onRevealPreciseHandled]);

  const depthField = (key: keyof typeof depthLabels) => (
    <SpatialNumericField
      key={key}
      compactStrength
      kind="depth"
      field={key}
      value={depth[key]}
      previewValue={props.previewRegion?.depthOfField?.[key]}
      onPreview={(value) =>
        props.onPreview?.(
          value === null || value === depth[key]
            ? null
            : { depthOfField: { ...depth, enabled: true, [key]: value } }
        )
      }
      onChange={(value) => {
        if (value !== depth[key])
          props.onChange({ depthOfField: { ...depth, enabled: true, [key]: value } });
      }}
    />
  );

  const precisePositionDisclosure = (
    <InspectorDisclosureView
      label={translate('gallery.videoReview.precisePosition')}
      open={preciseOpen}
      onOpenChange={setPreciseOpen}
      dataUi="gallery.videoReview.disclosure"
      bodyClassName="review-inspector-section-body"
    >
      {depthField('x')}
      {depthField('y')}
      {depthField('width')}
    </InspectorDisclosureView>
  );

  const perspectiveFields = (keys: readonly ('rotateX' | 'rotateY' | 'rotateZ' | 'strength')[]) =>
    keys.map((key) => (
      <SpatialNumericField
        key={key}
        compactStrength
        kind="perspective"
        field={key}
        value={perspective[key]}
        previewValue={props.previewRegion?.perspective?.[key]}
        onPreview={(value) =>
          props.onPreview?.(
            value === null || value === perspective[key]
              ? null
              : { perspective: { ...perspective, enabled: true, [key]: value } }
          )
        }
        onChange={(value) => {
          if (value !== perspective[key])
            props.onChange({
              perspective: { ...perspective, enabled: true, [key]: value },
            });
        }}
      />
    ));

  if (props.section === 'orientation') {
    const editInFrameLabel = translate('gallery.videoReview.cameraEditInFrame');
    return (
      <div className="sniptale-parameter-stack" data-ui="focus.camera.orientation">
        {perspectiveFields(['rotateX', 'rotateY', 'rotateZ'])}
        {props.onTool && !hasSpatialToolbar ? (
          <div className="review-camera-gesture-row" data-ui="focus.camera.orientationGesture">
            <span className="review-camera-gesture-label">{editInFrameLabel}</span>
            <div
              className="review-camera-gesture-actions"
              role="group"
              aria-label={editInFrameLabel}
            >
              {(
                [
                  ['tilt', 'gallery.videoReview.spatialToolTilt', Scan],
                  ['rotation', 'gallery.videoReview.spatialToolRotation', RotateCw],
                ] as const
              ).map(([toolId, labelKey, Icon]) => {
                const label = translate(labelKey);
                const active = props.tool === toolId;
                return (
                  <ReviewButton
                    key={toolId}
                    label={label}
                    aria-pressed={active}
                    className={`${reviewTextButtonClassName} review-camera-gesture-btn`}
                    onClick={() => props.onTool?.(toolId)}
                  >
                    <Icon size={14} aria-hidden />
                    <span>{label}</span>
                  </ReviewButton>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  if (props.section === 'optics') {
    return (
      <div className="sniptale-parameter-stack" data-ui="focus.camera.optics">
        {perspectiveFields(['strength'])}
      </div>
    );
  }

  if (props.section === 'focus') {
    const isAreaMode = depth.enabled && depth.mode === 'area';
    const focusLabel = translate('gallery.videoReview.cameraPickFocusInFrame');
    const focusActive = props.tool === 'focus';
    return (
      <div ref={containerRef} className="sniptale-parameter-stack" data-ui="focus.camera.depth">
        <SegmentedRow<'off' | 'area' | 'depth'>
          ariaLabel={translate('gallery.videoReview.depthMode')}
          label={translate('gallery.videoReview.depthMode')}
          value={depth.enabled ? depth.mode : 'off'}
          options={[
            { value: 'off', label: translate('gallery.videoReview.depthModeOff') },
            { value: 'area', label: translate('gallery.videoReview.depthModeArea') },
            { value: 'depth', label: translate('gallery.videoReview.depthModeDepth') },
          ]}
          onChange={(mode) => {
            if (mode !== 'area' && props.tool === 'focus') props.onTool?.('tilt');
            props.onChange({
              depthOfField: {
                ...depth,
                enabled: mode !== 'off',
                mode: mode === 'off' ? depth.mode : mode,
              },
            });
          }}
        />
        {spatial?.setFocusTarget && (
          <div
            className="review-camera-focus-preview"
            data-ui="gallery.videoReview.cameraFocusPreview"
            ref={spatial.setFocusTarget}
          />
        )}
        <CameraFocusMap
          region={props.region}
          previewRegion={props.previewRegion}
          onChange={props.onChange}
          onPreview={props.onPreview}
        />
        {props.onTool && isAreaMode && !hasSpatialToolbar ? (
          <div className="review-camera-gesture-row" data-ui="focus.camera.focusGesture">
            <ReviewButton
              label={focusLabel}
              aria-pressed={focusActive}
              data-spatial-tool="focus"
              className={[
                reviewTextButtonClassName,
                'review-camera-gesture-btn review-camera-gesture-btn-wide !w-full justify-start',
              ].join(' ')}
              onClick={() => props.onTool?.(focusActive ? 'tilt' : 'focus')}
            >
              <Focus size={14} aria-hidden />
              <span>{focusLabel}</span>
            </ReviewButton>
          </div>
        ) : null}
        {depth.enabled ? (
          <>
            {depthField('strength')}
            {depthField('softness')}
            {precisePositionDisclosure}
          </>
        ) : null}
      </div>
    );
  }

  return (
    <>
      {props.tool !== 'focus' ? (
        <div className="sniptale-parameter-stack">
          {perspectiveFields(
            props.tool === 'rotation'
              ? (['rotateZ'] as const)
              : (['rotateX', 'rotateY', 'rotateZ', 'strength'] as const)
          )}
        </div>
      ) : (
        <div ref={containerRef} className="sniptale-parameter-stack">
          {depthField('strength')}
          {depthField('softness')}
          {precisePositionDisclosure}
        </div>
      )}
    </>
  );
}
