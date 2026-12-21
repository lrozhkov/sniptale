import type { ReviewCursorHistoryCapability } from '../../features/video/review/advanced/cursor-appearance';
import type { QuickEditCursorAppearance } from '../../features/video/review/advanced/types';
import { translate } from '../../platform/i18n';
import { ReviewButton, reviewTextButtonClassName } from './controls';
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
  return (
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
            className={`${reviewTextButtonClassName} w-full justify-start`}
            disabled={disabled}
            onClick={onRetry}
          />
        ) : null
      }
    />
  );
}
