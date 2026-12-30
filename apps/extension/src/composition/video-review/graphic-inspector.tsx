import { Group, Ungroup, LogIn } from 'lucide-react';
import { translate } from '../../platform/i18n';
import { NumericRow } from '../../ui/compact-inspector-controls';
import type { GraphicLayoutSelection } from './graphic-selection';
import { ReviewButton, reviewTextButtonClassName } from './controls';

/** Numeric edits and canvas handles use the same frozen geometry and command. */
export function GraphicInspector({
  layout,
  disabled,
}: {
  layout: GraphicLayoutSelection;
  disabled: boolean;
}) {
  const { group, pose, visible, canGroup, ids } = layout;
  const label = translate(
    group ? 'gallery.videoReview.graphicUngroup' : 'gallery.videoReview.graphicGroup'
  );
  const Icon = group ? Ungroup : Group;
  return (
    <div className="sniptale-parameter-stack" data-ui="gallery.videoReview.graphicTransform">
      {group && (
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="truncate" title={group.name}>
            {group.name}
          </span>
          <span className="shrink-0">
            {translate('gallery.videoReview.graphicVisible')
              .replace('{visible}', String(visible))
              .replace('{total}', String(ids.length))}
          </span>
        </div>
      )}
      {pose ? (
        (['scale', 'rotation'] as const).map((field) => {
          const scale = field === 'scale';
          const value = (input: number) => (scale ? { scale: input / 100 } : { rotation: input });
          return (
            <NumericRow
              key={field}
              label={translate(
                scale
                  ? 'gallery.videoReview.graphicScale'
                  : 'gallery.videoReview.annotationRotation'
              )}
              value={scale ? pose.scale * 100 : pose.rotation}
              unit={scale ? '%' : 'deg'}
              appearance="plain"
              focusAppearance="accent-box"
              stepperPlacement="sides"
              min={scale ? 0.01 : -360}
              max={scale ? 1e8 : 360}
              precision={2}
              step={1}
              disabled={disabled}
              onPreviewValue={(input) => layout.change(value(input), 'preview')}
              onCommitValue={(input) => layout.change(value(input), 'commit')}
              onCancelValue={() => layout.change({}, 'cancel')}
            />
          );
        })
      ) : visible > 0 ? (
        <p className="review-inspector-notice" role="status">
          {translate('gallery.videoReview.graphicSeparatePlanes')}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-1">
        <ReviewButton
          className={reviewTextButtonClassName}
          label={label}
          aria-keyshortcuts={group ? 'Control+Shift+G Meta+Shift+G' : 'Control+G Meta+G'}
          disabled={disabled || (!group && !canGroup)}
          onClick={() => layout.run(group ? 'ungroup' : 'group')}
        >
          <Icon size={15} aria-hidden="true" />
          <span>{label}</span>
        </ReviewButton>
        {group && (
          <ReviewButton
            className={reviewTextButtonClassName}
            label={translate('gallery.videoReview.graphicEnter')}
            disabled={disabled || !visible}
            onClick={() => layout.run('enter')}
          >
            <LogIn size={15} aria-hidden="true" />
            <span>{translate('gallery.videoReview.graphicEnter')}</span>
          </ReviewButton>
        )}
      </div>
      {pose && !group && !canGroup && (
        <p className="review-inspector-notice" role="status">
          {translate('gallery.videoReview.graphicGroupDependency')}
        </p>
      )}
    </div>
  );
}
