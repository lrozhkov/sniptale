import { createReviewCaptionSettings } from '../text-document';
import { reviewFocusTrack } from './focus-layout';
import {
  reviewMusicRoles,
  reviewLockableTracks,
  type QuickEditAdvancedContent,
  type QuickEditAdvancedState,
  type QuickEditTrack,
  type ReviewTimelineTrack,
  type QuickEditUiState,
  type ReviewUiOutputVisibilityTrack,
} from './types';

/** Resolves independent lane masters while retaining legacy grouped audio settings. */
export function reviewTrackEnabled(ui: QuickEditUiState, track: QuickEditTrack): boolean {
  if (track === 'source') return true;
  if (track === 'keyboard' || track === 'mouse') return ui.tracks[track] ?? ui.tracks.actions;
  if (track === 'voiceover' || track === 'music') return ui.tracks[track] ?? ui.tracks.audio;
  return ui.tracks[track] !== false;
}

/** Resolves lane output visibility/mute independently of track inclusion and row visibility. */
export function reviewTrackOutputVisible(
  state: QuickEditAdvancedState,
  track: QuickEditTrack
): boolean {
  switch (track) {
    case 'source':
      return true;
    case 'zoom':
      return state.zoom.enabled;
    case 'annotationEffects':
      return state.annotationEffects?.enabled !== false;
    case 'webcam':
      return state.webcam?.enabled !== false;
    case 'cursorMotion':
      return state.cursorMotionEnabled !== false;
    case 'text':
      return Boolean(state.captions?.enabled);
    case 'originalAudio':
      return !state.audio.original.muted;
    case 'actions':
      return (
        state.actionsEnabled !== false &&
        (reviewTrackOutputVisible(state, 'keyboard') || reviewTrackOutputVisible(state, 'mouse'))
      );
    case 'keyboard':
    case 'mouse':
      return state.actionsEnabled !== false && state.ui.outputVisibility?.[track] !== false;
    case 'voiceover':
    case 'music':
      return state.ui.outputVisibility?.[track] !== false;
  }
}

/** Resolves effective per-family action output visibility from track inclusion and output visibility. */
export function reviewEffectiveActionVisibility(state: QuickEditAdvancedState): {
  keyboard: boolean;
  mouse: boolean;
} {
  return {
    keyboard:
      reviewTrackEnabled(state.ui, 'keyboard') && reviewTrackOutputVisible(state, 'keyboard'),
    mouse: reviewTrackEnabled(state.ui, 'mouse') && reviewTrackOutputVisible(state, 'mouse'),
  };
}

function withUiOutputVisibility(
  ui: QuickEditUiState,
  updates: Partial<Record<ReviewUiOutputVisibilityTrack, boolean>>
): QuickEditUiState {
  const next: Partial<Record<ReviewUiOutputVisibilityTrack, boolean>> = {
    ...ui.outputVisibility,
  };
  for (const [key, visible] of Object.entries(updates) as [
    ReviewUiOutputVisibilityTrack,
    boolean | undefined,
  ][]) {
    if (visible === undefined) continue;
    if (visible) delete next[key];
    else next[key] = false;
  }
  const hasEntries = Object.keys(next).length > 0;
  if (!hasEntries && ui.outputVisibility === undefined) return ui;
  if (hasEntries) return { ...ui, outputVisibility: next };
  const { outputVisibility: _omitted, ...rest } = ui;
  return rest;
}

/** Updates lane output visibility/mute without mutating track inclusion or per-clip mute. */
export function withReviewTrackOutputVisible(
  state: QuickEditAdvancedState,
  track: QuickEditTrack,
  visible: boolean
): QuickEditAdvancedState {
  switch (track) {
    case 'source':
      return state;
    case 'zoom':
      return state.zoom.enabled === visible
        ? state
        : { ...state, zoom: { ...state.zoom, enabled: visible } };
    case 'annotationEffects': {
      const ui: QuickEditUiState = state.ui.independentGraphics
        ? state.ui
        : { ...state.ui, independentGraphics: true };
      const nextLane = state.annotationEffects
        ? state.annotationEffects.enabled === visible
          ? state.annotationEffects
          : { ...state.annotationEffects, enabled: visible }
        : visible
          ? undefined
          : { enabled: false, instances: [] };
      if (ui === state.ui && nextLane === state.annotationEffects) return state;
      return {
        ...state,
        ...(nextLane ? { annotationEffects: nextLane } : {}),
        ui,
      };
    }
    case 'webcam':
      if (!state.webcam || state.webcam.enabled === visible) return state;
      return { ...state, webcam: { ...state.webcam, enabled: visible } };
    case 'cursorMotion':
      return (state.cursorMotionEnabled !== false) === visible
        ? state
        : { ...state, cursorMotionEnabled: visible };
    case 'text':
      if (Boolean(state.captions?.enabled) === visible) return state;
      return {
        ...state,
        captions: { ...(state.captions ?? createReviewCaptionSettings()), enabled: visible },
      };
    case 'originalAudio':
      return !state.audio.original.muted === visible
        ? state
        : {
            ...state,
            audio: {
              ...state.audio,
              original: { ...state.audio.original, muted: !visible },
            },
          };
    case 'actions':
      return (state.actionsEnabled !== false) === visible
        ? state
        : { ...state, actionsEnabled: visible };
    case 'keyboard':
    case 'mouse': {
      const restoringActions = visible && state.actionsEnabled === false;
      const other = track === 'keyboard' ? 'mouse' : 'keyboard';
      const ui = withUiOutputVisibility(state.ui, {
        ...(restoringActions ? { [other]: false } : {}),
        [track]: visible,
      });
      if (!restoringActions && ui === state.ui) return state;
      return {
        ...state,
        ...(restoringActions ? { actionsEnabled: true } : {}),
        ui,
      };
    }
    case 'voiceover':
    case 'music': {
      const ui = withUiOutputVisibility(state.ui, { [track]: visible });
      return ui === state.ui ? state : { ...state, ui };
    }
  }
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

/** Updates lane inclusion while preserving existing lane output flags and legacy actions recovery. */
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
  constructor(track: ReviewTimelineTrack) {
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
        content.zoom.regions.filter((region) => reviewFocusTrack(region) === 'zoom'),
        content.cameraFollowDefaults,
        content.cursorFocusPath,
      ];
    case 'annotationEffects': {
      return [
        graphicItems(content, false),
        content.zoom.regions.filter((region) => reviewFocusTrack(region) === 'annotationEffects'),
      ];
    }
    case 'text': {
      const { enabled: _enabled, ...captionSettings } =
        content.captions ?? createReviewCaptionSettings();
      return [content.text, captionSettings];
    }
    case 'cursorMotion':
      return [
        content.cursorMotions,
        content.cursorAppearance,
        content.interactionTimeline?.overrides.filter((o) => o.ref.kind === 'cursor') ?? [],
      ];
    case 'webcam': {
      if (!content.webcam) return undefined;
      const { enabled: _enabled, ...authoredWebcam } = content.webcam;
      return authoredWebcam;
    }
    case 'originalAudio': {
      const { muted: _muted, ...authoredOriginal } = audio.original;
      return [
        authoredOriginal,
        audio.originalSpeech,
        audio.speechEnhancement?.filter(
          (item) => item.kind === 'original' || item.kind === 'occurrence'
        ) ?? [],
      ];
    }
    case 'voiceover':
    case 'music': {
      const roles = track === 'voiceover' ? (['voiceover'] as const) : reviewMusicRoles;
      return [
        audio[track],
        ...(track === 'voiceover'
          ? [
              audio.speechEnhancement?.filter(
                (item) => item.kind === 'voiceover' || item.kind === 'sound'
              ) ?? [],
            ]
          : []),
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

function graphicItems(content: QuickEditAdvancedContent, global: boolean) {
  const lane = content.annotationEffects;
  const belongs = (item: { graphicTrack?: string | null }) =>
    (item.graphicTrack === null) === global;
  const rows = [
    lane?.instances.filter(belongs) ?? [],
    lane?.shapeClips?.filter(belongs) ?? [],
    lane?.textClips?.filter(belongs) ?? [],
  ];
  const members = new Set(rows.flat().map((item) => item.id));
  const groups = lane?.graphicGroups?.filter((group) =>
    group.members.some((id) => members.has(id))
  );
  return [...rows, groups ?? []];
}

/** Compare authored values only. Projected placement and display/mute toggles are excluded. */
export function lockedReviewChange(
  ui: QuickEditUiState,
  before: QuickEditAdvancedContent,
  after: QuickEditAdvancedContent,
  _nextUi = ui
) {
  if (before === after) return;
  if (
    before.annotationEffects?.canvasGraphics?.locked &&
    JSON.stringify(graphicItems(before, true)) !== JSON.stringify(graphicItems(after, true))
  )
    return 'annotationEffects';
  if (!ui.lockedTracks) return;
  for (const track of reviewLockableTracks) {
    if (!ui.lockedTracks[track]) continue;
    if (JSON.stringify(laneContent(before, track)) !== JSON.stringify(laneContent(after, track)))
      return track;
  }
}
