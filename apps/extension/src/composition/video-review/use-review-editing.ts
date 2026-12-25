import { quickEditFocusConflicts } from '../../features/video/review/advanced/focus-layout';
import { videoItemOwner } from '../../features/video/review/montage/links';
import { createReviewFreeze } from '../../features/video/review/editing-commands';
import { readReviewFreezeFrame } from '../../workflows/video-review/freeze-frame';
import { useEffect, useRef, useState } from 'react';
import type { ReviewEdit, ReviewTransitionSettings } from '../../features/video/review/types';
import { commitReviewEdit, useReviewEdits } from './use-edits';
import { useReviewZoomEditor } from './zoom-editor';
import {
  resolveQuickEditEffectiveEdits,
  resolveQuickEditSimpleEditConflict,
} from '../../features/video/review/advanced/effective';
import { buildReviewTimeMap, createReviewDisplayMap } from '../../features/video/review/timeline';
import { reviewCommandSourceTime, type ReviewCommandContext } from './command-context';
import { useSequenceEditing } from './use-sequence-editing';

import type { ReviewEditingInput } from './review-editing-input';
export type { ReviewEditingInput } from './review-editing-input';

type Zoom = ReviewEditingInput['zoom'];

function videoFocus(args: ReviewEditingInput) {
  const { sequence, sequenceSelection } = args;
  const track = sequenceSelection?.trackId ?? sequence?.tracks[0]?.id;
  function localZoom(zoom: Zoom): Zoom {
    if (!sequence || sequence.tracks.length < 2) return zoom;
    const regions = zoom.regions.filter(
      (item) =>
        (args.advancedState.pendingFocusOwners?.get(item.id) ??
          videoItemOwner(sequence, 'focus', item.id)) === track
    );
    return regions.length === zoom.regions.length ? zoom : { ...zoom, regions };
  }
  function setZoom(update: (zoom: Zoom) => Zoom) {
    args.advancedState.setZoom((all) => {
      const current = localZoom(all);
      const next = update(current);
      if (current === all) return next;
      if (current === next) return all;
      const own = new Set(current.regions);
      const other = all.regions.filter((item) => !own.has(item));
      if (other.length + next.regions.length > 512) return all;
      const changed = next.regions.map((item) => {
        // The serialized zoom list predates video tracks. The renderer resolves
        // overlap policy after partitioning by video, just as it does for copies.
        if (own.has(item) || !quickEditFocusConflicts(other, item)) return item;
        return { ...item, overlapPolicy: 'suppress' as const };
      });
      const replacements = new Map(changed.map((region) => [region.id, region]));
      const regions = all.regions.flatMap((region) => {
        if (!own.has(region)) return [region];
        const replacement = replacements.get(region.id);
        replacements.delete(region.id);
        return replacement ? [replacement] : [];
      });
      regions.push(...replacements.values());
      return { ...next, regions };
    });
  }
  return { localZoom, setZoom };
}

/** Owns edit and zoom tool selection while persistence remains in their domain hooks. */
export function useReviewEditingTools(args: ReviewEditingInput) {
  const mode = args.advancedState.advanced.ui.mode;
  const effectiveEdits = resolveQuickEditEffectiveEdits(args.edits, mode);
  const { localZoom, setZoom } = videoFocus(args);
  const zoom = useReviewZoomEditor({
    commands: args.commands,
    setZoom,
    localZoom,
    readZoom: () => localZoom(args.advancedState.readCurrentContent().zoom),
    isTrackLocked: (track) => Boolean(args.advancedState.readCurrent().ui.lockedTracks?.[track]),
    canStart: args.canStart,
    seekResult: args.seekResult,
    zoom: localZoom(args.zoom),
    timelineDuration: args.timelineDuration,
    timeMap: buildReviewTimeMap(args.sourceDuration, effectiveEdits),
    timingDisplay: () => createReviewDisplayMap(args.sourceDuration, effectiveEdits),
    selection: args.activeSelection.kind === 'zoom' ? args.activeSelection.id : null,
    onSelectionChange: (id, context, intent) =>
      args.setActiveSelection(id ? { kind: 'zoom', id } : { kind: 'none' }, context, intent),
    selectedKeyId:
      args.activeSelection.kind === 'zoom' ? (args.activeSelection.keyId ?? null) : null,
    onSelectKey: (id, keyId, context, intent) =>
      args.setActiveSelection({ kind: 'zoom', id, ...(keyId ? { keyId } : {}) }, context, intent),
    linkSelection: args.activeSelection.kind === 'zoom-link' ? args.activeSelection.id : null,
    onLinkSelectionChange: (id, intent) =>
      args.setActiveSelection(id ? { kind: 'zoom-link', id } : { kind: 'none' }, undefined, intent),
  });
  const request = useRef<AbortController | null>(null);
  const [freezing, setFreezing] = useState(false);
  const latest = useRef(args);
  latest.current = args;
  useEffect(
    () => () => {
      request.current?.abort();
    },
    [args.file]
  );
  const cuts = useReviewEdits({
    mode,
    duration: args.sourceDuration,
    selection: args.timelineSelection,
    snapToKeyframes: mode !== 'advanced',
    ...(args.exporter.index ? { boundaries: args.exporter.index.boundaries } : {}),
    edits: args.edits,
    pause: args.pause,
    onInvalid: args.onInvalid,
    ...(args.onConflict ? { onConflict: args.onConflict } : {}),
    seek: args.seek,
    setSelection: args.setTimelineSelection,
    selectedEditId: args.activeSelection.kind === 'edit' ? args.activeSelection.id : null,
    selectedObject: args.activeSelection.kind !== 'none',
    onSelectedEditIdChange: (id, context, intent) =>
      args.setActiveSelection(id ? { kind: 'edit', id } : { kind: 'none' }, context, intent),
    commit: (before, after, context, resizeGesture) => {
      const deferBusy =
        (before?.kind === 'transition' &&
          after?.kind === 'transition' &&
          before.split !== after.split) ||
        (before?.kind === 'cut' &&
          after?.kind === 'cut' &&
          before.start === after.start &&
          before.end === after.end &&
          before.transition !== after.transition);
      const runOptions =
        deferBusy || resizeGesture
          ? {
              ...(deferBusy ? { deferBusy: true as const } : {}),
              ...(resizeGesture ? { resizeGesture: true as const } : {}),
            }
          : undefined;
      return commitReviewEdit({
        session: args.session,
        run: (action) =>
          args.run(async () => {
            await (args.advancedState.drainLocal
              ? args.advancedState.drainLocal()
              : args.advancedState.flush());
            if (context && !args.commands.isCurrent(context, 'temporal')) return;
            const current = args.session.getSnapshot();
            const conflict = resolveQuickEditSimpleEditConflict({
              mode: args.advancedState.readCurrent().ui.mode,
              edits: current.document.edits,
              before,
              after,
              document: current.document,
              source: current.snapshot.workspace.source,
            });
            if (conflict) {
              args.onConflict?.(conflict);
              return;
            }
            return action();
          }, runOptions),
        busy: args.busy,
        exporterPhase: args.exporter.phase,
        canStart: args.canStart,
        before,
        after,
      });
    },
  });
  const sequence = useSequenceEditing(args, cuts.rate, cuts.audio);
  const activate = <T>(
    action: (context: ReviewCommandContext) => Promise<T>,
    supplied?: ReviewCommandContext
  ) => {
    if (supplied)
      return args.commands.isCurrent(supplied, 'source')
        ? action(supplied)
        : Promise.resolve(undefined);
    const context = args.commands.capture();
    if (!context) return Promise.resolve(undefined);
    let pending: Promise<T> | undefined;
    args.commands.admit(context, () => {
      pending = action(context);
    });
    return pending ?? Promise.resolve(undefined);
  };
  const performFreeze = async (context: ReviewCommandContext) => {
    if (context.advanced.ui.mode !== 'advanced' || request.current || args.busy || !args.canStart())
      return;
    const sourceTime = reviewCommandSourceTime(context);
    if (sourceTime === null) return;
    if (
      context.document.edits.some(
        (edit) => edit.kind === 'cut' && edit.start <= sourceTime && sourceTime < edit.end
      )
    ) {
      args.onInvalid();
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setFreezing(true);
    try {
      await (args.advancedState.drainLocal
        ? args.advancedState.drainLocal()
        : args.advancedState.flush());
      controller.signal.throwIfAborted();
      if (!args.commands.isCurrent(context, 'temporal')) return;
      const frame = await readReviewFreezeFrame(
        args.file,
        sourceTime,
        context.scope.sourceDuration,
        controller.signal
      );
      controller.signal.throwIfAborted();
      if (
        latest.current.file !== args.file ||
        latest.current.session !== args.session ||
        !args.commands.isCurrent(context, 'temporal')
      )
        return;
      const after = createReviewFreeze(sourceTime, 2, frame);
      const committed = await commitReviewEdit({
        session: args.session,
        run: (action) =>
          args.run(async () => {
            if (args.commands.isCurrent(context, 'temporal')) return action();
          }),
        busy: latest.current.busy,
        exporterPhase: latest.current.exporter.phase,
        canStart: latest.current.canStart,
        before: null,
        after,
      });
      if (committed) {
        cuts.select(after, context, { kind: 'preserve' });
      }
    } catch {
      if (!controller.signal.aborted) args.onInvalid();
    } finally {
      if (request.current === controller) request.current = null;
      setFreezing(false);
    }
  };
  return {
    zoom,
    cuts: {
      ...cuts,
      sequence,
      canApply: sequence ? sequence.canApply : cuts.canApply,
      apply: sequence ? sequence.apply : cuts.apply,
      toggle: (kind: Parameters<typeof cuts.toggle>[0] = 'cut', context?: ReviewCommandContext) =>
        sequence
          ? sequence.toggle(kind, context)
          : activate((captured) => cuts.toggle(kind, captured), context),
      commitRange: (...values: Parameters<typeof cuts.commitRange>) =>
        sequence
          ? sequence.apply(values[2] ?? cuts.mode, values[0], values[3])
          : activate(
              (captured) =>
                cuts.commitRange(
                  values[0],
                  values[1],
                  values[2],
                  captured,
                  values[4],
                  values[5],
                  values[6]
                ),
              values[3]
            ).then((result) => result ?? false),
      changeCutTransition: (
        edit: ReviewEdit,
        transition: ReviewTransitionSettings,
        context?: ReviewCommandContext,
        onChanged?: () => void,
        resizeGesture?: true
      ) =>
        activate(
          (captured) =>
            cuts.changeCutTransition(edit, transition, captured, onChanged, resizeGesture),
          context
        ).then((result) => result ?? false),
      addFreeze: () =>
        sequence
          ? sequence.addFreeze().then(() => undefined)
          : latest.current.advancedState.advanced.ui.mode !== 'advanced' ||
              request.current ||
              args.busy ||
              !args.canStart()
            ? Promise.resolve(undefined)
            : activate(performFreeze),
      freezing: sequence?.pending ?? freezing,
    },
  };
}
