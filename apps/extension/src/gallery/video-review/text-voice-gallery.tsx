import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight, FolderOpen } from 'lucide-react';
import { readLibraryAudioBindingSource } from '../../composition/persistence/projects/library-asset-binding';
import type { AudioLibrarySelectionValue } from '../../composition/audio-library/selection';
import {
  reviewAudioRestriction,
  UnsupportedAudioFileError,
} from '../../workflows/video-review/audio-import';
import { translate } from '../../platform/i18n';
import { ReviewAudioLibraryDrawer } from './audio-library-drawer';
import type { useReviewTextVoiceOperation } from './use-text-voice';
import './preset-drawer.css';
import './voiceover-inspector.css';

function describeAudioSelectionError(cause: unknown) {
  if (cause instanceof UnsupportedAudioFileError) {
    return translate(
      cause.reason === 'size'
        ? 'gallery.videoReview.musicTooLarge'
        : 'gallery.videoReview.musicUnsupported'
    );
  }
  if (cause instanceof Error && cause.message === 'duration') {
    return translate('gallery.videoReview.textVoiceAudioTooLong');
  }
  if (cause instanceof Error && cause.message === 'stale') {
    return translate('gallery.videoReview.speechChanged');
  }
  return undefined;
}

/** Gallery keeps its preparation, audition, and nested-drawer return authority around the audio drawer. */
export function ReviewTextVoiceGallery(props: {
  operation: ReturnType<typeof useReviewTextVoiceOperation>;
  disabled?: boolean | undefined;
  hasTake?: boolean | undefined;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const pendingTriggerFocus = useRef(false);
  const [state, setState] = useState({
    open: false,
    playingId: null as string | null,
    loadingId: null as string | null,
  });
  const lifetime = useRef({
    mounted: true,
    generation: 0,
    sessionGeneration: 0,
    audio: null as HTMLAudioElement | null,
    url: '',
    auditioned: new Map<string, Awaited<ReturnType<typeof readLibraryAudioBindingSource>>>(),
  });
  const stop = () => {
    const owner = lifetime.current;
    owner.generation += 1;
    owner.audio?.pause();
    owner.audio = null;
    if (owner.url) URL.revokeObjectURL(owner.url);
    owner.url = '';
    if (owner.mounted) setState((current) => ({ ...current, playingId: null, loadingId: null }));
  };
  useEffect(() => {
    const owner = lifetime.current;
    owner.mounted = true;
    return () => {
      owner.mounted = false;
      owner.sessionGeneration += 1;
      stop();
      owner.auditioned.clear();
    };
  }, []);

  const triggerDisabled = Boolean(props.disabled || props.operation.running);

  useLayoutEffect(() => {
    if (state.open || triggerDisabled || !pendingTriggerFocus.current) return;
    pendingTriggerFocus.current = false;
    const button = triggerRef.current;
    if (!button || !button.isConnected || button.disabled || button.closest('[inert]')) return;
    const doc = button.ownerDocument;
    const active = doc.activeElement;
    const parentBack = button
      .closest('.review-detail-drawer')
      ?.querySelector<HTMLButtonElement>('.review-detail-back');
    if (!active || active === doc.body || active === parentBack) {
      button.focus({ preventScroll: true });
    }
  }, [state.open, triggerDisabled]);

  const close = () => {
    const owner = lifetime.current;
    owner.sessionGeneration += 1;
    stop();
    owner.auditioned.clear();
    props.operation.cancel();
    props.operation.clearError();
    if (owner.mounted) setState((current) => ({ ...current, open: false }));
  };

  const choose = async (selection: AudioLibrarySelectionValue) => {
    const owner = lifetime.current;
    const sessionGeneration = owner.sessionGeneration;
    const auditionedSource =
      selection.kind === 'library' ? owner.auditioned.get(selection.id) : undefined;
    const captured = auditionedSource ? { ...selection, auditionedSource } : selection;
    stop();
    const pending = props.operation.prepareLocal(captured);
    if (!pending) throw new Error('busy');
    await pending;
    if (!owner.mounted || sessionGeneration !== owner.sessionGeneration) return;
    owner.auditioned.clear();
    setState((current) => ({ ...current, open: false }));
  };

  const audition = async (id: string) => {
    stop();
    const owner = lifetime.current;
    const generation = owner.generation;
    setState((current) => ({ ...current, loadingId: id }));
    try {
      const source = await readLibraryAudioBindingSource(id);
      if (!owner.mounted || generation !== owner.generation) return;
      owner.auditioned.set(id, source);
      owner.url = URL.createObjectURL(source.file);
      const audio = new Audio(owner.url);
      owner.audio = audio;
      audio.onended = stop;
      await audio.play();
      if (!owner.mounted || generation !== owner.generation) return;
      setState((current) => ({ ...current, playingId: id, loadingId: null }));
    } catch (error) {
      if (owner.mounted && generation === owner.generation) stop();
      throw error;
    }
  };

  const label = translate(
    props.hasTake
      ? 'gallery.videoReview.textVoiceReplaceAudio'
      : 'gallery.videoReview.textVoiceChooseAudio'
  );
  const hint = translate('gallery.videoReview.textVoiceAudioSourceHint');

  return (
    <div
      data-ui="gallery.videoReview.textVoiceGallery"
      className="review-text-voice-gallery min-w-0"
    >
      <button
        ref={triggerRef}
        type="button"
        className="review-preset-trigger review-text-voice-gallery-trigger"
        aria-label={label}
        title={label}
        disabled={triggerDisabled}
        onClick={() => {
          pendingTriggerFocus.current = false;
          lifetime.current.sessionGeneration += 1;
          setState((current) => ({ ...current, open: true }));
        }}
      >
        <FolderOpen size={16} aria-hidden="true" />
        <span className="review-text-voice-gallery-caption">
          <span className="review-text-voice-gallery-title">{label}</span>
          <span className="review-text-voice-gallery-hint">{hint}</span>
        </span>
        <ChevronRight size={16} aria-hidden="true" />
      </button>
      {state.open && (
        <ReviewAudioLibraryDrawer
          nested
          restoreOnRemoval
          label={translate('gallery.videoReview.textVoiceAudioGallery')}
          anchor={triggerRef.current}
          restoreFocus={() => {
            const button = triggerRef.current;
            if (button && button.isConnected && !button.disabled) {
              pendingTriggerFocus.current = false;
              return button;
            }
            pendingTriggerFocus.current = true;
            return (
              button
                ?.closest('.review-detail-drawer')
                ?.querySelector<HTMLButtonElement>('.review-detail-back') ?? null
            );
          }}
          onClose={close}
          onSelect={(id) => choose({ kind: 'library', id })}
          onUpload={(file) => choose({ kind: 'file', file })}
          describeSelectionError={describeAudioSelectionError}
          onPreview={audition}
          onStopPreview={stop}
          playingId={state.playingId}
          loadingId={state.loadingId}
          unavailable={(item) => {
            const restriction = reviewAudioRestriction({
              mimeType: item.mimeType,
              size: item.size,
            });
            return restriction
              ? translate(
                  restriction === 'size'
                    ? 'gallery.videoReview.musicTooLarge'
                    : 'gallery.videoReview.musicUnsupported'
                )
              : null;
          }}
        />
      )}
    </div>
  );
}
