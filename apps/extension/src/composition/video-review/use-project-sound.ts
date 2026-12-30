import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReviewMixMeasurement } from '../../features/video/audio/loudness';
import type { ReviewFragmentSelection } from '../../features/video/review/fragment';
import { measureReviewMix } from '../../workflows/video-review/export-lifecycle';
import {
  activeReviewPeakDips,
  reviewMixKey,
  reviewPlaybackMixKey,
  type ReviewMixCache,
} from '../../workflows/video-review/mix-cache';
import type { ReviewMaster } from '../../workflows/video-review/audio-master';
import type {
  ReviewMediaIndex,
  ReviewRenderSettings,
} from '../../workflows/video-review/media-index';

export interface MixSource {
  resource: Parameters<typeof measureReviewMix>[0]['resource'];
  snapshot: {
    snapshot: Parameters<typeof measureReviewMix>[0]['snapshot'];
    document: NonNullable<Parameters<typeof measureReviewMix>[0]['document']>;
  };
  index: ReviewMediaIndex | null;
  previewUi?: Parameters<typeof reviewPlaybackMixKey>[1];
  renderSettings: ReviewRenderSettings;
  cache: ReviewMixCache;
}

type Measurement =
  | {
      key: string;
      phase: 'running' | 'failed' | 'cancelled';
      progress?: number;
    }
  | {
      key: string;
      phase: 'ready';
      report: ReviewMixMeasurement;
    };

/** A report belongs to an audible edit and output scope, never to the playhead. */
export function useMixMeasurement(
  source: MixSource,
  automatic: boolean,
  selection?: ReviewFragmentSelection,
  audioOnly = false
) {
  const { resource, snapshot, index, renderSettings, cache } = source;
  const indexAssetId = resource.sequenceSource?.assetId;
  const key = useMemo(
    () =>
      index
        ? reviewMixKey({
            snapshot: snapshot.snapshot,
            document: snapshot.document,
            index,
            indexAssetId,
            renderSettings,
            selection,
            audioOnly,
          })
        : null,
    [
      snapshot.snapshot,
      snapshot.document,
      index,
      indexAssetId,
      renderSettings,
      selection,
      audioOnly,
    ]
  );
  const job = useRef<AbortController | null>(null);
  const [last, setLast] = useState<Measurement>();
  const session = useRef(cache);
  const current = useRef({ source, selection, key, audioOnly });
  current.current = { source, selection, key, audioOnly };
  const cancel = useCallback(() => {
    if (!job.current) return;
    job.current.abort();
    job.current = null;
    setLast((previous) =>
      previous?.phase === 'running' ? { key: previous.key, phase: 'cancelled' } : previous
    );
  }, []);
  const start = useCallback(() => {
    const { source: input, selection: range, key: id, audioOnly: wave } = current.current;
    const { resource: owner, index: physical, snapshot: state } = input;
    if (!physical || !id || job.current) return;
    const cached = input.cache.get(id);
    if (cached) {
      setLast({ key: id, phase: 'ready', report: cached });
      return;
    }
    const controller = new AbortController();
    job.current = controller;
    setLast({ key: id, phase: 'running', progress: 0 });
    void measureReviewMix({
      resource: owner,
      snapshot: state.snapshot,
      document: state.document,
      index: physical,
      indexAssetId: owner.sequenceSource?.assetId,
      renderSettings: input.renderSettings,
      mixCache: input.cache,
      ...(range ? { selection: range } : {}),
      ...(wave ? { audioOnly: true } : {}),
      signal: controller.signal,
      onProgress(fraction) {
        if (job.current !== controller) return;
        const progress = Math.floor(Math.max(0, Math.min(1, fraction)) * 100);
        setLast((previous) =>
          previous?.phase === 'running' && previous.progress !== progress
            ? { key: id, phase: 'running', progress }
            : previous
        );
      },
    }).then(
      (report) => {
        if (job.current !== controller) return;
        job.current = null;
        setLast({ key: id, phase: 'ready', report });
      },
      () => {
        if (job.current !== controller) return;
        job.current = null;
        setLast({ key: id, phase: 'failed' });
      }
    );
  }, []);

  useLayoutEffect(() => {
    if (session.current !== cache) {
      session.current = cache;
      setLast(undefined);
    } else {
      setLast((previous) =>
        previous?.phase === 'running' && previous.key !== key
          ? { key: previous.key, phase: 'cancelled' }
          : previous
      );
    }
    // A later completion must not replace a new project or a newly selected interval.
    return () => {
      job.current?.abort();
      job.current = null;
    };
  }, [key, cache]);
  useLayoutEffect(() => {
    if (automatic && key && !cache.get(key)) start();
  }, [automatic, key, cache, start]);

  const result = session.current === cache && last?.key === key ? last : undefined;
  const report = result?.phase === 'ready' ? result.report : key ? cache.get(key) : undefined;
  const phase = !key
    ? 'unavailable'
    : report
      ? 'ready'
      : (result?.phase ?? (last ? 'stale' : 'idle'));
  return {
    phase,
    report,
    progress: result?.phase === 'running' ? (result.progress ?? 0) : 0,
    start,
    cancel,
    key,
  };
}

/** Only the full project affects normal playback. Excerpt exports own their own scan. */
export function useProjectSound(source: MixSource, enabled: boolean, master: ReviewMaster) {
  const measurement = useMixMeasurement(source, enabled);
  const { document, snapshot } = source.snapshot;
  const ui = source.previewUi ?? snapshot.workspace.advanced.ui;
  const playbackKey = useMemo(() => reviewPlaybackMixKey(document, ui), [document, ui]);
  const dips = useMemo(() => activeReviewPeakDips(document, ui), [document, ui]);
  useLayoutEffect(() => {
    master.setPeakDips(dips);
  }, [master, dips]);
  const gain = enabled && measurement.report ? 10 ** (measurement.report.gainDb / 20) : 1;
  useLayoutEffect(() => {
    master.reset();
  }, [master, playbackKey, source.cache]);
  useLayoutEffect(() => {
    master.setGain(gain);
  }, [master, gain]);
  return measurement;
}
