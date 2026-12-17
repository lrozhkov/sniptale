import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Focus, RotateCw, Scan } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { useInspectorDisclosure } from '../../composition/inspector-disclosures/state';
import { SegmentedRow } from '../../ui/compact-inspector-controls';
import { InspectorDisclosureView } from '../../ui/compact-inspector-controls/disclosure';
import { depthLabels, SpatialNumericField } from '../../ui/focus-appearance/spatial';
import { translate } from '../../platform/i18n';
import {
  DEFAULT_CAMERA_DEPTH as DEFAULT_QUICK_EDIT_DEPTH,
  DEFAULT_CAMERA_PERSPECTIVE as DEFAULT_QUICK_EDIT_PERSPECTIVE,
} from '../../features/video/project/motion/spatial';
import type { QuickEditZoomRegion } from '../../features/video/review/advanced/types';
import type { QuickEditZoomRegionPatch } from '../../features/video/review/advanced/zoom';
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

function findVisibleDepthControl(container: HTMLElement, label: string): HTMLElement | null {
  for (const node of container.querySelectorAll<HTMLElement>(
    'input[aria-label], button[aria-label]'
  )) {
    if (node.getAttribute('aria-label') !== label) continue;
    if (node.closest('details:not([open])')) continue;
    return node;
  }
  return null;
}

/** Exact fields follow the camera group or preview tool without enabling authored effects. */
export function ReviewSpatialInspector(props: Props) {
  const { onRevealPreciseHandled, revealPrecise, revealPreciseToken } = props;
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
    const target = findVisibleDepthControl(containerRef.current, label);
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
        {props.onTool ? (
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
                  <ProductActionButton
                    key={toolId}
                    type="button"
                    compact
                    tone="toggle"
                    active={active}
                    className="review-camera-gesture-btn"
                    aria-label={label}
                    aria-pressed={active}
                    title={label}
                    onClick={() => props.onTool?.(toolId)}
                  >
                    <Icon size={14} aria-hidden />
                    <span>{label}</span>
                  </ProductActionButton>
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
        {props.onTool && isAreaMode ? (
          <div className="review-camera-gesture-row" data-ui="focus.camera.focusGesture">
            <ProductActionButton
              type="button"
              compact
              tone="toggle"
              active={focusActive}
              className="review-camera-gesture-btn review-camera-gesture-btn-wide"
              data-spatial-tool="focus"
              aria-label={focusLabel}
              aria-pressed={focusActive}
              title={focusLabel}
              onClick={() => props.onTool?.(focusActive ? 'tilt' : 'focus')}
            >
              <Focus size={14} aria-hidden />
              <span>{focusLabel}</span>
            </ProductActionButton>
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
