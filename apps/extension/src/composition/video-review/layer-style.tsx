import {
  blends,
  operations,
  isMatte,
  type LayerStyle,
} from '../../features/video/review/annotation-effects/layer-style';
import type {
  ReviewAnnotationEffects,
  ReviewShapeClip,
} from '../../features/video/review/annotation-effects/types';
import { translate } from '../../platform/i18n';
import { NumericRow, SelectField, SegmentedRow } from '../../ui/compact-inspector-controls';
import { graphicName } from './graphic-kind';
import { reviewSelectFieldClassName, ReviewDetails, reviewTimeLabel } from './controls';
import { AnnotationNumeric } from './annotation-effects-numeric';
import type { useReviewAnnotationEffects } from './annotation-effects-editor';

interface Props {
  target: {
    id: string;
    graphicTrack?: string | null;
    attachment?: string;
    layerStyle?: LayerStyle;
  };
  lane: ReviewAnnotationEffects | undefined;
  disabled: boolean;
  combine?: boolean;
  usedAsSource?: boolean;
  editor?: ReturnType<typeof useReviewAnnotationEffects>;
  onChange: (value: LayerStyle) => void;
}

export function LayerBlend({
  target,
  disabled,
  onChange,
}: Pick<Props, 'target' | 'disabled' | 'onChange'>) {
  const style = target.layerStyle ?? {};
  return (
    <SelectField<'normal' | (typeof blends)[number]>
      className={reviewSelectFieldClassName}
      label={translate('gallery.videoReview.layerBlend')}
      disabled={disabled}
      options={(['normal', ...blends] as const).map((value) => ({
        value,
        label: translate(`gallery.videoReview.layer_${value}`),
      }))}
      value={style.blend ?? 'normal'}
      onChange={(value) => {
        const next = { ...style };
        if (value === 'normal') delete next.blend;
        else next.blend = value;
        onChange(next);
      }}
    />
  );
}

/** Use the original layer number even when a mask and a title accept different sources. */
export function graphicSourceChoices(
  lane: Props['lane'],
  accepts: (shape: ReviewShapeClip) => boolean
) {
  return (lane?.shapeClips ?? []).flatMap((shape, index) => {
    if (!accepts(shape)) return [];
    const name =
      shape.sourceX === undefined
        ? graphicName(shape)
        : translate('gallery.videoReview.liftedRegion');
    return [{ shape, label: name + ' ' + (index + 1) }];
  });
}

function sourceOption(shape: ReviewShapeClip, label: string) {
  const x = shape.x * 32,
    y = shape.y * 18,
    width = shape.width * 32,
    height = shape.height * 18;
  const cx = x + width / 2,
    cy = y + height / 2;
  return {
    value: shape.id,
    label,
    description: reviewTimeLabel(shape.start) + ' – ' + reviewTimeLabel(shape.end),
    icon: (
      <svg width="32" height="18" viewBox="0 0 32 18" aria-hidden="true">
        <rect
          x=".5"
          y=".5"
          width="31"
          height="17"
          rx="2"
          fill="currentColor"
          fillOpacity=".08"
          stroke="currentColor"
          strokeOpacity=".35"
        />
        <g
          transform={`rotate(${shape.rotation} ${cx} ${cy})`}
          stroke="currentColor"
          strokeWidth=".8"
          fill={shape.fill}
        >
          {shape.kind === 'ellipse' ? (
            <ellipse cx={cx} cy={cy} rx={width / 2} ry={height / 2} />
          ) : (
            <rect x={x} y={y} width={width} height={height} rx="1" />
          )}
        </g>
      </svg>
    ),
  };
}

export function isLayerSource(lane: Props['lane'], id: string) {
  const uses = (item: { layerStyle?: LayerStyle }) =>
    (item.layerStyle?.combine?.sourceId ?? item.layerStyle?.mask?.sourceId) === id;
  return !!(
    lane?.shapeClips?.some(uses) ||
    lane?.textClips?.some(uses) ||
    lane?.instances.some(uses)
  );
}

type Mode = 'off' | 'mask' | 'combine';
export function LayerMask(props: Props) {
  const { target, lane, disabled, combine = false, onChange, editor } = props;
  const style = target.layerStyle ?? {};
  const { blend, mask } = style;
  const source = mask?.sourceId ?? style.combine?.sourceId;
  const mode: Mode = style.combine ? 'combine' : mask ? 'mask' : 'off';
  const shapes = graphicSourceChoices(
    lane,
    (shape) =>
      shape.id !== target.id && shape.graphicTrack === target.graphicTrack && isMatte(shape)
  ).map(({ shape, label }) => sourceOption(shape, label));
  const used = props.usedAsSource ?? isLayerSource(lane, target.id);
  if (target.attachment === 'content' && !source) return null;
  const update = (choice: Mode, sourceId = source ?? shapes[0]?.value) => {
    const next: LayerStyle = blend ? { blend } : {};
    if (choice === 'mask' && sourceId)
      next.mask = { sourceId, inverted: mask?.inverted ?? false, feather: mask?.feather ?? 0 };
    if (choice === 'combine' && sourceId)
      next.combine = { sourceId, operation: style.combine?.operation ?? 'union' };
    onChange(next);
  };
  const modes: Mode[] = combine ? ['off', 'mask', 'combine'] : ['off', 'mask'];
  const label = translate(
    combine ? 'gallery.videoReview.layerOperation' : 'gallery.videoReview.layer_mask'
  );
  const feather = {
    label: translate('gallery.videoReview.layerFeather'),
    disabled,
    value: mask?.feather ?? 0,
    min: 0,
    max: 64,
    step: 1,
    precision: 0,
    unit: 'px' as const,
  };
  const soften = (value: number) => ({ ...style, mask: { ...mask!, feather: value } });
  const hint = used
    ? 'gallery.videoReview.layerSourceHint'
    : !shapes.length && !source
      ? 'gallery.videoReview.layerAddHint'
      : null;
  return (
    <ReviewDetails
      preferenceId={combine ? 'annotation.shape.mask' : 'annotation.layer.mask'}
      label={label}
      initiallyOpen={!!source}
    >
      {target.attachment === 'content' && source && (
        <p className="m-0 text-xs font-normal opacity-80">
          {translate('gallery.videoReview.layerPausedHint')}
        </p>
      )}
      {hint ? (
        <p className="m-0 text-xs font-normal opacity-80">{translate(hint)}</p>
      ) : (
        <>
          <SegmentedRow<Mode>
            label={translate('gallery.videoReview.styleFamilyMode')}
            ariaLabel={label}
            columns={combine ? 3 : 2}
            value={mode}
            options={modes.map((value) => ({
              value,
              label: translate(`gallery.videoReview.layer_${value}`),
              disabled: disabled || (!shapes.length && value !== 'off'),
            }))}
            onChange={(value) => update(value)}
          />
          {source && (
            <SelectField<string>
              className={reviewSelectFieldClassName}
              label={translate('gallery.videoReview.layerSource')}
              disabled={disabled}
              options={
                shapes.some((x) => x.value === source)
                  ? shapes
                  : [
                      {
                        value: source,
                        label: translate('gallery.videoReview.layerMissing'),
                        disabled: true,
                      },
                      ...shapes,
                    ]
              }
              value={source}
              onChange={(id) => update(mode, id)}
            />
          )}
          {mask && (
            <>
              <SegmentedRow<'inside' | 'outside'>
                label={translate('gallery.videoReview.layerKeep')}
                ariaLabel={translate('gallery.videoReview.layerKeep')}
                columns={2}
                value={mask.inverted ? 'outside' : 'inside'}
                options={(['inside', 'outside'] as const).map((value) => ({
                  value,
                  label: translate(`gallery.videoReview.layer_${value}`),
                  disabled,
                }))}
                onChange={(value) =>
                  onChange({ ...style, mask: { ...mask, inverted: value === 'outside' } })
                }
              />
              {editor ? (
                <AnnotationNumeric
                  {...feather}
                  editor={editor}
                  id={target.id}
                  rangePresentation="field"
                  scrub={{ min: 0, max: 64, step: 1 }}
                  patch={(value) => ({ layerStyle: soften(value) })}
                />
              ) : (
                <NumericRow
                  {...feather}
                  appearance="plain"
                  stepperPlacement="sides"
                  enterBehavior="blur"
                  onPreviewValue={() => undefined}
                  onCommitValue={(value) => onChange(soften(value))}
                />
              )}
            </>
          )}
          {style.combine && (
            <SelectField<(typeof operations)[number]>
              className={reviewSelectFieldClassName}
              label={translate('gallery.videoReview.layerAction')}
              disabled={disabled}
              value={style.combine.operation}
              options={operations.map((value) => ({
                value,
                label: translate(`gallery.videoReview.layer_${value}`),
              }))}
              onChange={(operation) =>
                onChange({ ...style, combine: { sourceId: style.combine!.sourceId, operation } })
              }
            />
          )}
        </>
      )}
    </ReviewDetails>
  );
}

export function LayerStyleFields(props: Props) {
  return (
    <>
      <LayerBlend {...props} />
      <LayerMask {...props} />
    </>
  );
}
