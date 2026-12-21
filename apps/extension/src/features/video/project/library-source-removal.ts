import { syncProjectTransitions } from './transition/project';
import { getSceneBackgroundLegacyColor } from './scene/background';
import { materializeVideoProjectCursorSourceObservations } from './cursor-source-observations';
import { reconcileVideoProjectCompositionJoins } from './scene/joins';
import { removeVideoProjectBookendSources } from './scene/bookend-presets';
import { getVideoProjectWatermarkAsset } from './scene/watermark';
import type { VideoProject, VideoProjectAssetSource } from './types';
import { VideoClipTransitionKind } from './types';
import { assertExportReadyVideoProject } from './validation/root';
import { reconcileVideoProjectInteractionSources } from './source-interactions';

function sourceKey(source: VideoProjectAssetSource): string {
  switch (source.kind) {
    case 'library-asset':
      return `library-asset:${source.mediaId}`;
    case 'recording':
      return `recording:${source.recordingId}`;
    case 'project-asset':
      return `project-asset:${source.projectAssetId}`;
    case 'scenario-asset':
      return `scenario-asset:${source.scenarioAssetId}`;
  }
}

/**
 * Removes exact backing-media references without changing unrelated timeline positions.
 * The caller admits deletion of primary workspaces and owns the persisted revision.
 */
export function removeVideoProjectLibrarySources(
  project: VideoProject,
  sources: readonly VideoProjectAssetSource[]
): VideoProject {
  const keys = new Set(sources.map(sourceKey));
  const removedAssetIds = new Set(
    project.assets.filter((asset) => keys.has(sourceKey(asset.source))).map(({ id }) => id)
  );
  if (removedAssetIds.size === 0) return project;
  const removedClipIds = new Set(
    project.clips
      .filter(
        (clip) =>
          ('assetId' in clip && removedAssetIds.has(clip.assetId)) ||
          ((clip.type === 'EFFECT' || clip.type === 'TEXT') &&
            clip.attachment?.kind === 'source' &&
            removedAssetIds.has(clip.attachment.assetId)) ||
          (clip.type === 'EFFECT' &&
            clip.sourceRange?.dormant === true &&
            removedAssetIds.has(clip.sourceRange.assetId))
      )
      .map(({ id }) => id)
  );
  const removedTransitions = (project.transitions ?? []).filter(
    (transition) =>
      removedClipIds.has(transition.leadingClipId) || removedClipIds.has(transition.trailingClipId)
  );
  const removedTransitionIds = new Set(removedTransitions.map(({ id }) => id));
  const clearedIns = new Set(removedTransitions.map(({ trailingClipId }) => trailingClipId));
  const clearedOuts = new Set(removedTransitions.map(({ leadingClipId }) => leadingClipId));
  const clips = project.clips
    .filter(({ id }) => !removedClipIds.has(id))
    .map((clip) => {
      const next = { ...clip };
      if (next.type === 'VIDEO' && (next.sourceStyles || next.disabledFreezes)) {
        const removeImage = (style: import('./scene/source-styles').VideoSourceStyle) => {
          if (!style.background) return style;
          const { sceneBackground: fill } = removeSourceBackground(
            { ...project, sceneBackground: style.background.fill },
            removedAssetIds
          );
          return fill ? { ...style, background: { ...style.background, fill } } : style;
        };
        if (next.sourceStyles) next.sourceStyles = next.sourceStyles.map(removeImage);
        if (next.disabledFreezes)
          next.disabledFreezes = next.disabledFreezes.map((hold) =>
            hold.sourceStyles ? { ...hold, sourceStyles: hold.sourceStyles.map(removeImage) } : hold
          );
      }
      if (
        next.type === 'AUDIO' &&
        next.transcript?.replacements.some((replacement) =>
          removedAssetIds.has(replacement.assetId)
        )
      ) {
        next.transcript = {
          ...next.transcript,
          replacements: next.transcript.replacements.filter(
            (replacement) => !removedAssetIds.has(replacement.assetId)
          ),
        };
      }
      if (
        next.type === 'EFFECT' &&
        next.sourceRange &&
        removedAssetIds.has(next.sourceRange.assetId)
      )
        delete next.sourceRange;
      if (
        next.type === 'SHAPE' &&
        next.embeddedAsset &&
        removedAssetIds.has(next.embeddedAsset.assetId)
      )
        delete next.embeddedAsset;
      if (clearedIns.has(next.id)) next.transitionIn = VideoClipTransitionKind.NONE;
      if (clearedOuts.has(next.id)) next.transitionOut = VideoClipTransitionKind.NONE;
      return next;
    });
  const remainingInstances = new Set(
    clips.flatMap((clip) =>
      clip.type === 'VIDEO' && clip.sourceInstanceId ? [clip.sourceInstanceId] : []
    )
  );
  const actionEvents = project.actionEvents.filter(
    (event) =>
      event.anchor.kind === 'project' || remainingInstances.has(event.anchor.sourceInstanceId)
  );
  const eventIds = new Set(actionEvents.map(({ id }) => id));
  const next: VideoProject = {
    ...project,
    assets: project.assets.filter(({ id }) => !removedAssetIds.has(id)),
    clips,
    ...(project.sourceVoiceoverDocuments
      ? {
          sourceVoiceoverDocuments: project.sourceVoiceoverDocuments
            .filter(
              ({ binding, take }) =>
                !removedAssetIds.has(binding.assetId) && !removedAssetIds.has(take.assetId)
            )
            .map((document) => {
              const transcript = document.take.transcript;
              if (
                !transcript?.replacements.some((replacement) =>
                  removedAssetIds.has(replacement.assetId)
                )
              )
                return document;
              return {
                ...document,
                take: {
                  ...document.take,
                  transcript: {
                    ...transcript,
                    replacements: transcript.replacements.filter(
                      (replacement) => !removedAssetIds.has(replacement.assetId)
                    ),
                  },
                },
              };
            }),
        }
      : {}),
    ...(project.sourceAudioDocuments
      ? {
          sourceAudioDocuments: project.sourceAudioDocuments
            .filter(({ binding }) => !removedAssetIds.has(binding.assetId))
            .map((document) => {
              const speech = document.speech;
              if (
                !speech?.transcript.replacements.some((replacement) =>
                  removedAssetIds.has(replacement.assetId)
                )
              )
                return document;
              return {
                ...document,
                speech: {
                  ...speech,
                  transcript: {
                    ...speech.transcript,
                    replacements: speech.transcript.replacements.filter(
                      (replacement) => !removedAssetIds.has(replacement.assetId)
                    ),
                  },
                },
              };
            }),
        }
      : {}),
    ...(project.textDocuments
      ? {
          textDocuments: project.textDocuments.filter(
            ({ binding }) => binding.kind === 'project' || !removedAssetIds.has(binding.assetId)
          ),
        }
      : {}),
    ...(project.commentDocuments
      ? {
          commentDocuments: project.commentDocuments.filter(
            ({ binding }) => binding.kind === 'project' || !removedAssetIds.has(binding.assetId)
          ),
        }
      : {}),
    actionEvents,
    ...(project.inactiveTransitions
      ? {
          inactiveTransitions: project.inactiveTransitions.filter(
            (transition) =>
              !removedClipIds.has(transition.leadingClipId) &&
              !removedClipIds.has(transition.trailingClipId)
          ),
        }
      : {}),
    ...(project.transitions
      ? { transitions: project.transitions.filter(({ id }) => !removedTransitionIds.has(id)) }
      : {}),
    ...removeSourceBackground(project, removedAssetIds),
    ...removeSourceWatermark(project, removedAssetIds),
    ...(project.bookendPresets
      ? {
          bookendPresets: removeVideoProjectBookendSources(project.bookendPresets, removedAssetIds),
        }
      : {}),
    ...(project.cursorTrack
      ? {
          cursorTrack: {
            ...project.cursorTrack,
            samples: project.cursorTrack.samples.filter(
              (sample) =>
                !sample.sourceAnchor || !removedClipIds.has(sample.sourceAnchor.sourceClipId)
            ),
          },
        }
      : {}),
    ...removeSourceEffects(project, removedClipIds, removedTransitionIds),
    ...(project.objectTracks
      ? {
          objectTracks: removeSourceObjectTracks(
            project.objectTracks,
            removedAssetIds,
            removedClipIds
          ),
        }
      : {}),
    ...(project.motionRegions
      ? { motionRegions: removeSourceMotionRegions(project, removedClipIds, eventIds) }
      : {}),
  };
  const reconciledProject = reconcileVideoProjectCompositionJoins({
    ...next,
    ...reconcileVideoProjectInteractionSources(project, next),
  });
  const detached = {
    ...reconciledProject,
    cursorTrack: materializeVideoProjectCursorSourceObservations(reconciledProject),
  };
  const reconciled = detached.inactiveTransitions?.length
    ? syncProjectTransitions(detached, { createMissingTransitions: false })
    : detached;
  assertExportReadyVideoProject(reconciled);
  return reconciled;
}

function removeSourceBackground(
  project: VideoProject,
  removedAssetIds: ReadonlySet<string>
): Partial<Pick<VideoProject, 'sceneBackground' | 'backgroundColor'>> {
  const background = project.sceneBackground;
  if (!background) return {};
  let remembered = background.remembered;
  if (remembered?.image && removedAssetIds.has(remembered.image.assetId)) {
    const { image: _removedImage, ...remaining } = remembered;
    remembered = remaining;
  }
  const removedActive = background.kind === 'image' && removedAssetIds.has(background.assetId);
  if (!removedActive && remembered === background.remembered) return {};
  const { remembered: _previousMemory, ...active } = background;
  // Restore authored solid settings so a later type switch cannot replace them with fallback paint.
  const next = removedActive
    ? (remembered?.solid ?? { kind: 'solid' as const, color: project.backgroundColor })
    : active;
  const sceneBackground = {
    ...next,
    ...(background.zoomBehavior !== undefined ? { zoomBehavior: background.zoomBehavior } : {}),
    ...(background.enabled === false ? { enabled: false as const } : {}),
    ...(background.blur !== undefined ? { blur: background.blur } : {}),
    ...(background.rememberedBlur !== undefined
      ? { rememberedBlur: background.rememberedBlur }
      : {}),
    ...(remembered !== undefined ? { remembered } : {}),
  };
  return {
    sceneBackground,
    ...(removedActive && next.kind === 'solid'
      ? { backgroundColor: getSceneBackgroundLegacyColor(sceneBackground) }
      : {}),
  };
}

function removeSourceMotionRegions(
  project: VideoProject,
  removedClipIds: ReadonlySet<string>,
  eventIds: ReadonlySet<string>
): NonNullable<VideoProject['motionRegions']> {
  const regions = (project.motionRegions ?? []).filter(
    (region) =>
      (!region.sourceBinding || !removedClipIds.has(region.sourceBinding.clipId)) &&
      (!region.targetAction ||
        (eventIds.has(region.targetAction.eventId) &&
          (region.targetAction.clipId === null || !removedClipIds.has(region.targetAction.clipId))))
  );
  const ids = new Set(regions.map(({ id }) => id));
  return regions.map((region) =>
    region.incomingConnection && !ids.has(region.incomingConnection.fromRegionId)
      ? { ...region, incomingConnection: null }
      : region
  );
}

function removeSourceEffects(
  project: VideoProject,
  removedClipIds: ReadonlySet<string>,
  removedTransitionIds: ReadonlySet<string>
): Pick<VideoProject, 'effectInstances' | 'effectSnapshots'> {
  const removedHosts = new Set(
    project.clips.flatMap((clip) =>
      clip.type === 'EFFECT' && removedClipIds.has(clip.id) ? [clip.effectInstanceId] : []
    )
  );
  const effectInstances = project.effectInstances?.filter(({ id, target }) =>
    target.kind === 'scene'
      ? !removedHosts.has(id)
      : target.kind === 'clip'
        ? !removedClipIds.has(target.clipId)
        : target.kind !== 'transition' || !removedTransitionIds.has(target.transitionId)
  );
  const removedSnapshots = new Set(
    project.effectInstances
      ?.filter((instance) => !effectInstances?.includes(instance))
      .map(({ snapshotId }) => snapshotId)
  );
  for (const instance of effectInstances ?? []) removedSnapshots.delete(instance.snapshotId);
  return {
    ...(effectInstances ? { effectInstances } : {}),
    ...(project.effectSnapshots
      ? { effectSnapshots: project.effectSnapshots.filter(({ id }) => !removedSnapshots.has(id)) }
      : {}),
  };
}

function removeSourceObjectTracks(
  tracks: NonNullable<VideoProject['objectTracks']>,
  removedAssetIds: ReadonlySet<string>,
  removedClipIds: ReadonlySet<string>
): NonNullable<VideoProject['objectTracks']> {
  return tracks
    .filter(
      (track) =>
        !track.analysis ||
        (!removedAssetIds.has(track.analysis.sourceAssetId) &&
          !removedClipIds.has(track.analysis.sourceClipId))
    )
    .map((track) => ({
      ...track,
      samples: track.samples.filter(
        (sample) => !sample.sourceClipId || !removedClipIds.has(sample.sourceClipId)
      ),
      ...(track.correctionAnchors
        ? {
            correctionAnchors: track.correctionAnchors.filter(
              (anchor) => !anchor.sourceClipId || !removedClipIds.has(anchor.sourceClipId)
            ),
          }
        : {}),
    }));
}

function removeSourceWatermark(
  project: VideoProject,
  removedAssetIds: ReadonlySet<string>
): Partial<Pick<VideoProject, 'watermark'>> {
  const asset = getVideoProjectWatermarkAsset(project);
  if (!project.watermark || !asset || !removedAssetIds.has(asset.id)) return {};
  const { image: _removedLogo, ...watermark } = project.watermark;
  return {
    watermark: { ...watermark, mode: watermark.mode === 'image' ? 'none' : watermark.mode },
  };
}
