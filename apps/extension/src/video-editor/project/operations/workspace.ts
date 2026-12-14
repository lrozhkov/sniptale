import { ensureNativeEditingRootAvailable } from '../../../workflows/sync-transfer/editing-admission';
import { loadVideoReviewSource } from '../../../workflows/video-review/source';
import type { LibraryProjectBinding } from '../../../composition/persistence/projects/known-library-source';
import {
  reviewProjectBookendReferences,
  type ReviewProjectBookendResource,
} from '../../../features/video/review/project-presentation';
import { verifyReviewAnnotationEffectSnapshot } from '../../../features/video/review/annotation-effects/validation';
import type { ReviewAnnotationEffectSnapshot } from '../../../features/video/review/annotation-effects/types';
import type { VideoProjectEffectSnapshot } from '../../../features/video/project/effect-instance/types';
import {
  VideoWorkspaceError,
  type VideoReviewOriginalIdentity,
  type VideoWorkspaceSnapshot,
} from '../../../composition/persistence/review-workspaces/contracts';
import {
  replayReviewHistory,
  reviewDocumentBaseline,
} from '../../../features/video/review/document';
import { planReviewProjectConversion } from '../../../features/video/review/project-conversion';
import { resolveQuickEditEffectiveEdits } from '../../../features/video/review/advanced/effective';
import { buildReviewAudioTimeMap } from '../../../features/video/review/timeline';
import type { ReviewProjectCameraResource } from '../../../features/video/review/project-camera';
import { assertImportableProjectAssetFile } from './import-validation';
import { PROJECT_ASSET_VIDEO_MIME_TYPES } from '../../../features/media-hub/project-assets';
import {
  prepareReviewProjectVoiceSnapshots,
  type ReviewProjectAudioResources,
} from '../../../features/video/review/project-audio';
import type { QuickEditUiState } from '../../../features/video/review/advanced/types';
import type { ReviewDocument } from '../../../features/video/review/types';
import { loadAudioMetadata, loadImageMetadata, loadVideoMetadata } from '../media-metadata';
import {
  reviewProjectSceneImageReferences,
  type ReviewProjectSceneImageResource,
} from '../../../features/video/review/project-scene';
import { prepareBackgroundImage } from '../../../workflows/background-images/intake';
import { prepareStaticLogo } from '../../../workflows/background-images/static-logo';
import { buildMaterialPlacement } from '../state/insertion/material-plan';
import { syncProjectDuration } from '../../../features/video/project/timeline/basics';
import { projectRecordingObservationClock } from '../../../features/video/project/observation-clock';
import { readVideoWorkspace } from '../../../composition/persistence/review-workspaces/store';
import { applyRecordingReviewInteractions } from '../../../features/video/review/standalone-interactions';
import {
  createEmptyVideoProject,
  createVideoProjectFromRecording,
  createVideoProjectAsset,
  createVideoProjectTrack,
} from '../../../features/video/project/factories/creation';
import { parseHydratableVideoProject } from '../../../features/video/project/validation/root';
import type { RecordingSidecarVideoProjectInput } from '../../../features/video/project/factories/recording-sidecar';
import { getRecordingTelemetry } from '../../../composition/persistence/recordings/telemetry';
import { getRecording } from '../../../composition/persistence/recordings/index';
import {
  getVideoProject,
  getVideoProjectWorkspace,
  getProjectAsset,
} from '../../../composition/persistence/projects/index';
import {
  type VideoProjectWorkspaceReadResult,
  resolveVideoProjectReadResult,
} from '../../../composition/persistence/projects/contracts';
import { commitVideoProjectWorkspaceMutation } from '../../../composition/persistence/projects/index-mutations';
import { translate } from '../../../platform/i18n';
import { buildWebcamRecordingId } from '@sniptale/runtime-contracts/video/types/sidecar';
import {
  VideoProjectTrackRole,
  type VideoProject,
  type VideoProjectAsset,
} from '../../../features/video/project/types';
import { ensureRecordingAssets, ensureLibraryMediaAssets } from './assets';
import {
  normalizeRecordingActionEventsToProjectSpace,
  normalizeRecordingCursorTrackToProjectSpace,
} from './telemetry';

type OpenedVideoProjectWorkspace = Extract<VideoProjectWorkspaceReadResult, { status: 'ready' }>;

/** New roots carry the exact publication ACK; no later read can adopt a replacement identity. */
async function commitNewProject(
  project: VideoProject,
  options: Pick<
    Parameters<typeof commitVideoProjectWorkspaceMutation>[1],
    'expectedReviewWorkspace' | 'expectedReviewOriginal' | 'libraryBindings'
  > = {}
): Promise<OpenedVideoProjectWorkspace> {
  const committed = await commitVideoProjectWorkspaceMutation(project, {
    ...options,
    expectedProject: null,
    expectedWorkspaceRevision: null,
  });
  return {
    status: 'ready',
    project: committed.project,
    workspaceRevision: committed.workspaceRevision,
    history: { status: 'absent' },
  };
}

/** Carries a safe refusal category across the operation-to-bootstrap boundary. */
export class ReviewProjectTransferError extends Error {
  constructor(
    readonly reason:
      | 'timing'
      | 'joins'
      | 'overlays'
      | 'resources'
      | 'settings'
      | 'changed'
      | 'invalid'
      | 'video'
      | 'audio'
      | 'image'
      | 'camera'
      | 'motion'
      | 'annotations'
      | 'interactions',
    message = 'Review project settings cannot be transferred.'
  ) {
    super(message);
    this.name = 'ReviewProjectTransferError';
  }
}

async function buildRecordingSourceProject(
  asset: VideoProjectAsset,
  entry: NonNullable<Awaited<ReturnType<typeof getRecording>>>,
  sourceRecordingId: string,
  sidecarVideos: RecordingSidecarVideoProjectInput[]
): Promise<VideoProject> {
  const metadata = asset.metadata;
  const duration = metadata.duration;
  if (duration === null || !Number.isFinite(duration) || duration <= 0)
    throw new Error('Recording video metadata is unavailable.');
  const rawTelemetry = await getRecordingTelemetry(sourceRecordingId);
  const telemetry = rawTelemetry ? projectRecordingObservationClock(rawTelemetry) : undefined;
  const normalizedTelemetryParams = {
    captureMode: telemetry?.captureMode ?? null,
    displaySurface: telemetry?.displaySurface ?? null,
    projectHeight: metadata.height,
    projectWidth: metadata.width,
    viewport: telemetry?.viewport ?? null,
  };

  return createVideoProjectFromRecording({
    recordingId: sourceRecordingId,
    filename: entry.filename,
    width: metadata.width,
    height: metadata.height,
    duration,
    mimeType: metadata.mimeType,
    size: entry.size,
    hasAudio: metadata.hasAudio,
    audioPeaks: metadata.audioPeaks,
    asset,
    sidecarVideos,
    ...(telemetry
      ? { recordingSignals: rawTelemetry?.recordingEvents ? [] : telemetry.signals }
      : {}),
    ...(telemetry?.actionEvents === undefined
      ? {}
      : {
          sourceNormalizedActionEvents: normalizeRecordingActionEventsToProjectSpace(
            rawTelemetry?.recordingEvents ? [] : telemetry.actionEvents,
            normalizedTelemetryParams
          ),
        }),
    ...(telemetry?.cursorTrack === undefined
      ? {}
      : {
          cursorTrack: normalizeRecordingCursorTrackToProjectSpace(
            telemetry.cursorTrack,
            normalizedTelemetryParams
          ),
        }),
    ...(rawTelemetry?.cursorTrajectory ? { cursorTrajectory: rawTelemetry.cursorTrajectory } : {}),
    ...(rawTelemetry?.recordingEvents ? { recordingEvents: rawTelemetry.recordingEvents } : {}),
  });
}

async function buildRecordingProject(
  asset: VideoProjectAsset,
  entry: NonNullable<Awaited<ReturnType<typeof getRecording>>>,
  sourceRecordingId: string,
  sidecarVideos: RecordingSidecarVideoProjectInput[]
): Promise<VideoProject> {
  const project = await buildRecordingSourceProject(asset, entry, sourceRecordingId, sidecarVideos);
  const metadata = asset.metadata;
  const duration = metadata.duration!;
  const snapshot = await readVideoWorkspace(`recording:${sourceRecordingId}`);
  if (!snapshot) return project;
  const { source, sourceAssetId } = snapshot.workspace;
  if (
    sourceAssetId !== entry.assetId ||
    source.size !== entry.size ||
    source.mimeType !== metadata.mimeType ||
    source.width !== metadata.width ||
    source.height !== metadata.height ||
    Math.abs(source.duration - duration) > 0.001
  )
    throw new Error('Review interaction source has changed.');
  return applyRecordingReviewInteractions(project, sourceRecordingId, snapshot.workspace.advanced);
}

function buildWebcamSidecarVideo(
  asset: VideoProjectAsset,
  sourceRecordingId: string
): RecordingSidecarVideoProjectInput {
  return {
    recordingId: buildWebcamRecordingId(sourceRecordingId),
    filename: asset.name,
    width: asset.metadata.width,
    height: asset.metadata.height,
    duration: asset.metadata.duration ?? 0.1,
    mimeType: asset.metadata.mimeType,
    size: asset.metadata.size,
    asset,
    trackRole: VideoProjectTrackRole.CAMERA,
  };
}

/**
 * Creates a new project seeded from an existing recording entry.
 */
async function createProjectFromRecordingId(
  sourceRecordingId: string
): Promise<OpenedVideoProjectWorkspace> {
  const entry = await getRecording(sourceRecordingId);

  if (!entry) {
    throw new Error(
      [
        translate('videoEditor.app.recordingNotFoundPrefix'),
        sourceRecordingId,
        translate('videoEditor.app.recordingNotFoundSuffix'),
      ].join('')
    );
  }

  const assets = await ensureRecordingAssets(createEmptyVideoProject(), sourceRecordingId);
  const asset = assets[0]!;
  const sidecarVideos = assets
    .slice(1)
    .map((camera) => buildWebcamSidecarVideo(camera, sourceRecordingId));
  const nextProject = await buildRecordingProject(asset, entry, sourceRecordingId, sidecarVideos);
  return commitNewProject(nextProject);
}

/** Resolve existing immutable media before the new root claims its references. */
async function prepareReviewResources(
  project: VideoProject,
  document: ReviewDocument,
  mode: QuickEditUiState['mode'],
  snapshots: readonly ReviewAnnotationEffectSnapshot[],
  sourceDuration: number
): Promise<{
  annotations: VideoProjectEffectSnapshot[];
  audio?: ReviewProjectAudioResources;
  images: readonly ReviewProjectSceneImageResource[];
  bookends: readonly ReviewProjectBookendResource[];
  camera?: ReviewProjectCameraResource;
}> {
  const annotations: VideoProjectEffectSnapshot[] = [];
  const signal = new AbortController().signal;
  for (const id of new Set(
    document.advancedContent.annotationEffects?.instances.map((entry) => entry.snapshotId)
  )) {
    const retained = snapshots.find((entry) => entry.id === id);
    const verified = await verifyReviewAnnotationEffectSnapshot(
      retained,
      async (reference) => {
        const assetId = reference.slice('project-asset:'.length);
        const result = await getProjectAsset(assetId);
        return result?.status === 'ready' && result.entry.id === assetId
          ? result.entry.file
          : undefined;
      },
      signal
    );
    annotations.push({
      ...verified.snapshot,
      assets: verified.assets.map(({ assetId: _reference, ...asset }) => asset),
    });
  }
  const audio = document.advancedContent.audio;
  const audioSourceEnds = new Map<string, number>();
  const takes = [...audio.voiceover, ...audio.music];
  for (const take of takes) {
    audioSourceEnds.set(
      take.assetId,
      Math.max(audioSourceEnds.get(take.assetId) ?? 0, take.sourceOffset + take.duration)
    );
  }
  for (const replacement of [
    ...takes.flatMap((take) => take.transcript?.replacements ?? []),
    ...(audio.originalSpeech?.transcript.replacements ?? []),
  ]) {
    audioSourceEnds.set(
      replacement.assetId,
      Math.max(audioSourceEnds.get(replacement.assetId) ?? 0, replacement.duration)
    );
  }
  const audioIds = new Set(audioSourceEnds.keys());
  const imageIds = new Set(reviewProjectSceneImageReferences(document.advancedContent));
  const bookendReferences = reviewProjectBookendReferences(document.advancedContent.presentation);
  const bookendIds = new Set([...bookendReferences.images, ...bookendReferences.videos]);
  const presentation = document.advancedContent.presentation;
  const bookendMedia = [
    presentation?.intro.image,
    presentation?.intro.video,
    presentation?.outro.image,
    presentation?.outro.video,
  ];
  const bookends: ReviewProjectBookendResource[] = [];
  const cameraId = document.advancedContent.webcam?.assetId;
  let camera: ReviewProjectCameraResource | undefined;
  const audioAssets: ReviewProjectAudioResources['assets'][number][] = [];
  const images: ReviewProjectSceneImageResource[] = [];
  for (const id of new Set([
    ...audioIds,
    ...imageIds,
    ...bookendIds,
    ...(cameraId ? [cameraId] : []),
  ])) {
    const bookendName = bookendMedia.find(
      (media) => media?.assetId === id && media.filename
    )?.filename;
    const image = imageIds.has(id) || bookendReferences.images.includes(id);
    const video = id === cameraId || bookendReferences.videos.includes(id);
    const unavailable = () => {
      const role =
        id === cameraId ? 'camera' : bookendIds.has(id) ? 'bookend' : image ? 'image' : 'audio';
      return new ReviewProjectTransferError(
        role === 'bookend' ? 'resources' : role,
        `Review ${role} resource is unavailable.`
      );
    };
    if (Number(image) + Number(video) + Number(audioIds.has(id)) > 1)
      throw new ReviewProjectTransferError('invalid', 'Review resource roles conflict.');
    if (!id.startsWith('project-asset:') || id.length <= 'project-asset:'.length)
      throw unavailable();
    const projectAssetId = id.slice('project-asset:'.length);
    const result = await getProjectAsset(projectAssetId);
    if (!result || result.status !== 'ready' || result.entry.id !== projectAssetId)
      throw unavailable();
    if (video) {
      const file = result.entry.file;
      const mimeType = file.type.toLowerCase().split(';', 1)[0]?.trim();
      if (!PROJECT_ASSET_VIDEO_MIME_TYPES.some((type) => type === mimeType)) throw unavailable();
      await assertImportableProjectAssetFile(file, 'VIDEO');
      const metadata = await loadVideoMetadata(file);
      if (
        metadata.mimeType.toLowerCase().split(';', 1)[0]?.trim() !== mimeType ||
        result.entry.mimeType.toLowerCase().split(';', 1)[0]?.trim() !== mimeType ||
        metadata.size !== result.entry.size
      )
        throw unavailable();
      const admittedAsset = createVideoProjectAsset(
        bookendName ??
          (file.name && file.name !== projectAssetId
            ? file.name
            : translate(
                id === cameraId
                  ? 'gallery.videoReview.webcam'
                  : 'gallery.videoReview.presentationBookend'
              )),
        'VIDEO',
        { kind: 'project-asset', projectAssetId },
        metadata
      );
      if (bookendIds.has(id)) {
        const { inspectReviewPresentationVideo } =
          await import('../../../workflows/video-review/presentation-admission');
        const slots = [
          document.advancedContent.presentation?.intro.video,
          document.advancedContent.presentation?.outro.video,
        ];
        const muted = slots
          .filter((slot) => slot?.assetId === id)
          .every((slot) => slot?.audio.muted);
        const verified = await inspectReviewPresentationVideo(file, signal, { muted });
        bookends.push({ reviewAssetId: id, asset: admittedAsset, source: verified.source });
      }
      if (id === cameraId)
        camera = {
          reviewAssetId: id,
          asset: admittedAsset,
          track: {
            ...createVideoProjectTrack(
              translate('gallery.videoReview.webcam'),
              Math.min(0, ...project.tracks.map((track) => track.order)) - 1,
              'PRIMARY'
            ),
            role: 'CAMERA',
          },
        };
    } else if (image) {
      const file = result.entry.file;
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw unavailable();
      const admitted =
        document.advancedContent.watermark?.image?.assetId === id
          ? await prepareStaticLogo(file)
          : await prepareBackgroundImage(file);
      if (admitted.type !== file.type || admitted.size !== file.size) throw unavailable();
      if (admitted !== file) {
        const [original, normalized] = await Promise.all([
          file.arrayBuffer(),
          admitted.arrayBuffer(),
        ]);
        const bytes = new Uint8Array(normalized);
        // Admission must describe the immutable bytes referenced by the destination.
        if (!new Uint8Array(original).every((value, index) => value === bytes[index]))
          throw unavailable();
      }

      const metadata = await loadImageMetadata(admitted);
      if (metadata.mimeType !== result.entry.mimeType || metadata.size !== result.entry.size)
        throw unavailable();
      const resource = {
        reviewAssetId: id,
        asset: createVideoProjectAsset(
          bookendName ??
            (file.name && file.name !== projectAssetId
              ? file.name
              : translate(
                  document.advancedContent.watermark?.image?.assetId === id
                    ? 'gallery.videoReview.watermark'
                    : bookendIds.has(id)
                      ? 'gallery.videoReview.presentationBookend'
                      : 'gallery.videoReview.background'
                )),
          'IMAGE',
          { kind: 'project-asset', projectAssetId },
          { ...metadata, duration: null, hasAudio: false, audioPeaks: null }
        ),
      };
      if (imageIds.has(id)) images.push(resource);
      if (bookendIds.has(id)) bookends.push(resource);
    } else {
      const metadata = await loadAudioMetadata(result.entry.file, {
        requiredSourceEnd: audioSourceEnds.get(id) ?? 0,
      });
      const snapshotName = audio.voiceover
        .find((take) => take.assetId === id && take.textSnapshot?.text.trim())
        ?.textSnapshot?.text.trim();
      const filename = result.entry.file.name;
      const name =
        snapshotName && (!filename || [id, projectAssetId, result.entry.assetId].includes(filename))
          ? snapshotName
          : filename || id;
      const asset = createVideoProjectAsset(
        name,
        'AUDIO',
        { kind: 'project-asset', projectAssetId },
        { ...metadata, width: 0, height: 0 }
      );
      audioAssets.push({ reviewAssetId: id, asset: { ...asset, id } });
    }
  }
  return {
    annotations,
    images,
    bookends,
    ...(camera ? { camera } : {}),
    ...(audioIds.size || audio.laneVolumes !== undefined || audio.roleProcessing !== undefined
      ? {
          audio: {
            assets: audioAssets,
            voiceSnapshots: await prepareReviewProjectVoiceSnapshots(
              project.id,
              audio,
              buildReviewAudioTimeMap(
                sourceDuration,
                resolveQuickEditEffectiveEdits(document.edits, mode)
              )
            ),
            tracks: {
              voiceover: createVideoProjectTrack(
                translate('gallery.videoReview.audioVoiceover'),
                project.tracks.length + 1,
                'AUDIO'
              ),
              music: createVideoProjectTrack(
                translate('gallery.videoReview.audioMusic'),
                project.tracks.length + 2,
                'AUDIO'
              ),
              ...(audio.roleProcessing?.sfx || audio.music.some((clip) => clip.role === 'sfx')
                ? {
                    sfx: createVideoProjectTrack(
                      translate('gallery.videoReview.audioSfx'),
                      project.tracks.length + 3,
                      'AUDIO'
                    ),
                  }
                : {}),
              ...(audio.roleProcessing?.ambience ||
              audio.music.some((clip) => clip.role === 'ambience')
                ? {
                    ambience: createVideoProjectTrack(
                      translate('gallery.videoReview.audioAmbience'),
                      project.tracks.length + 4,
                      'AUDIO'
                    ),
                  }
                : {}),
            },
          },
        }
      : {}),
  };
}

function matchesReviewSnapshot(
  snapshot: VideoWorkspaceSnapshot | null,
  aggregateId: string,
  revision: number,
  createdAt: number,
  sourceAssetId: string
): snapshot is VideoWorkspaceSnapshot {
  return (
    !!snapshot &&
    snapshot.workspace.aggregateId === aggregateId &&
    snapshot.workspace.revision === revision &&
    snapshot.workspace.createdAt === createdAt &&
    snapshot.workspace.sourceAssetId === sourceAssetId
  );
}

/** Creates an independent Montage document from the exact selected saved Gallery project. */
async function createProjectFromReview(
  aggregateId: string,
  revision: number,
  createdAt: number,
  sourceAssetId: string,
  original?: VideoReviewOriginalIdentity
): Promise<OpenedVideoProjectWorkspace> {
  let snapshot: VideoWorkspaceSnapshot;
  if (original) {
    await ensureNativeEditingRootAvailable({ rootKind: 'media', rootId: original.mediaId });
    const loaded = await loadVideoReviewSource(
      aggregateId,
      new AbortController().signal,
      original.mediaId
    );
    if (
      loaded.original?.mediaId !== original.mediaId ||
      loaded.original.createdAt !== original.createdAt ||
      loaded.original.generation !== original.generation ||
      loaded.snapshot.workspace.aggregateId !== aggregateId ||
      loaded.snapshot.workspace.revision !== revision ||
      loaded.snapshot.workspace.sourceAssetId !== sourceAssetId
    )
      throw new ReviewProjectTransferError('changed', 'Review original changed before transfer.');
    snapshot = loaded.snapshot;
  } else {
    const saved = await readVideoWorkspace(aggregateId);
    if (!matchesReviewSnapshot(saved, aggregateId, revision, createdAt, sourceAssetId))
      throw new ReviewProjectTransferError('changed', 'Review project changed before transfer.');
    snapshot = saved;
  }
  const document = replayReviewHistory(
    snapshot.workspace.history,
    snapshot.workspace.cursor,
    snapshot.workspace.source,
    reviewDocumentBaseline(snapshot.workspace)
  );
  const name = snapshot.workspace.project?.name;
  const empty = createEmptyVideoProject(
    name,
    snapshot.workspace.source.width,
    snapshot.workspace.source.height
  );
  const libraryBindings: LibraryProjectBinding[] = [];
  const assets = await ensureLibraryMediaAssets(
    empty,
    snapshot.workspace.sourceMediaId ?? aggregateId,
    libraryBindings
  );
  const primary = assets[0];
  if (!primary || (primary.type !== 'VIDEO' && primary.type !== 'RECORDING'))
    throw new ReviewProjectTransferError('video', 'Review video source is unavailable.');
  let seed: VideoProject;
  if (primary.source.kind === 'recording') {
    const recordingId = primary.source.recordingId;
    const entry = await getRecording(recordingId);
    if (!entry || entry.assetId !== snapshot.workspace.sourceAssetId)
      throw new ReviewProjectTransferError(
        'changed',
        'Review video source changed before transfer.'
      );
    seed = await buildRecordingSourceProject(
      primary,
      entry,
      recordingId,
      assets.slice(1).map((asset) => buildWebcamSidecarVideo(asset, recordingId))
    );
  } else {
    seed = syncProjectDuration(
      buildMaterialPlacement({ ...empty, assets }, primary, 0, 'append').project
    );
  }
  const resources = await prepareReviewResources(
    seed,
    document,
    snapshot.workspace.advanced.ui.mode,
    snapshot.workspace.effectSnapshots ?? [],
    snapshot.workspace.source.duration
  );
  const result = planReviewProjectConversion({
    seed,
    name: name ?? primary.name,
    source: snapshot.workspace.source,
    document,
    ui: snapshot.workspace.advanced.ui,
    ...(resources.audio ? { externalAudio: resources.audio } : {}),
    imageAssets: resources.images,
    bookendAssets: resources.bookends,
    annotationSnapshots: resources.annotations,
    shapeNames: {
      rectangle: translate('shared.videoProject.defaultRectangleClipName'),
      ellipse: translate('shared.videoProject.defaultEllipseClipName'),
      line: translate('shared.videoProject.defaultLineClipName'),
      arrow: translate('shared.videoProject.defaultArrowClipName'),
    },
    ...(resources.camera ? { camera: resources.camera } : {}),
  });
  if (result.status !== 'prepared') {
    const issue = result.issues[0];
    const reason = issue && (issue.kind === 'unmapped-content' ? issue.field : issue.kind);
    switch (reason) {
      case 'changed-source':
        throw new ReviewProjectTransferError('changed');
      case 'invalid-document':
        throw new ReviewProjectTransferError('invalid');
      case 'camera-resources':
        throw new ReviewProjectTransferError('camera');
      case 'scene-resources':
        throw new ReviewProjectTransferError('image');
      case 'audio-asset':
      case 'audio-resources':
        throw new ReviewProjectTransferError('audio');
      case 'interaction-source':
      case 'interactionTimeline':
        throw new ReviewProjectTransferError('interactions');
      case 'zoom':
        throw new ReviewProjectTransferError('motion');
      case 'annotationEffects':
        throw new ReviewProjectTransferError('annotations');
      case 'presentation-timing':
        throw new ReviewProjectTransferError('timing');
      case 'presentation-joins':
        throw new ReviewProjectTransferError('joins');
      case 'presentation-overlays':
        throw new ReviewProjectTransferError('overlays');
      case 'presentation-assets':
        throw new ReviewProjectTransferError('resources');
      case undefined:
      default:
        throw new ReviewProjectTransferError('settings');
    }
  }
  if (!original) {
    const latest = await readVideoWorkspace(aggregateId);
    if (!matchesReviewSnapshot(latest, aggregateId, revision, createdAt, sourceAssetId))
      throw new ReviewProjectTransferError('changed', 'Review project changed before transfer.');
  }
  return commitNewProject(result.project, {
    ...(original
      ? { expectedReviewOriginal: { ...original, assetId: sourceAssetId } }
      : { expectedReviewWorkspace: snapshot.workspace }),
    ...(libraryBindings.length ? { libraryBindings } : {}),
  });
}

/**
 * Creates and persists an empty project workspace.
 */
export async function createBlankProject(name?: string): Promise<OpenedVideoProjectWorkspace> {
  const nextProject = createEmptyVideoProject(name);

  return commitNewProject(nextProject);
}

/**
 * Resolves the initial project workspace from the current location params.
 */
export async function loadInitialProjectFromLocation(): Promise<{
  project: VideoProject | null;
  recordingId: string | null;
  workspace: OpenedVideoProjectWorkspace | null;
}> {
  const params = new URLSearchParams(window.location.search);
  const projectId = params.get('project');
  const rootRecordingId = params.get('id');
  const reviewId = params.get('review');
  let workspace: OpenedVideoProjectWorkspace | undefined;
  let recordingId = rootRecordingId;

  if (projectId) {
    workspace = await openPersistedProject(projectId);
  }

  if (!workspace && reviewId !== null) {
    const revisionInput = params.get('reviewRevision');
    const createdInput = params.get('reviewCreatedAt');
    const sourceAssetId = params.get('reviewSourceAssetId');
    const revision =
      revisionInput !== null && /^\d+$/.test(revisionInput) ? Number(revisionInput) : NaN;
    const createdAt =
      createdInput !== null && /^\d+$/.test(createdInput) ? Number(createdInput) : NaN;
    if (
      !reviewId ||
      reviewId.length > 256 ||
      !sourceAssetId ||
      sourceAssetId.length > 256 ||
      !Number.isSafeInteger(revision) ||
      !Number.isSafeInteger(createdAt)
    )
      throw new ReviewProjectTransferError('invalid', 'Review project transfer target is invalid.');
    const originalId = params.get('reviewOriginalId');
    const originalCreatedAtInput = params.get('reviewOriginalCreatedAt');
    const originalGeneration = params.get('reviewOriginalGeneration');
    let original: VideoReviewOriginalIdentity | undefined;
    if (originalId !== null || originalCreatedAtInput !== null || originalGeneration !== null) {
      const originalCreatedAt =
        originalCreatedAtInput !== null && /^\d+$/.test(originalCreatedAtInput)
          ? Number(originalCreatedAtInput)
          : NaN;
      if (
        !originalId ||
        originalId.length > 256 ||
        originalId === reviewId ||
        !Number.isSafeInteger(originalCreatedAt) ||
        originalGeneration === null ||
        originalGeneration.length > 200
      )
        throw new ReviewProjectTransferError(
          'invalid',
          'Review original transfer target is invalid.'
        );
      original = {
        mediaId: originalId,
        createdAt: originalCreatedAt,
        generation: originalGeneration || null,
      };
    }
    try {
      workspace = await createProjectFromReview(
        reviewId,
        revision,
        createdAt,
        sourceAssetId,
        original
      );
    } catch (error) {
      if (!(error instanceof VideoWorkspaceError)) throw error;
      const reasons = {
        conflict: 'changed',
        'changed-source': 'changed',
        'missing-media': 'video',
        invalid: 'invalid',
      } as const;
      throw new ReviewProjectTransferError(reasons[error.code]);
    }
    recordingId = workspace.project.baseRecordingId;
  }

  if (!workspace && rootRecordingId) {
    workspace = await createProjectFromRecordingId(rootRecordingId);
  }

  return {
    project: workspace?.project ?? null,
    recordingId: recordingId ?? workspace?.project.baseRecordingId ?? null,
    workspace: workspace ?? null,
  };
}

export async function openPersistedProject(
  projectId: string
): Promise<OpenedVideoProjectWorkspace> {
  const initial = await getVideoProject(projectId);
  if (initial.status === 'ready' && initial.lifecycle?.trashedAt !== undefined)
    throw new Error('Video project is unavailable.');
  if (!resolveVideoProjectReadResult(initial))
    throw new Error(
      [
        translate('videoEditor.app.projectNotFoundPrefix'),
        projectId,
        translate('videoEditor.app.projectNotFoundSuffix'),
      ].join('')
    );
  await ensureNativeEditingRootAvailable({ rootKind: 'video-project', rootId: projectId });
  const result = await getVideoProjectWorkspace(projectId);
  const storedProject = resolveVideoProjectReadResult(result);
  const persistedProject = storedProject ? parseHydratableVideoProject(storedProject) : null;
  if (result.status !== 'ready' || !persistedProject || result.lifecycle?.trashedAt !== undefined)
    throw new Error('Video project is unavailable.');
  if (result.lifecycle?.storageClass !== 'temporary')
    return { ...result, project: persistedProject };
  const committed = await commitVideoProjectWorkspaceMutation(persistedProject, {
    expectedProject: result.project,
    expectedWorkspaceRevision: result.workspaceRevision,
  });
  return {
    status: 'ready',
    project: committed.project,
    workspaceRevision: committed.workspaceRevision,
    history: result.history,
  };
}

/** Copies the editable document; immutable media references remain shared and reference-counted. */
export async function copyProject(
  project: VideoProject,
  name: string
): Promise<OpenedVideoProjectWorkspace> {
  const copy = structuredClone(project);
  copy.id = crypto.randomUUID();
  copy.name = name;
  copy.createdAt = Date.now();
  copy.updatedAt = copy.createdAt;
  return commitNewProject(copy);
}
