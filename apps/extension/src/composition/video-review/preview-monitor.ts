import { createContext, useMemo, useState } from 'react';
import { reviewFocusTrack } from '../../features/video/review/advanced/focus-layout';
import type {
  QuickEditAdvancedContent,
  QuickEditZoomRegion,
} from '../../features/video/review/advanced/types';
import type { ReviewSequence } from '../../features/video/review/montage/model';
import {
  prepareSequenceExecution,
  type ReviewSequenceExecution,
} from '../../workflows/video-review/sequence-frames';

const effects = {
  framing: true,
  spatial: true,
  style: true,
  graphics: true,
  actions: true,
  captions: true,
  webcam: true,
  watermark: true,
};

export type MonitorEffect = keyof typeof effects;
type MonitorView = typeof effects & { trackId: string | null };
export const resultView: MonitorView = { trackId: null, ...effects };

export function originalView(trackId: string): MonitorView {
  return {
    trackId,
    framing: false,
    spatial: false,
    style: false,
    graphics: false,
    actions: false,
    captions: false,
    webcam: false,
    watermark: false,
  };
}

export function monitorRegion(view: MonitorView, region: QuickEditZoomRegion) {
  if (region.effect === '3d') return view.spatial;
  return reviewFocusTrack(region) === 'annotationEffects' ? view.graphics : view.framing;
}

function monitorContent(content: QuickEditAdvancedContent, view: MonitorView) {
  const lane = content.annotationEffects;
  function hide<T extends { enabled: boolean; graphicTrack?: string | null }>(items: T[]) {
    return items.map((item) =>
      view.graphics && item.graphicTrack !== null ? item : { ...item, enabled: false }
    );
  }
  // Retain every owner so clip bindings still resolve, including across cuts.
  return {
    ...content,
    zoom: {
      ...content.zoom,
      regions: content.zoom.regions.map((region) =>
        monitorRegion(view, region) ? region : { ...region, dormant: true }
      ),
    },
    ...((!view.graphics || view.trackId !== null) && lane
      ? {
          annotationEffects: {
            ...lane,
            enabled: view.graphics && lane.enabled,
            instances: hide(lane.instances),
            ...(lane.shapeClips ? { shapeClips: hide(lane.shapeClips) } : {}),
            ...(lane.textClips ? { textClips: hide(lane.textClips) } : {}),
          },
        }
      : {}),
  };
}

function monitorTracks(input: ReviewSequence, view: MonitorView): ReviewSequence {
  if (view.trackId === null) {
    return view.style
      ? input
      : {
          ...input,
          tracks: input.tracks.map((track) => ({ ...track, styleHidden: true })),
        };
  }
  const { composition: _composition, ...sequence } = input;
  return {
    ...sequence,
    tracks: sequence.tracks.map(({ decoration: _decoration, ...track }) => ({
      ...track,
      visible: track.id === view.trackId,
      hidden: [],
      position: { layout: { kind: 'full' }, placement: { x: 0, y: 0, width: 1, height: 1 } },
      positions: [],
      joins: [],
      ...(!view.style ? { styleHidden: true as const } : {}),
    })),
  };
}

export function monitorExecution(
  execution: ReviewSequenceExecution,
  view: MonitorView,
  fallback?: QuickEditAdvancedContent
): ReviewSequenceExecution {
  const layer = execution.layerContext;
  const solo = view.trackId !== null;
  if (!solo && view.style && view.actions && (!layer || layer.eventsOnly)) return execution;
  const content = layer?.content ?? fallback;
  const projected = prepareSequenceExecution(
    monitorTracks(execution.sequence, view),
    execution.canvas,
    execution.media,
    content && monitorContent(content, view),
    layer?.snapshots,
    view.actions ? layer?.ui : undefined
  );
  return { ...projected, live: true };
}

type Controls = {
  sequence: ReviewSequence | undefined;
  view: MonitorView | null;
  target: MonitorView;
  webcam: boolean;
  watermark: boolean;
  select(view: MonitorView): void;
};

export const PreviewMonitorContext = createContext<Controls | null>(null);

export function usePreviewMonitor(
  execution: ReviewSequenceExecution | undefined,
  selected: string | undefined,
  enabled: boolean,
  content: QuickEditAdvancedContent | undefined
) {
  const [last, remember] = useState<MonitorView | null>(null);
  const [active, activate] = useState(false);
  const sequence = execution?.sequence;
  const tracks = sequence?.tracks;
  const valid =
    last &&
    (last.trackId === null ||
      (tracks ? tracks.some((track) => track.id === last.trackId) : last.trackId === ''));
  if (last && (!valid || !enabled)) {
    remember(null);
    activate(false);
  }
  const view = enabled && valid && active ? last : null;
  const webcam = !!content?.webcam?.enabled;
  const watermark = !!content?.watermark && content.watermark.mode !== 'none';
  const controls = useMemo<Controls | null>(() => {
    if (!enabled) return null;
    const track =
      tracks?.find((item) => item.id === selected && item.clips.length) ??
      tracks?.find((item) => item.clips.length) ??
      tracks?.[0];
    return {
      sequence,
      view,
      webcam,
      watermark,
      target: last ?? originalView(track?.id ?? ''),
      select(next) {
        const result =
          next.trackId === null && Object.keys(effects).every((key) => next[key as MonitorEffect]);
        if (!result) remember(next);
        activate(!result);
      },
    };
  }, [enabled, sequence, tracks, selected, last, view, webcam, watermark]);
  const picture = useMemo(
    () => (execution && view ? monitorExecution(execution, view, content) : execution),
    [execution, view, content]
  );
  return { controls, picture };
}
