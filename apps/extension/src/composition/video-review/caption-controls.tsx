import type { ReviewTextFragment } from '../../features/video/review/text-types';
import { ReviewDetails } from './controls';
import { ToggleField } from '../../ui/compact-inspector-controls';
import {
  createReviewCaptionSettings,
  type ReviewCaptionSettings,
  type ReviewCaptionStyle,
} from '../../features/video/review/text-document';
import { translate } from '../../platform/i18n';
import { CaptionStyleFields } from '../../ui/video-text/caption-style';
import { DraftNumericRow as ReviewNumberRow } from '../../ui/compact-inspector-controls/numeric-preview';

/** Live caption specimen reflects color, backdrop, size, and vertical placement. */
function ReviewCaptionPreview(props: {
  style: ReviewCaptionStyle;
  text: string;
  disabled?: boolean | undefined;
}) {
  const fontSize = Math.min(28, Math.max(11, Math.round(props.style.fontSize * 400)));
  return (
    <div
      data-ui="gallery.videoReview.captionPreview"
      aria-hidden="true"
      className={[
        'flex h-[72px] w-full min-w-0 justify-center overflow-hidden',
        'rounded-[var(--sniptale-editor-radius,6px)] px-2.5 py-2',
        props.style.position === 'top' ? 'items-start' : 'items-end',
        props.disabled ? 'opacity-60' : '',
      ].join(' ')}
      style={{ background: '#626c82' }}
    >
      <span
        className="max-w-full truncate rounded-[4px] px-2 py-0.5 leading-[1.2]"
        style={{
          color: props.style.color,
          backgroundColor: props.style.background,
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
  onChange(style: ReviewCaptionStyle): void;
}) {
  return (
    <div className="sniptale-parameter-stack min-w-0">
      <ReviewCaptionPreview
        style={props.style}
        text={props.sampleText?.trim() || translate('gallery.videoReview.captions')}
        disabled={props.disabled}
      />
      <CaptionStyleFields
        style={props.style}
        disabled={!!props.disabled}
        onChange={props.onChange}
        dataUi="gallery.videoReview.captionStyle"
        sizeControl={
          <ReviewNumberRow
            label={translate('gallery.videoReview.captionSize')}
            rangePresentation="field"
            scrubMin={1.5}
            scrubMax={15}
            scrubStep={0.1}
            unit="%"
            value={props.style.fontSize * 100}
            min={1.5}
            max={15}
            step={0.1}
            precision={1}
            disabled={props.disabled ?? false}
            onChange={(value) => props.onChange({ ...props.style, fontSize: value / 100 })}
          />
        }
      />
    </div>
  );
}

/** The scene owns burn-in enablement independently from timeline visibility. */
export function ReviewCaptionSceneControls(props: {
  settings: ReviewCaptionSettings | undefined;
  disabled?: boolean;
  onChange(settings: ReviewCaptionSettings): void;
}) {
  const settings = props.settings ?? createReviewCaptionSettings();
  return (
    <div className="sniptale-parameter-stack" data-ui="gallery.videoReview.captionScene">
      <ToggleField
        presentation="segments"
        value={settings.enabled}
        disabled={props.disabled}
        label={translate('gallery.videoReview.captionsEnabled')}
        onChange={(enabled) => props.onChange({ ...settings, enabled })}
      />
      {settings.enabled ? (
        <ReviewDetails
          initiallyOpen
          preferenceId="group:scene-caption-style"
          label={translate('gallery.videoReview.captionStyle')}
        >
          <ReviewCaptionStyleControls
            style={settings.style}
            disabled={!!props.disabled}
            onChange={(style) => props.onChange({ ...settings, style })}
          />
        </ReviewDetails>
      ) : (
        <p className="review-caption-disabled-hint">
          {translate('gallery.videoReview.captionsDisabledHint')}
        </p>
      )}
    </div>
  );
}

/** Fragment visibility and inherited/local style form one compact authoring section. */
export function ReviewFragmentCaptionControls(props: {
  fragment: ReviewTextFragment;
  settings: ReviewCaptionSettings;
  /** Inline fields belong to the parent inspector Appearance category. */
  presentation?: 'disclosure' | 'inline';
  disabled: boolean;
  onChange(patch: { showInVideo?: boolean; style?: ReviewCaptionStyle | null }): void;
}) {
  const { fragment } = props;
  const style = (
    <div className="sniptale-parameter-stack min-w-0">
      <ToggleField
        presentation="segments"
        value={!fragment.style}
        disabled={props.disabled}
        label={translate('gallery.videoReview.captionInherit')}
        onChange={() =>
          props.onChange({ style: fragment.style ? null : { ...props.settings.style } })
        }
      />
      {fragment.style && (
        <ReviewCaptionStyleControls
          style={fragment.style}
          sampleText={fragment.text}
          disabled={props.disabled}
          onChange={(style) => props.onChange({ style })}
        />
      )}
    </div>
  );
  return (
    <div className="sniptale-parameter-stack">
      <ToggleField
        presentation="segments"
        label={translate('gallery.videoReview.textFragmentShown')}
        value={fragment.showInVideo}
        disabled={props.disabled}
        onChange={(showInVideo) => props.onChange({ showInVideo })}
      />
      {fragment.showInVideo &&
        (props.presentation === 'inline' ? (
          style
        ) : (
          <ReviewDetails
            initiallyOpen
            preferenceId="group:text-style"
            label={translate('gallery.videoReview.captionStyle')}
          >
            {style}
          </ReviewDetails>
        ))}
    </div>
  );
}
