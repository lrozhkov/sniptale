import { reviewLockableTracks } from '../../features/video/review/advanced/types';
import { durationOf } from '../../features/video/review/document';
import { sequenceClipTargets, sequenceEdits } from './agent-sequence-edit';
import {
  audioEffectKinds,
  getAudioEffectDefinition,
} from '../../features/video/audio/effects/catalog';
import { AUDIO_PROCESSING_MAX_EFFECTS } from '@sniptale/runtime-contracts/audio-effects';
import { importAnimationArtifact } from '../../features/video/project/effect-bundle';
import {
  createTransientAnimationCatalog,
  getEffectBundle,
  listEffectBundles,
} from '../../composition/persistence/effect-bundles';
import { readVerifiedCatalogDocument } from '../../features/video/project/effect-instance/catalog-reader';
import {
  createGlTransitionSelection,
  glTransitionControls,
  GL_TRANSITIONS,
} from '../../features/video/project/transition/gl-catalog';
import { applyReviewAnnotationCatalogDocument } from '../../workflows/video-review/annotation-acquisition';
import { reviewTrackEnabled } from '../../features/video/review/advanced/track-controls';
import { applyBeatGrid } from '../../features/video/audio/rhythm';
import { analyzeBeatWindow } from '../../workflows/video-review/waveform';
import { resolveReviewAssetBytes } from '../../workflows/video-review/asset-bytes';
import { address, inspectReviewObjects } from '../../features/video/review/agent-objects';
import { readTrackValue } from '../../features/video/review/track-editing';
import {
  editorTrackSwitches,
  type EditingRequest,
} from '@sniptale/runtime-contracts/video/editing';
import { createReviewRecordingHistorySource } from '../../workflows/video-review/recording-review';
import { projectReviewTelemetry } from '../../features/video/review/telemetry';
import { reviewActionAudioTarget } from '../../features/video/review/action-audio';
import { isReviewClick } from '../../features/video/review/click-animation';
import { isReviewKey } from '../../features/video/review/key-animation';
import type { LoadedReview } from '../../composition/video-review/use-session';

type Read = Extract<EditingRequest, { type: 'tracks.read' }>;
type Session = LoadedReview['session'];

async function catalogValue(
  catalog: Exclude<NonNullable<Read['catalog']>, { kind: 'objects' | 'beats' | 'captured' }>
) {
  if (catalog.kind === 'audio-effects')
    return {
      roles: ['voiceover', 'music', 'sfx', 'ambience'],
      pitch: { min: -12, max: 12, unit: 'semitones' },
      denoise: 'boolean',
      maxEffects: AUDIO_PROCESSING_MAX_EFFECTS,
      effects: audioEffectKinds.map((kind) => ({
        kind,
        parameters: getAudioEffectDefinition(kind).parameters.map(
          ({ address: _, ...parameter }) => parameter
        ),
      })),
    };
  if (catalog.kind === 'transitions') {
    if (!catalog.name) return GL_TRANSITIONS.map((t) => t.name);
    const entry = GL_TRANSITIONS.find((t) => t.name === catalog.name);
    if (!entry) throw new Error('missing-transition');
    return {
      selection: createGlTransitionSelection(entry.name),
      controls: glTransitionControls(entry).controls,
    };
  }
  if (catalog.kind === 'animation') {
    const item = await getEffectBundle(catalog.packId);
    if (!item?.enabled) throw new Error('missing-animation');
    const { document, catalogDocument } = await readVerifiedCatalogDocument(
      item,
      catalog.documentId
    );
    return {
      controls: document.controls,
      presets: catalogDocument.presetPreferences,
      sha256: catalogDocument.sha256,
    };
  }
  const items = await listEffectBundles();
  return items.flatMap((item) =>
    item.status === 'ready' && item.enabled
      ? item.entry.documents
          .filter((d) => d.enabled !== false)
          .map((d) => ({
            packId: item.packId,
            documentId: d.id,
            sha256: d.sha256,
            label: item.label,
          }))
      : []
  );
}

type CaptureSource = Pick<LoadedReview, 'telemetry' | 'historyProject'> & { signal: AbortSignal };

async function capturedReferences(input: CaptureSource, start: number, duration: number) {
  input.signal.throwIfAborted();
  const { telemetry, historyProject } = input;
  if (!telemetry) return [];
  const range = { start, end: Math.min(duration, start + 16) };
  if (start >= duration) return [];
  if (
    telemetry.recordingEvents &&
    (!historyProject ||
      !telemetry.recordingEvents.finalized ||
      telemetry.recordingEvents.state !== 'complete')
  )
    throw Error('history-unavailable');
  const reader =
    telemetry.recordingEvents && historyProject
      ? createReviewRecordingHistorySource(historyProject, telemetry, undefined, {
          includeCursor: false,
        })
      : undefined;
  try {
    const facts = reader
      ? (await reader.read(start, range, input.signal)).telemetry
      : { ...telemetry, cursorTrack: null };
    input.signal.throwIfAborted();
    const { markers } = projectReviewTelemetry(facts, duration);
    return markers.flatMap((marker) => {
      if (marker.start < start || marker.start >= range.end) return [];
      const target = reviewActionAudioTarget(marker);
      if (!target) return [];
      // Only public editing references. Never return event contents, labels or pointer paths.
      return [
        {
          ref: target.ref,
          family: target.family,
          start: marker.start,
          end: marker.end,
          visual: (isReviewClick(marker) && !!marker.focusPoint) || isReviewKey(marker),
        },
      ];
    });
  } finally {
    reader?.dispose();
  }
}

export async function inspectTracks(
  state: ReturnType<Session['getSnapshot']>,
  request: Read,
  analysis?: { signal: AbortSignal; retained: (assetId: string) => Promise<boolean> },
  capture?: CaptureSource
) {
  const {
    document,
    snapshot: { workspace },
  } = state;
  const ui = workspace.advanced.ui;
  const locked = Object.fromEntries(
    reviewLockableTracks.map((track) => [track, ui.lockedTracks?.[track] === true])
  );
  const enabled = Object.fromEntries(
    editorTrackSwitches.map((track) => [
      track,
      track === 'audio' ? ui.tracks.audio : reviewTrackEnabled(ui, track),
    ])
  );
  if (request.catalog?.kind === 'captured') {
    if (request.path || !capture) throw Error('invalid-request');
    const value = await capturedReferences(
      capture,
      request.catalog.start ?? 0,
      document.sequence?.sources.find((item) => item.width > 0)?.duration ??
        workspace.source.duration
    );
    return { projectId: workspace.aggregateId, enabled, locked, value };
  }
  if (request.catalog?.kind === 'beats') {
    const { id, start } = request.catalog;
    const music = document.advancedContent.audio.music;
    const clip = music.find((item) => address(['audio', 'music', '@' + item.id]) === id);
    if (
      !analysis ||
      !clip ||
      !clip.assetId.startsWith('project-asset:') ||
      clip.dormant ||
      !enabled['music'] ||
      request.path
    )
      throw Error('missing-item');
    const from = start ?? clip.sourceOffset;
    const end = clip.sourceOffset + clip.duration;
    if (from < clip.sourceOffset || from >= end) throw Error('invalid-range');
    if (!(await analysis.retained(clip.assetId))) throw Error('missing-item');
    analysis.signal.throwIfAborted();
    const file = await resolveReviewAssetBytes(clip.assetId);
    if (!file) throw Error('asset-missing');
    const result = await analyzeBeatWindow(file, from, end, analysis.signal);
    const beat = result.estimate;
    const beatMarkers = beat ? applyBeatGrid([], from, result.end, beat.first, beat.bpm) : null;
    return { projectId: workspace.aggregateId, enabled, locked, value: { ...result, beatMarkers } };
  }
  if (request.catalog?.kind === 'objects') {
    const value = inspectReviewObjects(
      document,
      request.catalog.id,
      request.catalog.at,
      durationOf(document, workspace.source),
      workspace.source
    );
    return { projectId: workspace.aggregateId, enabled, locked, value };
  }
  const data = request.catalog
    ? await catalogValue(request.catalog)
    : {
        ...document.advancedContent,
        annotations: document.annotations,
        canvasComments: document.canvasComments,
        edits: sequenceEdits(document),
        ...(document.sequence && { clips: sequenceClipTargets(document.sequence) }),
      };
  const value =
    !request.catalog && request.path?.length === 1 && request.path[0] === 'canvas'
      ? (document.advancedContent.canvas ?? null)
      : readTrackValue(data, request.path ?? []);
  return {
    projectId: workspace.aggregateId,
    enabled,
    locked,
    value: JSON.parse(JSON.stringify(value ?? null)) as unknown,
  };
}

type AnimationEdit = Extract<
  Extract<EditingRequest, { type: 'timeline.edit' }>['edit'],
  { kind: 'animation' | 'lottie' }
>;

async function animationSource(edit: AnimationEdit, signal: AbortSignal) {
  if (edit.kind === 'lottie') {
    if (new TextEncoder().encode(edit.json).byteLength > 524288)
      throw new Error('lottie-too-large');
    const result = await importAnimationArtifact(new Blob([edit.json]), { signal });
    signal.throwIfAborted();
    if (!result.ok)
      throw new Error('lottie:' + result.primaryCode.toLowerCase().replaceAll('_', '-'));
    if (result.kind !== 'lottie-json' || result.documents.length !== 1)
      throw new Error('invalid-lottie');
    const catalog = await createTransientAnimationCatalog(result);
    return { catalog, documentId: catalog.documents[0]!.id };
  }
  const catalog = await getEffectBundle(edit.packId);
  const selected = catalog?.documents.find((d) => d.id === edit.documentId);
  if (!catalog || !selected || selected.sha256 !== edit.sha256)
    throw new Error('missing-animation');
  return { catalog, documentId: edit.documentId };
}

export async function insertAnimation(
  session: Session,
  edit: AnimationEdit,
  signal: AbortSignal,
  assertCurrentTarget: () => void
) {
  const { catalog, documentId } = await animationSource(edit, signal);
  signal.throwIfAborted();
  assertCurrentTarget();
  const {
    document: project,
    snapshot: { workspace },
  } = session.getSnapshot();
  const source = workspace.source;
  const plane =
    edit.attachment === 'viewport' ? (project.advancedContent.canvas ?? source) : source;
  return applyReviewAnnotationCatalogDocument({
    session,
    catalog,
    documentId,
    signal,
    assertCurrentTarget,
    start: edit.start,
    end: edit.end,
    plane,
    locale: document.documentElement.lang || 'en',
    ...(edit.attachment ? { attachment: edit.attachment } : {}),
    ...(edit.kind === 'animation' && edit.presetId ? { presetId: edit.presetId } : {}),
    ...(edit.timeDomain === 'result' ? { timeDomain: 'result' } : {}),
  });
}
