import { RefreshCw, VolumeX } from 'lucide-react';
import { constrainPresentationTiming } from '../../features/video/review/advanced/presentation';
import { useLayoutEffect, useRef } from 'react';
import { translate } from '../../platform/i18n';
import { ReviewButton } from './controls';
import { ReviewPresentationInspector } from './presentation-inspector';
import { ReviewPresentationLibrary } from './presentation-library';
import type { ReviewPresentationPicker } from './presentation-selection';
import type { useReviewPresentation } from './use-review-presentation';

type Editor = ReturnType<typeof useReviewPresentation>;

function slotTitle(slot: ReviewPresentationPicker['slot']) {
  return translate(
    slot === 'intro'
      ? 'gallery.videoReview.presentationIntro'
      : 'gallery.videoReview.presentationOutro'
  );
}

/** Maps the scene controller to controls without taking ownership of admitted resources. */
export function ReviewPresentationBinding({
  editor,
  onJoinPreview,
  output,
  mainDuration,
}: {
  editor: Editor;
  mainDuration?: number;
  output?: { width: number; height: number } | undefined;
  onJoinPreview?: ((slot: 'intro' | 'outro', target?: 'fade' | 'join') => void) | undefined;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const request = editor.picker;
  const trigger = useRef<HTMLElement | null>(null);
  const error = editor.retainedSlot
    ? `${slotTitle(editor.retainedSlot)} · ${translate('gallery.videoReview.saveFailed')}`
    : editor.error;
  const libraryError = request?.source === 'library' && error;
  const errorActions =
    editor.canRetry || editor.audioUnsupported ? (
      <>
        {editor.canRetry && (
          <ReviewButton
            leadingIcon={RefreshCw}
            label={translate('gallery.videoReview.retry')}
            disabled={editor.pending}
            onClick={() => void editor.retry()}
          />
        )}
        {editor.audioUnsupported && (
          <ReviewButton
            leadingIcon={VolumeX}
            label={translate('gallery.videoReview.presentationRetryMuted')}
            disabled={editor.pending}
            onClick={() => void editor.retryMuted()}
          />
        )}
      </>
    ) : null;
  return (
    <div ref={anchor} className="space-y-2">
      <ReviewPresentationInspector
        output={output}
        settings={editor.settings}
        timing={
          mainDuration
            ? constrainPresentationTiming(editor.settings, mainDuration)
            : editor.settings
        }
        slotModes={editor.slotModes}
        pending={editor.pending}
        editingLocked={!!editor.retainedSlot}
        error={libraryError ? null : error}
        errorSlot={editor.errorSlot}
        errorActions={libraryError ? null : errorActions}
        onChange={(settings) => void editor.change(settings)}
        onPreview={editor.preview}
        onMode={(slot, mode) => void editor.mode(slot, mode)}
        onChoose={(slot, kind, source) => {
          const active = anchor.current?.ownerDocument.activeElement;
          trigger.current = active instanceof HTMLElement ? active : null;
          editor.choose(slot, kind, source);
        }}
        onReset={() => void editor.reset()}
        onJoinPreview={onJoinPreview}
        previewDisabled={mainDuration !== undefined && mainDuration <= 0}
      />
      {request?.source === 'computer' && <ComputerSelection request={request} editor={editor} />}
      {request?.source === 'library' && (
        <ReviewPresentationLibrary
          anchor={trigger.current}
          inspectorTitle={slotTitle(request.slot)}
          onUpload={(file) => void editor.selectComputer(request, file)}
          notice={
            libraryError && (
              <div className="space-y-2 px-2 text-xs" role="alert">
                <p>{libraryError}</p>
                {errorActions && (
                  <div className="flex flex-wrap items-center gap-2">{errorActions}</div>
                )}
              </div>
            )
          }
          kind={request.kind}
          busy={editor.pending || !!editor.retainedSlot}
          onClose={editor.cancel}
          onSelect={(id) => void editor.selectLibrary(request, id)}
        />
      )}
    </div>
  );
}

/** The exact controller request survives the native picker until selection or cancellation. */
function ComputerSelection({
  request,
  editor,
}: {
  request: ReviewPresentationPicker;
  editor: Editor;
  mainDuration?: number;
}) {
  const input = useRef<HTMLInputElement>(null);
  const cancel = useRef(editor.cancel);
  cancel.current = editor.cancel;
  useLayoutEffect(() => {
    const element = input.current;
    const onCancel = () => cancel.current();
    element?.addEventListener('cancel', onCancel);
    element?.click();
    return () => element?.removeEventListener('cancel', onCancel);
  }, [request]);
  return (
    <input
      ref={input}
      type="file"
      className="hidden"
      aria-label={translate('gallery.videoReview.presentationComputer')}
      accept={
        request.kind === 'media'
          ? 'image/*,video/*'
          : request.kind === 'image'
            ? 'image/*'
            : 'video/*'
      }
      onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void editor.selectComputer(request, file);
        else editor.cancel();
      }}
    />
  );
}
