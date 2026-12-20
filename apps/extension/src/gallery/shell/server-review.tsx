import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { bindGalleryAgentSession } from '../video-review/agent-session';
import type { OutputContext } from '../video-review/agent-output';
import { sequenceDuration } from '../../features/video/review/montage/clock';
import { effectiveSequence, sequenceBoundaries } from '../../features/video/review/montage/output';
import { sameReviewValue } from '../../features/video/review/history-value';
import { isSequenceVideo, parseReviewSource } from '../../features/video/review/source-identity';
import type { ReviewMediaIndex } from '../../workflows/video-review/original-source';
import { firstSequenceVideo } from '../../workflows/video-review/sequence-media';
import { useReviewAdvanced } from '../../composition/video-review/use-advanced';
import { useReviewSourceIndex } from '../../composition/video-review/use-export';
import { useReviewAudioAssets } from '../../composition/video-review/use-review-audio';
import { useReviewExportSettings } from '../../composition/video-review/use-review-export-settings';
import {
  useLoadedReview,
  type LoadedReview,
  type WorkspaceOnlyReview,
} from '../../composition/video-review/use-session';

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
  const { resource, workspaceOnly, failed } = useLoadedReview(
    aggregateId,
    sourceMediaId,
    undefined,
    !sourceMediaId,
    'sequence'
  );
  useEffect(() => {
    if (failed) admission?.reject(Error('project-unavailable'));
  }, [admission, failed]);
  const project = workspaceOnly ?? resource;
  if (project?.sequenceMedia) return <SequenceCommands project={project} admission={admission} />;
  return resource ? <Commands resource={resource} admission={admission} /> : null;
}

/** One server command owner spans removal of the final video, undo and subsequent insertions. */
function SequenceCommands({
  project,
  admission,
}: {
  project: LoadedReview | WorkspaceOnlyReview;
  admission: Admission | undefined;
}) {
  const { session, sequenceMedia, filename, snapshot } = project;
  const workspace = useMemo(
    () => ({
      session,
      sequenceMedia: sequenceMedia!,
      filename,
      snapshot,
    }),
    [session, sequenceMedia, filename, snapshot]
  );
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  const { advanced, setMode, pending } = useReviewAdvanced(session);
  const mode = admission ? 'advanced' : advanced.ui.mode;
  const sequence = state.document.sequence!;
  const video = sequence.tracks.flatMap((track) => track.clips).find((clip) => !clip.cut);
  const videos = sequence.sources.filter(isSequenceVideo);
  const key = videos.length
    ? JSON.stringify([video?.sourceId, videos.map((item) => [item.id, item.assetId])])
    : '';
  const [material, setMaterial] = useState<{
    key: string;
    resource: LoadedReview;
    index: ReviewMediaIndex;
  }>();
  const [missing, setMissing] = useState<string>();
  const [failed, setFailed] = useState<string>();
  useEffect(() => {
    setMaterial(undefined);
    setMissing(undefined);
    setFailed(undefined);
    if (!key) return;
    const current = session.getSnapshot().document.sequence!;
    const controller = new AbortController();
    const { signal } = controller;
    const view = workspace.sequenceMedia.bind(current, signal);
    async function read() {
      const currentVideo = await firstSequenceVideo(current, view, signal);
      signal.throwIfAborted();
      if (!currentVideo) {
        setMissing(key);
        return;
      }
      const { source, file, url, history, index } = currentVideo;
      const facts = parseReviewSource(source);
      if (!facts || 'url' in file) throw Error('project-unavailable');
      const first =
        'file' in project && sameReviewValue(source, project.sequenceSource) ? project : null;
      const [physical, data] = await Promise.all([index(signal), first ?? history(signal)]);
      signal.throwIfAborted();
      const resource = first ?? {
        ...workspace,
        file,
        url,
        source: facts,
        sequenceSource: source,
        telemetry: data.telemetry,
        ...(data.historyProject ? { historyProject: data.historyProject } : {}),
      };
      setMaterial({ key, resource, index: physical });
    }
    void read().catch(() => {
      if (!signal.aborted) setFailed(key);
    });
    return () => controller.abort();
  }, [workspace, project, session, key]);
  const usable =
    material?.key === key &&
    videos.some((source) => sameReviewValue(source, material.resource.sequenceSource))
      ? material
      : null;
  const id = usable?.resource.sequenceSource?.id;
  const canvas = state.snapshot.workspace.source;
  const audio = state.document.advancedContent.audio;
  const index = useMemo(() => {
    if (!usable || !id) return null;
    const effective = effectiveSequence(sequence, mode);
    const physical = usable.index;
    return {
      ...physical,
      physical,
      originalId: id,
      width: canvas.width,
      height: canvas.height,
      duration: sequenceDuration(effective, audio),
      boundaries: sequenceBoundaries(effective, id, physical.boundaries),
    };
  }, [usable, id, sequence, mode, canvas.width, canvas.height, audio]);
  const exporter = useReviewExportSettings(
    index,
    admission
      ? { ...advanced, ui: { ...advanced.ui, mode: 'advanced', modeSelectionPending: false } }
      : advanced
  );
  const [audioAssets] = useReviewAudioAssets();
  const ready =
    !key || missing === key || (!!index && !!exporter.index && !exporter.checkingCodecs);
  const started = useRef(false);
  useEffect(() => {
    if (admission) {
      if (key && failed === key) admission.reject(Error('project-unavailable'));
      else if (ready) admission.resolve();
    } else if (!started.current) {
      started.current = true;
      if (advanced.ui.modeSelectionPending || advanced.ui.mode !== 'advanced') setMode('advanced');
    }
  }, [admission, key, failed, ready, advanced.ui, setMode]);
  const live = useRef<{ context: OutputContext | null; busy: boolean }>({
    context: null,
    busy: true,
  });
  useLayoutEffect(() => {
    live.current = {
      context: usable && index ? { resource: usable.resource, exporter, audioAssets } : null,
      busy: pending,
    };
  });
  const [active, setActive] = useState(false);
  useEffect(() => {
    if (!admission && ready && advanced.ui.mode === 'advanced' && !advanced.ui.modeSelectionPending)
      setActive(true);
  }, [admission, ready, advanced.ui]);
  useLayoutEffect(() => {
    if (!active) return;
    return bindGalleryAgentSession(
      session,
      () => !live.current.busy,
      () => {
        const current = live.current.context;
        const sequence = session.getSnapshot().document.sequence;
        if (
          !current ||
          !sequence?.sources.some((item) => sameReviewValue(item, current.resource.sequenceSource))
        )
          throw Error('unavailable');
        return current;
      },
      undefined,
      workspace
    );
  }, [session, active, workspace]);
  return null;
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
