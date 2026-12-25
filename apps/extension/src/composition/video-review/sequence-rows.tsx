import { videoItemOwner as savedOwner } from '../../features/video/review/montage/links';
import {
  createContext,
  useContext,
  useMemo,
  useRef,
  type PointerEvent,
  type ReactNode,
} from 'react';
import type {
  QuickEditTrack,
  ReviewTimelineTrack,
} from '../../features/video/review/advanced/types';
import type { ReviewSequence, SequenceBinding } from '../../features/video/review/montage/model';

export function videoItemOwner(
  sequence: ReviewSequence,
  kind: SequenceBinding['kind'],
  id: string,
  pending?: ReadonlyMap<string, string>
) {
  const owner = kind === 'focus' ? pending?.get(id) : undefined;
  return owner ?? savedOwner(sequence, kind, id);
}

export const videoDetails = [
  'zoom',
  'annotationEffects',
  'cursorMotion',
  'mouse',
  'keyboard',
  'originalAudio',
] as const;
export type VideoDetail = (typeof videoDetails)[number];

export function videoDetail(track: ReviewTimelineTrack): track is VideoDetail {
  return videoDetails.some((item) => item === track);
}

export const VideoRowsContext = createContext<{
  order: readonly ReviewTimelineTrack[];
  slot?: 'source' | 'style';
  stylePinned?: boolean;
  rows: Partial<Record<QuickEditTrack, ReactNode>>;
} | null>(null);

// Nested content reads document edits independently from selection and header commands.
export const PendingFocusOwners = createContext<ReadonlyMap<string, string> | undefined>(undefined);
export const VideoDocumentContext = createContext<ReviewSequence | undefined>(undefined);

type GraphicsCanvas =
  import('../../features/video/review/annotation-effects/types').ReviewAnnotationEffects['canvasGraphics'];
export const GraphicsRowContext = createContext<{
  global: boolean;
  editor: Pick<
    ReturnType<typeof import('./annotation-effects-editor').useReviewAnnotationEffects>,
    'canvasActive' | 'selectCanvas'
  >;
  canvas: GraphicsCanvas;
  updateCanvas: (patch: Partial<NonNullable<GraphicsCanvas>>) => void;
} | null>(null);

export const VideoOutputBlockedContext = createContext(false);
export const VideoOwnerContext = createContext<{
  id: string;
  current: boolean;
  single: boolean;
  activate(): void;
  reorder?(index: number): void;
  readSequence(): ReviewSequence;
  output?: { hidden: boolean; disabled: boolean; toggle(): void };
  detail?: VideoDetail | 'style' | 'position';
} | null>(null);

// The document, not the last click, determines where a saved object is shown.
type Family = SequenceBinding['kind'];
export function useVideoItems<T extends { id: string }>(items: readonly T[], kind: Family) {
  const owner = useContext(VideoOwnerContext);
  const sequence = useContext(VideoDocumentContext);
  const pending = useContext(PendingFocusOwners);
  const id = owner?.id;
  const global = useContext(GraphicsRowContext)?.global;
  return useMemo(() => {
    if (!sequence && global === undefined) return items;
    const visible = items.filter((item) => {
      const canvas = 'graphicTrack' in item && item.graphicTrack === null;
      if (global) return canvas;
      return !canvas && (!sequence || videoItemOwner(sequence, kind, item.id, pending) === id);
    });
    return visible.length === items.length ? items : visible;
  }, [items, sequence, id, kind, pending, global]);
}

/** Reorder the whole branch. Only commit on release, so cancelling never edits the document. */
export function useVideoHeaderDrag() {
  const owner = useContext(VideoOwnerContext);
  const state = useRef<{
    pointer: number;
    y: number;
    basis: ReviewSequence;
    target?: HTMLElement;
    index?: number;
  } | null>(null);
  const skipClick = useRef(false);
  function clear() {
    state.current?.target?.removeAttribute('data-video-drop');
    state.current = null;
  }
  if (!owner?.reorder || owner.detail || owner.single) return {};

  return {
    'data-video-sortable': '',
    onPointerDown(event: PointerEvent<HTMLButtonElement>) {
      if (event.button !== 0) return;
      skipClick.current = false;
      event.currentTarget.setPointerCapture(event.pointerId);
      state.current = { pointer: event.pointerId, y: event.clientY, basis: owner.readSequence() };
    },
    onPointerMove(event: PointerEvent<HTMLButtonElement>) {
      const moving = state.current;
      if (!moving || moving.pointer !== event.pointerId) return;
      const sequence = owner.readSequence();
      if (moving.basis !== sequence) return clear();
      const from = sequence.tracks.findIndex((t) => t.id === owner.id);
      if (!skipClick.current && Math.abs(event.clientY - moving.y) < 5) return;
      skipClick.current = true;
      const list = event.currentTarget.closest<HTMLElement>(
        '[data-ui="gallery.videoReview.trackListViewport"]'
      );
      if (!list) return;
      const viewport = list.getBoundingClientRect();
      if (event.clientY < viewport.top + 32) list.scrollTop -= 12;
      if (event.clientY > viewport.bottom - 18) list.scrollTop += 12;
      const headers = Array.from(
        list.querySelectorAll<HTMLElement>(
          '[data-review-header-owner]:not([data-review-header-detail])'
        )
      );
      const target =
        headers.findLast((h) => h.getBoundingClientRect().top <= event.clientY) ?? headers[0];
      if (!target) return;
      const to = sequence.tracks.findIndex((t) => t.id === target.dataset['reviewHeaderOwner']);
      moving.target?.removeAttribute('data-video-drop');
      moving.index = to;
      moving.target = target;
      if (to >= 0 && to !== from) target.dataset['videoDrop'] = to > from ? 'above' : 'below';
    },
    onPointerUp(event: PointerEvent<HTMLButtonElement>) {
      const current = state.current;
      if (!current || current.pointer !== event.pointerId) return;
      clear();
      const to = current.index;
      const sequence = owner.readSequence();
      const from = sequence.tracks.findIndex((t) => t.id === owner.id);
      if (current.basis === sequence && to !== undefined && to !== from && to >= 0)
        owner.reorder?.(to);
    },
    onKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
      if (event.key === 'Escape') clear();
    },
    onClickCapture(event: React.MouseEvent<HTMLButtonElement>) {
      if (event.detail && skipClick.current) {
        event.stopPropagation();
        skipClick.current = false;
      }
    },
    onPointerCancel: clear,
    onLostPointerCapture: clear,
  };
}
