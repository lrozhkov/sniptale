import { pendingVisualContent } from '../../features/video/review/montage/materials';
import type { QuickEditAdvancedContent } from '../../features/video/review/advanced/types';
import type { QuickEditUiState } from '../../features/video/review/advanced/types';
import { previewSequencePaint, type SequencePaintPreview } from './sequence-styles';
import { layerContent } from '../../features/video/review/montage/layer-content';
import {
  type Dispatch,
  type SetStateAction,
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react';
import { effectiveSequence } from '../../features/video/review/montage/output';
import { sameReviewValue } from '../../features/video/review/history-value';
import { linkSequenceContent } from '../../features/video/review/montage/links';
import type { ReviewSequence } from '../../features/video/review/montage/model';
import {
  prepareSequenceExecution,
  type ReviewSequenceExecution,
} from '../../workflows/video-review/sequence-frames';
import type { ReviewSequenceMediaView } from '../../workflows/video-review/sequence-media';
import type { LoadedReview } from './use-session';

export const ReviewSequencePaint = createContext<
  Dispatch<SetStateAction<SequencePaintPreview | undefined>> | undefined
>(undefined);
// Local to the open project. Hand off the result cursor only when replacing the media reader.
export const ReviewSequenceCursor = createContext<{ current: number } | null>(null);
export const ReviewSequenceContext = createContext<ReviewSequenceExecution | undefined>(undefined);

export function useSequenceExecution() {
  return useContext(ReviewSequenceContext);
}

/** Session replay can reconstruct equal immutable inputs. Compare only the
 * fragment this consumer actually reads. Never publish an abandoned render. */
export function useSequenceValue<T>(value: T): T {
  const committed = useRef(value);
  const stable =
    committed.current === value || sameReviewValue(committed.current, value)
      ? committed.current
      : value;
  useLayoutEffect(() => {
    committed.current = stable;
  }, [stable]);
  return stable;
}

/** Match the saved track assignment while edits are still buffered in the inspector. */
export function useSequenceActionPreview(
  steps: ReturnType<
    typeof import('./use-advanced-content').useReviewAdvancedContent
  >['pendingActions']
) {
  const execution = useSequenceExecution();
  return useMemo(() => {
    const layer = execution?.layerContext;
    if (!execution || !steps || !layer?.content || !layer.ui) return execution;
    let sequence = execution.sequence;
    let content = layer.content;
    for (const { videoTrackId, value } of steps) {
      if (
        videoTrackId &&
        !sequence.tracks.some((track) => track.id === videoTrackId && !track.locked)
      )
        return execution;
      const {
        interactionTimeline: _timeline,
        clickAnimations: _clicks,
        keyAnimations: _keys,
        actionsEnabled: _enabled,
        ...rest
      } = content;
      const next: QuickEditAdvancedContent = {
        ...rest,
        ...(value.interactionTimeline && { interactionTimeline: value.interactionTimeline }),
        ...(value.clickAnimations && { clickAnimations: value.clickAnimations }),
        ...(value.keyAnimations && { keyAnimations: value.keyAnimations }),
        ...(value.actionsEnabled !== undefined && { actionsEnabled: value.actionsEnabled }),
      };
      sequence = linkSequenceContent(sequence, content, next, videoTrackId);
      content = next;
    }
    return {
      ...prepareSequenceExecution(
        sequence,
        execution.canvas,
        execution.media,
        content,
        layer.snapshots,
        layer.ui
      ),
      live: true,
    };
  }, [execution, steps]);
}

/** Show a committed visual edit on its new interval while the history writer is pending. */
export function useSequenceVisualPreview(
  pending: QuickEditAdvancedContent['zoom'] | undefined,
  graphics?: QuickEditAdvancedContent['annotationEffects'],
  focusOwners?: ReadonlyMap<string, string>,
  actions?: ReviewSequenceExecution
) {
  const saved = useSequenceExecution();
  const execution = actions ?? saved;
  const zoom = useSequenceValue(pending);
  return useMemo(() => {
    const layer = execution?.layerContext;
    if (!execution || (!zoom && !graphics) || !layer?.content || layer.eventsOnly || !layer.ui)
      return execution;
    const moved = pendingVisualContent(layer.content, {
      zoom: zoom ?? layer.content.zoom,
      ...(graphics ? { annotationEffects: graphics } : {}),
    });
    let updated = moved;
    if (zoom && !sameReviewValue(zoom, moved.zoom)) {
      // Until history commits the deletion, saved clip and track bindings still need
      // their owners. Dormant regions resolve those bindings without drawing a frame.
      const pendingIds = new Set(zoom.regions.map((region) => region.id));
      const removed = moved.zoom.regions.filter((region) => !pendingIds.has(region.id));
      updated = {
        ...moved,
        zoom: removed.length
          ? {
              ...zoom,
              regions: [
                ...zoom.regions,
                ...removed.map((region) => ({ ...region, dormant: true })),
              ],
            }
          : zoom,
      };
    }
    if (updated === layer.content) return execution;
    let sequence = linkSequenceContent(execution.sequence, layer.content, moved);
    if (zoom && focusOwners) {
      // Only bind additions to their captured video. Keep the saved links of
      // dormant deletions until their history operation has been accepted.
      let content = moved;
      for (const track of sequence.tracks) {
        if (track.locked) continue;
        const added = zoom.regions.filter((region) => focusOwners.get(region.id) === track.id);
        if (!added.length) continue;
        const next = {
          ...content,
          zoom: { ...zoom, regions: [...content.zoom.regions, ...added] },
        };
        sequence = linkSequenceContent(sequence, content, next, track.id);
        content = next;
      }
    }
    return {
      ...prepareSequenceExecution(
        sequence,
        execution.canvas,
        execution.media,
        layerContent(updated, layer.ui),
        layer.snapshots,
        layer.ui
      ),
      live: true,
    };
  }, [execution, zoom, graphics, focusOwners]);
}

// Structure metadata belongs to the organizer and export. Clip geometry and
// playback depend only on the rest of the sequence.
function sequenceLayout(value: ReviewSequence | undefined) {
  if (!value?.structure) return value;
  const layout = { ...value };
  delete layout.structure;
  return layout;
}

export function useSequenceLayout(value: ReviewSequence | undefined) {
  return useSequenceValue(useMemo(() => sequenceLayout(value), [value]));
}

// Compare a rendered layout with a fresh command capture. Admission and
// persistence still validate the complete captured document.
export function sameSequenceLayout(
  left: ReviewSequence | undefined,
  right: ReviewSequence | undefined
) {
  return left === right || sameReviewValue(sequenceLayout(left), sequenceLayout(right));
}

// A saved marker changes the history revision but not the frames of a prepared
// range. Keep its cache key only for a verified structure-only revision.
export function useRangeRevision(session: LoadedReview['session'], enabled: boolean) {
  const {
    snapshot: { workspace },
    document,
  } = session.getSnapshot();
  const actual = enabled ? workspace.revision : undefined;
  const structure = document?.sequence?.structure;
  const inputs = useMemo(
    () =>
      !enabled || !document?.sequence
        ? undefined
        : {
            ...document,
            sequence: sequenceLayout(document.sequence),
            source: workspace.source,
            ui: workspace.advanced.ui,
            effects: workspace.effectSnapshots,
          },
    [enabled, document, workspace.source, workspace.advanced?.ui, workspace.effectSnapshots]
  );
  const committed = useRef<{
    session: typeof session;
    actual: typeof actual;
    revision: typeof actual;
    inputs: typeof inputs;
    structure: typeof structure;
  } | null>(null);
  const previous = committed.current;
  const retain =
    previous?.session === session &&
    previous.actual !== undefined &&
    inputs &&
    previous.inputs &&
    (actual === previous.actual ||
      (!sameReviewValue(structure, previous.structure) &&
        sameReviewValue(inputs, previous.inputs)));
  const revision = retain ? previous.revision : actual;
  useLayoutEffect(() => {
    // Local edits arrive before the save increments the workspace revision.
    // Compare the next saved revision with its predecessor, not its own draft.
    if (committed.current?.session === session && committed.current.actual === actual) return;
    committed.current = { session, actual, revision, structure, inputs };
  }, [session, actual, revision, structure, inputs]);
  const accepts = useMemo(
    () => (current: number) => {
      const saved = committed.current;
      return (
        current === revision ||
        (saved?.session === session && saved.revision === revision && saved.actual === current)
      );
    },
    [session, revision]
  );
  return { revision, accepts };
}

/** Keep material leases out of React render. Abandoned renders never acquire media. */
export function useSequenceResource(
  loaded: LoadedReview,
  buffer?: QuickEditUiState,
  preview?: SequencePaintPreview
) {
  const { session, sequenceMedia } = loaded;
  const last = useRef<ReviewSequence | undefined>(undefined);
  const authored = useSyncExternalStore(session.subscribe, () => {
    const value = session.getSnapshot().document.sequence;
    const next = sequenceLayout(value);
    if (last.current !== next && !sameReviewValue(last.current, next)) last.current = next;
    return last.current;
  });
  const lastUi = useRef(session.getSnapshot().snapshot.workspace.advanced.ui);
  const savedUi = useSyncExternalStore(session.subscribe, () => {
    const next = session.getSnapshot().snapshot.workspace.advanced.ui;
    if (!sameReviewValue(lastUi.current, next)) lastUi.current = next;
    return lastUi.current;
  });
  const ui = buffer ?? savedUi;
  const lastEffects = useRef(session.getSnapshot().snapshot.workspace.effectSnapshots);
  const snapshots = useSyncExternalStore(session.subscribe, () => {
    const next = session.getSnapshot().snapshot.workspace.effectSnapshots;
    if (!sameReviewValue(lastEffects.current, next)) lastEffects.current = next;
    return lastEffects.current;
  });
  const mode = ui.mode;
  const sequence = useMemo(() => authored && effectiveSequence(authored, mode), [authored, mode]);
  const previousContent = useRef<
    import('../../features/video/review/types').ReviewDocument['advancedContent'] | undefined
  >(undefined);
  const content = useSyncExternalStore(session.subscribe, () => {
    const next = session.getSnapshot().document.advancedContent;
    if (next !== previousContent.current && !sameReviewValue(next, previousContent.current))
      previousContent.current = next;
    return previousContent.current;
  });
  const canvas = loaded.snapshot.workspace.source;
  const sources = useSequenceValue(sequence?.sources);
  const bound = useMemo(() => {
    if (!sources || !sequenceMedia) return;
    let view: ReviewSequenceMediaView | undefined;
    let closed = false;
    const media: ReviewSequenceExecution['media'] = {
      read(sourceId, signal) {
        signal.throwIfAborted();
        if (closed) return Promise.reject(new DOMException('Closed sequence', 'AbortError'));
        view ??= sequenceMedia.bind({ sources }, new AbortController().signal);
        return view.read(sourceId, signal);
      },
    };
    return {
      media,
      activate() {
        closed = false;
        return () => {
          closed = true;
          view?.release();
          view = undefined;
        };
      },
    };
  }, [sources, sequenceMedia]);
  useLayoutEffect(() => bound?.activate(), [bound]);
  const paint = useMemo(
    () => (sequence && mode === 'advanced' ? previewSequencePaint(sequence, preview) : sequence),
    [sequence, preview, mode]
  );
  const montage = useMemo(
    () =>
      paint &&
      bound && {
        ...prepareSequenceExecution(
          paint,
          canvas,
          bound.media,
          content && layerContent(content, ui),
          snapshots,
          ui
        ),
        live: true,
      },
    [paint, canvas, bound, content, ui, snapshots]
  );
  const duration = montage?.projection.duration;
  const { width, height } = montage?.canvas ?? canvas;
  const resource = useMemo(
    () => (duration ? { ...loaded, source: { ...canvas, width, height, duration } } : loaded),
    [loaded, duration, canvas, width, height]
  );
  return { resource, montage };
}

/** Transport's media port for a decoded result. Web Audio remains the playback reference. */
export function createSequencePlayhead(now: () => number) {
  let anchor = 0;
  let started: number | null = null;
  const time = () => anchor + (started === null ? 0 : Math.max(0, now() - started) / 1000);
  return {
    read(sourceId: string, duration: number) {
      const current = Math.min(duration, time());
      return {
        sourceId,
        time: current,
        paused: started === null,
        ended: current >= duration,
        seeking: false,
        readyState: 4,
        errorCode: null,
      };
    },
    seek(value: number) {
      anchor = value;
      if (started !== null) started = now();
    },
    play() {
      started ??= now();
    },
    pause() {
      anchor = time();
      started = null;
    },
  };
}
