import { useStandaloneNavigationBlock } from './standalone-navigation';
import { useCallback, useRef, useState } from 'react';
import type { CanvasComment, ReviewAnnotation } from '../../features/video/review/types';
import {
  reviewCommandSourceTime,
  type ReviewCommandContext,
  type ReviewCommandPort,
} from './command-context';
import {
  createCanvasComment,
  showOnVideoWindow,
  switchCanvasCommentAttachment,
  updateCanvasComment,
} from '../../features/video/review/comments';

type Session = ReturnType<
  typeof import('../../workflows/video-review/session').createVideoReviewSession
>;

/** Geometry the stage observes; attachment switching maps points through it. */
interface ReviewCommentGeometry {
  output: { width: number; height: number };
  projection?:
    | import('../../features/video/composition/motion/spatial-geometry').QuickEditHomography
    | undefined;
  videoTransform: { x: number; y: number; width: number; height: number } | null;
}

/**
 * Holds the stage geometry observed by the stage binding and maps attachment
 * switches through it; a point without a content coordinate denies the switch.
 */
function useOverlayGeometry(
  onPatch: (comment: CanvasComment, change: Partial<Omit<CanvasComment, 'id'>>) => Promise<void>,
  allowed: () => boolean
) {
  const geometry = useRef<ReviewCommentGeometry | null>(null);
  const setGeometry = useCallback((value: ReviewCommentGeometry) => {
    geometry.current = value;
  }, []);
  const onSwitchAttachment = async (
    comment: CanvasComment,
    attachment: CanvasComment['attachment']
  ): Promise<boolean> => {
    if (!allowed() || comment.attachment === attachment) return false;
    const mapped = switchCanvasCommentAttachment(
      comment,
      attachment,
      geometry.current ?? { output: { width: 1, height: 1 }, videoTransform: null }
    );
    if (!mapped) return false;
    await onPatch(comment, { attachment, position: mapped.position });
    return true;
  };
  return { setGeometry, onSwitchAttachment };
}

/** Deterministic offset so consecutive default-position comments do not fully stack. */
function staggeredCommentPosition(count: number): { x: number; y: number } {
  const x = 0.5 + ((count % 3) - 1) * 0.06;
  const y = 0.5 + (Math.floor(count / 3) % 3) * 0.08;
  return { x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) };
}

/**
 * Owns overlay-comment selection, typed text drafts, and commits; the session
 * serializes the history writes. Drafts survive failed commits so the controlled
 * flush points (Back, export preparation) can retry them without the busy guard.
 */
export function useCanvasComments(args: {
  commands: ReviewCommandPort;
  session: Session;
  time: number;
  busy: boolean;
  exporterPhase: string;
  canStart(): boolean;
  run(action: () => Promise<unknown>): Promise<unknown>;
  selectedId?: string | null;
  onSelectionChange?(id: string | null, context?: ReviewCommandContext): void;
}) {
  const [localSelectedId, setLocalSelectedId] = useState<string | null>(null);
  const selectedId = args.selectedId === undefined ? localSelectedId : args.selectedId;
  const setSelectedId = (id: string | null, context?: ReviewCommandContext) => {
    if (args.selectedId === undefined) setLocalSelectedId(id);
    args.onSelectionChange?.(id, context);
  };
  const drafts = useRef(new Map<string, string>());
  useStandaloneNavigationBlock(() => {
    if (!drafts.current.size) return false;
    return args.session
      .getSnapshot()
      .document.canvasComments.some(
        (comment) =>
          !comment.annotationId &&
          drafts.current.has(comment.id) &&
          drafts.current.get(comment.id) !== comment.text
      );
  });
  const guard = () => {
    if (args.busy || args.exporterPhase !== 'idle' || !args.canStart()) return false;
    return true;
  };
  const onDraft = (id: string, text: string) => {
    drafts.current.set(id, text);
  };
  const insert = async (comment: CanvasComment, context?: ReviewCommandContext) => {
    if (!guard()) return;
    await args.run(async () => {
      if (context && !args.commands.isCurrent(context, 'source')) return;
      if (comment.annotationId) {
        const { annotations, canvasComments } = args.session.getSnapshot().document;
        if (
          !annotations.some((note) => note.id === comment.annotationId) ||
          canvasComments.some((item) => item.annotationId === comment.annotationId)
        )
          return;
      }
      return args.session.commit({
        id: crypto.randomUUID(),
        at: Date.now(),
        target: 'canvasComment',
        before: null,
        after: comment,
      });
    });
    if (
      (!context || args.commands.isCurrent(context, 'source')) &&
      args.session.getSnapshot().document.canvasComments.some((item) => item.id === comment.id)
    )
      setSelectedId(comment.id, context);
  };
  const add = async () => {
    const context = args.commands.capture();
    if (!context) return;
    let pending: Promise<void> | undefined;
    args.commands.admit(context, (accepted) => {
      const time = reviewCommandSourceTime(accepted);
      if (time === null) return;
      const comment = createCanvasComment({
        id: crypto.randomUUID(),
        at: time,
        position: staggeredCommentPosition(accepted.document.canvasComments.length),
      });
      pending = insert(comment, accepted);
    });
    await pending;
  };
  /**
   * Shows an existing annotation on the video: one linked overlay whose text the
   * annotation owns, no retyping. The overlay window covers the annotation anchor.
   */
  const linking = useRef(false);
  const showOnVideo = async (annotation: ReviewAnnotation) => {
    if (!guard() || linking.current) return;
    const context = args.commands.capture();
    if (!context) return;
    let pending: Promise<void> | undefined;
    args.commands.admit(context, (accepted) => {
      if (linking.current || !guard()) return;
      const { annotations, canvasComments } = args.session.getSnapshot().document;
      const note = annotations.find((item) => item.id === annotation.id);
      if (!note) return;
      const linked = canvasComments.find((item) => item.annotationId === note.id);
      if (linked) {
        setSelectedId(linked.id, accepted);
        return;
      }
      const comment = createCanvasComment({
        id: crypto.randomUUID(),
        annotationId: note.id,
        ...showOnVideoWindow(note.anchor),
        position: staggeredCommentPosition(canvasComments.length),
      });
      // A local note stays out of exports until its owner opts in.
      linking.current = true;
      pending = insert({ ...comment, renderToVideo: false }, accepted).finally(() => {
        linking.current = false;
      });
    });
    await pending;
  };
  const onPatch = async (comment: CanvasComment, change: Partial<Omit<CanvasComment, 'id'>>) => {
    if (!guard()) return;
    await args.run(async () => {
      try {
        if (args.session.drainAutosave) await args.session.drainAutosave();
        else await args.session.flushAutosave();
      } catch (error) {
        // A settled storage failure is retryable; conflicts still require recovery.
        if (args.session.getSnapshot().error !== 'storage') throw error;
      }
      const before = args.session
        .getSnapshot()
        .document.canvasComments.find((item) => item.id === comment.id);
      if (!before) return;
      const text = drafts.current.get(comment.id);
      const after = updateCanvasComment(before, {
        ...change,
        ...(text !== undefined && change.text === undefined ? { text } : {}),
      });
      if (JSON.stringify(before) !== JSON.stringify(after))
        await args.session.commit({
          id: crypto.randomUUID(),
          at: Date.now(),
          target: 'canvasComment',
          before,
          after,
        });
      if (drafts.current.get(comment.id) === after.text) drafts.current.delete(comment.id);
    });
  };
  /**
   * Attachment switch re-expresses the current visual point in the other space;
   * a viewport point on the background has no content coordinate, so the switch
   * is denied instead of silently clamping.
   */
  const { setGeometry, onSwitchAttachment } = useOverlayGeometry(onPatch, guard);
  const onDelete = async (comment: CanvasComment) => {
    if (!guard()) return;
    await args.run(() =>
      args.session
        .commit({
          id: crypto.randomUUID(),
          at: Date.now(),
          target: 'canvasComment',
          before: comment,
          after: null,
        })
        .then(() => drafts.current.delete(comment.id))
    );
    if (selectedId === comment.id) setSelectedId(null);
  };
  return {
    selectedId,
    onSelect: setSelectedId,
    onAdd: add,
    onPatch,
    onSwitchAttachment,
    onShowOnVideo: showOnVideo,
    onDelete,
    onDraft,
    flushTexts: () => flushCommentDrafts(args.session, drafts.current),
    setGeometry,
  };
}

/** Lifecycle flush persists unsent text before history, export, or closing the editor. */
async function flushCommentDrafts(session: Session, drafts: Map<string, string>) {
  let failure: unknown = null;
  for (const [id, text] of [...drafts]) {
    const comment = session.getSnapshot().document.canvasComments.find((item) => item.id === id);
    if (!comment || comment.text === text || comment.annotationId) {
      drafts.delete(id);
      continue;
    }
    try {
      await session.commit({
        id: crypto.randomUUID(),
        at: Date.now(),
        target: 'canvasComment',
        before: comment,
        after: updateCanvasComment(comment, { text }),
      });
      drafts.delete(id);
    } catch (error) {
      failure = error;
    }
  }
  if (failure) throw failure;
}
