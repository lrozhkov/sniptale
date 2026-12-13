import { getComposedEventTargetElement } from '@sniptale/ui/dom-events';
import { usePlaybackSpaceShortcut } from '../../../../composition/library-preview/shortcuts';
import { useEffect } from 'react';
import type { MutableRefObject } from 'react';
import { isEditableTarget } from '../../app-model/utils';
import { selectedSplitTarget, VideoEditorSelectionKind } from '../../../contracts/selection';
import { applyPlaybackSelectionNudge, resolvePlaybackSelectionNudge } from './nudge';
import type { PlaybackHandlers, PlaybackLatestState } from '../../../interaction/playback/types';

const KEYDOWN_LISTENER_OPTIONS = { capture: true };
const handledKeyDownEvents = new WeakSet<KeyboardEvent>();

function handleSelectionDelete(
  latestState: PlaybackLatestState,
  handlersRef: MutableRefObject<PlaybackHandlers>
): void {
  switch (latestState.selection.kind) {
    case VideoEditorSelectionKind.SOURCE_VOICEOVER:
      handlersRef.current.deleteSourceVoiceover(latestState.selection.documentId);
      return;
    case VideoEditorSelectionKind.MOTION_CONNECTION:
      handlersRef.current.updateMotionRegion(latestState.selection.motionRegionId, {
        incomingConnection: null,
      });
      return;
    case VideoEditorSelectionKind.COMMENT:
      if (latestState.project)
        handlersRef.current.editCommentDocument(
          latestState.project,
          latestState.selection.documentId,
          { kind: 'remove-note', id: latestState.selection.commentId }
        );
      return;
    case VideoEditorSelectionKind.HISTORY_SPAN:
    case VideoEditorSelectionKind.HISTORY_LANE:
    case VideoEditorSelectionKind.MOTION_LANE:
    case VideoEditorSelectionKind.SCENE:
    case VideoEditorSelectionKind.TRACK:
    case VideoEditorSelectionKind.TRANSITION_JUNCTION:
      return;
    case VideoEditorSelectionKind.CLIP_GROUP:
      handlersRef.current.deleteClip(latestState.selection.clipIds);
      return;
    case VideoEditorSelectionKind.CLIP:
      if (latestState.selectedClipId) {
        handlersRef.current.deleteClip(latestState.selectedClipId);
      }
      return;
    case VideoEditorSelectionKind.ACTION_OCCURRENCE:
      if (latestState.selectedActionOccurrence)
        handlersRef.current.updateActionEventDetails(latestState.selectedActionOccurrence.eventId, {
          clipId: latestState.selectedActionOccurrence.clipId,
          presentation: {
            ...latestState.selectedActionOccurrence.event.presentation,
            enabled: false,
          },
        });
      return;
    case VideoEditorSelectionKind.CURSOR_SEGMENT:
      handlersRef.current.deleteCursorSample(latestState.selection.sampleId);
      return;
    case VideoEditorSelectionKind.EFFECT_INSTANCE:
      handlersRef.current.deleteEffectInstance(latestState.selection.effectInstanceId);
      return;
    case VideoEditorSelectionKind.OBJECT_TRACK:
      handlersRef.current.deleteObjectTrack(latestState.selection.objectTrackId);
      return;
    case VideoEditorSelectionKind.MOTION_REGION:
      handlersRef.current.deleteMotionRegion(latestState.selection.motionRegionId);
      return;
  }
}

function handlePlaybackShortcutKeyDown(
  event: KeyboardEvent,
  latestStateRef: MutableRefObject<PlaybackLatestState>,
  handlersRef: MutableRefObject<PlaybackHandlers>,
  seekTo: (time: number) => void,
  stepByFrames: (frameDelta: number) => void,
  togglePlayback: () => void
): void {
  const latestState = latestStateRef.current;
  const target = getComposedEventTargetElement(event);
  const edgeKey = event.code === 'PageUp' || event.code === 'PageDown';
  const playhead = target?.closest('[data-ui="video-editor.timeline.playhead-handle"]');
  if (
    !latestState.project ||
    isEditableTarget(target) ||
    target?.closest('[role="menu"]') ||
    (isControlNavigation(event) && !(edgeKey && playhead))
  ) {
    return;
  }

  if (edgeKey && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
    const { project, currentTime } = latestState;
    const forward = event.code === 'PageDown';
    let destination = forward ? project.duration : 0;
    for (const clip of project.clips) {
      if (
        clip.duration <= 0 ||
        (clip.type === 'EFFECT' && clip.sourceRange?.dormant) ||
        (clip.type === 'TEXT' && clip.title?.dormant)
      )
        continue;
      for (const edge of [clip.startTime, clip.startTime + clip.duration]) {
        const epsilon = 16 * Number.EPSILON * Math.max(1, currentTime, edge);
        if (
          forward
            ? edge > currentTime + epsilon && edge < destination
            : edge < currentTime - epsilon && edge > destination
        )
          destination = edge;
      }
    }
    event.preventDefault();
    seekTo(destination);
    return;
  }

  if (event.code === 'Escape' && latestState.placementMode !== null) {
    event.preventDefault();
    handlersRef.current.clearPlacementMode();
    return;
  }

  if (handlePlaybackToggleShortcut(event, togglePlayback)) {
    return;
  }

  if (handlePlaybackBoundaryShortcut(event, latestState.project.duration, seekTo)) {
    return;
  }

  if (handlePlaybackFrameStepShortcut(event, stepByFrames)) {
    return;
  }

  if (latestState.projectHistoryTransactionActive) {
    return;
  }

  if (handleSelectedClipShortcut(event, latestState, handlersRef)) {
    return;
  }

  if (handlePlaybackNudgeShortcut(event, latestState, handlersRef)) {
    return;
  }

  if (event.code !== 'Delete' && event.code !== 'Backspace') {
    return;
  }

  if (getComposedEventTargetElement(event)?.closest('input[type="range"], [role="slider"]')) {
    return;
  }
  event.preventDefault();
  handleSelectionDelete(latestState, handlersRef);
}

function isControlNavigation(event: KeyboardEvent): boolean {
  const navigationKey =
    event.code.startsWith('Arrow') || ['Home', 'End', 'PageUp', 'PageDown'].includes(event.code);
  if (!navigationKey || !(event.target instanceof Element)) return false;
  return (
    event.target.closest(
      [
        'input',
        'select',
        'nav button',
        'button[aria-haspopup]',
        '[role="option"]',
        '[role="listbox"]',
        '[role="checkbox"]',
        '[role="switch"]',
        '[role="radio"]',
        '[role="tab"]',
        '[role="menuitem"]',
        '[role="separator"]',
        '[role="slider"]',
        '[data-video-editor-local-navigation="true"]',
      ].join(',')
    ) !== null
  );
}

function handleSelectedClipShortcut(
  event: KeyboardEvent,
  latestState: PlaybackLatestState,
  handlersRef: MutableRefObject<PlaybackHandlers>
): boolean {
  if (event.code === 'KeyS' && !event.altKey && !event.ctrlKey && !event.metaKey) {
    const target = event.shiftKey
      ? { kind: 'all' as const }
      : selectedSplitTarget(latestState.selection, latestState.selectedClipId);
    if (!target) return false;
    event.preventDefault();
    handlersRef.current.splitClipAt(target, latestState.currentTime);
    return true;
  }
  if (latestState.selection.kind === VideoEditorSelectionKind.SOURCE_VOICEOVER) {
    if (
      event.code === 'KeyD' &&
      event.ctrlKey !== event.metaKey &&
      !event.altKey &&
      !event.shiftKey
    ) {
      event.preventDefault();
      handlersRef.current.duplicateSourceVoiceover(latestState.selection.documentId);
      return true;
    }
    return false;
  }
  if (!latestState.selectedClipId) return false;

  if (
    event.code === 'KeyD' &&
    event.ctrlKey !== event.metaKey &&
    !event.altKey &&
    !event.shiftKey
  ) {
    event.preventDefault();
    handlersRef.current.duplicateClip(latestState.selectedClipId);
    return true;
  }

  return false;
}

function handlePlaybackFrameStepShortcut(
  event: KeyboardEvent,
  stepByFrames: (frameDelta: number) => void
): boolean {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
  const timelineArrow =
    (event.code === 'ArrowLeft' || event.code === 'ArrowRight') &&
    event.target instanceof Element &&
    event.target.closest('[data-ui="video-editor.timeline.canvas-scroll"]') !== null;
  if (event.code !== 'Comma' && event.code !== 'Period' && !timelineArrow) return false;
  event.preventDefault();
  stepByFrames(event.code === 'Comma' || event.code === 'ArrowLeft' ? -1 : 1);
  return true;
}

function handlePlaybackBoundaryShortcut(
  event: KeyboardEvent,
  projectDuration: number,
  seekTo: (time: number) => void
): boolean {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
    return false;
  }

  if (event.code !== 'Home' && event.code !== 'End') {
    return false;
  }

  event.preventDefault();
  seekTo(event.code === 'Home' ? 0 : projectDuration);
  return true;
}

function handlePlaybackToggleShortcut(event: KeyboardEvent, togglePlayback: () => void): boolean {
  if (
    event.code === 'KeyK' &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey
  ) {
    event.preventDefault();
    togglePlayback();
    return true;
  }

  return false;
}

function handlePlaybackNudgeShortcut(
  event: KeyboardEvent,
  latestState: PlaybackLatestState,
  handlersRef: MutableRefObject<PlaybackHandlers>
): boolean {
  if (
    event.target instanceof Element &&
    event.target.closest('[role="slider"]') !== null &&
    event.code.startsWith('Arrow')
  ) {
    return false;
  }
  const nudge = resolvePlaybackSelectionNudge(event.code, event.shiftKey, {
    altKey: event.altKey,
    ctrlKey: event.ctrlKey,
    metaKey: event.metaKey,
  });
  if (nudge) {
    if (applyPlaybackSelectionNudge(latestState, handlersRef.current, nudge)) {
      event.preventDefault();
    }
    return true;
  }

  return false;
}

export function usePlaybackShortcuts(
  latestStateRef: MutableRefObject<PlaybackLatestState>,
  handlersRef: MutableRefObject<PlaybackHandlers>,
  seekTo: (time: number) => void,
  stepByFrames: (frameDelta: number) => void,
  togglePlayback: () => void,
  enabled = true
) {
  usePlaybackSpaceShortcut(() => {
    if (latestStateRef.current.project) togglePlayback();
  }, enabled);
  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (handledKeyDownEvents.has(event)) {
        return;
      }

      handledKeyDownEvents.add(event);
      handlePlaybackShortcutKeyDown(
        event,
        latestStateRef,
        handlersRef,
        seekTo,
        stepByFrames,
        togglePlayback
      );
    };

    window.addEventListener('keydown', handleKeyDown, KEYDOWN_LISTENER_OPTIONS);
    document.addEventListener('keydown', handleKeyDown, KEYDOWN_LISTENER_OPTIONS);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, KEYDOWN_LISTENER_OPTIONS);
      document.removeEventListener('keydown', handleKeyDown, KEYDOWN_LISTENER_OPTIONS);
    };
  }, [enabled, handlersRef, latestStateRef, seekTo, stepByFrames, togglePlayback]);
}
