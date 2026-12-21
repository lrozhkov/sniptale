import { useEffect, useMemo, useReducer, useState } from 'react';
import { previousInstant } from '../../features/video/review/montage/clock';
import type { QuickEditZoomRegion } from '../../features/video/review/advanced/types';
import { sequenceEventClock } from '../../workflows/video-review/sequence-events';
import type { ReviewSequenceExecution } from '../../workflows/video-review/sequence-frames';
import type { ReviewSequenceMaterial } from '../../workflows/video-review/sequence-media';
import { visualTarget } from './sequence-target';
import { useSequenceExecution } from './use-sequence';

type Media = ReviewSequenceExecution['media'];
type Selection = Pick<QuickEditZoomRegion, 'id' | 'end'>;
type History = Awaited<ReturnType<ReviewSequenceMaterial['history']>>;

/** A selected endpoint owns the last frame on its side of a seam. */
export function sequenceFocusSample(
  execution: ReviewSequenceExecution,
  region: Selection,
  time: number,
  playing: boolean
) {
  const { sequence, projection, boundaries } = execution;
  if (!Number.isFinite(time) || time < 0 || !projection.duration) return;
  const tick = Math.round(time * 1e6);
  const instant = time === tick / 1e6 ? (boundaries.get(tick) ?? time) : time;
  const at =
    !playing && Math.round(region.end * 1e6) === tick
      ? previousInstant(Math.min(region.end, instant))
      : instant;
  if (at < 0 || at >= projection.duration) return;
  const target = visualTarget(sequence, 'focus', region.id, at);
  const { layers } = projection.frameAt(at);
  const trackId = target.id ?? target.owner?.id;
  const layer = trackId
    ? layers.find((item) => item.trackId === trackId)
    : layers.length === 1
      ? layers[0]
      : undefined;
  if (!layer) return;
  const owner = target.owner?.id === trackId ? target.clip : undefined;
  const sample =
    owner && owner.id !== layer.clip.id
      ? [layer.join?.left, layer.join?.right].find((item) => item?.clip.id === owner.id)
      : layer;
  if (
    !sample ||
    sequence.unplaced?.some((item) => item.kind === 'focus' && item.itemId === region.id)
  )
    return;
  const run = sequenceEventClock(sequence).byClip.get(sample.clip.id);
  const { width, height } = execution.canvas;
  const canvas = {
    width: Math.max(1, Math.round(layer.placement.width * width)),
    height: Math.max(1, Math.round(layer.placement.height * height)),
  };
  return { sample, canvas, run };
}

type FocusPreview = {
  frame: ReturnType<typeof sequenceFocusSample>;
  material: ReviewSequenceMaterial | undefined;
  history: History | undefined;
  failed: boolean;
  pending: boolean;
  retry(): void;
};

/** The shared execution owns the URL. A newer selection never waits on or borrows a stale read. */
export function useSequenceFocusPreview(
  region: Selection | undefined,
  time: number,
  playing: boolean,
  selected?: FocusPreview
): FocusPreview | undefined {
  const execution = useSequenceExecution();
  const enabled = !!region && !!execution?.layerContext;
  const frame = useMemo(
    () => (enabled ? sequenceFocusSample(execution, region, time, playing) : undefined),
    [enabled, execution, region, time, playing]
  );
  const media = execution?.media;
  // The selected key already owns this read. Only a different playing clip needs a second one.
  const shared =
    frame && selected?.frame?.sample.source.id === frame.sample.source.id ? selected : undefined;
  const id = shared ? undefined : frame?.sample.source.id;
  const [attempt, retry] = useReducer((version: number) => version + 1, 0);
  const [ready, setReady] = useState<{
    media: Media;
    id: string;
    material?: ReviewSequenceMaterial;
    history?: History;
  } | null>(null);
  useEffect(() => {
    setReady(null);
    if (!media || !id) return;
    const controller = new AbortController();
    const { signal } = controller;
    void media
      .read(id, signal)
      .then(async (material) => {
        if (signal.aborted) return;
        setReady({ media, id, material });
        if (!material.source.recording && !material.source.mediaId?.startsWith('recording:'))
          return;
        const history = await material.history(signal);
        if (!signal.aborted) setReady({ media, id, material, history });
      })
      .catch(() => {
        // Preserve the admitted material if only its telemetry failed.
        if (!signal.aborted) setReady((previous) => previous ?? { media, id });
      });
    return () => controller.abort();
  }, [media, id, attempt]);
  if (!enabled) return;
  if (shared) return { ...shared, frame };
  const current = ready?.media === media && ready?.id === id ? ready : null;
  return {
    frame,
    material: current?.material,
    history: current?.history,
    failed: !!current && !current.material,
    pending: !!id && !current,
    retry,
  };
}
