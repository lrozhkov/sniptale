import { createClipMotion, type ClipLanding } from './sequence-motion';
import { translate } from '../../platform/i18n';
import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ReviewSequencePaint, sameSequenceLayout } from './use-sequence';
import type { SequencePaintPreview } from './sequence-styles';
import { sameReviewValue } from '../../features/video/review/history-value';
import { clipEnd } from '../../features/video/review/montage/clock';
import type { ReviewSequence } from '../../features/video/review/montage/model';
import type { LoadedReview } from './use-session';
import type { ReviewCommandPort } from './command-context';
import { useSequenceSelection } from './use-sequence-selection';
import type { ClipTimingCommand } from '../../features/video/review/montage/clip-timing';
import type { SequenceCommand } from '../../features/video/review/montage/commands';
import type { SequenceWaveform } from './sequence-waveform';

type Resource = Pick<LoadedReview, 'session' | 'sequenceMedia'>;
type Selection = {
  interval?: { start: number; end: number };
  trackId: string;
  clipId?: string;
  leftId?: string;
  positionId?: string | null;
  styleLane?: boolean;
  styleId?: string;
  group?: import('./use-sequence-selection').ClipGroup;
};
type Landing = { positionTimes: ReadonlyMap<string, number> };
type ControlInputs = {
  soundRow?: ReactNode;
  selectedLane?: string | undefined;
  configuring?: boolean;
  styleLocked?: boolean;
  compositionLocked?: boolean;
  waveform?: { trackId: string; wave: SequenceWaveform | undefined } | undefined;
  display?: import('./track-projection').ReviewTrackProjection['display'];
  focus?: ReturnType<typeof useSequenceSelection> | undefined;
  inspector?: boolean;
  prepareTrackEdit?(): Promise<void>;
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
  selectedStyleId?: string | null | undefined;
  selectStyle?: import('./use-source-styles').ReviewSourceStyleEditor['select'] | undefined;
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

/** Select the empty lane only after the sequence owner accepts its creation. */
export function addVideoTrack(controls: Controls) {
  const trackId = crypto.randomUUID();
  controls.apply({ kind: 'add-track', trackId }, () => {
    controls.selectTrack();
    controls.focus.select(trackId);
  });
}

/** Focus belongs to the mounted editor, never to the saved composition or its history. */
export function useReviewSequenceControls(input: ControlInputs) {
  const { sequence, resource, commands } = input;
  const paint = useContext(ReviewSequencePaint);
  const openInsert = useRef<
    ((anchor: HTMLElement, trackId: string, camera?: boolean) => void) | null
  >(null);
  const [failed, setFailed] = useState(false);
  const [timingPending, setTimingPending] = useState(false);
  const [timingFailed, setTimingFailed] = useState(false);
  const motion = useMemo(createClipMotion, [resource?.session]);
  useLayoutEffect(() => motion.receive(sequence), [motion, sequence]);
  const [landing, setLanding] = useState<(Landing & { basis: ReviewSequence }) | null>(null);
  const currentLanding = landing && landing.basis === sequence ? landing : undefined;

  useEffect(() => {
    if (landing && 'positionTimes' in landing && landing.basis !== sequence)
      setLanding((current) => (current === landing ? null : current));
  }, [landing, sequence]);
  const local = useSequenceSelection(input.focus ? undefined : sequence);
  const focus = input.focus ?? local;
  const track = sequence?.tracks.find((item) => item.id === focus.trackId) ?? sequence?.tracks[0];
  const clip =
    input.active && !input.selectedObject && !input.editing
      ? track?.clips.find((item) => item.id === focus.clipId)
      : undefined;
  useEffect(() => {
    if (input.inspector) return;
    if (
      input.active &&
      input.selectedStyleId &&
      track?.styles.some((style) => style.id === input.selectedStyleId)
    ) {
      if (!focus.styleLane) focus.selectStyleLane(track.id);
    } else if (
      !input.active ||
      input.selectedObject ||
      (focus.styleLane && input.cuts?.mode === 'basic')
    )
      focus.clear();
  }, [
    input.active,
    input.inspector,
    input.selectedStyleId,
    input.selectedObject,
    input.cuts?.mode,
    track,
    focus,
  ]);
  if (!sequence || !resource) return null;
  function select(selection: Selection, time?: number, fromList?: () => void) {
    if (input.blocked) return;
    const context = commands.capture();
    if (!context || !sameSequenceLayout(context.document.sequence, sequence)) return;
    commands.admit(context, (captured) => {
      input.selectTrack();
      setFailed(false);
      if (selection.styleLane) focus.selectStyleLane(selection.trackId);
      else
        focus.select(
          selection.trackId,
          selection.clipId,
          selection.leftId,
          selection.positionId,
          selection.group,
          input.range ?? undefined
        );
      if (selection.interval)
        input.selectInterval?.(selection.interval.start, selection.interval.end);
      if (selection.clipId || selection.positionId !== undefined) (fromList ?? input.openItem)?.();
      if (selection.styleId) input.selectStyle?.(selection.styleId, captured, { kind: 'preserve' });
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
  function apply(
    command: SequenceCommand | ClipTimingCommand,
    after?: () => void,
    draft?: Landing | SequencePaintPreview | ClipLanding,
    refused?: () => void
  ) {
    if (input.blocked || timingPending || !resource || !sequence) return refused?.();
    const fail = (error?: unknown) => {
      refused?.();
      if (error instanceof Error && error.message === 'sync-blocked')
        focus.setMoveNotice({ message: translate('gallery.videoReview.syncBlocked') });
      else if (command.kind === 'clip-timing') setTimingFailed(true);
      else if (
        command.kind === 'move' ||
        command.kind === 'duplicate' ||
        command.kind === 'speed'
      ) {
        const code = error instanceof Error ? error.message : undefined;
        const message = translate(
          code === 'occupied-clip'
            ? 'gallery.videoReview.sequenceClipConflict'
            : code === 'track-locked'
              ? 'gallery.videoReview.trackEditBlocked'
              : code === 'invalid-placement' && (command.kind === 'speed' || command.time >= 0)
                ? 'gallery.videoReview.linkedBeforeStart'
                : 'gallery.videoReview.sequenceFailed'
        );
        focus.setMoveNotice({ message });
      } else setFailed(true);
    };
    const context = commands.capture();
    if (!context || !sameSequenceLayout(context.document.sequence, sequence)) {
      fail();
      return;
    }
    const rollback = draft && 'frames' in draft ? motion.land(sequence, draft) : undefined;
    commands.admit(
      context,
      () => {
        focus.setMoveNotice(null);
        setTimingFailed(false);
        if (command.kind === 'clip-timing') setTimingPending(true);
        setFailed(false);
        // Keep the release geometry only on the document it was computed against.
        const windowDraft =
          draft && !('frames' in draft) && !('positionTimes' in draft) ? draft : undefined;
        if (windowDraft) paint?.(windowDraft);
        const pending =
          draft && 'positionTimes' in draft ? { ...draft, basis: sequence } : undefined;
        if (pending) setLanding(pending);
        const settle = (accepted: boolean) => {
          if (
            rollback &&
            (!accepted ||
              sameSequenceLayout(resource.session.getSnapshot().document.sequence, sequence))
          )
            rollback();
          if (command.kind === 'clip-timing') setTimingPending(false);
          if (windowDraft) paint?.((value) => (value === windowDraft ? undefined : value));
          // The commit can finish before the timeline receives the new document.
          if (accepted && pending && 'positionTimes' in pending) return;
          if (pending) setLanding((value) => (value === pending ? null : value));
        };
        const commit = () =>
          resource.session.commitSequence(
            (command.kind === 'remove' ||
              command.kind === 'move' ||
              command.kind === 'duplicate') &&
              command.ripple &&
              focus.sync.length
              ? { ...command, sync: focus.sync }
              : command,
            {
              available: () =>
                commands.isCurrent(
                  context,
                  'temporal',
                  (current) =>
                    command.kind !== 'clip-timing' ||
                    sameReviewValue(
                      context.document.advancedContent,
                      current.document.advancedContent
                    )
                ),
            }
          );
        // A mode switch can still own the local UI buffer on the first inspector click.
        const result =
          input.prepareTrackEdit &&
          (command.kind === 'add-track' ||
            command.kind === 'rename-track' ||
            command.kind === 'delete-track')
            ? input.prepareTrackEdit().then(commit)
            : commit();
        void result.then(
          () => {
            if (
              refused &&
              sameSequenceLayout(resource.session.getSnapshot().document.sequence, sequence)
            )
              refused();
            settle(true);
            after?.();
          },
          (error: unknown) => {
            settle(false);
            fail(error);
          }
        );
      },
      rollback ?? refused
    );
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
    timingPending,
    timingFailed,
    openInsert,
    focus,
    clear: focus.clear,
    motion,
    positionLane: focus.positionLane,
    positionLanding:
      currentLanding && 'positionTimes' in currentLanding ? currentLanding : undefined,
  };
}
