import { ChevronRight, Volume2, WandSparkles } from 'lucide-react';
import type { ReviewTextFragment } from '../../features/video/review/text-document';
import { formatNumber, translate, useAppLocale } from '../../platform/i18n';
import { ReviewInspectorDetailDrawer } from './preset-drawer';
import { ReviewTextPhrase, type ReviewTextSelection } from './speech-phrase';
import type { useReviewText } from './use-review-text';
import type { ReviewTextVoiceAccess } from './use-text-voice';

export type FragmentVoiceStatus = 'none' | 'current' | 'changed';

const voiceStatusKeys = {
  none: 'gallery.videoReview.textFragmentVoiceStatusNone',
  current: 'gallery.videoReview.textFragmentVoiceStatusCurrent',
  changed: 'gallery.videoReview.textFragmentVoiceStatusChanged',
} as const;

/** Shared phrase editor and operation navigation rows used in both narrow drawer and wide split pane. */
export function ReviewTextFragmentEditorContent(props: {
  fragment: ReviewTextFragment;
  next: ReviewTextFragment | undefined;
  editor: ReturnType<typeof useReviewText>;
  busy: boolean;
  voice: ReviewTextVoiceAccess | undefined;
  voiceStatus?: FragmentVoiceStatus | undefined;
  errorMessage: string | null;
  focus?: boolean | undefined;
  focusRevision?: number | undefined;
  textSelection?: ReviewTextSelection | undefined;
  onTextSelectionChange?: ((selection: ReviewTextSelection) => void) | undefined;
  onOpenOperation(kind: 'voice' | 'rewrite'): void;
  onOperationTriggerRef?:
    | ((kind: 'voice' | 'rewrite', node: HTMLButtonElement | null) => void)
    | undefined;
}) {
  const { fragment, editor, voice, onOperationTriggerRef } = props;
  const voiceStatusLabel = translate(voiceStatusKeys[props.voiceStatus ?? 'none']);
  return (
    <div className="min-w-0">
      <ReviewTextPhrase
        documentView
        fragment={fragment}
        next={props.next}
        editor={editor}
        expanded
        focus={props.focus}
        focusRevision={props.focusRevision}
        textSelection={props.textSelection}
        onTextSelectionChange={props.onTextSelectionChange}
        busy={props.busy}
        limit={
          fragment.timeDomain === 'source'
            ? editor.projection.duration
            : editor.projection.resultDuration
        }
        onJump={() => editor.jump(fragment)}
        operations={
          voice ? (
            <div className="review-text-phrase-operations">
              <button
                ref={(node) => onOperationTriggerRef?.('voice', node)}
                type="button"
                className="review-preset-trigger review-text-phrase-op-trigger"
                data-phrase-form="voice"
                data-text-voice-trigger={`fragment:${fragment.id}`}
                aria-label={translate('gallery.videoReview.speechGenerate')}
                disabled={props.busy || !fragment.text.trim()}
                onClick={() => props.onOpenOperation('voice')}
              >
                <Volume2 size={15} aria-hidden="true" />
                <span className="review-text-phrase-op-label">
                  {translate('gallery.videoReview.speechSynthesis')}
                </span>
                <span
                  className="review-text-phrase-op-status"
                  data-voice-status={props.voiceStatus ?? 'none'}
                >
                  {voiceStatusLabel}
                </span>
                <ChevronRight size={16} aria-hidden="true" />
              </button>
              <button
                ref={(node) => onOperationTriggerRef?.('rewrite', node)}
                type="button"
                className="review-preset-trigger review-text-phrase-op-trigger"
                data-phrase-form="rewrite"
                data-text-voice-trigger={`rewrite:${fragment.id}`}
                aria-label={translate('gallery.videoReview.textRewriteTitle')}
                disabled={props.busy}
                onClick={() => props.onOpenOperation('rewrite')}
              >
                <WandSparkles size={15} aria-hidden="true" />
                <span className="review-text-phrase-op-label">
                  {translate('gallery.videoReview.textRewriteTitle')}
                </span>
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </div>
          ) : null
        }
      />
      {props.errorMessage && (
        <p role="alert" className="review-text-form-alert">
          {props.errorMessage}
        </p>
      )}
    </div>
  );
}

/** One drawer owns a phrase in narrow mode and delegates heavy operations to the top-level drawer. */
export function ReviewTextFragmentDrawer(props: {
  fragment: ReviewTextFragment;
  next: ReviewTextFragment | undefined;
  index: number;
  editor: ReturnType<typeof useReviewText>;
  busy: boolean;
  voice: ReviewTextVoiceAccess | undefined;
  voiceStatus?: FragmentVoiceStatus | undefined;
  errorMessage: string | null;
  focus?: boolean | undefined;
  focusRevision?: number | undefined;
  textSelection?: ReviewTextSelection | undefined;
  onTextSelectionChange?: ((selection: ReviewTextSelection) => void) | undefined;
  onPrevious?: (() => void) | undefined;
  onNext?: (() => void) | undefined;
  onOpenOperation(kind: 'voice' | 'rewrite'): void;
  onOperationTriggerRef?:
    | ((kind: 'voice' | 'rewrite', node: HTMLButtonElement | null) => void)
    | undefined;
  restoreFocus(): HTMLElement | null;
  onClose(): void;
}) {
  const { editor } = props;
  const locale = useAppLocale();
  const number = formatNumber(props.index + 1, {}, locale);
  const title = `${translate('gallery.videoReview.textFragment')} ${number}`;
  return (
    <ReviewInspectorDetailDrawer
      dataUi="gallery.videoReview.textPhraseDrawer"
      parentTitle={translate('gallery.videoReview.trackTab')}
      backLabel={translate('gallery.videoReview.textPhraseBack')}
      navLabel={translate('gallery.videoReview.textTrack')}
      title={title}
      previous={props.onPrevious}
      next={props.onNext}
      onBack={() => {
        editor.endTyping();
        props.onClose();
      }}
      onRelease={props.onClose}
      restoreFocus={props.restoreFocus}
      restoreOnRemoval
    >
      <ReviewTextFragmentEditorContent
        fragment={props.fragment}
        next={props.next}
        editor={props.editor}
        busy={props.busy}
        voice={props.voice}
        voiceStatus={props.voiceStatus}
        errorMessage={props.errorMessage}
        focus={props.focus}
        focusRevision={props.focusRevision}
        textSelection={props.textSelection}
        onTextSelectionChange={props.onTextSelectionChange}
        onOpenOperation={props.onOpenOperation}
        onOperationTriggerRef={props.onOperationTriggerRef}
      />
    </ReviewInspectorDetailDrawer>
  );
}
