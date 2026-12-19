import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { bindGalleryAgentSession } from '../video-review/agent-session';
import { useReviewAdvanced } from '../../composition/video-review/use-advanced';
import { useReviewSourceIndex } from '../../composition/video-review/use-export';
import { useReviewAudioAssets } from '../../composition/video-review/use-review-audio';
import { useReviewExportSettings } from '../../composition/video-review/use-review-export-settings';
import { useLoadedReview, type LoadedReview } from '../../composition/video-review/use-session';

/** One project owner. Rendering is demand-driven via the output commands. */
type Admission = { resolve(): void; reject(reason: unknown): void };
export function ServerReview({
  aggregateId,
  sourceMediaId,
  admission,
}: {
  aggregateId: string;
  sourceMediaId?: string;
  admission?: Admission;
}) {
  const { resource, failed } = useLoadedReview(aggregateId, sourceMediaId);
  useEffect(() => {
    if (failed) admission?.reject(Error('project-unavailable'));
  }, [admission, failed]);
  return resource ? <Commands resource={resource} admission={admission} /> : null;
}

function Commands({
  resource,
  admission,
}: {
  resource: LoadedReview;
  admission: Admission | undefined;
}) {
  const { session } = resource;
  const { sourceIndex, indexing } = useReviewSourceIndex(resource.file);
  const state = useReviewAdvanced(session);
  const advanced = state.advanced;
  const exporter = useReviewExportSettings(
    sourceIndex,
    admission
      ? { ...advanced, ui: { ...advanced.ui, mode: 'advanced', modeSelectionPending: false } }
      : advanced
  );
  useEffect(() => {
    if (!admission) return;
    if (!indexing && !sourceIndex) admission.reject(Error('project-unavailable'));
    else if (exporter.index && !exporter.checkingCodecs) admission.resolve();
  }, [admission, indexing, sourceIndex, exporter.index, exporter.checkingCodecs]);
  const [audioAssets] = useReviewAudioAssets();
  const started = useRef(false);
  useEffect(() => {
    if (admission || started.current) return;
    started.current = true;
    const { ui } = state.advanced;
    if (ui.modeSelectionPending || ui.mode !== 'advanced') state.setMode('advanced');
  }, [state, admission]);
  const context = useRef({ resource, exporter, audioAssets });
  const busy = useRef(true);
  useLayoutEffect(() => {
    context.current = { resource, exporter, audioAssets };
    busy.current = state.pending;
  });
  const ready =
    !admission &&
    !!exporter.index &&
    !exporter.checkingCodecs &&
    state.advanced.ui.mode === 'advanced' &&
    !state.advanced.ui.modeSelectionPending;
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    if (ready) setAvailable(true);
  }, [ready]);
  useLayoutEffect(() => {
    if (!available) return;
    return bindGalleryAgentSession(
      session,
      () => !busy.current,
      () => context.current
    );
  }, [session, available]);
  return null;
}
