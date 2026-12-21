import type { BackgroundImageSource } from '../background-resources/picker';
import { ColorField, SelectField, SegmentedRow } from '../../ui/compact-inspector-controls';
import { reviewSelectFieldClassName } from './controls';
import { PreviewNumericRow as ReviewPreviewNumberRow } from '../../ui/compact-inspector-controls/numeric-preview';
import { useEffect, useRef, useState } from 'react';
import { BackgroundImagePicker } from '../background-resources/picker';
import { translate } from '../../platform/i18n';
import type { QuickEditBackgroundSettings } from '../../features/video/review/advanced/types';
import type { QuickEditBackgroundPatch } from '../../features/video/review/advanced/background';
import { createSolidPaint, type Paint } from '@sniptale/foundation/paint';
import { BackgroundKeys } from '../../ui/background-keys';
import { ReviewBackgroundPaints } from './background-paints';
import { DEFAULT_BACKGROUND_MOTION } from '../../features/video/project/scene/background-motion';

const kinds = [
  { key: 'none', label: 'gallery.videoReview.backgroundNone' },
  { key: 'solid', label: 'gallery.videoReview.backgroundSolid' },
  { key: 'image', label: 'gallery.videoReview.backgroundImage' },
] as const;

function backgroundPaint(background: QuickEditBackgroundSettings): Paint {
  if (!background.enabled) return createSolidPaint('#000000ff');
  if (background.type === 'solid') return createSolidPaint(background.color);
  if (background.type === 'gradient') return { kind: 'gradient', gradient: background.gradient };
  return createSolidPaint('#000000ff');
}

/** Canvas background owner: kind, paint, and layout belong to the whole frame. */
export function ReviewBackgroundInspector(props: {
  composition?: boolean;
  time?: number | undefined;
  pending?: boolean;
  onImportImage?: ((file: BackgroundImageSource, originMediaId?: string) => void) | undefined;
  background: QuickEditBackgroundSettings;
  onChange(patch: QuickEditBackgroundPatch): void;
  onPreview?(patch: QuickEditBackgroundPatch | null): void;
}) {
  const [imageRequested, setImageRequested] = useState(false);
  const { background, onChange } = props;
  const paint = backgroundPaint(background);
  const preview = useRef(props.onPreview);
  preview.current = props.onPreview;
  // Leaving the inspector cancels an unfinished scene gesture.
  useEffect(() => () => preview.current?.(null), []);

  return (
    <div data-ui="gallery.videoReview.backgroundInspector" className="review-inspector-columns">
      <div className="sniptale-parameter-stack">
        {!props.composition && <ReviewZoomObject background={background} onChange={onChange} />}
        <div className="review-background-kinds">
          <SegmentedRow
            label={translate('gallery.videoReview.backgroundType')}
            columns={3}
            ariaLabel={translate('gallery.videoReview.background')}
            options={kinds.map((kind) => ({ value: kind.key, label: translate(kind.label) }))}
            value={
              imageRequested
                ? 'image'
                : background.enabled
                  ? background.type === 'image'
                    ? 'image'
                    : 'solid'
                  : 'none'
            }
            onChange={(kind) => {
              setImageRequested(kind === 'image');
              if (kind === 'image') {
                if (background.rememberedImage) onChange({ enabled: true, type: 'image' });
                return;
              }
              if (kind === 'none') onChange({ enabled: false });
              else {
                const paint =
                  background.enabled && background.type !== 'image'
                    ? backgroundPaint(background)
                    : background.rememberedPaint;
                onChange(
                  paint?.kind === 'gradient'
                    ? { enabled: true, type: 'gradient', gradient: paint.gradient }
                    : { enabled: true, type: 'solid', color: paint?.color ?? '#000000ff' }
                );
              }
            }}
          />
        </div>
        {imageRequested || (background.enabled && background.type === 'image') ? (
          <BackgroundImagePicker
            pending={props.pending ?? false}
            onRemoteSelect={(libraryId) => props.onImportImage?.({ libraryId })}
            onSelect={({ file, originMediaId }) => props.onImportImage?.(file, originMediaId)}
          />
        ) : null}
        {!imageRequested && background.enabled && background.type !== 'image' ? (
          <ReviewBackgroundPaints
            value={paint}
            onPreview={(next) =>
              props.onPreview?.(
                !next
                  ? null
                  : next.kind === 'solid'
                    ? { enabled: true, type: 'solid', color: next.color }
                    : { enabled: true, type: 'gradient', gradient: next.gradient }
              )
            }
            onChange={(next: Paint) =>
              onChange(
                next.kind === 'solid'
                  ? { enabled: true, type: 'solid', color: next.color }
                  : { enabled: true, type: 'gradient', gradient: next.gradient }
              )
            }
          />
        ) : null}
        {background.enabled &&
          (!imageRequested || background.type === 'image') &&
          props.time !== undefined && (
            <BackgroundKeys
              time={props.time}
              motion={background.motion}
              layout={props.composition ? undefined : background.layout}
              paint={background.type === 'image' ? undefined : paint}
              onChange={(motion) => onChange({ motion })}
            />
          )}
      </div>
      {background.enabled && (!props.composition || background.type !== 'solid') ? (
        <ReviewBackgroundLayoutControls
          composition={!!props.composition}
          background={background}
          onChange={onChange}
          onPreview={props.onPreview}
        />
      ) : null}
      {background.enabled ? <ReviewBackgroundMotionControls {...props} /> : null}
    </div>
  );
}

function ReviewBackgroundMotionControls(props: {
  background: QuickEditBackgroundSettings;
  onChange(patch: QuickEditBackgroundPatch): void;
  onPreview?: ((patch: QuickEditBackgroundPatch | null) => void) | undefined;
}) {
  const value = props.background.motion ?? DEFAULT_BACKGROUND_MOTION;
  if (!props.background.enabled) return null;
  if (props.background.type === 'solid')
    return (
      <p className="px-2 text-xs text-[var(--sniptale-color-text-muted)]">
        {translate('editor.scene.backgroundMotionSolidHint')}
      </p>
    );
  return (
    <div className="sniptale-parameter-stack">
      <SegmentedRow<typeof value.mode>
        columns={4}
        ariaLabel={translate('editor.scene.backgroundMotion')}
        label={translate('editor.scene.backgroundMotion')}
        value={value.mode}
        options={[
          { value: 'none', label: translate('editor.scene.backgroundMotionNone') },
          { value: 'drift', label: translate('editor.scene.backgroundMotionDrift') },
          { value: 'glow', label: translate('editor.scene.backgroundMotionGlow') },
          { value: 'waves', label: translate('editor.scene.backgroundMotionWaves') },
        ]}
        onChange={(mode) => props.onChange({ motion: { ...value, mode } })}
      />
      {value.mode !== 'none'
        ? (['speed', 'intensity'] as const).map((key) => (
            <ReviewPreviewNumberRow
              key={key}
              enterBehavior="blur"
              rangePresentation="field"
              label={translate(
                key === 'speed'
                  ? 'editor.scene.backgroundMotionSpeed'
                  : 'editor.scene.backgroundMotionIntensity'
              )}
              value={value[key]}
              min={0}
              max={100}
              step={1}
              unit="%"
              onPreview={(number) =>
                props.onPreview?.(number === null ? null : { motion: { ...value, [key]: number } })
              }
              onChange={(number) => props.onChange({ motion: { ...value, [key]: number } })}
            />
          ))
        : null}
    </div>
  );
}

/** Frame geometry and camera participation, independent of the selected paint kind. */
function ReviewBackgroundLayoutControls({
  composition,
  background,
  onChange,
  onPreview,
}: {
  composition: boolean;
  background: Extract<QuickEditBackgroundSettings, { enabled: true }>;
  onChange(patch: QuickEditBackgroundPatch): void;
  onPreview?: ((patch: QuickEditBackgroundPatch | null) => void) | undefined;
}) {
  const changeShadowColor = (color: string) =>
    onChange({
      layout: {
        ...background.layout,
        shadow: { intensity: background.layout.shadow?.intensity ?? 0, color },
      },
    });
  const layoutField = (key: 'padding' | 'cornerRadius', label: string) => (
    <ReviewPreviewNumberRow
      enterBehavior="blur"
      label={label}
      unit="px"
      min={0}
      max={4096}
      scrubEnabled={false}
      stepperPlacement="sides"
      step={1}
      value={background.layout[key]}
      onPreview={(value) =>
        onPreview?.(value === null ? null : { layout: { ...background.layout, [key]: value } })
      }
      onChange={(value) => onChange({ layout: { ...background.layout, [key]: value } })}
    />
  );
  return (
    <div className="sniptale-parameter-stack">
      {background.type !== 'solid' ? (
        <ReviewPreviewNumberRow
          enterBehavior="blur"
          label={translate('editor.scene.backgroundBlurAmount')}
          rangePresentation="field"
          unit="px"
          min={0}
          max={25}
          step={1}
          value={background.layout.blur ?? 0}
          onPreview={(blur) =>
            onPreview?.(blur === null ? null : { layout: { ...background.layout, blur } })
          }
          onChange={(blur) => onChange({ layout: { ...background.layout, blur } })}
        />
      ) : null}
      {!composition && (
        <>
          {layoutField('padding', translate('gallery.videoReview.backgroundPadding'))}
          {layoutField('cornerRadius', translate('gallery.videoReview.backgroundCornerRadius'))}
          <ReviewPreviewNumberRow
            enterBehavior="blur"
            label={translate('gallery.videoReview.backgroundShadow')}
            rangePresentation="field"
            unit="%"
            min={0}
            max={100}
            step={1}
            value={background.layout.shadow?.intensity ?? 0}
            onPreview={(intensity) =>
              onPreview?.(
                intensity === null
                  ? null
                  : {
                      layout: {
                        ...background.layout,
                        shadow: {
                          color: background.layout.shadow?.color ?? '#475569ff',
                          intensity,
                        },
                      },
                    }
              )
            }
            onChange={(intensity) =>
              onChange({
                layout: {
                  ...background.layout,
                  shadow: { color: background.layout.shadow?.color ?? '#475569ff', intensity },
                },
              })
            }
          />
          <ColorField
            label={translate('gallery.videoReview.backgroundShadowColor')}
            title={translate('gallery.videoReview.backgroundShadowColor')}
            value={background.layout.shadow?.color ?? '#475569ff'}
            onChange={changeShadowColor}
            onPreviewChange={(color) =>
              onPreview?.({
                layout: {
                  ...background.layout,
                  shadow: { intensity: background.layout.shadow?.intensity ?? 0, color },
                },
              })
            }
            onPreviewReset={() => onPreview?.(null)}
          />
        </>
      )}
    </div>
  );
}

/** New modes are explicit; saved legacy framing remains visible until the author changes it. */
function ReviewZoomObject(props: {
  background: QuickEditBackgroundSettings;
  onChange(patch: QuickEditBackgroundPatch): void;
}) {
  const value = props.background.zoomBehavior ?? 'fixed';
  const modes = [
    { value: 'window' as const, label: translate('gallery.videoReview.backgroundZoomWindow') },
    { value: 'content' as const, label: translate('gallery.videoReview.backgroundZoomContent') },
  ];
  if (value === 'window' || value === 'content')
    return (
      <SegmentedRow
        columns={2}
        ariaLabel={translate('gallery.videoReview.backgroundZoom')}
        label={translate('gallery.videoReview.backgroundZoom')}
        value={value}
        options={modes}
        onChange={(zoomBehavior) => props.onChange({ zoomBehavior })}
      />
    );
  return (
    <SelectField<NonNullable<QuickEditBackgroundSettings['zoomBehavior']>>
      className={reviewSelectFieldClassName}
      label={translate('gallery.videoReview.backgroundZoom')}
      value={value}
      options={[
        {
          value,
          label: translate(
            value === 'fixed'
              ? 'gallery.videoReview.backgroundZoomLegacyFixed'
              : 'gallery.videoReview.backgroundZoomLegacyFollow'
          ),
        },
        ...modes,
      ]}
      onChange={(zoomBehavior) => props.onChange({ zoomBehavior })}
    />
  );
}
