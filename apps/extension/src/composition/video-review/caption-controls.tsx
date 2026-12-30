import { useEffect, useState } from 'react';
import type { ReviewTextFragment } from '../../features/video/review/text-types';
import { reviewCaptionMargin } from '../../features/video/review/text-validation';
import { prepareLibraryFonts } from '../../workflows/fonts/prepare';
import { reviewCaptionFontFamily } from '../../workflows/video-review/render-fonts';
import { ReviewDetails } from './controls';
import { ReviewInspectorColumns } from './inspector-sections';
import { SegmentedRow, ToggleField } from '../../ui/compact-inspector-controls';
import {
  createReviewCaptionSettings,
  type ReviewCaptionSettings,
  type ReviewCaptionStyle,
} from '../../features/video/review/text-document';
import { translate } from '../../platform/i18n';
import { CaptionStyleFields } from '../../ui/video-text/caption-style';
import { PreviewNumericRow } from '../../ui/compact-inspector-controls/numeric-preview';

const minSizePercent = 1.5;
const maxSizePercent = 15;

/** Live caption specimen reflects color, backdrop, size, and vertical placement. */
function ReviewCaptionPreview(props: {
  style: ReviewCaptionStyle;
  sizePercent: number;
  marginPercent: number;
  scene: boolean;
  text: string;
  disabled?: boolean | undefined;
}) {
  const ratio = (props.sizePercent - minSizePercent) / (maxSizePercent - minSizePercent);
  const fontSize = 11 + ratio * (28 - 11);
  const { font } = props.style;
  useEffect(() => {
    if (!font) return;
    const controller = new AbortController();
    void prepareLibraryFonts([font], { signal: controller.signal }).catch(() => undefined);
    return () => controller.abort();
  }, [font]);
  return (
    <div
      data-ui="gallery.videoReview.captionPreview"
      aria-hidden="true"
      className={[
        'flex w-full min-w-0 justify-center overflow-hidden',
        props.scene ? 'aspect-video max-h-[192px]' : 'h-[80px]',
        'rounded-[var(--sniptale-editor-radius,6px)] px-2.5',
        props.style.position === 'top' ? 'items-start' : 'items-end',
        props.disabled ? 'opacity-60' : '',
      ].join(' ')}
      style={{ background: '#626c82' }}
    >
      <span
        className="relative max-w-full truncate rounded-[4px] px-2 py-0.5 leading-[1.2]"
        style={{
          [props.style.position]: `${props.marginPercent}%`,
          color: props.style.color,
          backgroundColor: props.style.background,
          fontFamily: reviewCaptionFontFamily(font),
          fontWeight: 400,
          fontSize: `${fontSize}px`,
        }}
      >
        {props.text}
      </span>
    </div>
  );
}

/** Scene defaults and fragment overrides share the existing compact inspector controls. */
function ReviewCaptionStyleControls(props: {
  style: ReviewCaptionStyle;
  sampleText?: string | undefined;
  disabled?: boolean;
  track?: { enabled: boolean; onChange(enabled: boolean): void };
  onChange(style: ReviewCaptionStyle): void;
}) {
  const [previewSize, setPreviewSize] = useState<number | null>(null);
  const [previewMargin, setPreviewMargin] = useState<number | null>(null);
  const sizePercent = props.style.fontSize * 100;
  const marginPercent = (props.style.margin ?? reviewCaptionMargin.default) * 100;
  const preview = (
    <ReviewCaptionPreview
      scene={!!props.track}
      style={props.style}
      sizePercent={previewSize ?? sizePercent}
      marginPercent={previewMargin ?? marginPercent}
      text={props.sampleText?.trim() || translate('gallery.videoReview.captions')}
      disabled={props.disabled}
    />
  );
  const fields = (
    <CaptionStyleFields
      style={props.style}
      sampleText={props.sampleText}
      disabled={!!props.disabled}
      onChange={props.onChange}
      dataUi="gallery.videoReview.captionStyle"
      marginControl={
        <PreviewNumericRow
          label={translate(
            props.style.position === 'top'
              ? 'gallery.videoReview.captionMarginTop'
              : 'gallery.videoReview.captionMarginBottom'
          )}
          rangePresentation="field"
          unit="%"
          value={marginPercent}
          min={0}
          max={reviewCaptionMargin.max * 100}
          step={0.1}
          precision={1}
          disabled={props.disabled ?? false}
          onPreview={setPreviewMargin}
          onChange={(value) => props.onChange({ ...props.style, margin: value / 100 })}
        />
      }
      sizeControl={
        <PreviewNumericRow
          label={translate('gallery.videoReview.captionSize')}
          rangePresentation="field"
          unit="%"
          value={sizePercent}
          min={minSizePercent}
          max={maxSizePercent}
          step={0.1}
          precision={1}
          disabled={props.disabled ?? false}
          onPreview={setPreviewSize}
          onChange={(value) => props.onChange({ ...props.style, fontSize: value / 100 })}
        />
      }
    />
  );
  if (!props.track)
    return (
      <div className="sniptale-parameter-stack min-w-0">
        {preview}
        {fields}
      </div>
    );
  return (
    <ReviewInspectorColumns colorFields>
      <div className="sniptale-parameter-stack">
        <ToggleField
          presentation="segments"
          value={props.track.enabled}
          disabled={props.disabled}
          label={translate('gallery.videoReview.captionsEnabled')}
          onChange={props.track.onChange}
        />
        {props.track.enabled ? (
          preview
        ) : (
          <p className="review-caption-disabled-hint">
            {translate('gallery.videoReview.captionsDisabledHint')}
          </p>
        )}
      </div>
      {props.track.enabled && (
        <ReviewDetails
          initiallyOpen
          level="section"
          preferenceId="group:scene-caption-style"
          label={translate('gallery.videoReview.captionStyle')}
        >
          <div className="review-caption-dependent">{fields}</div>
        </ReviewDetails>
      )}
    </ReviewInspectorColumns>
  );
}

/** The scene owns burn-in enablement independently from timeline visibility. */
export function ReviewCaptionSceneControls(props: {
  settings: ReviewCaptionSettings | undefined;
  sampleText?: string | undefined;
  disabled?: boolean;
  onChange(settings: ReviewCaptionSettings): void;
}) {
  const settings = props.settings ?? createReviewCaptionSettings();
  return (
    <div data-ui="gallery.videoReview.captionScene">
      <ReviewCaptionStyleControls
        style={settings.style}
        sampleText={props.sampleText}
        disabled={!!props.disabled}
        track={{
          enabled: settings.enabled,
          onChange: (enabled) => props.onChange({ ...settings, enabled }),
        }}
        onChange={(style) => props.onChange({ ...settings, style })}
      />
    </div>
  );
}

/** The Text toolbar owns visibility. A hidden phrase can also be restored from Appearance. */
export function ReviewFragmentCaptionControls(props: {
  fragment: ReviewTextFragment;
  settings: ReviewCaptionSettings;
  /** Inline fields belong to the parent inspector Appearance category. */
  presentation?: 'disclosure' | 'inline';
  disabled: boolean;
  onChange(patch: { showInVideo?: boolean; style?: ReviewCaptionStyle | null }): void;
}) {
  const { fragment } = props;
  if (!fragment.showInVideo)
    return props.presentation === 'inline' ? (
      <ToggleField
        presentation="segments"
        label={translate('gallery.videoReview.textFragmentShown')}
        value={false}
        disabled={props.disabled}
        onChange={(showInVideo) => props.onChange({ showInVideo })}
      />
    ) : null;
  const mode = fragment.style ? 'custom' : 'inherit';
  const label = translate('gallery.videoReview.styleFamilyMode');
  const style = (
    <div className="sniptale-parameter-stack min-w-0">
      <SegmentedRow<'inherit' | 'custom'>
        label={label}
        ariaLabel={label}
        columns={2}
        value={mode}
        options={[
          {
            value: 'inherit',
            label: translate('gallery.videoReview.styleModeTrackDefault'),
            disabled: props.disabled,
            ...(fragment.style && {
              description: translate('gallery.videoReview.styleModeTrackDefaultDescription'),
            }),
          },
          {
            value: 'custom',
            label: translate('gallery.videoReview.styleModeCustom'),
            disabled: props.disabled,
            ...(!fragment.style && {
              description: translate('gallery.videoReview.styleModeCustomDescription'),
            }),
          },
        ]}
        onChange={(next) => {
          if (props.disabled || next === mode) return;
          props.onChange({ style: next === 'inherit' ? null : { ...props.settings.style } });
        }}
      />
      {fragment.style && (
        <ReviewCaptionStyleControls
          key={fragment.id}
          style={fragment.style}
          sampleText={fragment.text}
          disabled={props.disabled}
          onChange={(style) => props.onChange({ style })}
        />
      )}
    </div>
  );
  return props.presentation === 'inline' ? (
    style
  ) : (
    <ReviewDetails
      initiallyOpen
      preferenceId="group:text-style"
      label={translate('gallery.videoReview.captionStyle')}
    >
      {style}
    </ReviewDetails>
  );
}
