import { SpatialNumericField, type depthLabels } from '../../ui/focus-appearance/spatial';
import { translate } from '../../platform/i18n';
import {
  DEFAULT_CAMERA_DEPTH as DEFAULT_QUICK_EDIT_DEPTH,
  DEFAULT_CAMERA_PERSPECTIVE as DEFAULT_QUICK_EDIT_PERSPECTIVE,
} from '../../features/video/project/motion/spatial';
import type { QuickEditZoomRegion } from '../../features/video/review/advanced/types';
import type { QuickEditZoomRegionPatch } from '../../features/video/review/advanced/zoom';
import type { SpatialTool } from './spatial-gesture';
import { ReviewDetails } from './controls';

type Props = {
  tool: Exclude<SpatialTool, 'position'>;
  region: QuickEditZoomRegion;
  previewRegion?: QuickEditZoomRegion | undefined;
  onChange(patch: QuickEditZoomRegionPatch): void;
  onPreview?: ((patch: QuickEditZoomRegionPatch | null) => void) | undefined;
};

/** Exact fields follow the preview tool; navigation never enables an authored effect. */
export function ReviewSpatialInspector(props: Props) {
  const perspective = props.region.perspective ?? DEFAULT_QUICK_EDIT_PERSPECTIVE;
  if (perspective.camera) return null;
  const depth = props.region.depthOfField ?? DEFAULT_QUICK_EDIT_DEPTH;
  const depthField = (key: keyof typeof depthLabels) => (
    <SpatialNumericField
      compactStrength
      kind="depth"
      field={key}
      key={key}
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
  return (
    <>
      {props.tool !== 'focus' ? (
        <div className="sniptale-parameter-stack">
          {(props.tool === 'rotation'
            ? (['rotateZ'] as const)
            : (['rotateX', 'rotateY', 'strength'] as const)
          ).map((key) => (
            <SpatialNumericField
              compactStrength
              kind="perspective"
              field={key}
              key={key}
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
                  props.onChange({ perspective: { ...perspective, enabled: true, [key]: value } });
              }}
            />
          ))}
        </div>
      ) : (
        <>
          {depthField('strength')}
          {depthField('softness')}
          <ReviewDetails
            preferenceId="gallery.videoReview.depthOfField"
            label={translate('gallery.videoReview.precisePosition')}
          >
            {depthField('x')}
            {depthField('y')}
            {depthField('width')}
          </ReviewDetails>
        </>
      )}
    </>
  );
}
