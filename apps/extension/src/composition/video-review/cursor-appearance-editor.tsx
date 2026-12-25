import { appleCursorDataUrl } from '../../features/video/project/cursor-motion/paint';
import {
  resolveEffectiveQuickEditCursorAppearance,
  type ReviewCursorHistoryCapability,
} from '../../features/video/review/advanced/cursor-appearance';
import type { QuickEditCursorAppearance } from '../../features/video/review/advanced/types';
import { translate } from '../../platform/i18n';
import { ReviewButton, ReviewDetails, reviewTextButtonClassName } from './controls';
import { CursorAppearanceFields } from '../../ui/cursor-style-fields';

export function ReviewCursorAppearanceEditor({
  value,
  capability,
  disabled = false,
  onChange,
  onRetry,
}: {
  value: QuickEditCursorAppearance | undefined;
  capability: ReviewCursorHistoryCapability;
  disabled?: boolean;
  onChange(next: QuickEditCursorAppearance): void;
  onRetry?: (() => void) | undefined;
}) {
  const canUseRecorded = capability.canRenderRecordedOverlay;
  const effective = resolveEffectiveQuickEditCursorAppearance(value, canUseRecorded);
  const activeMode = canUseRecorded ? effective.mode : 'fixed';
  const showPreview = !canUseRecorded || activeMode !== 'inherit';
  const previewSize = Math.min(48, Math.max(18, Math.round(effective.size * 0.65)));

  return (
    <ReviewDetails
      level="group"
      preferenceId="gallery.videoReview.cursorAppearance"
      label={translate('gallery.videoReview.cursorAppearanceTitle')}
      initiallyOpen
    >
      <div className="sniptale-parameter-stack">
        {showPreview ? (
          <div
            aria-hidden="true"
            data-ui="gallery.videoReview.cursorAppearancePreview"
            className={[
              'flex h-[66px] w-full items-center justify-center',
              'rounded-[var(--sniptale-editor-radius,6px)] bg-[var(--sniptale-color-field)]',
            ].join(' ')}
          >
            <img
              alt=""
              src={appleCursorDataUrl(
                effective.shape,
                effective.color,
                effective.outline,
                effective.shadow
              )}
              width={previewSize}
              height={previewSize}
              className="object-contain"
              style={{ width: previewSize, height: previewSize }}
            />
          </div>
        ) : null}
        <CursorAppearanceFields
          value={value}
          capability={capability}
          disabled={disabled}
          onChange={onChange}
          retry={
            onRetry ? (
              <ReviewButton
                data-ui="gallery.videoReview.cursorAppearanceHistoryRetry"
                label={translate('gallery.videoReview.retry')}
                className={`${reviewTextButtonClassName} review-inspector-parameter-command justify-start`}
                disabled={disabled}
                onClick={onRetry}
              />
            ) : null
          }
        />
      </div>
    </ReviewDetails>
  );
}
