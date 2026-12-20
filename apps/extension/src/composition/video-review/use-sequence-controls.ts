import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ReviewSequencePaint } from './use-sequence';
import type { WindowPreview } from './sequence-styles';
import { sameReviewValue } from '../../features/video/review/history-value';
import { clipEnd } from '../../features/video/review/montage/clock';
import type { ReviewSequence, SequenceClip } from '../../features/video/review/montage/model';
import type { LoadedReview } from './use-session';
import type { ReviewCommandPort } from './command-context';
import { useSequenceSelection } from './use-sequence-selection';
import type { SequenceCommand } from '../../features/video/review/montage/commands';
import type { SequenceWaveform } from './sequence-waveform';

type Resource = Pick<LoadedReview, 'session' | 'sequenceMedia'>;
type Selection = {
  trackId: string;
  clipId?: string;
  leftId?: string;
  positionId?: string | null;
  group?: import('./use-sequence-selection').ClipGroup;
};
type Landing = { clip: SequenceClip; offset: number; offsetY?: number };
type ControlInputs = {
  soundRow?: ReactNode;
  selectedLane?: string | undefined;
  configuring?: boolean;
  waveform?: { trackId: string; wave: SequenceWaveform | undefined } | undefined;
  display?: import('./track-projection').ReviewTrackProjection['display'];
  focus?: ReturnType<typeof useSequenceSelection> | undefined;
  inspector?: boolean;
  cuts?: import('./use-sequence-editing').SequenceEditing | undefined;
  resource: Resource | undefined;
  sequence: ReviewSequence | undefined;
  commands: ReviewCommandPort;
  duration: number;
  time: number;
  active: boolean;
  editing: boolean;
  blocked: boolean;
  selectedObject: boolean;
  selectTrack(): void;
  openItem?(): void;
  range?: { start: number; end: number } | null;
  selectInterval?(start: number, end: number): void;
  previewJoin?(start: number, end: number): void;
  seek(time: number): void;
};

export type Controls = NonNullable<ReturnType<typeof useReviewSequenceControls>>;

/** The shared source lane keeps its role in the inspector. Only the local video target varies. */
export const SequenceControlsContext = createContext<Controls | null>(null);

/** Focus belongs to the mounted editor, never to the saved composition or its history. */
export function useReviewSequenceControls(input: ControlInputs) {
  const { sequence, resource, commands } = input;
  const paint = useContext(ReviewSequencePaint);
  const openInsert = useRef<
    ((anchor: HTMLElement, trackId: string, camera?: boolean) => void) | null
  >(null);
  const [failed, setFailed] = useState(false);
  const [offset, setOffset] = useState(0);
  const [landing, setLanding] = useState<(Landing & { basis: ReviewSequence }) | null>(null);
  const local = useSequenceSelection(input.focus ? undefined : sequence);
  const focus = input.focus ?? local;
  const track = sequence?.tracks.find((item) => item.id === focus.trackId) ?? sequence?.tracks[0];
  const clip =
    input.active && !input.selectedObject && !input.editing
      ? track?.clips.find((item) => item.id === focus.clipId)
      : undefined;
  useEffect(() => {
    if (!input.inspector && (!input.active || input.selectedObject)) focus.clear();
  }, [focus, input.active, input.selectedObject, input.inspector]);
  if (!sequence || !resource) return null;
  function select(selection: Selection, time?: number, fromList?: () => void) {
    if (input.blocked) return;
    const context = commands.capture();
    if (!context || !sameReviewValue(context.document.sequence, sequence)) return;
    commands.admit(context, () => {
      input.selectTrack();
      setFailed(false);
      focus.select(
        selection.trackId,
        selection.clipId,
        selection.leftId,
        selection.positionId,
        selection.group
      );
      if (selection.clipId || selection.positionId !== undefined) (fromList ?? input.openItem)?.();
      if (time !== undefined) input.seek(time);
      else if (selection.clipId && !selection.group) {
        const time = context.position.resultTime ?? input.time;
        const item = (input.cuts?.sequence ?? sequence)?.tracks
          .find((track) => track.id === selection.trackId)
          ?.clips.find((clip) => clip.id === selection.clipId);
        if (item && (time < item.start || time >= clipEnd(item))) input.seek(item.start);
      }
    });
  }
  function accepted(trackId: string, time: number) {
    const current = resource?.session.getSnapshot().document.sequence;
    const target = current?.tracks.find((item) => item.id === trackId);
    const clip = target?.clips.find((item) => !item.cut && item.start === time);
    if (!clip) return;
    input.selectTrack();
    focus.select(trackId, clip.id);
    input.openItem?.();
    // The encoder and gesture clock both round to microseconds. Keep a cursor at
    // that same tick on the accepted right half, without following a distant edit.
    const position = commands.capture()?.position.resultTime ?? input.time;
    if (position !== time && Math.abs(position - time) <= 0.5e-6) input.seek(time);
  }
  function apply(command: SequenceCommand, after?: () => void, draft?: Landing | WindowPreview) {
    if (input.blocked || !resource || !sequence) return;
    const context = commands.capture();
    if (!context || !sameReviewValue(context.document.sequence, sequence)) {
      setFailed(true);
      return;
    }
    commands.admit(context, () => {
      setFailed(false);
      // Keep the release geometry only on the document it was computed against.
      const windowDraft = draft && 'placement' in draft ? draft : undefined;
      if (windowDraft) paint?.(windowDraft);
      const pending = draft && 'clip' in draft ? { ...draft, basis: sequence } : undefined;
      if (pending) setLanding(pending);
      const settle = () => {
        if (windowDraft) paint?.((value) => (value === windowDraft ? undefined : value));
        if (pending) setLanding((value) => (value === pending ? null : value));
      };
      void resource.session
        .commitSequence(command, {
          available: () => commands.isCurrent(context, 'temporal'),
        })
        .then(
          () => {
            settle();
            after?.();
          },
          () => {
            settle();
            setFailed(true);
          }
        );
    });
  }
  return {
    ...input,
    resource,
    sequence,
    track,
    clip,
    select,
    accepted,
    apply,
    failed,
    openInsert,
    focus,
    clear: focus.clear,
    landing: landing?.basis === sequence ? landing : undefined,
    offset: landing?.basis === sequence ? landing.offset : offset,
    setOffset,
  };
}
