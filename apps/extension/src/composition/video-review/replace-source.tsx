import { useEffect, useRef, useState } from 'react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import {
  ProductModalBody,
  ProductModalHeader,
  ProductModalFooter,
} from '@sniptale/ui/product-modal';
import { sameReviewValue } from '../../features/video/review/history-value';
import { compatibleSequenceSource } from '../../features/video/review/montage/commands';
import type { SequenceSource } from '../../features/video/review/montage/model';
import { isSequenceVideo } from '../../features/video/review/source-identity';
import { translate } from '../../platform/i18n';
import type { ReviewSequencePreview } from '../../workflows/video-review/session-types';
import { formatPreciseTime } from '../library-preview/time-format';
import { ReviewPresentationLibrary } from './presentation-library';
import type { LoadedReview } from './use-session';

export type ReplacementResource = Pick<LoadedReview, 'session' | 'sequenceMedia'>;

type Props = {
  source: SequenceSource;
  name: string;
  resource: ReplacementResource;
  anchor: HTMLElement;
  inspector: boolean;
  onClose(): void;
};

/** The owning session resolves the chosen original twice, at preview and confirmation. */
export function ReviewReplaceSource({ source, name, resource, anchor, inspector, onClose }: Props) {
  const { session, sequenceMedia } = resource;
  const [basis] = useState(() => session.getSnapshot().document.sequence);
  const [selection, setSelection] = useState<{ id: string; preview?: ReviewSequencePreview }>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const microphone = !isSequenceVideo(source);
  const title = translate('gallery.videoReview.sequenceReplaceSource');
  const confirming = !!selection?.preview && busy;
  useEffect(() => () => request.current?.abort(), [session]);
  function back() {
    if (confirming) return;
    request.current?.abort();
    request.current = null;
    setBusy(false);
    setFailed(false);
    setSelection(undefined);
  }
  function close() {
    if (confirming) return;
    back();
    onClose();
  }
  async function select(mediaId: string, preview?: ReviewSequencePreview) {
    if (request.current) return;
    const owner = new AbortController();
    request.current = owner;
    const signal = owner.signal;
    const available = () =>
      owner === request.current && sameReviewValue(basis, session.getSnapshot().document.sequence);
    const admission = {
      available,
      signal,
      ...(sequenceMedia ? { prepareInsert: sequenceMedia.prepareInsert } : {}),
    };
    setBusy(true);
    setFailed(false);
    if (!preview) setSelection({ id: mediaId });
    try {
      if (!preview) {
        const candidate = await session.previewSequenceInsert(mediaId, admission);
        if (!signal.aborted) setSelection({ id: mediaId, preview: candidate });
        return;
      }
      const expected = { id: preview.id, duration: preview.duration };
      await session.commitSequence(
        { kind: 'replace-source', sourceId: source.id, mediaId, expected },
        { ...admission, version: preview.version }
      );
      if (!signal.aborted) onClose();
    } catch {
      if (!signal.aborted) setFailed(true);
    } finally {
      if (request.current === owner) {
        request.current = null;
        setBusy(false);
      }
    }
  }
  const preview = selection?.preview;
  const compatible = preview && compatibleSequenceSource(source, preview);
  return (
    <ReviewPresentationLibrary
      kind="sequence"
      microphone={microphone}
      anchor={anchor}
      inspectorTitle={title}
      standalone={!inspector}
      busy={busy}
      onSelect={(id) => void select(id)}
      onClose={close}
      selection={
        selection
          ? {
              id: selection.id,
              back,
              confirming,
              render: (candidate, inline) => (
                <>
                  {!inline && (
                    <ProductModalHeader
                      compact
                      title={title}
                      onClose={close}
                      actions={
                        <ProductActionButton
                          compact
                          tone="secondary"
                          disabled={confirming}
                          onClick={back}
                        >
                          {translate('gallery.videoReview.startBack')}
                        </ProductActionButton>
                      }
                    />
                  )}
                  <ProductModalBody compact className="min-h-0 gap-2 overflow-y-auto text-sm">
                    <p className="break-all">
                      {name} · {formatPreciseTime(source.duration)}
                    </p>
                    <p className="break-all font-medium">
                      {candidate.filename}
                      {preview && ' · ' + formatPreciseTime(preview.duration)}
                    </p>
                    {failed ? (
                      <p role="alert">{translate('gallery.videoReview.sequenceFailed')}</p>
                    ) : !preview ? (
                      <p role="status">{translate('common.states.loading')}</p>
                    ) : compatible ? (
                      <p>{translate('gallery.videoReview.sequenceReplaceExplain')}</p>
                    ) : (
                      <p role="alert">
                        {translate(
                          microphone
                            ? 'gallery.videoReview.sequenceReplaceMicIncompatible'
                            : 'gallery.videoReview.sequenceReplaceIncompatible'
                        )}
                      </p>
                    )}
                  </ProductModalBody>
                  <ProductModalFooter compact>
                    <ProductActionButton
                      compact
                      tone="secondary"
                      disabled={confirming}
                      onClick={close}
                    >
                      {translate('common.actions.cancel')}
                    </ProductActionButton>
                    {(compatible || failed) && (
                      <ProductActionButton
                        compact
                        disabled={busy}
                        data-ui="gallery.videoReview.sequenceConfirmReplacement"
                        onClick={() => void select(selection.id, preview)}
                      >
                        {failed && !preview
                          ? translate('settings.editor.backgrounds.retry')
                          : title}
                      </ProductActionButton>
                    )}
                  </ProductModalFooter>
                </>
              ),
            }
          : undefined
      }
    />
  );
}
