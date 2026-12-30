import { translate } from '../../platform/i18n';
import type { GraphicGrip } from './graphic-drag';
import type { GraphicFrame } from './graphic-frame';
import { PreviewGrip, previewHandles, selectionBorder, selectionColor } from './preview-selection';

export function graphicGrip(target: Element): GraphicGrip | null {
  const value = target.getAttribute('data-graphic-grip');
  if (value === 'rotate') return value;
  if (value && /^[0-3]$/.test(value)) return Number(value) as GraphicGrip;
  return null;
}

/** Use the same on-screen hit areas, cursor orientation and rotation handle as a single shape. */
export function GraphicHandles({
  frame,
  size,
  active,
}: {
  frame: GraphicFrame;
  size: { width: number; height: number };
  active: GraphicGrip | null;
}) {
  const plane = previewHandles(size, size);
  return (
    <svg
      className="pointer-events-none absolute inset-0 overflow-visible"
      width={size.width}
      height={size.height}
    >
      <polygon
        data-graphic-frame=""
        points={frame.corners.map(({ x, y }) => x + ',' + y).join(' ')}
        fill="none"
        stroke={selectionColor}
        strokeWidth={selectionBorder}
      />
      {plane.box(frame.corners, 'uniform').map(({ grip, style, ...control }) => (
        <PreviewGrip
          key={grip}
          {...control}
          plane={plane}
          kind={style}
          active={active === grip}
          data-graphic-grip={grip}
          tabIndex={0}
          name={translate(
            grip === 'rotate'
              ? 'gallery.videoReview.graphicRotate'
              : 'gallery.videoReview.graphicScale'
          )}
        />
      ))}
    </svg>
  );
}
