import { RefreshCw } from 'lucide-react';
import { appleCursorDataUrl } from '../../features/video/project/cursor-motion/paint';
import {
  resolveEffectiveQuickEditCursorAppearance,
  type ResolvedReviewCursorStyle,
  type ReviewCursorHistoryCapability,
} from '../../features/video/review/advanced/cursor-appearance';
import type { QuickEditCursorAppearance } from '../../features/video/review/advanced/types';
import { formatNumber, translate } from '../../platform/i18n';
import { InspectorParameterRow } from '../../ui/compact-inspector-controls/layout';
import { reviewCursorMotionShapeTitleKeys } from '../../ui/cursor-shape-labels';
import { CursorAppearanceFields } from '../../ui/cursor-style-fields';
import { ReviewButton, reviewTextButtonClassName } from './controls';

/** Show ordinary movement in dynamic mode without replacing the saved fixed shape. */
export function ReviewCursorAppearancePreview({
  value,
  dynamic,
  dataUi,
}: {
  value: ResolvedReviewCursorStyle;
  dynamic: boolean;
  dataUi: string;
}) {
  const previewSize = Math.min(48, Math.max(18, Math.round(value.size * 0.65)));
  const label = dynamic
    ? translate('gallery.videoReview.cursorAppearanceDynamic')
    : translate(reviewCursorMotionShapeTitleKeys[value.shape]);
  return (
    <InspectorParameterRow label={label} dataUi={dataUi}>
      <div className="flex min-w-0 items-center justify-end gap-2">
        <img
          alt=""
          src={appleCursorDataUrl(
            dynamic ? 'arrow' : value.shape,
            value.color,
            value.outline,
            value.shadow
          )}
          width={previewSize}
          height={previewSize}
          className="min-w-0 object-contain"
        />
        <span className="shrink-0">
          {formatNumber(value.size)} {translate('editor.compact.unitPx')}
        </span>
      </div>
    </InspectorParameterRow>
  );
}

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
  return (
    <div className="sniptale-parameter-stack">
      <CursorAppearanceFields
        value={value}
        capability={capability}
        disabled={disabled}
        onChange={onChange}
        retry={
          onRetry ? (
            <ReviewButton
              leadingIcon={RefreshCw}
              data-ui="gallery.videoReview.cursorAppearanceHistoryRetry"
              label={translate('gallery.videoReview.retry')}
              className={`${reviewTextButtonClassName} review-inspector-parameter-command justify-start`}
              disabled={disabled}
              onClick={onRetry}
            />
          ) : null
        }
      />
      {activeMode !== 'inherit' ? (
        <ReviewCursorAppearancePreview
          dataUi="gallery.videoReview.cursorAppearancePreview"
          value={effective}
          dynamic={activeMode === 'dynamic'}
        />
      ) : null}
    </div>
  );
}
