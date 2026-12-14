import { translate } from '../../../../../platform/i18n';
import { AnimatedTitleMotion } from '../../../../../ui/animated-title-motion';
import { ReviewAnnotationTextAppearance } from '../../../../../ui/animated-title-appearance';
import { SelectField } from '../../../../../ui/compact-inspector-controls';
import {
  animatedTitleDocument,
  titleParentAt,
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
  scene,
}: {
  scene?: { project: WorkspaceSidebarProps['project']; time: number } | undefined;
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
  const shapes =
    scene && clip.attachment?.kind === 'viewport'
      ? scene.project.clips.flatMap((item) =>
          item.type === 'SHAPE' && item.rectangle
            ? [
                {
                  value: '@' + item.id,
                  label: item.rectangle.live
                    ? translate('gallery.videoReview.liftedRegion')
                    : item.name,
                  disabled:
                    !titleParentAt(scene.project, item, scene.time) ||
                    !scene.project.tracks.some((t) => t.id === item.trackId && t.visible),
                },
              ]
            : []
        )
      : [];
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
      {shapes.length > 0 && (
        <SelectField<string>
          label={translate('gallery.videoReview.annotationAttachment')}
          value={previous?.parent ? '@' + previous.parent.id : 'viewport'}
          options={[
            {
              value: 'viewport',
              label: translate('gallery.videoReview.annotationViewportAttachment'),
            },
            ...shapes,
          ]}
          disabled={disabled}
          onChange={(id) =>
            update(clip.id, {
              animatedTitle: {
                previous,
                settings: titleSettings(document),
                parentId: id === 'viewport' ? null : id.slice(1),
              },
            })
          }
        />
      )}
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
