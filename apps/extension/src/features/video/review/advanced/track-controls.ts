import { reviewFocusTrack } from './focus-layout';
import { reviewMusicRoles, reviewLockableTracks, type QuickEditAdvancedContent } from './types';
import type { QuickEditAdvancedState, QuickEditTrack, QuickEditUiState } from './types';

/** Resolves independent lane masters while retaining legacy grouped audio settings. */
export function reviewTrackEnabled(ui: QuickEditUiState, track: QuickEditTrack): boolean {
  if (track === 'source') return true;
  if (track === 'keyboard' || track === 'mouse') return ui.tracks[track] ?? ui.tracks.actions;
  if (track === 'voiceover' || track === 'music') return ui.tracks[track] ?? ui.tracks.audio;
  return ui.tracks[track] !== false;
}

export function usesPreviousGraphicsSwitch(state: QuickEditAdvancedState) {
  if (state.ui.independentGraphics) return false;
  const view = state.ui.tracks.zoom && state.zoom.enabled;
  const graphics =
    state.ui.tracks.annotationEffects !== false && state.annotationEffects?.enabled !== false;
  return (
    view !== graphics &&
    (state.zoom.regions.some((region) => reviewFocusTrack(region) === 'annotationEffects') ||
      !!state.annotationEffects?.shapeClips?.some((clip) => clip.sourceX !== undefined))
  );
}

/** Keeps legacy lane-level enable flags and the master in one persisted candidate. */
export function withReviewTrackEnabled(
  state: QuickEditAdvancedState,
  track: Exclude<QuickEditTrack, 'source'> | 'audio',
  enabled: boolean
): QuickEditAdvancedState {
  const family = track === 'keyboard' || track === 'mouse';
  const restoringActions = family && enabled && state.actionsEnabled === false;
  return {
    ...state,
    ...(family && enabled ? { actionsEnabled: true } : {}),
    ...(track === 'actions' && state.ui.mode === 'advanced' ? { actionsEnabled: enabled } : {}),
    ...(track === 'zoom' ? { zoom: { ...state.zoom, enabled } } : {}),
    ...(track === 'annotationEffects' && state.annotationEffects
      ? { annotationEffects: { ...state.annotationEffects, enabled } }
      : {}),
    ...(track === 'webcam' && state.webcam ? { webcam: { ...state.webcam, enabled } } : {}),
    ui: {
      ...state.ui,
      ...(track === 'annotationEffects' || (track === 'zoom' && !usesPreviousGraphicsSwitch(state))
        ? { independentGraphics: true }
        : {}),
      tracks: {
        ...state.ui.tracks,
        ...(restoringActions ? { keyboard: false, mouse: false } : {}),
        [track]: enabled,
        ...(track === 'audio' ? { voiceover: enabled, music: enabled } : {}),
      },
    },
  };
}

export class ReviewTrackLocked extends Error {
  constructor(track: QuickEditTrack) {
    super('track-locked:' + track.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase()));
  }
}

function laneContent(content: QuickEditAdvancedContent, track: QuickEditTrack) {
  const { audio } = content;
  switch (track) {
    case 'source':
      return [
        content.background,
        content.canvas,
        content.sourceFilters,
        content.sourceStyles,
        content.windowHeader,
        content.watermark,
        content.presentation,
      ];
    case 'zoom':
      return [
        content.zoom.enabled,
        content.zoom.regions.filter((region) => reviewFocusTrack(region) === 'zoom'),
        content.cameraFollowDefaults,
        content.cursorFocusPath,
      ];
    case 'annotationEffects':
      return [
        content.annotationEffects,
        content.zoom.regions.filter((region) => reviewFocusTrack(region) === 'annotationEffects'),
      ];
    case 'text':
      return [content.text, content.captions];
    case 'cursorMotion':
      return [
        content.cursorMotions,
        content.cursorAppearance,
        content.cursorMotionEnabled,
        content.interactionTimeline?.overrides.filter((o) => o.ref.kind === 'cursor') ?? [],
      ];
    case 'webcam':
      return content.webcam;
    case 'originalAudio':
      return [audio.original, audio.originalSpeech];
    case 'voiceover':
    case 'music': {
      const roles = track === 'voiceover' ? (['voiceover'] as const) : reviewMusicRoles;
      return [
        audio[track],
        roles.map((role) => [
          audio.roleProcessing?.[role],
          audio.roleModes?.[role] ?? 'mix',
          audio.laneVolumes?.[role] ?? 1,
        ]),
      ];
    }
    case 'keyboard':
    case 'mouse': {
      const timeline = content.interactionTimeline;
      const family = new Map(timeline?.presses.map((item) => [item.id, item.family]));
      // An unknown recorded action may belong to either family until the archive resolves it.
      const belongs = (ref: { kind: string; id: string }) =>
        ref.kind === 'signal'
          ? track === 'mouse'
          : ref.kind === 'action' && (!family.has(ref.id) || family.get(ref.id) === track);
      return [
        content.actionsEnabled !== false,
        track === 'mouse' ? content.clickAnimations : content.keyAnimations,
        timeline?.presses.filter((item) => item.family === track) ?? [],
        timeline?.overrides.filter((item) =>
          item.source ? item.source.family === track : belongs(item.ref)
        ) ?? [],
        content.actionAudio?.filter((item) => belongs(item.ref)) ?? [],
      ];
    }
    case 'actions':
      return undefined;
  }
}

/** Compare authored values only. Projected placement can change when another lane is edited. */
export function lockedReviewChange(
  ui: QuickEditUiState,
  before: QuickEditAdvancedContent,
  after: QuickEditAdvancedContent,
  nextUi = ui
) {
  if (!ui.lockedTracks || (before === after && ui === nextUi)) return;
  if (
    ui.lockedTracks.annotationEffects &&
    usesPreviousGraphicsSwitch({ ...before, ui }) !==
      usesPreviousGraphicsSwitch({ ...after, ui: nextUi })
  )
    return 'annotationEffects';
  for (const track of reviewLockableTracks) {
    if (!ui.lockedTracks[track]) continue;
    if (JSON.stringify(laneContent(before, track)) !== JSON.stringify(laneContent(after, track)))
      return track;
  }
}
