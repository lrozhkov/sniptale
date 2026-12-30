import {
  createReviewTransition,
  parseReviewTransitionSettings,
  reviewTransitionEffect,
  validReviewTransitionSplit,
  sameReviewTransitionPlacement,
} from '../../features/video/review/transition-edit';

import {
  resolveQuickEditEffectiveEdits,
  resolveQuickEditSimpleEditConflict,
  type QuickEditSimpleEditConflict,
} from '../../features/video/review/advanced/effective';
import { reviewEditInsertionRange } from './range-placement';
import { reviewCommandInsertion, type ReviewCommandContext } from './command-context';
import type { ReviewSelectionSeekIntent } from './use-review-selection';
import { useRef, useState } from 'react';
import type {
  ReviewAnchor,
  ReviewTransitionPlacement,
  ReviewEdit,
  ReviewTransitionSettings,
} from '../../features/video/review/types';
import {
  createReviewCut,
  createReviewSpeed,
  placeReviewEditMove,
} from '../../features/video/review/cuts';

type RangeEditKind = 'cut' | 'speed' | 'transition';

/** Maps Simple-mode edit conflict reasons to their localized status message key. */
export function simpleEditConflictMessageKey(conflict: QuickEditSimpleEditConflict) {
  switch (conflict) {
    case 'hidden-freeze':
      return 'gallery.videoReview.simpleConflictHiddenFreeze' as const;
    case 'hidden-cut-transition':
      return 'gallery.videoReview.simpleConflictHiddenCutTransition' as const;
    case 'hidden-advanced-item':
      return 'gallery.videoReview.simpleConflictHiddenAdvancedItem' as const;
  }
}

type Speed = Extract<ReviewEdit, { kind: 'speed' }>;
/** Each completed gesture or property change writes one reversible history operation. */
export function useReviewEdits(props: {
  mode?: 'basic' | 'advanced';
  duration: number;
  selection?: ReviewAnchor;
  boundaries?: readonly number[];
  snapToKeyframes?: boolean;
  edits: readonly ReviewEdit[];
  onInvalid?(): void;
  onConflict?(conflict: QuickEditSimpleEditConflict): void;
  pause(): void;
  seek(value: number): void;
  setSelection(value: ReviewAnchor): void;
  commit(
    before: ReviewEdit | null,
    after: ReviewEdit | null,
    context?: ReviewCommandContext,
    resizeGesture?: true
  ): Promise<boolean>;
  selectedEditId?: string | null;
  selectedObject?: boolean;
  onSelectedEditIdChange?(
    id: string | null,
    context?: ReviewCommandContext,
    intent?: ReviewSelectionSeekIntent
  ): void;
}) {
  const workspaceMode = props.mode ?? 'advanced';
  const effectiveEdits = resolveQuickEditEffectiveEdits(props.edits, workspaceMode);
  const pending = useRef(false);
  const [mode, setMode] = useState<'cut' | 'speed' | null>(null);
  const [localSelectedEditId, setLocalSelectedEditId] = useState<string | null>(null);
  const selectedEditId =
    props.selectedEditId === undefined ? localSelectedEditId : props.selectedEditId;
  const setSelectedEditId = (
    id: string | null,
    context?: ReviewCommandContext,
    intent?: ReviewSelectionSeekIntent
  ) => {
    if (props.selectedEditId === undefined) setLocalSelectedEditId(id);
    if (intent) props.onSelectedEditIdChange?.(id, context, intent);
    else props.onSelectedEditIdChange?.(id, context);
  };
  const [rate, setRate] = useState<Speed['rate']>(2);
  const [audio, setAudio] = useState<Speed['audio']>('speed');
  const selected = effectiveEdits.find((edit) => edit.id === selectedEditId) ?? null;
  const reportConflict = (conflict: QuickEditSimpleEditConflict) => {
    if (props.onConflict) props.onConflict(conflict);
    else props.onInvalid?.();
  };
  const toggle = async (kind: RangeEditKind = 'cut', context?: ReviewCommandContext) => {
    const activeMode = context?.advanced.ui.mode ?? workspaceMode;
    if (kind === 'transition' && activeMode !== 'advanced') return false;
    if (!context) props.pause();
    const insertion = context ? reviewCommandInsertion(context, 'source') : null;
    if (context && !insertion) return false;
    const selection = insertion?.range
      ? { kind: 'range' as const, ...insertion.range }
      : insertion
        ? { kind: 'point' as const, time: insertion.time }
        : props.selection;
    const selectionStart = selection?.kind === 'point' ? selection.time : (selection?.start ?? 0);
    const range = reviewEditInsertionRange(
      kind,
      kind === 'transition' && insertion ? insertion.time : selectionStart,
      insertion?.duration ?? props.duration,
      resolveQuickEditEffectiveEdits(context?.document.edits ?? props.edits, activeMode),
      selection?.kind === 'range' ? selection : null
    );
    if (range) return commitRange(range, null, kind, context);
    props.onInvalid?.();
  };
  const candidate = (
    kind: RangeEditKind,
    selection: ReviewAnchor,
    before: ReviewEdit | null = null,
    context?: ReviewCommandContext,
    placement?: ReviewTransitionPlacement
  ) => {
    const activeMode = context?.advanced.ui.mode ?? workspaceMode;
    if (kind === 'transition' && activeMode !== 'advanced') return null;
    const contextEdits = resolveQuickEditEffectiveEdits(
      context?.document.edits ?? props.edits,
      activeMode
    );
    if (kind === 'transition') {
      const previous = before?.kind === 'transition' ? before : undefined;
      const moved =
        !placement &&
        previous &&
        selection.kind === 'range' &&
        Math.abs(selection.start - previous.start) > 1e-9 &&
        Math.abs(selection.end - previous.end) > 1e-9;
      const offset = moved ? selection.start - previous.start : 0;
      return createReviewTransition({
        id: previous?.id ?? 'pending-edit',
        selection: moved
          ? {
              kind: 'range',
              start: selection.start,
              end: selection.start + (previous.end - previous.start),
            }
          : selection,
        duration: context?.scope.sourceDuration ?? props.duration,
        edits: contextEdits.filter((edit) => edit.id !== before?.id),
        ...(previous ? { split: previous.split + offset, effect: previous.effect } : {}),
        ...(placement ? placement : {}),
      });
    }
    const movedRange =
      before &&
      selection.kind === 'range' &&
      props.snapToKeyframes !== false &&
      Math.abs(selection.end - selection.start - (before.end - before.start)) < 0.000001
        ? placeReviewEditMove({
            current: before,
            requestedStart: selection.start,
            boundaries: props.boundaries ?? [],
            duration: context?.scope.sourceDuration ?? props.duration,
            edits: contextEdits,
          })
        : null;
    const range = {
      id: before?.id ?? 'pending-edit',
      selection: movedRange ? { kind: 'range' as const, ...movedRange } : selection,
      boundaries: props.boundaries ?? [],
      snapToKeyframes: props.snapToKeyframes !== false,
      duration: context?.scope.sourceDuration ?? props.duration,
      edits: contextEdits.filter((edit) => edit.id !== before?.id),
    };
    return kind === 'speed'
      ? createReviewSpeed({
          ...range,
          rate: before?.kind === 'speed' ? before.rate : rate,
          audio: before?.kind === 'speed' ? before.audio : audio,
          ...(before?.kind === 'speed' && before.ramp ? { previous: before } : {}),
        })
      : createReviewCut(range);
  };
  const commitEdit = (
    before: ReviewEdit | null,
    after: ReviewEdit | null,
    context?: ReviewCommandContext,
    resizeGesture?: true
  ) =>
    resizeGesture
      ? props.commit(before, after, context, true)
      : props.commit(before, after, context);
  const commitRange = async (
    selection: ReviewAnchor,
    before: ReviewEdit | null = null,
    requestedKind?: RangeEditKind,
    context?: ReviewCommandContext,
    placement?: ReviewTransitionPlacement,
    onChanged?: () => void,
    resizeGesture?: true
  ) => {
    const activeMode = context?.advanced.ui.mode ?? workspaceMode;
    const rawEdits = context?.document.edits ?? props.edits;
    const rawBefore = before ? (rawEdits.find((edit) => edit.id === before.id) ?? before) : null;
    const kind = rawBefore?.kind ?? requestedKind ?? mode;
    if (!kind || kind === 'freeze' || pending.current) return false;
    if (kind === 'transition' && activeMode !== 'advanced') return false;
    const split = rawBefore?.kind === 'transition' && selection.kind === 'point';
    const planned = split
      ? validReviewTransitionSplit(rawBefore.start, selection.time, rawBefore.end)
        ? { ...rawBefore, split: selection.time }
        : null
      : candidate(kind, selection, rawBefore, context, placement);
    const after = planned && {
      ...planned,
      id: rawBefore?.id ?? crypto.randomUUID(),
      ...(rawBefore?.kind === 'cut' && rawBefore.transition
        ? { transition: rawBefore.transition }
        : {}),
    };
    if (!after) {
      props.onInvalid?.();
      return false;
    }
    const conflict = resolveQuickEditSimpleEditConflict({
      mode: activeMode,
      edits: rawEdits,
      before: rawBefore,
      after,
    });
    if (conflict) {
      reportConflict(conflict);
      return false;
    }
    if (
      rawBefore &&
      after.start === rawBefore.start &&
      after.end === rawBefore.end &&
      (!split || rawBefore.split === selection.time) &&
      (rawBefore.kind !== 'transition' ||
        after.kind !== 'transition' ||
        sameReviewTransitionPlacement(rawBefore, after))
    )
      return true;
    if (!context) props.pause();
    pending.current = true;
    try {
      if (await commitEdit(rawBefore, after, context, resizeGesture)) {
        onChanged?.();
        if (!rawBefore) setMode(null);
        if (!rawBefore) {
          setSelectedEditId(after.id, context, { kind: 'preserve' });
          props.setSelection({ kind: 'point', time: after.start });
        }
        return true;
      }
      return false;
    } finally {
      pending.current = false;
    }
  };

  const changeFreezeDuration = (edit: ReviewEdit, duration: number, resizeGesture?: true) => {
    if (
      workspaceMode !== 'advanced' ||
      edit.kind !== 'freeze' ||
      !Number.isFinite(duration) ||
      duration < 0.04 ||
      duration > 600
    )
      return;
    props.pause();
    return commitEdit(edit, { ...edit, duration }, undefined, resizeGesture);
  };

  const changeCutTransition = async (
    edit: ReviewEdit,
    transition: ReviewTransitionSettings,
    context?: ReviewCommandContext,
    onChanged?: () => void,
    resizeGesture?: true
  ) => {
    const activeMode = context?.advanced.ui.mode ?? workspaceMode;
    if (activeMode !== 'advanced' || pending.current) return false;
    const rawEdits = context?.document.edits ?? props.edits;
    const rawBefore = rawEdits.find((item) => item.id === edit.id) ?? edit;
    if (rawBefore.kind !== 'cut' || !rawBefore.transition) return false;
    const parsed = parseReviewTransitionSettings(transition);
    if (!parsed) {
      props.onInvalid?.();
      return false;
    }
    if (
      Math.abs(rawBefore.transition.before - parsed.before) < 1e-9 &&
      Math.abs(rawBefore.transition.after - parsed.after) < 1e-9 &&
      JSON.stringify(rawBefore.transition) === JSON.stringify(parsed)
    )
      return true;
    if (!context) props.pause();
    pending.current = true;
    try {
      const committed = await commitEdit(
        rawBefore,
        { ...rawBefore, transition: parsed },
        context,
        resizeGesture
      );
      if (committed) onChanged?.();
      return committed;
    } finally {
      pending.current = false;
    }
  };

  return {
    mode,
    cutting: mode !== null,
    rate,
    audio,
    changeRate: setRate,
    changeAudio: setAudio,
    changeSelectedRate: (rate: Speed['rate'], ramp?: Speed['ramp']) => {
      if (selected?.kind !== 'speed') return;
      if (rate === 1) return props.commit(selected, null);
      const after = { ...selected, rate };
      if (ramp) after.ramp = ramp;
      else delete after.ramp;
      return props.commit(selected, after);
    },
    changeSelectedAudio: (value: Speed['audio']) =>
      selected?.kind === 'speed'
        ? props.commit(selected, { ...selected, audio: value })
        : undefined,
    selected,
    moveFreeze: (edit: ReviewEdit, time: number) => {
      if (
        workspaceMode !== 'advanced' ||
        edit.kind !== 'freeze' ||
        !Number.isFinite(time) ||
        time < 0 ||
        time > props.duration ||
        props.edits.some((item) => item.kind === 'cut' && item.start <= time && time < item.end)
      )
        return;
      props.pause();
      if (Math.abs(edit.start - time) < 1e-7) return;
      return props.commit(edit, {
        ...edit,
        start: time,
        end: time,
        requestedStart: time,
        requestedEnd: time,
      });
    },
    changeFreezeDuration,
    changeSelectedFreezeDuration: (duration: number) =>
      selected ? changeFreezeDuration(selected, duration) : undefined,
    changeSelectedFreezeShift: (lane: 'camera' | 'audio', enabled: boolean) => {
      if (workspaceMode !== 'advanced' || selected?.kind !== 'freeze') return;
      const field = lane === 'camera' ? 'shiftCamera' : 'shiftAudio';
      if ((selected[field] !== false) === enabled) return;
      props.pause();
      return props.commit(selected, { ...selected, [field]: enabled });
    },
    changeSelectedTransition: (transition: ReviewTransitionSettings | null) => {
      if (workspaceMode !== 'advanced') return undefined;
      if (selected?.kind === 'transition') {
        if (!transition) return undefined;
        const before = selected.split - selected.start;
        const split =
          Math.abs(transition.before - before) < 1e-9
            ? selected.split
            : selected.start + transition.before;
        if (!validReviewTransitionSplit(selected.start, split, selected.end)) return undefined;
        props.pause();
        return props.commit(selected, {
          ...selected,
          split,
          effect: reviewTransitionEffect(transition),
        });
      }
      if (selected?.kind !== 'cut') return undefined;
      props.pause();
      const cut = { ...selected };
      delete cut.transition;
      return props.commit(selected, transition ? { ...cut, transition } : cut);
    },
    changeCutTransition,
    commitRange,
    apply: (kind: RangeEditKind, selection: ReviewAnchor) => commitRange(selection, null, kind),
    canApply: (kind: RangeEditKind, selection: ReviewAnchor) => !!candidate(kind, selection),
    setCutting: (value: boolean) => {
      setMode(value ? 'cut' : null);
    },
    select: (
      edit: ReviewEdit,
      context?: ReviewCommandContext,
      intent?: ReviewSelectionSeekIntent
    ) => {
      if (workspaceMode !== 'advanced' && (edit.kind === 'freeze' || edit.kind === 'transition'))
        return;
      if (!context) props.pause();
      setSelectedEditId(edit.id, context, intent);
      props.setSelection(
        edit.kind === 'freeze'
          ? { kind: 'point', time: edit.start }
          : { kind: 'range', start: edit.start, end: edit.end }
      );
    },
    toggle,
    remove: () => {
      if (!selected) return;
      const rawSelected = props.edits.find((edit) => edit.id === selected.id) ?? selected;
      const conflict = resolveQuickEditSimpleEditConflict({
        mode: workspaceMode,
        edits: props.edits,
        before: rawSelected,
        after: null,
      });
      if (conflict) {
        reportConflict(conflict);
        return Promise.resolve(false);
      }
      return props.commit(rawSelected, null);
    },
  };
}

/** Commits one edit range; export phases and unfinished comments block the write. */
export async function commitReviewEdit(args: {
  session: {
    commit(operation: {
      id: string;
      at: number;
      target: 'edit';
      before: ReviewEdit | null;
      after: ReviewEdit | null;
    }): Promise<unknown>;
  };
  run(action: () => Promise<unknown>): Promise<unknown>;
  busy: boolean;
  exporterPhase: string;
  canStart(): boolean;
  before: ReviewEdit | null;
  after: ReviewEdit | null;
}): Promise<boolean> {
  if (args.busy || args.exporterPhase !== 'idle' || !args.canStart()) return false;
  let committed = false;
  await args.run(async () => {
    await args.session.commit({
      id: crypto.randomUUID(),
      at: Date.now(),
      target: 'edit',
      before: args.before,
      after: args.after,
    });
    committed = true;
  });
  return committed;
}
