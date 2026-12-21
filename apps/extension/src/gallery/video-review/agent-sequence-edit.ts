import { editSequence, type SequenceCommand } from '../../features/video/review/montage/commands';
import { differenceOfSequence } from '../../features/video/review/montage/history';
import { clipEnd, endsAt, spanSegments } from '../../features/video/review/montage/clock';
import { sameReviewValue } from '../../features/video/review/history-value';
import { mapReviewAnchor, sourceToReviewResult } from '../../features/video/review/timeline';
import type { EditingOperation } from '@sniptale/runtime-contracts/video/editing';
import type {
  ReviewSequence,
  SequenceClip,
  SequenceTrack,
} from '../../features/video/review/montage/model';
import type {
  ReviewDocument,
  ReviewEdit,
  ReviewOperation,
  ReviewTimelineStep,
} from '../../features/video/review/types';

/** Resolve a source-clock request without an explicit clip only when every second is unambiguous. */
export function addressableTrack(sequence: ReviewSequence) {
  const tracks = sequence.tracks.filter((track) => track.clips.length);
  const track = tracks[0];
  const first = track?.clips[0];
  if (!track || !first || tracks.length !== 1) return;
  for (const [index, clip] of track.clips.entries()) {
    const previous = track.clips[index - 1];
    if (
      clip.occurrenceId !== first.occurrenceId ||
      clip.sourceId !== first.sourceId ||
      clip.syncOffset ||
      (previous && (previous.sourceEnd !== clip.sourceStart || !endsAt(previous, clip.start)))
    )
      return;
  }
  return track;
}

function edges(id: string, start: number, end: number) {
  return { id, start, end, requestedStart: start, requestedEnd: end };
}

/** Project source-domain CLI inserts onto the accepted result before authoring their content. */
export function sequenceInterval(
  document: ReviewDocument,
  range: {
    start: number;
    end: number;
    timeDomain: 'source' | 'result';
  }
) {
  if (!document.sequence || range.timeDomain === 'result') return range;
  const track = addressableTrack(document.sequence);
  if (!track) throw Error('choose-source');
  const material = document.sequence.sources.find((s) => s.id === track.clips[0]?.sourceId);
  if (!material || range.end > material.duration || range.start >= range.end)
    throw Error('invalid-range');
  const { ranges } = mapReviewAnchor(
    { kind: 'range', start: range.start, end: range.end },
    track.clips.flatMap((clip) => (clip.cut ? [] : spanSegments(clip)))
  );
  const first = ranges[0],
    last = ranges.at(-1);
  if (!first || !last) throw Error('removed-range');
  return { start: first.start, end: last.end, timeDomain: 'result' as const };
}

export function sequenceContentOperations(
  document: ReviewDocument,
  operations: EditingOperation[]
) {
  if (!document.sequence) return operations;
  return operations.map((input): EditingOperation => {
    if ('timeDomain' in input) return { ...input, ...sequenceInterval(document, input) };
    if ('range' in input && input.range)
      return { ...input, range: sequenceInterval(document, input.range) };
    return input;
  });
}

function transitionId(right: SequenceClip) {
  return 'join:' + right.id;
}

function selectedTrack(track: SequenceTrack, clip: SequenceClip): SequenceTrack {
  return { ...track, clips: [clip], joins: [] };
}

/** Project-local addresses for CLI editing, without any backing storage identifiers. */
export function sequenceClipTargets(sequence: ReviewSequence) {
  return sequence.tracks.flatMap((track) =>
    track.clips.map((clip) => ({
      id: clip.id,
      trackId: track.id,
      sourceId: clip.sourceId,
      occurrenceId: clip.occurrenceId,
      sourceStart: clip.sourceStart,
      sourceEnd: clip.sourceEnd,
      start: clip.start,
      end: clipEnd(clip),
      rate: clip.rate,
      syncOffset: clip.syncOffset ?? 0,
      ...(clip.cut && { cut: clip.cut.mode }),
      edits: editsOnTrack(selectedTrack(track, clip)),
    }))
  );
}

/** Bind outgoing edits to one original clip, including its descendants within a batch. */
export function sequenceEditTarget(sequence: ReviewSequence, clipId?: string) {
  if (clipId === undefined) {
    const track = addressableTrack(sequence);
    if (!track) throw Error('choose-source');
    return { track };
  }
  for (const track of sequence.tracks) {
    const clip = track.clips.find((item) => item.id === clipId);
    if (!clip) continue;
    if (clip.cut && track.clips.some((item) => item !== clip && item.cut?.id === clip.cut?.id))
      throw Error('shared-cut');
    return {
      track: selectedTrack(track, clip),
      clip,
      excluded: new Set(track.clips.filter((other) => other !== clip).map((other) => other.id)),
    };
  }
  throw Error('missing-item');
}

/** Present source-clock CLI objects without storing any second timeline in the project. */
export function sequenceEdits(document: ReviewDocument, target?: SequenceTrack): ReviewEdit[] {
  if (!document.sequence) return document.edits;
  const track = target ?? addressableTrack(document.sequence);
  if (!track) return [];
  return editsOnTrack(track);
}

function editsOnTrack(track: SequenceTrack): ReviewEdit[] {
  const edits: ReviewEdit[] = [];
  const incoming = new Map(track.joins.map((join) => [join.rightId, join.settings]));
  let cut: Extract<ReviewEdit, { kind: 'cut' }> | undefined;
  for (const clip of track.clips) {
    if (clip.cut?.mode === 'ripple') {
      if (cut?.id === clip.cut.id) {
        cut.end = cut.requestedEnd = clip.sourceEnd;
      } else {
        cut = { kind: 'cut', ...edges(clip.cut.id, clip.sourceStart, clip.sourceEnd) };
        edits.push(cut);
      }
      continue;
    }
    const join = incoming.get(clip.id);
    if (join && cut) cut.transition = join;
    else if (join) {
      const { before, after, ...effect } = join;
      const split = clip.sourceStart;
      edits.push({
        ...edges(transitionId(clip), split - before, split + after),
        kind: 'transition',
        split,
        effect,
      });
    }
    cut = undefined;
    if (clip.cut) continue;
    if (clip.rate !== 1)
      edits.push({
        ...edges(clip.id, clip.sourceStart, clip.sourceEnd),
        kind: 'speed',
        rate: clip.rate,
        audio: clip.audio?.speedMode ?? 'speed',
      });
    for (const {
      id,
      at,
      duration,
      frameTime,
      frameDuration,
      shiftAudio,
      shiftCamera,
    } of clip.holds)
      edits.push({
        ...edges(id, at, at),
        kind: 'freeze',
        duration,
        frameTime,
        frameDuration,
        shiftAudio,
        shiftCamera,
      });
  }
  return edits;
}

function visibleClip(track: SequenceTrack, at: number) {
  const clip = track.clips.find((c) => !c.cut && c.sourceStart <= at && at < c.sourceEnd);
  if (!clip) throw Error('removed-range');
  return clip;
}

function rangeOnTrack(track: SequenceTrack, edit: ReviewEdit) {
  const left = visibleClip(track, edit.start);
  const right = track.clips.find(
    (c) => !c.cut && c.sourceStart < edit.end && edit.end <= c.sourceEnd
  );
  if (!right) throw Error('removed-range');
  const start = sourceToReviewResult(edit.start, spanSegments(left));
  const end = sourceToReviewResult(edit.end, spanSegments(right));
  if (start === null || end === null || start >= end) throw Error('invalid-range');
  return { start, end };
}

type SequenceOperation = Extract<ReviewOperation, { target: 'sequence' }>;

/** Apply physical coordinates to the current clips after each preceding command. */
export function planSequenceSteps(
  sequence: ReviewSequence,
  steps: readonly ReviewTimelineStep[],
  target = sequenceEditTarget(sequence)
) {
  const trackId = target.track.id;
  let next = sequence;
  const track = () => {
    const current = next.tracks.find((item) => item.id === trackId)!;
    const { excluded } = target;
    return excluded
      ? { ...current, clips: current.clips.filter((c) => !excluded.has(c.id)) }
      : current;
  };
  let action: SequenceOperation['action'] | undefined;
  const run = (command: SequenceCommand) => {
    action ??= command.kind;
    next = editSequence(next, command, () => crypto.randomUUID());
  };
  const withoutCut = () => track().clips.filter((clip) => !clip.cut);
  function remove(before: ReviewEdit) {
    switch (before.kind) {
      case 'cut':
        run({ kind: 'restore', trackId, cutId: before.id });
        break;
      case 'speed':
        run({
          kind: 'speed',
          trackIds: [trackId],
          range: rangeOnTrack(track(), before),
          rate: 1,
          audio: 'speed',
        });
        break;
      case 'freeze': {
        const owner = track().clips.find((c) => c.holds.some((h) => h.id === before.id));
        if (!owner) throw Error('missing-item');
        run({ kind: 'update-hold', trackId, clipId: owner.id, holdId: before.id, patch: null });
        break;
      }
      case 'transition': {
        const right = track().clips.find((c) => transitionId(c) === before.id);
        const join = track().joins.find((item) => item.rightId === right?.id);
        if (!join) throw Error('missing-item');
        run({ kind: 'join', trackId, leftId: join.leftId, rightId: join.rightId, settings: null });
        break;
      }
    }
  }
  function apply(edit: ReviewEdit, previous?: ReviewEdit) {
    if (target.clip && (edit.start < target.clip.sourceStart || edit.end > target.clip.sourceEnd))
      throw Error('invalid-range');
    switch (edit.kind) {
      case 'freeze': {
        const clip = visibleClip(track(), edit.start);
        run({
          kind: 'hold',
          trackId,
          clipId: clip.id,
          hold: {
            id: edit.id,
            at: edit.start,
            duration: edit.duration,
            frameTime: edit.frameTime,
            frameDuration: edit.frameDuration,
            shiftCamera: edit.shiftCamera ?? true,
            shiftAudio: edit.shiftAudio ?? true,
          },
        });
        return edit;
      }
      case 'speed': {
        run({
          kind: 'speed',
          trackIds: [trackId],
          range: rangeOnTrack(track(), edit),
          rate: edit.rate,
          audio: edit.audio,
        });
        return { ...edit, id: visibleClip(track(), edit.start).id };
      }
      case 'cut': {
        const range = rangeOnTrack(track(), edit);
        run({ kind: 'cut', trackId, range, mode: 'ripple', requested: range });
        const cut = track().clips.find((c) => c.cut && c.sourceStart === edit.start);
        if (!cut?.cut) throw Error('invalid-range');
        if (edit.transition) {
          const left = withoutCut().find((c) => endsAt(c, cut.start));
          const right = withoutCut().find((c) => c.start === cut.start);
          if (!left || !right) throw Error('invalid-transition');
          run({
            kind: 'join',
            trackId,
            leftId: left.id,
            rightId: right.id,
            settings: edit.transition,
          });
        }
        return { ...edit, id: cut.cut.id };
      }
      case 'transition': {
        const split = edit.split;
        if (edit.freezeStart || edit.displaySourceStart !== undefined)
          throw Error('invalid-transition');
        if (previous?.kind === 'transition' && previous.split !== split) {
          const left = track().clips.find((c) => !c.cut && c.sourceEnd === previous.split);
          const right = track().clips.find((c) => transitionId(c) === previous.id);
          if (!left || !right || left.rate !== right.rate) throw Error('invalid-transition');
          const start = () =>
            run({ kind: 'trim', trackId, clipId: right.id, edge: 'start', sourceTime: split });
          const end = () =>
            run({ kind: 'trim', trackId, clipId: left.id, edge: 'end', sourceTime: split });
          for (const trim of split < previous.split ? [end, start] : [start, end]) trim();
        } else {
          const clip = visibleClip(track(), split);
          if (clip.sourceStart !== split) {
            const time = sourceToReviewResult(split, spanSegments(clip));
            if (time === null) throw Error('invalid-transition');
            run({ kind: 'split', trackId, clipId: clip.id, time });
          }
        }
        const right = visibleClip(track(), split);
        const left = withoutCut().find(
          (c) => c.sourceEnd === right.sourceStart && endsAt(c, right.start)
        );
        if (!left || clipEnd(left) <= left.start) throw Error('invalid-transition');
        run({
          kind: 'join',
          trackId,
          leftId: left.id,
          rightId: right.id,
          settings: { ...edit.effect, before: split - edit.start, after: edit.end - split },
        });
        return { ...edit, id: transitionId(right) };
      }
    }
  }
  for (const step of steps) if (step.kind === 'replace') remove(step.before);
  const applied = steps.map((step) =>
    step.kind === 'replace'
      ? { ...step, after: step.after ? apply(step.after, step.before) : null }
      : apply(step)
  );
  if (!action || sameReviewValue(next, sequence)) throw Error('no-change');
  const operation: SequenceOperation = {
    id: crypto.randomUUID(),
    at: Date.now(),
    target: 'sequence',
    action,
    change: differenceOfSequence(sequence, next),
  };
  return { sequence: next, operation, steps: applied };
}
