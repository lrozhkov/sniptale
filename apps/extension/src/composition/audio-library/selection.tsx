import { useEffect, useRef, useState, type ReactNode } from 'react';
import { translate } from '../../platform/i18n';
import { AudioLibraryPicker } from './picker';
import {
  audioLibraryRestrictionLabel,
  useAudioLibraryAudition,
  type AudioLibrarySelectionValue,
} from './audition';

export type { AudioLibrarySelectionValue } from './audition';

/** Browses and auditions disposable audio; runtime callbacks own preparation and cancellation. */
export function AudioLibrarySelection(props: {
  trigger(open: () => void): ReactNode;
  onSelect(selection: AudioLibrarySelectionValue): Promise<void> | undefined;
  onClose(): void;
  onBeforePreview?(): void;
  describeSelectionError?: ((cause: unknown) => string | undefined) | undefined;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const audition = useAudioLibraryAudition();
  const close = () => {
    audition.stop();
    audition.clear();
    props.onClose();
    setOpen(false);
  };
  const choose = async (selection: AudioLibrarySelectionValue) => {
    const captured = audition.capture(selection);
    audition.stop();
    const pending = props.onSelect(captured);
    if (!pending) throw new Error('busy');
    await pending;
    audition.clear();
    if (mounted.current) setOpen(false);
  };
  return (
    <div ref={anchor} className="min-w-0">
      {props.trigger(() => setOpen(true))}
      {open && (
        <AudioLibraryPicker
          label={translate('gallery.videoReview.textVoiceAudioGallery')}
          anchor={anchor.current}
          onClose={close}
          onSelect={(id) => choose({ kind: 'library', id })}
          onUpload={(file) => choose({ kind: 'file', file })}
          describeSelectionError={props.describeSelectionError}
          onPreview={(id) => audition.audition(id, props.onBeforePreview)}
          onStopPreview={audition.stop}
          {...audition.playback}
          unavailable={audioLibraryRestrictionLabel}
        />
      )}
    </div>
  );
}
