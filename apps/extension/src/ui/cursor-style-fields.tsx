import type { ReactNode } from 'react';
import { CURSOR_MOTION_SHAPES } from '../features/video/project/cursor-motion';
import { appleCursorDataUrl } from '../features/video/project/cursor-motion/paint';
import {
  MAX_QUICK_EDIT_CURSOR_APPEARANCE_SIZE,
  MIN_QUICK_EDIT_CURSOR_APPEARANCE_SIZE,
  resolveEffectiveQuickEditCursorAppearance,
  type ResolvedReviewCursorStyle,
  type ReviewCursorHistoryCapability,
} from '../features/video/review/advanced/cursor-appearance';
import type {
  QuickEditCursorAppearance,
  QuickEditCursorAppearanceMode,
} from '../features/video/review/advanced/types';
import { translate } from '../platform/i18n';
import { ColorField, SegmentedRow, ToggleField } from './compact-inspector-controls';
import { DraftNumericRow } from './compact-inspector-controls/numeric-preview';
import { reviewCursorMotionShapeTitleKeys } from './cursor-shape-labels';
const noticeClass = [
  'mx-2',
  'my-1',
  'rounded-[var(--sniptale-radius-sm)]',
  'border',
  'border-[var(--sniptale-color-border-soft)]',
  'bg-[var(--sniptale-color-surface-hover)]',
  'p-2',
  'text-[12px]',
  'leading-[18px]',
  'text-[var(--sniptale-color-text-secondary)]',
  '[overflow-wrap:anywhere]',
].join(' ');

type CursorStylePatch = Partial<ResolvedReviewCursorStyle>;

/** Shared canonical cursor style rows reused by both track appearance and clip overrides. */
export function CursorStyleFields({
  value,
  showShape = true,
  disabled = false,
  onChange,
}: {
  value: ResolvedReviewCursorStyle;
  showShape?: boolean;
  disabled?: boolean;
  onChange(patch: CursorStylePatch): void;
}) {
  return (
    <div
      data-ui="gallery.videoReview.cursorStyleFields"
      className="sniptale-parameter-stack sniptale-icon-palette"
    >
      {showShape ? (
        <SegmentedRow
          columns={5}
          ariaLabel={translate('gallery.videoReview.cursorMotionShape')}
          label={translate('gallery.videoReview.cursorMotionShape')}
          value={value.shape}
          options={CURSOR_MOTION_SHAPES.map((shape) => ({
            value: shape,
            label: translate(reviewCursorMotionShapeTitleKeys[shape]),
            disabled,
            icon: (
              <img
                alt=""
                className="size-6 shrink-0 object-contain"
                width={24}
                height={24}
                src={appleCursorDataUrl(shape, '#111111', '#ffffff', false)}
              />
            ),
          }))}
          onChange={(shape) => {
            if (!disabled) onChange({ shape });
          }}
        />
      ) : null}
      <DraftNumericRow
        label={translate('gallery.videoReview.cursorMotionSize')}
        value={value.size}
        min={MIN_QUICK_EDIT_CURSOR_APPEARANCE_SIZE}
        max={MAX_QUICK_EDIT_CURSOR_APPEARANCE_SIZE}
        step={1}
        rangePresentation="field"
        unit="px"
        disabled={disabled}
        onChange={(size) => {
          if (!disabled) onChange({ size });
        }}
      />
      <ColorField
        title={translate('gallery.videoReview.cursorMotionColor')}
        label={translate('gallery.videoReview.cursorMotionColor')}
        value={value.color}
        allowAlpha={false}
        allowTransparent={false}
        onChange={(color) => {
          if (!disabled) onChange({ color });
        }}
      />
      <ColorField
        title={translate('gallery.videoReview.cursorMotionOutline')}
        label={translate('gallery.videoReview.cursorMotionOutline')}
        value={value.outline}
        allowAlpha={false}
        allowTransparent={false}
        onChange={(outline) => {
          if (!disabled) onChange({ outline });
        }}
      />
      <ToggleField
        presentation="segments"
        label={translate('gallery.videoReview.cursorMotionShadow')}
        value={value.shadow}
        disabled={disabled}
        onChange={(shadow) => {
          if (!disabled) onChange({ shadow });
        }}
      />
    </div>
  );
}

/** Compact Cursor track Appearance editor; never materializes defaults on mount or status changes. */
export function CursorAppearanceFields({
  value,
  capability,
  disabled = false,
  onChange,
  retry,
}: {
  value: QuickEditCursorAppearance | undefined;
  capability: ReviewCursorHistoryCapability;
  disabled?: boolean;
  onChange(next: QuickEditCursorAppearance): void;
  retry?: ReactNode;
}) {
  const canUseRecorded = capability.canRenderRecordedOverlay;
  const effective = resolveEffectiveQuickEditCursorAppearance(value, canUseRecorded);
  const activeMode: QuickEditCursorAppearanceMode = canUseRecorded ? effective.mode : 'fixed';
  const statusAttr = capability.embeddedFallback ? 'embedded-fallback' : capability.status;

  const commit = (patch: Partial<QuickEditCursorAppearance>) => {
    if (disabled) return;
    onChange({
      ...effective,
      mode: activeMode,
      ...patch,
    });
  };

  return (
    <fieldset
      disabled={disabled}
      className="sniptale-parameter-stack m-0 min-w-0 border-0 p-0"
      data-ui="gallery.videoReview.cursorAppearanceEditor"
      data-cursor-history-status={statusAttr}
      data-cursor-recorded-supported={canUseRecorded ? 'true' : 'false'}
    >
      {canUseRecorded ? (
        <div
          data-ui="gallery.videoReview.cursorAppearanceMode"
          className="sniptale-parameter-stack"
        >
          <SegmentedRow<QuickEditCursorAppearanceMode>
            columns={3}
            ariaLabel={translate('gallery.videoReview.cursorAppearanceMode')}
            label={translate('gallery.videoReview.cursorAppearanceMode')}
            value={activeMode}
            options={[
              {
                value: 'inherit',
                label: translate('gallery.videoReview.cursorAppearanceRecorded'),
                disabled,
              },
              {
                value: 'dynamic',
                label: translate('gallery.videoReview.cursorAppearanceDynamic'),
                disabled,
              },
              {
                value: 'fixed',
                label: translate('gallery.videoReview.cursorAppearanceFixed'),
                disabled,
              },
            ]}
            onChange={(mode) => commit({ mode })}
          />
        </div>
      ) : null}

      {capability.embeddedFallback ? (
        <p
          role="status"
          data-ui="gallery.videoReview.cursorAppearanceEmbeddedNotice"
          className={noticeClass}
        >
          {translate('gallery.videoReview.cursorAppearanceEmbeddedFallback')}
        </p>
      ) : null}

      {capability.status === 'loading' ? (
        <p
          role="status"
          data-ui="gallery.videoReview.cursorAppearanceHistoryNotice"
          className={noticeClass}
        >
          {translate('gallery.videoReview.cursorAppearanceHistoryLoading')}
        </p>
      ) : null}

      {capability.status === 'partial' ? (
        <p
          role="status"
          data-ui="gallery.videoReview.cursorAppearanceHistoryNotice"
          className={noticeClass}
        >
          {translate('gallery.videoReview.cursorAppearanceHistoryPartial')}
        </p>
      ) : null}

      {capability.status === 'unavailable' ? (
        <div
          role="alert"
          data-ui="gallery.videoReview.cursorAppearanceHistoryNotice"
          className={`${noticeClass} space-y-2`}
        >
          <p>{translate('gallery.videoReview.cursorAppearanceHistoryUnavailable')}</p>
          {retry}
        </div>
      ) : null}

      {activeMode === 'dynamic' && canUseRecorded ? (
        <p data-ui="gallery.videoReview.cursorAppearanceDynamicHint" className={noticeClass}>
          {translate('gallery.videoReview.cursorAppearanceDynamicShapeHint')}
        </p>
      ) : null}

      {!canUseRecorded || activeMode !== 'inherit' ? (
        <CursorStyleFields
          value={effective}
          showShape={activeMode === 'fixed'}
          disabled={disabled}
          onChange={(patch) => commit(patch)}
        />
      ) : null}
    </fieldset>
  );
}
