import { Keyboard, Palette, Clock3, Move, RotateCcw } from 'lucide-react';
import type { ReactNode, Ref } from 'react';
import { translate } from '../../platform/i18n';
import { reviewActionColumns } from './action-audio-section';
import { KeyboardFeedbackFields } from '../../ui/keyboard-feedback/fields';
import type {
  ReviewKeyStyle,
  ReviewKeyPatch,
} from '../../features/video/project/action-feedback/key-animation';
import { ReviewButton, reviewTextButtonClassName } from './controls';
import {
  reviewInformationSections,
  reviewInspectorActions,
  ReviewInspectorSections,
} from './inspector-sections';

/** Gallery composes local section metadata around the shared controlled caption fields. */
export function ReviewKeyFields(
  props: Parameters<typeof reviewKeySections>[0] & {
    rememberSection?: boolean | undefined;
    sectionResetKey?: string | undefined;
    containerRef?: Ref<HTMLDivElement> | undefined;
  }
) {
  return (
    <div ref={props.containerRef} className="min-w-0" data-ui="gallery.videoReview.keyFields">
      <ReviewInspectorSections
        key={props.sectionResetKey ?? 'default'}
        rememberSection={props.rememberSection ?? true}
        rememberDisclosures={props.sectionResetKey === undefined}
        {...reviewActionColumns(reviewKeySections(props))}
      />
    </div>
  );
}

export function reviewKeySections(props: {
  information?: ReactNode;
  content?: ReactNode;
  disabled?: boolean | undefined;
  extraSections?: Parameters<typeof ReviewInspectorSections>[0]['sections'];
  values: readonly ReviewKeyStyle[];
  onChange(patch: ReviewKeyPatch | null): void;
}) {
  const fields = (part: 'display' | 'appearance' | 'timing' | 'position') => (
    <KeyboardFeedbackFields
      values={props.values}
      part={part}
      disabled={props.disabled}
      onChange={props.onChange}
    />
  );
  const sections: Parameters<typeof ReviewInspectorSections>[0]['sections'][number][] = [];
  sections.push({
    id: 'display',
    label: translate('gallery.videoReview.keyDisplay'),
    icon: Keyboard,
    content: (
      <>
        {props.content}
        {fields('display')}
      </>
    ),
  });
  if (!props.disabled && props.values.some((value) => value.enabled))
    sections.push(
      {
        id: 'appearance',
        label: translate('videoEditor.effectsLibrary.objectAppearance'),
        icon: Palette,
        content: fields('appearance'),
      },
      {
        id: 'timing',
        label: translate('gallery.videoReview.clickTiming'),
        icon: Clock3,
        content: fields('timing'),
      },
      {
        id: 'position',
        label: translate('gallery.videoReview.spatialToolPosition'),
        icon: Move,
        content: fields('position'),
      }
    );
  if (props.extraSections) sections.push(...props.extraSections);
  sections.push(...reviewInformationSections(props.information));
  sections.push(
    reviewInspectorActions(
      <ReviewButton
        selectionAction="reset"
        className={`${reviewTextButtonClassName} !w-full justify-start`}
        label={translate('gallery.videoReview.keyReset')}
        disabled={props.disabled}
        onClick={() => props.onChange(null)}
      >
        <RotateCcw size={15} aria-hidden="true" />
        <span>{translate('gallery.videoReview.keyReset')}</span>
      </ReviewButton>
    )
  );
  return sections;
}
