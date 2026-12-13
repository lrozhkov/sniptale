import { translate } from '../../../../../platform/i18n';
import { AnimatedTitleMotion } from '../../../../../ui/animated-title-motion';
import { ReviewAnnotationTextAppearance } from '../../../../../ui/animated-title-appearance';
import { SelectField } from '../../../../../ui/compact-inspector-controls';
import {
  animatedTitleDocument,
  titleSettings,
} from '../../../../../features/video/project/text/animated-title';
import {
  reviewBuiltinTextTemplates,
  REVIEW_TEXT_TEMPLATE_IDS,
  captureReviewTextTemplate,
} from '../../../../../features/video/review/annotation-effects/text-templates';
import type { ReviewAnnotationTextClip } from '../../../../../features/video/review/annotation-effects/types';
import type { VideoProjectTextClip } from '../../../../../features/video/project/types';
import type { WorkspaceSidebarProps } from '../../contracts/props';
import { InspectorDetails } from '../shared/details';

export function AnimatedTitleFields({
  clip,
  disabled,
  update,
}: {
  clip: VideoProjectTextClip;
  disabled: boolean;
  update: WorkspaceSidebarProps['onUpdateTextStyle'];
}) {
  const previous = clip.title;
  const document = previous ? animatedTitleDocument(clip, previous, { width: 1, height: 1 }) : null;
  const captured = document ? JSON.stringify(captureReviewTextTemplate(document)) : undefined;
  const selected = captured
    ? REVIEW_TEXT_TEMPLATE_IDS.find(
        (id) => JSON.stringify(reviewBuiltinTextTemplates[id]) === captured
      )
    : undefined;
  const presets = (
    <SelectField
      label={translate('gallery.videoReview.annotationTextTemplates')}
      disabled={disabled}
      value={selected ?? ''}
      placeholder={translate('gallery.videoReview.annotationTextTemplates')}
      options={REVIEW_TEXT_TEMPLATE_IDS.map((value) => ({
        value,
        label: translate(`gallery.videoReview.annotationTextTemplate_${value}`),
      }))}
      onChange={(id) =>
        update(clip.id, {
          animatedTitle: {
            previous,
            settings: titleSettings({
              ...reviewBuiltinTextTemplates[id],
              enabled: previous?.enabled ?? true,
            }),
          },
        })
      }
    />
  );
  if (!document) return presets;
  const change = (edit: (item: ReviewAnnotationTextClip) => ReviewAnnotationTextClip) =>
    update(clip.id, { animatedTitle: { previous, settings: titleSettings(edit(document)) } });
  const fields = {
    clip: document,
    selectClassName: 'w-full min-w-0',
    disabled,
    change,
    dependentClassName: 'sniptale-parameter-stack space-y-2',
  };
  return (
    <div data-ui="video-editor.animated-title" className="sniptale-parameter-stack space-y-2">
      {presets}
      <InspectorDetails
        preferenceId="title-motion"
        initiallyOpen
        label={translate('gallery.videoReview.annotationTextMotion')}
      >
        <AnimatedTitleMotion {...fields} phaseClassName="min-w-0 space-y-2" Preview={undefined} />
      </InspectorDetails>
      <ReviewAnnotationTextAppearance {...fields} Details={InspectorDetails} />
    </div>
  );
}
