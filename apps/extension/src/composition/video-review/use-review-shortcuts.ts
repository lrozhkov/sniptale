import type { ReviewSequenceExecution } from '../../workflows/video-review/sequence-frames';
import { useFrameStep, useReviewFrameNavigation } from './use-frame-step';
import type { ReviewBeforeAction } from './note-transitions';
import { useEffect, useRef } from 'react';
import type { ReviewAnchor, ReviewAnnotation } from '../../features/video/review/types';
import { reviewCommandSourceTime, type ReviewCommandPort } from './command-context';

import {
  clipboardActions,
  hasOpenReviewDrawer,
  isReviewActionButtonEnabled,
  isReviewDeleteShortcut,
  reviewDocumentCommand,
  reviewKeyboardTarget,
  reviewOwnsKeys,
  reviewOwnsNavigation,
  reviewOwnsPlaybackKeys,
  reviewSelectionActionButton,
  reviewTimelineShortcutTarget,
  reviewTrackToolButtons,
  reviewTrackToolDigit,
} from './keyboard-context';

function handleBoundaryShortcut(
  event: KeyboardEvent,
  navigation: { start: number; end: number },
  seek: (value: number, snap?: boolean) => void
): boolean {
  const home = event.code === 'Home' || event.key === 'Home';
  const end = event.code === 'End' || event.key === 'End';
  if (!home && !end) return false;
  if (event.shiftKey || (event.target instanceof HTMLElement && reviewOwnsNavigation(event.target)))
    return false;
  event.preventDefault();
  seek(home ? navigation.start : navigation.end, false);
  return true;
}

export const markerWrites = new WeakMap<ReviewCommandPort, () => Promise<boolean> | undefined>();

export const taskExits = new WeakMap<
  ReviewCommandPort,
  (publish: () => Promise<boolean>) => Promise<boolean>
>();
export const taskKeys = new WeakMap<ReviewCommandPort, (anchor: ReviewAnchor) => void>();
export const structureKeys = new WeakMap<
  ReviewCommandPort,
  (event: KeyboardEvent, target: HTMLElement) => void
>();
function useReviewKeys({
  commands,
  structureBlocked,
  step,
  seek,
  play,
  cancelDrawing,
  navigation,
  undo,
  redo,
  save,
  remove,
  add,
  tool,
  trackTool,
  sequenceSelected,
  selectionCommand,
}: {
  commands: ReviewCommandPort;
  structureBlocked: boolean;
  step(event: KeyboardEvent): void;
  navigation: { start: number; end: number };
  seek(value: number, snap?: boolean): void;
  play(): void;
  cancelDrawing(): void;
  undo(): void;
  redo(): void;
  save(): void;
  remove(): void;
  add(): void;
  tool(key: 'c' | 'v'): void;
  trackTool(target: HTMLElement, digit: number, repeat: boolean): boolean;
  sequenceSelected: boolean;
  selectionCommand(
    target: HTMLElement,
    slot: 'duplicate' | 'interval' | 'delete',
    repeat: boolean
  ): boolean;
}) {
  const playbackSpace = useRef(false);
  useEffect(() => {
    // Capture before focused buttons/selects consume Space or schedule their native click.
    const onPlaybackKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space' && event.key !== ' ') return;
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      )
        return;
      const target = reviewKeyboardTarget(event);
      if (
        !target ||
        target.closest('.structure-panel,.story-popover,.story-rail,.story-board') ||
        reviewOwnsPlaybackKeys(target)
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      playbackSpace.current = true;
      if (!event.repeat) play();
    };
    const onPlaybackKeyUp = (event: KeyboardEvent) => {
      if (!playbackSpace.current || (event.code !== 'Space' && event.key !== ' ')) return;
      playbackSpace.current = false;
      event.preventDefault();
      event.stopPropagation();
    };
    const clearPlaybackKey = () => {
      playbackSpace.current = false;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.key === 'Process') return;
      const command = reviewDocumentCommand(event);
      const key = event.code.startsWith('Key')
        ? event.code.slice(3).toLowerCase()
        : event.key.toLowerCase();
      const structure = structureKeys.get(commands);
      const noteKey =
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        (key === 'm' || (!!structure && key === 'n' && !event.shiftKey));
      const clipboardKey =
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        (key === 'c' || key === 'v');
      const target = reviewKeyboardTarget(event, !!command || noteKey || clipboardKey);
      if (!target) return;
      if (
        noteKey &&
        (target.closest('select,[role="combobox"]') ||
          hasOpenReviewDrawer(target.closest('[data-ui="gallery.videoReview.dialog"]')))
      )
        return;
      if (reviewOwnsKeys(target, !!command || noteKey)) return;
      if (command) {
        event.preventDefault();
        if (!event.repeat) ({ save, undo, redo })[command]();
        return;
      }
      const primaryModifier =
        !event.altKey && !(event.ctrlKey && event.metaKey) && (event.ctrlKey || event.metaKey);
      if (
        structure &&
        !event.ctrlKey &&
        !event.metaKey &&
        ((!event.altKey && key === 'm') ||
          (event.altKey && ['ArrowLeft', 'ArrowRight'].includes(event.key)) ||
          (isReviewDeleteShortcut(event) && !!target.closest('[data-structure-marker]')))
      ) {
        event.preventDefault();
        if (!structureBlocked && !event.repeat) structure(event, target);
        return;
      }
      if (
        isReviewDeleteShortcut(event) &&
        target.closest('.story-rail,.story-board,.structure-panel,.story-popover')
      ) {
        event.preventDefault();
        return;
      }
      if (event.key === 'Escape' && !event.altKey && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        if (!event.repeat) cancelDrawing();
        return;
      }
      if (primaryModifier && clipboardKey) {
        if (
          structureBlocked ||
          target.ownerDocument.getSelection()?.toString() ||
          hasOpenReviewDrawer(target.closest('[data-ui="gallery.videoReview.dialog"]'))
        )
          return;
        const actions = clipboardActions.get(commands);
        if (!actions || !(key === 'c' ? actions.canCopy : actions.canPaste)) return;
        event.preventDefault();
        if (!event.repeat) {
          if (key === 'c') actions.copy();
          else actions.paste();
        }
        return;
      }
      if (primaryModifier && !event.shiftKey && (key === 'd' || key === 'i')) {
        if (selectionCommand(target, key === 'd' ? 'duplicate' : 'interval', event.repeat))
          event.preventDefault();
        return;
      }
      if (isReviewDeleteShortcut(event)) {
        if (event.ctrlKey || event.metaKey || sequenceSelected) {
          if (selectionCommand(target, 'delete', event.repeat)) event.preventDefault();
          return;
        }
        event.preventDefault();
        if (!event.repeat) remove();
        return;
      }
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const digit = reviewTrackToolDigit(event);
      if (digit !== null) {
        if (trackTool(target, digit, event.repeat)) event.preventDefault();
        return;
      }
      if (handleBoundaryShortcut(event, navigation, seek)) return;
      if (!event.shiftKey && key === (structure ? 'n' : 'm')) {
        event.preventDefault();
        if (!event.repeat) add();
        return;
      }
      if (!event.shiftKey && (key === 'c' || key === 'v')) {
        event.preventDefault();
        if (!event.repeat) tool(key === 'c' ? 'c' : 'v');
        return;
      }
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        if (reviewOwnsNavigation(target)) return;
        event.preventDefault();
        step(event);
      }
    };
    window.addEventListener('keydown', onPlaybackKeyDown, true);
    window.addEventListener('keyup', onPlaybackKeyUp, true);
    window.addEventListener('blur', clearPlaybackKey);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onPlaybackKeyDown, true);
      window.removeEventListener('keyup', onPlaybackKeyUp, true);
      window.removeEventListener('blur', clearPlaybackKey);
      window.removeEventListener('keydown', onKeyDown);
    };
  });
}

/** Gates every shortcut behind comment editing, pending key draft, and exporter phases. */
export function useReviewEditorShortcuts(args: {
  commands: ReviewCommandPort;
  seekResult?: ((value: number) => void) | undefined;
  execution?: ReviewSequenceExecution | undefined;
  frameRate?: number | undefined;
  unavailable?: (() => void) | undefined;
  time: number;
  navigation: { start: number; end: number };
  seek(value: number, snap?: boolean): void;
  play(): void;
  composerAnnotation: ReviewAnnotation | null;
  sequenceSelected?: boolean;
  pendingKeyPress?: boolean | undefined;
  beforeAction?: ReviewBeforeAction | undefined;
  busy: boolean;
  exporterPhase: 'idle' | 'exporting' | 'publishing';
  exporterAvailable: boolean;
  boundaries: readonly number[] | undefined;
  run(action: () => Promise<unknown>): Promise<unknown>;
  undo(): Promise<unknown>;
  redo(): Promise<unknown>;
  save?(): void;
  cancelDrawing(): void;
  pointTool(): void;
  remove(): void;
  addComment(open?: (anchor: ReviewAnchor) => void): void;
  toggleCut(): void;
}) {
  const editingBlocked = !!args.composerAnnotation;
  const exportBlocked = args.exporterPhase !== 'idle';
  const pendingDraftBlocked = !!args.pendingKeyPress;
  const admit = args.beforeAction ?? ((action: () => void) => action());
  const fps = args.frameRate || 30;
  const blocked = args.busy || exportBlocked || !!args.boundaries;
  const navigate = useReviewFrameNavigation(
    args.commands,
    args.execution,
    blocked,
    fps,
    args.unavailable
  );
  const move = (direction: -1 | 1, seconds: number, repeatDelta?: number) => {
    if (args.busy || exportBlocked) return;
    const context = args.commands.capture();
    if (!context) return;
    args.commands.admit(context, (accepted) => {
      if (repeatDelta !== undefined && args.seekResult && accepted.position.resultTime !== null) {
        navigate(accepted, direction, args.seekResult, repeatDelta);
        return;
      }
      const time = reviewCommandSourceTime(accepted);
      if (time === null) return;
      if (args.boundaries) {
        const next =
          direction > 0
            ? args.boundaries.find((value) => value > time)
            : [...args.boundaries].reverse().find((value) => value < time);
        args.seek(next ?? time);
      } else {
        args.seek(time + direction * seconds, false);
      }
    });
  };
  const start = useFrameStep(
    (direction, elapsed, delta) => move(direction, delta, elapsed > delta ? delta : 0),
    blocked,
    fps
  );
  const step = (event: Pick<KeyboardEvent, 'key' | 'repeat' | 'shiftKey'>) => {
    if (event.shiftKey || args.boundaries) move(event.key === 'ArrowLeft' ? -1 : 1, 1);
    else start(event);
  };
  useReviewKeys({
    commands: args.commands,
    structureBlocked: editingBlocked || pendingDraftBlocked || args.busy || exportBlocked,
    sequenceSelected: !!args.sequenceSelected,
    step,
    navigation: args.navigation,
    seek: (...values) => {
      if (!args.busy && !exportBlocked) admit(() => args.seek(...values));
    },
    play: () => {
      if (!args.busy && !exportBlocked) admit(args.play);
    },
    cancelDrawing: args.cancelDrawing,
    save: () => {
      if (!args.busy && !exportBlocked && !pendingDraftBlocked) args.save?.();
    },
    undo: () => {
      if (!editingBlocked && !args.busy && !exportBlocked) void args.run(args.undo);
    },
    redo: () => {
      if (!editingBlocked && !args.busy && !exportBlocked) void args.run(args.redo);
    },
    remove: () => {
      if (!editingBlocked && !args.busy && !exportBlocked) admit(args.remove);
    },
    add: () => {
      if (editingBlocked || args.busy || exportBlocked || pendingDraftBlocked) return;
      const open = taskKeys.get(args.commands);
      if (open) args.addComment(open);
      else args.addComment();
    },
    tool: (key) => {
      if (!editingBlocked && !args.busy && !exportBlocked) {
        if (key === 'v') admit(args.pointTool);
        else if (args.exporterAvailable) args.toggleCut();
      }
    },
    trackTool: (target, digit, repeat) => {
      if (repeat || editingBlocked || args.busy || exportBlocked || pendingDraftBlocked)
        return false;
      const timeline = reviewTimelineShortcutTarget(target);
      if (!timeline) return false;
      const editor = target.closest('[data-ui="gallery.videoReview.dialog"]');
      if (hasOpenReviewDrawer(editor)) return false;
      const button = reviewTrackToolButtons(timeline)[digit - 1] ?? null;
      if (!isReviewActionButtonEnabled(button)) return false;
      button.click();
      return true;
    },
    selectionCommand: (target, slot, repeat) => {
      if (editingBlocked || args.busy || exportBlocked || pendingDraftBlocked) return false;
      const editor = target.closest('[data-ui="gallery.videoReview.dialog"]');
      if (!editor || hasOpenReviewDrawer(editor)) return false;
      const button = reviewSelectionActionButton(editor, slot);
      if (!isReviewActionButtonEnabled(button)) return false;
      if (!repeat) button.click();
      return true;
    },
  });
  return step;
}
