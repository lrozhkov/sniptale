import { SpeedRamp, type StoredSpeedRamp } from '../../features/video/review/speed-ramp';
import { rangeSpeedMotion } from '../../features/video/review/montage/clips';
import {
  minimumClipRate,
  type SpeedSpacing,
} from '../../features/video/review/montage/speed-layout';
import { translate } from '../../platform/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { discardRanges, restoreMaterial } from '../../features/video/review/montage/clips';
import {
  clipEnd,
  prepareTrackClock,
  sequenceDuration,
} from '../../features/video/review/montage/clock';
import { editSequence, type SequenceCommand } from '../../features/video/review/montage/commands';
import type {
  ReviewSequence,
  SequenceClip,
  SequenceRange,
  SequenceTrack,
} from '../../features/video/review/montage/model';
import { effectiveSequence } from '../../features/video/review/montage/output';
import type { ReviewAnchor } from '../../features/video/review/types';
import { readReviewFreezeFrame } from '../../workflows/video-review/freeze-frame';
import { reviewCommandInsertion, type ReviewCommandContext } from './command-context';
import { sequenceBasicRange, sequenceEditRange, sequenceSimpleConflict } from './sequence-ranges';
import type { ReviewEditingInput } from './review-editing-input';
import { useSequenceExecution, sameSequenceLayout } from './use-sequence';

type Speed = Extract<SequenceCommand, { kind: 'speed' }>;
type HoldPatch = Extract<SequenceCommand, { kind: 'update-hold' }>['patch'];
type RangeKind = 'cut' | 'speed' | 'background' | 'transition' | null;
type Prepare = (signal: AbortSignal) => Promise<SequenceCommand>;
type Activation = (context: ReviewCommandContext) => Promise<boolean>;

function commandSelection(context: ReviewCommandContext): ReviewAnchor | undefined {
  const range = reviewCommandInsertion(context, 'result')?.range;
  return range ? { kind: 'range', start: range.start, end: range.end } : undefined;
}

function changedClip(before: SequenceTrack, after: SequenceTrack, command: SequenceCommand) {
  if (command.kind === 'cut') {
    if (command.discard) return;
    const previous = new Set(before.clips.map((clip) => clip.cut?.id));
    return after.clips.find(
      (clip) =>
        clip.cut && (command.cutId ? command.cutId === clip.cut.id : !previous.has(clip.cut.id))
    );
  }
  if (command.kind === 'restore') {
    const id = before.clips.find((clip) => clip.cut?.id === command.cutId)?.id;
    return after.clips.find((clip) => clip.id === id);
  }
  if (command.kind === 'speed')
    return after.clips.find((clip) => !clip.cut && clipEnd(clip) > command.range.start);
  if (command.kind === 'update-hold' || command.kind === 'hold')
    return after.clips.find((clip) => clip.id === command.clipId);
  return undefined;
}

function restored(project: ReviewSequence, track: SequenceTrack, cutId: string) {
  const next = restoreMaterial(track, cutId);
  return { ...project, tracks: project.tracks.map((item) => (item === track ? next : item)) };
}

export type SequenceEditing = NonNullable<ReturnType<typeof useSequenceEditing>>;

/** Reuse the mounted transport, admission and media leases. Only the session publishes edits. */
export function useSequenceEditing(
  args: ReviewEditingInput,
  rate: Speed['rate'],
  audio: 'speed' | 'mute'
) {
  const { sequence: authored, sequenceSelection: selection, session, commands } = args;
  const mode = args.advancedState.advanced.ui.mode;
  const spacing: SpeedSpacing = selection?.speedSpacing ?? 'free';
  const speedOptions = mode === 'advanced' ? { spacing } : {};
  const media = useSequenceExecution()?.media;
  const request = useRef<AbortController | null>(null);
  const [pending, setPending] = useState(false);
  const latest = useRef(args);
  latest.current = args;
  useEffect(() => () => request.current?.abort(), [session]);
  const sequence = useMemo(() => authored && effectiveSequence(authored, mode), [authored, mode]);
  const track =
    sequence?.tracks.find((item) => item.id === selection?.trackId) ?? sequence?.tracks[0];
  const raw = authored?.tracks.find((item) => item.id === track?.id);
  const clock = useMemo(() => track && prepareTrackClock(track.clips), [track]);
  if (!authored || !sequence) return;
  const blocked =
    pending ||
    args.busy ||
    args.exporter.phase !== 'idle' ||
    !!args.advancedState.advanced.ui.lockedTracks?.source;
  const duration = args.sourceDuration;
  const current = (context: ReviewCommandContext) =>
    latest.current.session === session &&
    latest.current.sequenceSelection?.trackId === selection?.trackId &&
    latest.current.advancedState.readCurrent().ui.mode === mode &&
    commands.isCurrent(context, 'temporal');

  function activate(
    action: Activation,
    supplied?: ReviewCommandContext,
    needsSelection = false
  ): Promise<boolean> {
    const context = supplied ?? commands.capture();
    if (!context || blocked || !sameSequenceLayout(context.document.sequence, authored))
      return Promise.resolve(false);
    if (needsSelection && !commandSelection(context)) {
      args.onInvalid('selection-required');
      return Promise.resolve(false);
    }
    if (supplied) return current(context) ? action(context) : Promise.resolve(false);
    let task: Promise<boolean> | undefined;
    commands.admit(context, (captured) => {
      task = action(captured);
    });
    return task ?? Promise.resolve(false);
  }

  async function commit(context: ReviewCommandContext, prepare: Prepare) {
    if (!authored || !raw || !track || raw.locked || request.current || !args.canStart())
      return false;
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    const available = () => !signal.aborted && current(context);
    setPending(true);
    let accepted = false;
    try {
      await args.run(async () => {
        await (args.advancedState.drainLocal
          ? args.advancedState.drainLocal()
          : args.advancedState.flush());
        if (!available()) return;
        try {
          const command = await prepare(signal);
          if (!available()) return;
          if (mode === 'basic') {
            const conflict = sequenceSimpleConflict(authored, command);
            if (conflict) {
              args.onConflict?.(conflict);
              return;
            }
          }
          if (command.kind === 'cut' && command.mode === 'ripple') {
            const candidate = editSequence(authored, command, () => crypto.randomUUID());
            if (!sequenceDuration(effectiveSequence(candidate, mode)))
              throw new RangeError('whole-video');
          }
          await session.commitSequence(command, { signal, available });
          accepted = true;
          const after = session
            .getSnapshot()
            .document.sequence?.tracks.find((item) => item.id === raw.id);
          if (
            after &&
            !signal.aborted &&
            latest.current.sequenceSelection?.trackId === selection?.trackId
          ) {
            const target = changedClip(raw, after, command);
            selection?.select(raw.id, target?.id);
            if (command.kind === 'speed' || command.kind === 'cut') {
              args.setTimelineSelection({
                kind: 'point',
                time:
                  command.kind === 'cut'
                    ? (command.requested?.start ?? command.range.start)
                    : command.range.start,
              });
            }
          }
        } catch (error) {
          if (!available()) return;
          if (
            selection &&
            error instanceof Error &&
            ['occupied-clip', 'occupied-effect', 'track-locked', 'sync-blocked'].includes(
              error.message
            )
          ) {
            selection.setMoveNotice({
              message: translate(
                error.message === 'sync-blocked'
                  ? 'gallery.videoReview.syncBlocked'
                  : error.message === 'occupied-effect'
                    ? 'gallery.videoReview.sequenceStretchConflict'
                    : error.message === 'track-locked'
                      ? 'gallery.videoReview.trackEditBlocked'
                      : 'gallery.videoReview.sequenceClipConflict'
              ),
            });
          } else args.onInvalid();
        }
      });
      return accepted;
    } finally {
      if (request.current === controller) request.current = null;
      setPending(false);
    }
  }

  function rangeOf(kind: RangeKind, anchor?: ReviewAnchor) {
    if (kind && kind !== 'transition' && anchor && track)
      return sequenceEditRange(kind, track, duration, anchor);
  }

  async function snap(
    requested: SequenceRange,
    signal: AbortSignal,
    displayed = track,
    original = raw
  ) {
    if (!displayed || !original) throw new RangeError('missing-track');
    if (mode === 'advanced') return requested;
    if (!media) throw new RangeError('missing-track');
    return sequenceBasicRange(displayed, original, requested, async (id) => {
      const material = await media.read(id, signal);
      return (await material.index(signal)).boundaries;
    });
  }

  function editRange(context: ReviewCommandContext, kind: RangeKind, anchor?: ReviewAnchor) {
    const requested = rangeOf(kind, anchor ?? commandSelection(context));
    if (!requested || !track) {
      args.onInvalid();
      return Promise.resolve(false);
    }
    return commit(context, async (signal) => {
      const range = await snap(requested, signal);
      return kind === 'speed'
        ? { kind, trackIds: [track.id], range, rate, audio, ...speedOptions }
        : {
            kind: 'cut',
            discard: true,
            ...(mode === 'advanced' &&
              kind === 'cut' &&
              selection?.sync.length && { sync: selection.sync }),
            trackId: track.id,
            range,
            requested,
            mode: kind === 'background' ? 'background' : 'ripple',
          };
    });
  }

  function freezeTarget(time: number) {
    const sample = clock?.sample(time);
    if (!sample || sample.clip.still) return;
    const offset = sample.clip.syncOffset ?? 0;
    const physical = sample.address.sourceTime - offset;
    const source = sequence?.sources.find((item) => item.id === sample.clip.sourceId);
    if (source && physical >= 0 && physical < source.duration)
      return { ...sample, physical, offset };
  }

  function addFreeze() {
    return activate(async (context) => {
      const time = context.position.resultTime;
      const sample = time !== null && freezeTarget(time);
      if (!sample || !track || !media || mode !== 'advanced') return false;
      const { clip, address, segment, physical, offset } = sample;
      return commit(context, async (signal) => {
        const material = await media.read(clip.sourceId, signal);
        const frame =
          segment.kind === 'freeze'
            ? { frameTime: segment.frameTime!, frameDuration: segment.frameDuration! }
            : await readReviewFreezeFrame(
                material.file,
                physical,
                material.source.duration,
                signal
              );
        const frameTime = frame.frameTime + (segment.kind === 'freeze' ? 0 : offset);
        if (frameTime < 0 || frameTime >= material.source.duration)
          throw new RangeError('missing-frame');
        return {
          kind: 'hold',
          trackId: track.id,
          clipId: clip.id,
          hold: {
            ...frame,
            frameTime,
            id: crypto.randomUUID(),
            duration: 2,
            shiftAudio: true,
            shiftCamera: false,
            at: segment.kind === 'freeze' ? segment.sourceStart : address.sourceTime,
          },
        };
      });
    });
  }

  return {
    sequence,
    mode,
    spacing,
    setSpacing: selection?.setSpeedSpacing,
    duration,
    track,
    pending,
    blocked: blocked || !track || track.locked,
    ...(args.advancedState.advanced.ui.lockedTracks?.voiceover && { microphoneLocked: true }),
    canFreeze: !!(media && !track?.locked && freezeTarget(args.sourceTime)),
    addFreeze,
    canApply: (kind: RangeKind, anchor: ReviewAnchor) => !!rangeOf(kind, anchor),
    toggle: (kind: RangeKind, context?: ReviewCommandContext) =>
      activate((captured) => editRange(captured, kind), context, true),
    apply: (kind: RangeKind, anchor: ReviewAnchor, context?: ReviewCommandContext) =>
      anchor.kind === 'range'
        ? activate((captured) => editRange(captured, kind, anchor), context)
        : Promise.resolve(false),
    select: (owner: SequenceTrack, clip: SequenceClip, time: number) =>
      activate(async (context) => {
        args.setActiveSelection({ kind: 'none' }, context);
        selection?.select(owner.id, clip.id);
        args.seekResult(time);
        return true;
      }),
    restore: (clip: SequenceClip) =>
      activate((context) =>
        commit(context, async () => {
          if (!raw || !clip.cut) throw new RangeError('missing-cut');
          return { kind: 'restore', trackId: raw.id, cutId: clip.cut.id };
        })
      ),
    recut: (clip: SequenceClip, requested: SequenceRange, next: 'background' | 'ripple') =>
      activate((context) =>
        commit(context, async (signal) => {
          if (!authored || !raw || !clip.cut) throw new RangeError('missing-cut');
          const project = restored(authored, raw, clip.cut.id);
          const display = effectiveSequence(project, mode);
          const owner = display.tracks.find((item) => item.id === raw.id)!;
          const original = project.tracks.find((item) => item.id === raw.id)!;
          // Editing one restorable cut still requires one continuous span.
          const spans = discardRanges(owner, requested);
          if (
            owner.locked ||
            spans.length !== 1 ||
            spans[0]!.start !== requested.start ||
            spans[0]!.end !== requested.end ||
            requested.end > sequenceDuration(display) ||
            requested.end - requested.start + 1e-9 < 0.05
          )
            throw new RangeError('invalid-range');
          const range = await snap(requested, signal, owner, original);
          return { kind: 'cut', trackId: raw.id, cutId: clip.cut.id, range, requested, mode: next };
        })
      ),
    updateHold: (clip: SequenceClip, holdId: string, patch: HoldPatch) =>
      activate((context) =>
        commit(context, async () => {
          if (!raw || mode !== 'advanced') throw new RangeError('invalid-hold');
          return { kind: 'update-hold', trackId: raw.id, clipId: clip.id, holdId, patch };
        })
      ),
    changeSpeed: (
      clip: SequenceClip,
      value: Speed['rate'],
      sound?: 'speed' | 'mute',
      ramp?: StoredSpeedRamp
    ) =>
      activate((context) =>
        commit(context, async () => {
          const selected = raw?.clips.find((item) => item.id === clip.id);
          if (!raw || !selected || selected.cut) throw new RangeError('missing-clip');
          return {
            kind: 'speed',
            trackIds: [raw.id],
            range: { start: selected.start, end: clipEnd(selected) },
            ...(ramp && { ramp }),
            rate:
              mode === 'advanced' && !ramp
                ? Math.max(value, minimumClipRate(raw, selected, 'end', spacing))
                : value,
            ...speedOptions,
            ...(sound ? { audio: sound } : {}),
          };
        })
      ),
    changeRangeSpeed: (
      selection: SequenceRange,
      trackIds: string[],
      value: Speed['rate'],
      sound: 'speed' | 'mute',
      ramp?: StoredSpeedRamp,
      microphoneSourceIds?: readonly string[]
    ) =>
      activate(
        async (context) => {
          const requested = rangeOf('speed', commandSelection(context));
          if (
            !requested ||
            requested.start !== selection.start ||
            requested.end !== selection.end ||
            !track ||
            !trackIds.includes(track.id)
          )
            return false;
          return commit(context, async (signal) => {
            const range = await snap(requested, signal);
            let motion = ramp;
            let resolved = value;
            if (ramp && mode === 'basic') {
              const bounds = raw && rangeSpeedMotion(raw, range);
              if (!bounds) throw new RangeError('invalid-range');
              const changed = SpeedRamp.restore(
                ramp,
                value,
                ramp.sourceStart,
                ramp.sourceEnd
              ).resize(
                ramp.mode === 'speed'
                  ? { mode: 'speed', rate: value }
                  : { mode: 'duration', duration: ramp.seconds },
                bounds
              );
              motion = changed.store();
              resolved = changed.profile.rate;
            }
            return {
              kind: 'speed',
              trackIds: [track.id, ...trackIds.filter((id) => id !== track.id)],
              range,
              rate: resolved,
              audio: sound,
              ...speedOptions,
              ...(motion && { ramp: motion }),
              ...(microphoneSourceIds?.length && { microphoneSourceIds }),
            };
          });
        },
        undefined,
        true
      ),
  };
}
