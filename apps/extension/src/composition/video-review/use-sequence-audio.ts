import { useEffect, useMemo, useRef, useState } from 'react';
import type { createReviewTransportController } from './transport';
import { sequenceTrackHasAudio } from '../../features/video/review/montage/audio';
import { originalAudioMutesForTrack } from '../../features/video/review/advanced/original-audio-mutes';
import { resultToAuthoredTime } from '../../features/video/review/montage/output';
import { sameReviewValue } from '../../features/video/review/history-value';
import type {
  ReviewSequence,
  SequenceGain,
  SequenceTrack,
} from '../../features/video/review/montage/model';
import type { SequenceCommand } from '../../features/video/review/montage/commands';
import type {
  QuickEditAdvancedState,
  QuickEditOriginalAudio,
  QuickEditOriginalAudioRange,
} from '../../features/video/review/advanced/types';
import type { useReviewAdvanced } from './use-advanced';
import type { LoadedReview } from './use-session';
import { useSequenceExecution } from './use-sequence';

type Editor = ReturnType<typeof useReviewAdvanced>;
export type SequenceAuditionTarget = {
  id: string;
  start: number;
  end: number;
} & ({ mode: 'before' | 'after'; gainId: string } | { mode: 'track' | 'sound' });

function auditionMix(sequence: ReviewSequence, target: SequenceAuditionTarget) {
  if (target.mode === 'before') {
    const tracks = sequence.tracks.map((track) =>
      track.id === target.id
        ? { ...track, gains: track.gains.filter((item) => item.id !== target.gainId) }
        : track
    );
    return { ...sequence, tracks };
  }
  if (target.mode === 'after') return sequence;
  return {
    ...sequence,
    tracks: target.mode === 'track' ? sequence.tracks.filter((item) => item.id === target.id) : [],
    sounds: target.mode === 'sound' ? sequence.sounds.filter((item) => item.id === target.id) : [],
  };
}

/** A temporary comparison uses the regular player and never changes the authored mix or export. */
export function useSequenceAudition(
  sequence: ReviewSequence | undefined,
  transport: ReturnType<typeof createReviewTransportController>
) {
  const [request, setRequest] = useState<{
    sequence: ReviewSequence;
    target: SequenceAuditionTarget;
  }>();
  const target = request?.sequence === sequence ? request?.target : undefined;
  const controls = useMemo(
    () =>
      sequence && {
        target,
        toggle(next: SequenceAuditionTarget) {
          transport.pause();
          setRequest(sameReviewValue(target, next) ? undefined : { sequence, target: next });
        },
      },
    [target, transport, sequence]
  );
  const mix = useMemo(
    () => (sequence && target ? auditionMix(sequence, target) : sequence),
    [target, sequence]
  );
  return {
    controls,
    mix,
    solo: target?.mode === 'track' || target?.mode === 'sound',
    request,
    setRequest,
  };
}

/** Mount after the audio owner so a new mix is prepared by its own session. */
export function useSequenceAuditionPlayback(
  { request, setRequest, controls }: ReturnType<typeof useSequenceAudition>,
  duration: number,
  transport: ReturnType<typeof createReviewTransportController>
) {
  const target = controls?.target;
  useEffect(() => {
    if (!request) return;
    if (!target) {
      setRequest(undefined);
      return;
    }
    const start = Math.max(0, target.start - 1);
    const end = Math.min(duration, target.end + 1);
    const previous = transport.getStatusSnapshot().range;
    transport.setRange({ start, end, result: { start, end } });
    const range = transport.getStatusSnapshot().range;
    if (range?.result?.start !== start || range.result.end !== end) {
      setRequest(undefined);
      return;
    }
    const check = () => {
      const current = transport.getStatusSnapshot();
      if (current.range !== range || ['paused', 'failed', 'ended'].includes(current.mode))
        setRequest((value) => (value === request ? undefined : value));
    };
    void transport.toggle().then(check);
    const unsubscribe = transport.subscribeStatus(check);
    return () => {
      unsubscribe();
      const current = transport.getStatusSnapshot();
      if (current.range !== range) return;
      if (current.playing || current.mode === 'preparing') transport.pause();
      transport.setRange(current.mode === 'failed' ? null : previous);
    };
  }, [duration, transport, request, target, setRequest]);
}

export type SequenceAudition = ReturnType<typeof useSequenceAudition>['controls'];

export interface SequenceAudioControls {
  track: SequenceTrack;
  set(audio: QuickEditOriginalAudio): void;
  gain(range: QuickEditOriginalAudioRange, accepted?: () => void, refused?: () => void): void;
  remove(id: string, accepted: () => void): void;
}

/** Keep sound B reachable when the first video A is silent. Always show the actual target. */
export function sequenceAudioTrack(sequence: ReviewSequence | undefined, preferred?: string) {
  if (!sequence) return;
  const target = sequence.tracks.find((track) => track.id === preferred);
  if (target && sequenceTrackHasAudio(sequence, target)) return target;
  return sequence.tracks.find((track) => sequenceTrackHasAudio(sequence, track));
}

function projectAudio(advanced: QuickEditAdvancedState, track: SequenceTrack | undefined) {
  if (!track) return advanced;
  const { muted, volume, audioProcessing } = track.audio;
  const mutes = originalAudioMutesForTrack(advanced.audio, track.clips);
  const original = {
    volume,
    muted,
    ...(audioProcessing ? { audioProcessing } : {}),
    ...(mutes ? { mutes } : {}),
    ranges: track.gains.map(({ id, start, end, volume }) => ({ id, start, end, volume })),
  };
  return { ...advanced, audio: { ...advanced.audio, original } };
}

/** Keep the physical gain and the phase of a partly hidden envelope when changing only its level. */
function authoredGain(
  track: SequenceTrack,
  shown: SequenceTrack,
  range: QuickEditOriginalAudioRange
): SequenceGain {
  const prior = track.gains.find((gain) => gain.id === range.id);
  const view = shown.gains.find((gain) => gain.id === range.id);
  const { id, start, end, volume } = range;
  if (prior && view?.start === start && view.end === end) return { ...prior, volume };
  return {
    id,
    volume,
    start: track === shown ? start : resultToAuthoredTime(track, start),
    end: track === shown ? end : resultToAuthoredTime(track, end, 'end'),
    fadeIn: prior?.fadeIn ?? 0,
    fadeOut: prior?.fadeOut ?? 0,
  };
}

/** Only inspector and selection read this projection. The advanced-content writer stays unmodified. */
export function useSequenceAudio(
  session: LoadedReview['session'],
  base: Editor,
  sequence: ReviewSequence | undefined,
  preferred: string | undefined,
  stop: () => void,
  fail: () => void
) {
  const execution = useSequenceExecution();
  const track = useMemo(() => sequenceAudioTrack(sequence, preferred), [sequence, preferred]);
  const shown =
    base.advanced.ui.mode === 'basic'
      ? (execution?.sequence.tracks.find((item) => item.id === track?.id) ?? track)
      : track;
  const selected = useRef(track);
  selected.current = track;
  const advanced = useMemo(() => projectAudio(base.advanced, shown), [base.advanced, shown]);
  const readBase = base.readCurrent;
  const readCurrent = useMemo(() => {
    if (!track) return readBase;
    return () => {
      const current = session
        .getSnapshot()
        .document.sequence?.tracks.find((item) => item.id === track.id);
      return projectAudio(readBase(), sameReviewValue(current, track) ? shown : current);
    };
  }, [session, track, shown, readBase]);
  if (!track || !shown) return { advancedState: base, sequenceAudio: undefined };
  const publish = (command: SequenceCommand, accepted?: () => void, refused?: () => void) => {
    const reject = () => {
      refused?.();
      fail();
    };
    if (
      track.locked ||
      selected.current?.id !== track.id ||
      advanced.ui.lockedTracks?.originalAudio ||
      !sameReviewValue(
        session.getSnapshot().document.sequence?.tracks.find((item) => item.id === track.id),
        track
      )
    )
      return reject();
    stop();
    base.endTyping();
    void session
      .commitSequence(command, { available: () => selected.current?.id === track.id })
      .then(() => {
        if (
          refused &&
          sameReviewValue(
            session.getSnapshot().document.sequence?.tracks.find((item) => item.id === track.id),
            track
          )
        )
          refused();
        if (selected.current?.id === track.id) accepted?.();
      }, reject);
  };
  const trackId = track.id;
  const sequenceAudio: SequenceAudioControls = {
    track: shown,
    set({ muted, volume, audioProcessing }) {
      publish({
        kind: 'track-audio',
        trackId,
        audio: { muted, volume, ...(audioProcessing ? { audioProcessing } : {}) },
      });
    },
    gain(range, accepted, refused) {
      publish(
        { kind: 'gain', trackId, gain: authoredGain(track, shown, range) },
        accepted,
        refused
      );
    },
    remove(gainId, accepted) {
      publish({ kind: 'remove-gain', trackId, gainId }, accepted);
    },
  };
  return { advancedState: { ...base, advanced, readCurrent }, sequenceAudio };
}
