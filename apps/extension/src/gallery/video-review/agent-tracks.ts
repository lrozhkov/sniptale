import type { QuickEditAdvancedContent } from '../../features/video/review/advanced/types';
import { durationOf, equalAdvancedContentValue } from '../../features/video/review/document';
import {
  addressableTrack,
  agentSequenceView,
  sequenceClipTargets,
  sequenceEdits,
  publicSequenceEdits,
} from './agent-sequence-edit';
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
import { availableFiles, bundledFonts, selectFont } from '../../workflows/fonts/catalog';
import {
  reviewTrackEnabled,
  reviewTrackOutputVisible,
} from '../../features/video/review/advanced/track-controls';
import { applyBeatGrid } from '../../features/video/audio/rhythm';
import { analyzeBeatWindow } from '../../workflows/video-review/waveform';
import { resolveReviewAssetBytes } from '../../workflows/video-review/asset-bytes';
import { address, inspectReviewObjects } from '../../features/video/review/agent-objects';
import {
  effectiveCueStyles,
  publicCaptionTracks,
  readTrackValue,
} from '../../features/video/review/track-editing';
import {
  editorLockableTracks,
  editorOutputSwitches,
  editorTrackSwitches,
  type EditingRequest,
} from '@sniptale/runtime-contracts/video/editing';
import { createReviewRecordingHistorySource } from '../../workflows/video-review/recording-review';
import { projectReviewTelemetry } from '../../features/video/review/telemetry';
import { isSequenceVideo } from '../../features/video/review/source-identity';
import { reviewActionAudioTarget } from '../../features/video/review/action-audio';
import { isReviewClick } from '../../features/video/review/click-animation';
import { isReviewKey } from '../../features/video/review/key-animation';
import type { LoadedReview } from '../../composition/video-review/use-session';

type Read = Extract<EditingRequest, { type: 'tracks.read' }>;
type Session = LoadedReview['session'];

async function catalogValue(
  catalog: Exclude<NonNullable<Read['catalog']>, { kind: 'objects' | 'beats' | 'captured' }>
) {
  if (catalog.kind === 'fonts') {
    // The full picker also enumerates installed system faces, outside the editor grant.
    const files = await availableFiles().catch(() => []);
    return [...bundledFonts, ...files].flatMap((entry) => {
      const { id, family, style, source, minWeight, maxWeight, italic } = entry;
      const portable = entry.source === 'bundled' || (entry.embedding && !!entry.license.trim());
      if (catalog.portable && !portable) return [];
      return [{ id, family, style, source, minWeight, maxWeight, italic, portable }];
    });
  }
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

/** General patches cannot create, replace or remove a measured correction. */
export function checkAgentPeakChanges(
  before: QuickEditAdvancedContent,
  after: QuickEditAdvancedContent
) {
  if (!equalAdvancedContentValue(before.audio.peakReduction, after.audio.peakReduction))
    throw Error('protected-peaks');
}

/** A margin edit must work even when a previously chosen file has since disappeared. */
export function checkAgentCaptionFiles(
  before: QuickEditAdvancedContent,
  after: QuickEditAdvancedContent,
  authorize: () => void
) {
  const needed = new Set<string>();
  const check = (prior?: string, font?: string) => {
    if (font?.startsWith('face-file-') && font !== prior) needed.add(font);
  };
  check(before.captions?.style.font, after.captions?.style.font);
  if (before.text !== after.text && after.text) {
    const previous = effectiveCueStyles(before);
    for (const cue of after.text.fragments) check(previous.get(cue.id)?.font, cue.style?.font);
  }
  if (!needed.size) return;
  return verifyCaptionFiles(needed, authorize);
}

async function verifyCaptionFiles(needed: ReadonlySet<string>, authorize: () => void) {
  authorize();
  const entries = await availableFiles().catch(() => []);
  authorize();
  for (const id of needed) {
    const file = entries.find((entry) => entry.id === id);
    if (!file) throw Error('font-unavailable');
    // Match the inspector's strict file read even when the profile still has cached metadata.
    const selected = await selectFont(file, false).catch(() => null);
    authorize();
    if (!selected) throw Error('font-unavailable');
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
    editorLockableTracks.map((track) => [track, ui.lockedTracks?.[track] === true])
  );
  const enabled = Object.fromEntries(
    editorTrackSwitches.map((track) => [
      track,
      track === 'audio' ? ui.tracks.audio : reviewTrackEnabled(ui, track),
    ])
  );
  const advanced = { ...document.advancedContent, ui };
  const outputVisible = Object.fromEntries(
    editorOutputSwitches.map((track) => [track, reviewTrackOutputVisible(advanced, track)])
  );
  const switches = { projectId: workspace.aggregateId, enabled, locked, outputVisible };
  if (request.catalog?.kind === 'captured') {
    if (request.path || !capture) throw Error('invalid-request');
    const { sourceId, start } = request.catalog;
    const source = document.sequence?.sources.find(
      (item) => isSequenceVideo(item) && (sourceId === undefined || item.id === sourceId)
    );
    if (sourceId !== undefined && !source) throw Error('missing-source');
    const value = await capturedReferences(
      capture,
      start ?? 0,
      source?.duration ?? workspace.source.duration
    );
    return { ...switches, value };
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
    return { ...switches, value: { ...result, beatMarkers } };
  }
  // Apply the same projection before direct path reads and object catalog traversal.
  const { peakReduction: _private, ...audio } = document.advancedContent.audio;
  const advancedContent = { ...document.advancedContent, audio };
  if (request.catalog?.kind === 'objects') {
    // Synthetic timeline objects use the original clock. Do not apply their speed
    // a second time to other objects already on the composed result timeline.
    const { id } = request.catalog;
    const sequence = !id || id.startsWith('edits/') ? document.sequence : undefined;
    const sourceId = sequence && addressableTrack(sequence)?.clips[0]?.sourceId;
    const source = sequence?.sources.find((item) => item.id === sourceId);
    const value = inspectReviewObjects(
      { ...document, advancedContent, edits: source ? sequenceEdits(document) : document.edits },
      id,
      request.catalog.at,
      source?.duration ?? durationOf(document, workspace.source),
      workspace.source
    );
    return { ...switches, value };
  }
  const data = request.catalog
    ? await catalogValue(request.catalog)
    : {
        ...advancedContent,
        ...publicCaptionTracks(advancedContent),
        annotations: document.annotations,
        canvasComments: document.canvasComments,
        edits: publicSequenceEdits(document),
        sequence: document.sequence ? agentSequenceView(document.sequence) : null,
        ...(document.sequence && { clips: sequenceClipTargets(document.sequence) }),
      };
  const value =
    !request.catalog && request.path?.length === 1 && request.path[0] === 'canvas'
      ? (document.advancedContent.canvas ?? null)
      : readTrackValue(data, request.path ?? []);
  return {
    ...switches,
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
