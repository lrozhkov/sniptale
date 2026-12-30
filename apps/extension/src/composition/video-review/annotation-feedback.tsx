import { translate } from '../../platform/i18n';
import type { useReviewAnnotationEffects } from './annotation-effects-editor';
import { ReviewButton, reviewTextButtonClassName } from './controls';
import { ReviewIssue } from './feedback';
import type { ReviewBeforeAction } from './note-transitions';

type Editor = Pick<
  ReturnType<typeof useReviewAnnotationEffects>,
  'failure' | 'pending' | 'gestureId' | 'hasPending' | 'retry'
>;

/** Recovery belongs to the project even when the graphics lane or inspector is hidden. */
export function ReviewAnnotationIssue({
  editor,
  busy,
  admit,
}: {
  editor: Editor;
  busy: boolean;
  admit: ReviewBeforeAction;
}) {
  const { failure } = editor;
  if (
    !failure ||
    failure === 'unsupported' ||
    failure === 'groupRange' ||
    failure === 'groupOverlap'
  )
    return null;
  if ((failure === 'invalid' || failure === 'stale') && !editor.gestureId) return null;
  const messages = {
    save: 'gallery.videoReview.annotationEditFailed',
    edit: 'gallery.videoReview.annotationEditFailed',
    acquisition: 'gallery.videoReview.annotationEffectsAddFailed',
    invalid: 'gallery.videoReview.annotationInvalid',
    stale: 'gallery.videoReview.annotationStale',
  } as const;
  const retry = () => {
    // Admission flushes the current draft. Resume an already admitted draft or field directly.
    if (failure === 'save' || failure === 'acquisition' || !editor.hasPending())
      admit(editor.retry);
    else void editor.retry();
  };
  return (
    <ReviewIssue
      id={`annotation-${failure}`}
      tone="error"
      {...(failure === 'save' || failure === 'edit' ? { priority: 'save' as const } : {})}
      actions={
        <ReviewButton
          label={translate('gallery.videoReview.retry')}
          className={reviewTextButtonClassName}
          disabled={busy || editor.pending}
          onClick={retry}
        />
      }
    >
      {translate(messages[failure])}
    </ReviewIssue>
  );
}
