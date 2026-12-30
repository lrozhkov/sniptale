import { isLibraryFont } from '@sniptale/runtime-contracts/validation/text';
import { reviewPeakLimits } from '../../audio/peak-reduction';
import {
  reviewLockableTracks,
  reviewUiOutputVisibilityTracks,
  type ReviewUiOutputVisibilityTrack,
} from './types';
import {
  validCameraMode,
  usesCameraLens,
  usesFocusSpeed,
} from '../../project/motion/focus-keyframes';
import { isAudioMixMode } from '../../project/types/layout';
import { reviewLedgerSchema } from '../ledger';
import type { RampFormat } from '../speed-ramp-storage';
import { parseReviewVisualAnchor, type ReviewVisualPlacement } from '../visual-anchor';
import type { QuickEditCursorMotion } from './types';
import {
  parseQuickEditCursorAppearance,
  parseQuickEditCursorMotionInherit,
} from './cursor-appearance';
import { parseCameraSpatialMotion } from '../../project/motion/spatial';
import {
  hasReviewInteractionVisualAnchors,
  parseReviewInteractionTimeline,
} from '../interaction-timeline';

import { parseAudioProcessing } from '@sniptale/runtime-contracts/audio-effects';
import { parseSourceImageFilterStack } from '../../../image-filters/contract';
import { parseCursorMotions } from '../../project/cursor-motion';
import { parseReviewAudioClip } from '../audio-clip-validation';
import { parseSpeechEnhancements } from '../speech-enhancement';
import { parseSceneBackgroundMotion } from '../../project/scene/background-motion';
import {
  parseQuickEditBorder,
  requiresExtendedBorderSchema,
  parseQuickEditSpotlight,
} from '../../project/scene/focus-appearance';
import { parseMotionBlurPhases } from '../../project/motion/blur';
import { parseCameraFollowSettings } from '../../project/camera/cursor-policy';
import { parseCursorFocusPath } from '../../project/cursor-focus-path/validation';
import { parseReviewActionAudio } from './action-audio';
import { parseQuickEditShadow } from './shadow-validation';
import { parseReviewAnnotationEffects } from '../annotation-effects/validation';
import { parseReviewOriginalSpeech } from '../original-speech';
import { parseReviewCaptionSettings, parseReviewTextDocument } from '../text-validation';
import { parseQuickEditPresentationSettings } from './presentation';
import { parseQuickEditWatermark } from '../../project/scene/watermark';
import { parseReviewKeyAnimations } from '../../project/action-feedback/key-animation';
import {
  parseCursorCompositionSettings,
  parseCameraPerspective as parseQuickEditPerspective,
  parseCameraDepth as parseQuickEditDepth,
} from '../../project/motion/spatial';
import { parseReviewClickAnimations } from './click-animation';

import { quickEditFocusConflicts, quickEditFocusType } from './focus-layout';
import { parseQuickEditFocusKeys } from './focus-keyframes';
import { hasSourceStyleCollectionOverlap, MAX_QUICK_EDIT_SOURCE_STYLES } from './source-style';
import { parseQuickEditSourceStyleTransition } from './source-style-transitions';
import { parseSourceAudioGainRanges } from '../../audio/source-envelope';
import { parseOriginalAudioMutes, validOriginalAudioMuteBindings } from './original-audio-mutes';
import {
  heldAudioProjectionFits,
  MAX_TOTAL_AUDIO_ANCHOR_SPANS,
  parseVoiceoverSegments,
} from '../voiceover-validation';

import { parsePaint, normalizePaintColor } from '@sniptale/foundation/paint';
import { isBoundedNumber, isUnitInterval } from '../../project/validation/primitives';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  QUICK_EDIT_ADVANCED_SCHEMA_VERSION,
  QUICK_EDIT_ADVANCED_SCHEMA_V1,
  audioClipFields,
  reviewMusicRoles,
  type QuickEditAdvancedContent,
  type QuickEditAdvancedState,
  type QuickEditAudioClip,
  type QuickEditAudioState,
  type QuickEditBackgroundLayout,
  type QuickEditBackgroundSettings,
  type QuickEditCameraTransform,
  type QuickEditOriginalAudio,
  type QuickEditSourceStyle,
  type QuickEditSourceStyleInherit,
  type QuickEditTrackVisibility,
  type QuickEditUiState,
  type QuickEditZoomRegion,
  type QuickEditZoomState,
  type QuickEditZoomTransition,
} from './types';
import { parseQuickEditCanvas } from './canvas';
import { parseWindowHeaderPresentation } from '@sniptale/runtime-contracts/window-header';
import { parseQuickEditWebcam } from './webcam';
import { createQuickEditAdvancedState } from './defaults';
import { migrateQuickEditAdvancedV1 } from './migration';
import type { ReviewTimeSegment } from '../timeline';

/** Unreleased text-only headers cannot render with the new artwork; retain the rest of the edit. */
function parseStoredWindowHeader(value: unknown) {
  if (value === undefined) return undefined;
  if (
    isRecord(value) &&
    value['kind'] === 'browser' &&
    Object.keys(value).every((key) => key === 'kind' || key === 'title' || key === 'url') &&
    typeof value['title'] === 'string' &&
    value['title'].length <= 512 &&
    !/[\uD800-\uDFFF]/u.test(value['title']) &&
    (value['url'] === undefined ||
      (typeof value['url'] === 'string' &&
        value['url'].length <= 2048 &&
        !/[\uD800-\uDFFF]/u.test(value['url'])))
  )
    return undefined;
  return parseWindowHeaderPresentation(value);
}

/** Renderer-consistent camera magnification bounds, matching video project scale limits. */
export const MAX_QUICK_EDIT_CAMERA_SCALE = 4;
export const MIN_QUICK_EDIT_CAMERA_SCALE = 1;
const MAX_QUICK_EDIT_ZOOM_REGIONS = 512;
const MAX_QUICK_EDIT_AUDIO_CLIPS = 512;
/** Quick-editor timeline coordinates are seconds, bounded like video project durations. */
function parseReviewCursorMotions(
  raw: unknown,
  allowPointEasing: boolean,
  allowInherit: boolean,
  format?: RampFormat
): QuickEditCursorMotion[] | null {
  if (!Array.isArray(raw) || raw.length > 512) return null;
  const hasVisualAnchor = raw.some(
    (entry) => isRecord(entry) && entry['visualAnchor'] !== undefined
  );
  const hasInherit = raw.some((entry) => isRecord(entry) && entry['inherit'] !== undefined);
  const hasBinding = raw.some((entry) => isRecord(entry) && entry['binding'] !== undefined);
  if (!hasVisualAnchor && !hasInherit && !hasBinding)
    return parseCursorMotions(raw, { allowPointEasing });
  const motions: QuickEditCursorMotion[] = [];
  const ids = new Set<string>();
  for (const entry of raw) {
    if (!isRecord(entry)) return null;
    const { visualAnchor: value, inherit: rawInherit, binding, ...fields } = entry;
    if (binding !== undefined && binding !== 'timeline' && binding !== 'recording') return null;
    if (rawInherit !== undefined && !allowInherit) return null;
    const inherit = parseQuickEditCursorMotionInherit(rawInherit);
    if (inherit === null) return null;
    const motion = parseCursorMotions([fields], { allowPointEasing })?.[0];
    if (!motion || ids.has(motion.id)) return null;
    const visualAnchor = parseReviewVisualAnchor(value, motion.end - motion.start, { format });
    if (visualAnchor === null || (visualAnchor && motion.phaseClock)) return null;
    if (
      !hasVisualAnchor &&
      motion.enabled &&
      motions.some(
        (other) =>
          other.enabled &&
          other.timeDomain === motion.timeDomain &&
          other.start < motion.end &&
          other.end > motion.start
      )
    )
      return null;
    ids.add(motion.id);
    motions.push({
      ...motion,
      ...(binding ? { binding } : {}),
      ...(visualAnchor ? { visualAnchor } : {}),
      ...(inherit ? { inherit } : {}),
    });
  }
  return motions;
}

const MAX_QUICK_EDIT_TIME = 86_400;
export const MAX_QUICK_EDIT_TRANSITION = 60;
export const MAX_BACKGROUND_BLUR = 25;
export const MAX_QUICK_EDIT_BACKGROUND_SIZE = 4_096;
export const MAX_QUICK_EDIT_CLIP_VOLUME = audioClipFields.volume.max;

const identity = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 256 && value.trim() === value;

function parseBoundedArray<T>(
  value: unknown,
  maxItems: number,
  parse: (entry: unknown) => T | null
): T[] | null {
  if (!Array.isArray(value) || value.length > maxItems) return null;
  const parsed: T[] = [];
  for (const entry of value) {
    const item = parse(entry);
    if (!item) return null;
    parsed.push(item);
  }
  return parsed;
}

function parseTrackVisibility(value: unknown): QuickEditTrackVisibility | null {
  if (
    !isRecord(value) ||
    typeof value['actions'] !== 'boolean' ||
    typeof value['zoom'] !== 'boolean' ||
    typeof value['audio'] !== 'boolean' ||
    ['text', 'originalAudio', 'voiceover', 'music', 'cursorMotion', 'keyboard', 'mouse'].some(
      (key) => value[key] !== undefined && typeof value[key] !== 'boolean'
    ) ||
    (value['webcam'] !== undefined && typeof value['webcam'] !== 'boolean') ||
    (value['annotationEffects'] !== undefined && typeof value['annotationEffects'] !== 'boolean')
  )
    return null;
  return {
    ...(typeof value['text'] === 'boolean' ? { text: value['text'] } : {}),
    ...(typeof value['originalAudio'] === 'boolean'
      ? { originalAudio: value['originalAudio'] }
      : {}),
    ...(typeof value['voiceover'] === 'boolean' ? { voiceover: value['voiceover'] } : {}),
    ...(typeof value['music'] === 'boolean' ? { music: value['music'] } : {}),
    ...(typeof value['cursorMotion'] === 'boolean' ? { cursorMotion: value['cursorMotion'] } : {}),
    ...(typeof value['keyboard'] === 'boolean' ? { keyboard: value['keyboard'] } : {}),
    ...(typeof value['mouse'] === 'boolean' ? { mouse: value['mouse'] } : {}),
    actions: value['actions'],
    zoom: value['zoom'],
    audio: value['audio'],
    ...(value['webcam'] === undefined ? {} : { webcam: value['webcam'] }),
    ...(value['annotationEffects'] === undefined
      ? {}
      : { annotationEffects: value['annotationEffects'] }),
  };
}

/** Admit only normalized solid colors for the two resolved application themes. */
function parseWorkspaceColors(value: unknown): QuickEditUiState['workspaceColors'] | null {
  if (value === undefined) return {};
  if (!isRecord(value) || Array.isArray(value)) return null;
  const colors: NonNullable<QuickEditUiState['workspaceColors']> = {};
  for (const theme of ['light', 'dark'] as const) {
    const raw = value[theme];
    if (raw === undefined) continue;
    if (typeof raw !== 'string') return null;
    const color = normalizePaintColor(raw);
    if (!color) return null;
    colors[theme] = color;
  }
  return colors;
}

function parseLockedTracks(value: unknown): QuickEditUiState['lockedTracks'] | null {
  if (value === undefined) return {};
  if (!isRecord(value) || Array.isArray(value)) return null;
  const locks: NonNullable<QuickEditUiState['lockedTracks']> = {};
  for (const track of [...reviewLockableTracks, 'actions', 'style', 'composition'] as const) {
    const locked = value[track];
    if (locked === undefined) continue;
    if (typeof locked !== 'boolean') return null;
    locks[track] = locked;
  }
  return locks;
}

function parseOutputVisibility(value: unknown): QuickEditUiState['outputVisibility'] | null {
  if (value === undefined) return {};
  if (!isRecord(value) || Array.isArray(value)) return null;
  for (const key of Object.keys(value)) {
    if (!reviewUiOutputVisibilityTracks.includes(key as ReviewUiOutputVisibilityTrack)) return null;
  }
  const visibility: NonNullable<QuickEditUiState['outputVisibility']> = {};
  for (const track of reviewUiOutputVisibilityTracks) {
    const visible = value[track];
    if (visible === undefined) continue;
    if (typeof visible !== 'boolean') return null;
    visibility[track] = visible;
  }
  return visibility;
}

function parseUiState(value: unknown): QuickEditUiState | null {
  if (!isRecord(value) || (value['mode'] !== 'basic' && value['mode'] !== 'advanced')) return null;
  const review = reviewLedgerSchema.optional().safeParse(value['review']);
  if (!review.success) return null;
  const lockedTracks = parseLockedTracks(value['lockedTracks']);
  if (!lockedTracks) return null;
  const outputVisibility = parseOutputVisibility(value['outputVisibility']);
  if (!outputVisibility) return null;
  const initialized = value['advancedTracksInitialized'];
  if (initialized !== undefined && typeof initialized !== 'boolean') return null;
  const modeSelectionPending = value['modeSelectionPending'];
  if (modeSelectionPending !== undefined && typeof modeSelectionPending !== 'boolean') return null;
  for (const key of ['liveSeekEnabled', 'annotationMagnetEnabled'])
    if (value[key] !== undefined && typeof value[key] !== 'boolean') return null;
  const workspaceColors = parseWorkspaceColors(value['workspaceColors']);
  if (!workspaceColors) return null;
  const tracks = parseTrackVisibility(value['tracks']);
  if (!tracks) return null;
  // Pre-overlay workspaces omit the display toggle; missing or invalid falls back on.
  return {
    ...(review.data ? { review: review.data } : {}),
    ...(value['workspaceColors'] === undefined ? {} : { workspaceColors }),
    ...(value['independentGraphics'] === true ? { independentGraphics: true } : {}),
    ...(value['lockedTracks'] === undefined ? {} : { lockedTracks }),
    ...(value['outputVisibility'] === undefined ? {} : { outputVisibility }),
    mode: value['mode'],
    ...(typeof value['liveSeekEnabled'] === 'boolean'
      ? { liveSeekEnabled: value['liveSeekEnabled'] }
      : {}),
    ...(typeof value['annotationMagnetEnabled'] === 'boolean'
      ? { annotationMagnetEnabled: value['annotationMagnetEnabled'] }
      : {}),
    ...(modeSelectionPending === undefined ? {} : { modeSelectionPending }),
    ...(initialized === undefined ? {} : { advancedTracksInitialized: initialized }),
    tracks,
    overlaysVisible: value['overlaysVisible'] === false ? false : true,
  };
}

function parseZoomTransition(value: unknown): QuickEditZoomTransition | null {
  if (
    !isRecord(value) ||
    (value['type'] !== 'none' && value['type'] !== 'linear' && value['type'] !== 'ease-in-out') ||
    !isBoundedNumber(value['duration'], 0, MAX_QUICK_EDIT_TRANSITION)
  )
    return null;
  return { type: value['type'], duration: value['duration'] };
}

function parseCameraTransform(value: unknown): QuickEditCameraTransform | null {
  if (
    !isRecord(value) ||
    !isBoundedNumber(value['scale'], MIN_QUICK_EDIT_CAMERA_SCALE, MAX_QUICK_EDIT_CAMERA_SCALE) ||
    !isUnitInterval(value['centerX']) ||
    !isUnitInterval(value['centerY'])
  )
    return null;
  return { scale: value['scale'], centerX: value['centerX'], centerY: value['centerY'] };
}

export function parseZoomRegion(value: unknown, format?: RampFormat): QuickEditZoomRegion | null {
  if (
    !isRecord(value) ||
    !identity(value['id']) ||
    !isBoundedNumber(value['start'], 0, MAX_QUICK_EDIT_TIME) ||
    !isBoundedNumber(value['end'], 0, MAX_QUICK_EDIT_TIME) ||
    value['start'] >= value['end']
  )
    return null;
  if (value['followCursor'] !== undefined && typeof value['followCursor'] !== 'boolean')
    return null;
  const cameraFollow =
    value['cameraFollow'] === undefined
      ? undefined
      : parseCameraFollowSettings(value['cameraFollow']);
  if (cameraFollow === null) return null;
  const cursorComposition = parseCursorCompositionSettings(value['cursorComposition']);
  if (cursorComposition === null) return null;
  if (value['effect'] !== undefined && value['effect'] !== '3d') return null;
  if (
    value['effect'] === '3d' &&
    (value['border'] !== undefined || value['spotlight'] !== undefined)
  )
    return null;
  const spatialMotion = parseCameraSpatialMotion(value['spatialMotion']);
  if (spatialMotion === null || (spatialMotion && value['effect'] !== '3d')) return null;
  const perspective = parseQuickEditPerspective(value['perspective']);
  const depthOfField = parseQuickEditDepth(value['depthOfField']);
  if (!validCameraMode(value) || perspective === null || depthOfField === null) return null;
  const motionBlur = parseMotionBlurPhases(value['motionBlur']);
  if (motionBlur === null) return null;
  const spotlight =
    value['spotlight'] === undefined ? undefined : parseQuickEditSpotlight(value['spotlight']);
  const border = value['border'] === undefined ? undefined : parseQuickEditBorder(value['border']);
  if (
    spotlight === null ||
    border === null ||
    (spotlight && border) ||
    (border && value['linkTo'] !== undefined)
  )
    return null;
  const transform = parseCameraTransform(value['transform']);
  const enter = parseZoomTransition(value['enter']);
  const exit = parseZoomTransition(value['exit']);
  if (!transform || !enter || !exit) return null;
  if (value['linkTo'] !== undefined && !identity(value['linkTo'])) return null;
  if (value['timeDomain'] !== undefined && value['timeDomain'] !== 'result') return null;
  const binding = value['binding'];
  if (binding !== undefined && binding !== 'timeline' && binding !== 'recording') return null;
  if (
    binding === 'timeline' &&
    (value['timeDomain'] !== 'result' ||
      value['sourceAnchor'] !== undefined ||
      value['visualAnchor'] !== undefined ||
      value['dormant'])
  )
    return null;
  const sourceAnchor = value['sourceAnchor'];
  if (
    sourceAnchor !== undefined &&
    (!isRecord(sourceAnchor) ||
      !isBoundedNumber(sourceAnchor['start'], 0, MAX_QUICK_EDIT_TIME) ||
      !isBoundedNumber(sourceAnchor['end'], 0, MAX_QUICK_EDIT_TIME) ||
      sourceAnchor['start'] >= sourceAnchor['end'])
  )
    return null;
  const sourceDuration =
    isRecord(sourceAnchor) &&
    typeof sourceAnchor['start'] === 'number' &&
    typeof sourceAnchor['end'] === 'number'
      ? sourceAnchor['end'] - sourceAnchor['start']
      : 0;
  const visualAnchor = parseReviewVisualAnchor(
    value['visualAnchor'],
    Math.max(value['end'] - value['start'], sourceDuration),
    { format }
  );
  if (visualAnchor === null) return null;
  if (
    value['linkEasing'] !== undefined &&
    value['linkEasing'] !== 'linear' &&
    value['linkEasing'] !== 'ease-in-out'
  )
    return null;
  if (value['overlapPolicy'] !== undefined && value['overlapPolicy'] !== 'suppress') return null;
  const focusFamily = quickEditFocusType({
    ...(value['effect'] === '3d' ? { effect: '3d' as const } : {}),
    ...(spotlight ? { spotlight } : {}),
    ...(border ? { border } : {}),
  });
  const keys = parseQuickEditFocusKeys(value['keys'], focusFamily);
  if (keys === null || (keys && spatialMotion?.enabled)) return null;
  return {
    ...(binding ? { binding } : {}),
    ...(value['timeDomain'] === 'result' ? { timeDomain: 'result' as const } : {}),
    ...(visualAnchor ? { visualAnchor } : {}),
    ...(cameraFollow ? { cameraFollow } : {}),
    ...(typeof value['followCursor'] === 'boolean' ? { followCursor: value['followCursor'] } : {}),
    ...(cursorComposition ? { cursorComposition } : {}),
    ...(value['effect'] === '3d' ? { effect: '3d' as const } : {}),
    ...(spatialMotion ? { spatialMotion } : {}),
    ...(perspective ? { perspective } : {}),
    ...(depthOfField ? { depthOfField } : {}),
    ...(motionBlur ? { motionBlur } : {}),
    ...(spotlight ? { spotlight } : {}),
    ...(border ? { border } : {}),
    id: value['id'],
    start: value['start'],
    end: value['end'],
    ...(isRecord(sourceAnchor) &&
    typeof sourceAnchor['start'] === 'number' &&
    typeof sourceAnchor['end'] === 'number'
      ? { sourceAnchor: { start: sourceAnchor['start'], end: sourceAnchor['end'] } }
      : {}),
    transform,
    enter,
    exit,
    ...(identity(value['linkTo']) ? { linkTo: value['linkTo'] } : {}),
    ...(value['linkEasing'] === 'linear' || value['linkEasing'] === 'ease-in-out'
      ? { linkEasing: value['linkEasing'] }
      : {}),
    ...(value['overlapPolicy'] === 'suppress' ? { overlapPolicy: 'suppress' as const } : {}),
    ...(keys ? { keys } : {}),
    ...(typeof value['dormant'] === 'boolean' ? { dormant: value['dormant'] } : {}),
  };
}

/**
 * Persisted active regions never overlap; adjacency is allowed so transitions can touch
 * boundaries. Dormant placements keep unproven source-time values and are exempt.
 */
function parseZoomRegions(value: unknown, format?: RampFormat): QuickEditZoomRegion[] | null {
  const regions = parseBoundedArray(value, MAX_QUICK_EDIT_ZOOM_REGIONS, (item) =>
    parseZoomRegion(item, format)
  );
  if (!regions) return null;
  const ids = new Set<string>();
  for (const region of regions) {
    if (ids.has(region.id) || quickEditFocusConflicts(regions, region)) return null;
    ids.add(region.id);
  }
  return regions;
}

function parseZoomState(
  value: unknown,
  allowBorder: boolean,
  format?: RampFormat
): QuickEditZoomState | null {
  if (!isRecord(value) || typeof value['enabled'] !== 'boolean') return null;
  const regions = parseZoomRegions(value['regions'], format);
  if (!regions || (!allowBorder && regions.some((region) => region.border))) return null;
  return { enabled: value['enabled'], regions };
}

function parseBackgroundLayout(value: unknown): QuickEditBackgroundLayout | null {
  if (
    !isRecord(value) ||
    !isBoundedNumber(value['padding'], 0, MAX_QUICK_EDIT_BACKGROUND_SIZE) ||
    !isBoundedNumber(value['cornerRadius'], 0, MAX_QUICK_EDIT_BACKGROUND_SIZE)
  )
    return null;
  const blur = value['blur'];
  if (blur !== undefined && !isBoundedNumber(blur, 0, MAX_BACKGROUND_BLUR)) return null;
  const blurSetting = blur === undefined ? {} : { blur };
  const shadow = value['shadow'];
  if (shadow !== undefined) {
    const parsedShadow = parseQuickEditShadow(shadow);
    if (!parsedShadow) return null;
    return {
      padding: value['padding'],
      cornerRadius: value['cornerRadius'],
      shadow: parsedShadow,
      ...blurSetting,
    };
  }
  return { padding: value['padding'], cornerRadius: value['cornerRadius'], ...blurSetting };
}

export function parseBackgroundSettings(value: unknown): QuickEditBackgroundSettings | null {
  if (!isRecord(value)) return null;
  const animation =
    value['motion'] === undefined ? undefined : parseSceneBackgroundMotion(value['motion']);
  if (animation === null) return null;
  const behavior = value['zoomBehavior'];
  if (
    behavior !== undefined &&
    behavior !== 'fixed' &&
    behavior !== 'follow-video' &&
    behavior !== 'window' &&
    behavior !== 'content'
  )
    return null;
  const motion: Pick<
    QuickEditBackgroundSettings,
    'zoomBehavior' | 'rememberedImage' | 'rememberedPaint' | 'rememberedLayout' | 'motion'
  > = {
    ...(behavior ? { zoomBehavior: behavior } : {}),
    ...(animation ? { motion: animation } : {}),
  };
  const remembered = value['rememberedImage'];
  if (remembered !== undefined) {
    if (
      !isRecord(remembered) ||
      !identity(remembered['assetId']) ||
      (remembered['imageFit'] !== 'cover' && remembered['imageFit'] !== 'contain') ||
      value['type'] === 'image'
    )
      return null;
    motion.rememberedImage = { assetId: remembered['assetId'], imageFit: remembered['imageFit'] };
  }
  if (value['rememberedPaint'] !== undefined) {
    const paint = parsePaint(value['rememberedPaint']);
    if (!paint) return null;
    motion.rememberedPaint = paint;
  }
  if (value['rememberedLayout'] !== undefined) {
    const layout = parseBackgroundLayout(value['rememberedLayout']);
    if (!layout) return null;
    motion.rememberedLayout = layout;
  }
  if (value['enabled'] === false) return { enabled: false, ...motion };
  if (value['enabled'] !== true) return null;
  const layout = parseBackgroundLayout(value['layout']);
  if (!layout) return null;
  if (value['type'] === 'solid') {
    const color = typeof value['color'] === 'string' ? normalizePaintColor(value['color']) : null;
    return color ? { enabled: true, type: 'solid', color, layout, ...motion } : null;
  }
  if (value['type'] === 'gradient') {
    const paint = parsePaint({ kind: 'gradient', gradient: value['gradient'] });
    if (!paint || paint.kind !== 'gradient') return null;
    return { enabled: true, type: 'gradient', gradient: paint.gradient, layout, ...motion };
  }
  if (value['type'] === 'image') {
    return identity(value['assetId']) &&
      (value['imageFit'] === 'cover' || value['imageFit'] === 'contain')
      ? {
          enabled: true,
          type: 'image',
          assetId: value['assetId'],
          ...motion,
          imageFit: value['imageFit'],
          layout,
        }
      : null;
  }
  return null;
}

function parseSourceStyleInherit(value: unknown): QuickEditSourceStyleInherit | undefined | null {
  if (value === undefined) return undefined;
  if (!isRecord(value)) return null;
  const keys = Object.keys(value);
  if (keys.length === 0) return null;
  const inherit: QuickEditSourceStyleInherit = {};
  for (const key of keys) {
    if (value[key] !== true) return null;
    if (key === 'background') inherit.background = true;
    else if (key === 'windowHeader') inherit.windowHeader = true;
    else if (key === 'sourceFilters') inherit.sourceFilters = true;
    else return null;
  }
  return inherit;
}

function parseSourceStyle(
  value: unknown,
  allowV39Fields: boolean,
  format?: RampFormat
): QuickEditSourceStyle | null {
  if (
    !isRecord(value) ||
    !identity(value['id']) ||
    !isBoundedNumber(value['start'], 0, MAX_QUICK_EDIT_TIME) ||
    !isBoundedNumber(value['end'], 0, MAX_QUICK_EDIT_TIME) ||
    value['start'] >= value['end'] ||
    value['visualAnchor'] === undefined
  )
    return null;
  const visualAnchor = parseReviewVisualAnchor(
    value['visualAnchor'],
    value['end'] - value['start'],
    { format }
  );
  if (!visualAnchor) return null;
  if (
    !allowV39Fields &&
    (value['inherit'] !== undefined || value['enter'] !== undefined || value['exit'] !== undefined)
  )
    return null;
  const inherit = parseSourceStyleInherit(value['inherit']);
  if (inherit === null) return null;

  let background: QuickEditBackgroundSettings | undefined;
  if (inherit?.background) {
    if (value['background'] !== undefined) return null;
  } else {
    const parsedBackground = parseBackgroundSettings(value['background']);
    if (!parsedBackground) return null;
    background = parsedBackground;
  }

  let windowHeader: QuickEditSourceStyle['windowHeader'];
  if (inherit?.windowHeader) {
    if (value['windowHeader'] !== undefined) return null;
  } else {
    const parsedHeader = parseStoredWindowHeader(value['windowHeader']);
    if (parsedHeader === null) return null;
    windowHeader = parsedHeader;
  }

  let sourceFilters: QuickEditSourceStyle['sourceFilters'];
  if (inherit?.sourceFilters) {
    if (value['sourceFilters'] !== undefined) return null;
  } else if (value['sourceFilters'] !== undefined) {
    const parsedFilters = parseSourceImageFilterStack(value['sourceFilters']);
    if (parsedFilters === null) return null;
    sourceFilters = parsedFilters;
  }

  const enter =
    value['enter'] === undefined ? undefined : parseQuickEditSourceStyleTransition(value['enter']);
  if (enter === null) return null;
  const exit =
    value['exit'] === undefined ? undefined : parseQuickEditSourceStyleTransition(value['exit']);
  if (exit === null) return null;

  return {
    id: value['id'],
    start: value['start'],
    end: value['end'],
    visualAnchor,
    ...(inherit ? { inherit } : {}),
    ...(background ? { background } : {}),
    ...(windowHeader ? { windowHeader } : {}),
    ...(sourceFilters ? { sourceFilters } : {}),
    ...(enter ? { enter } : {}),
    ...(exit ? { exit } : {}),
  };
}

function parseSourceStyles(
  value: unknown,
  allowV39Fields: boolean,
  format?: RampFormat
): QuickEditSourceStyle[] | null {
  const styles = parseBoundedArray(value, MAX_QUICK_EDIT_SOURCE_STYLES, (entry) =>
    parseSourceStyle(entry, allowV39Fields, format)
  );
  if (!styles) return null;
  const ids = new Set<string>();
  for (const style of styles) {
    if (ids.has(style.id)) return null;
    ids.add(style.id);
  }
  if (hasSourceStyleCollectionOverlap(styles)) return null;
  return styles;
}

function parseAudioClips(
  value: unknown,
  allowRole: boolean,
  budget: { remaining: number },
  format?: RampFormat
): QuickEditAudioClip[] | null {
  const clips = parseBoundedArray(value, MAX_QUICK_EDIT_AUDIO_CLIPS, (entry) => {
    const clip = parseReviewAudioClip(entry, {
      allowRate: true,
      maxFreezePlacementSpans: budget.remaining,
      format,
    });
    if (clip && isRecord(entry) && entry['role'] !== undefined) {
      const role = reviewMusicRoles.find((item) => item === entry['role']);
      if (!allowRole || !role) return null;
      clip.role = role;
    }
    budget.remaining -= clip?.freezePlacement?.length ?? 0;
    return clip;
  });
  if (!clips) return null;
  const ids = new Set<string>();
  for (const clip of clips) {
    if (ids.has(clip.id)) return null;
    ids.add(clip.id);
  }
  return clips;
}

export function parseOriginalAudio(value: unknown): QuickEditOriginalAudio | null {
  if (
    !isRecord(value) ||
    typeof value['muted'] !== 'boolean' ||
    !isBoundedNumber(value['volume'], 0, MAX_QUICK_EDIT_CLIP_VOLUME)
  )
    return null;
  const audioProcessing =
    value['audioProcessing'] === undefined
      ? undefined
      : parseAudioProcessing(value['audioProcessing']);
  if (audioProcessing === null) return null;
  const ranges =
    value['ranges'] === undefined ? undefined : parseSourceAudioGainRanges(value['ranges']);
  const mutes = value['mutes'] === undefined ? undefined : parseOriginalAudioMutes(value['mutes']);
  if (ranges === null || mutes === null) return null;
  return {
    muted: value['muted'],
    volume: value['volume'],
    ...(audioProcessing ? { audioProcessing } : {}),
    ...(ranges ? { ranges } : {}),
    ...(mutes ? { mutes } : {}),
  };
}

function parsePeakReduction(value: unknown): QuickEditAudioState['peakReduction'] | null {
  if (value === undefined) return;
  if (!isRecord(value) || Object.keys(value).length !== 3) return null;
  const { signal, dips, count } = value;
  if (
    typeof signal !== 'string' ||
    !/^[0-9a-f]{64}$/u.test(signal) ||
    !Array.isArray(dips) ||
    !dips.length ||
    dips.length > reviewPeakLimits.count ||
    typeof count !== 'number' ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > dips.length
  )
    return null;
  const accepted: NonNullable<QuickEditAudioState['peakReduction']> = { signal, count, dips: [] };
  let minimum = 0;
  for (const dip of dips) {
    if (!isRecord(dip) || Object.keys(dip).length !== 3) return null;
    const { start, end, db } = dip;
    if (
      typeof start !== 'number' ||
      !Number.isSafeInteger(start) ||
      start < minimum ||
      typeof end !== 'number' ||
      !Number.isSafeInteger(end) ||
      end <= start ||
      end > 86400 * 48000 ||
      end - start > reviewPeakLimits.duration ||
      typeof db !== 'number' ||
      !Number.isFinite(db) ||
      db <= 0 ||
      db > reviewPeakLimits.db
    )
      return null;
    accepted.dips.push({ start, end, db });
    // Keep the 15 ms release and the following 5 ms attack disjoint.
    minimum = end + reviewPeakLimits.release + reviewPeakLimits.attack;
  }
  return accepted;
}

function parseAudioState(
  value: unknown,
  version: unknown,
  format?: RampFormat
): QuickEditAudioState | null {
  if (!isRecord(value)) return null;
  const reduction = parsePeakReduction(value['peakReduction']);
  if (reduction === null || (reduction && !supportsAdvancedSchema(version, 67))) return null;
  const normalization = value['normalization'];
  if (
    normalization !== undefined &&
    (normalization !== 'tutorial-v1' || !supportsAdvancedSchema(version, 65))
  )
    return null;
  if (value['originalSpeech'] !== undefined && !supportsAdvancedSchema(version, 7)) return null;
  const originalSpeech =
    value['originalSpeech'] === undefined
      ? undefined
      : parseReviewOriginalSpeech(value['originalSpeech']);
  if (originalSpeech === null) return null;
  const speechEnhancement =
    value['speechEnhancement'] === undefined
      ? undefined
      : supportsAdvancedSchema(version, 65)
        ? parseSpeechEnhancements(value['speechEnhancement'])
        : null;
  if (speechEnhancement === null) return null;
  const original = parseOriginalAudio(value['original']);
  const budget = {
    remaining: supportsAdvancedSchema(version, 48) ? MAX_TOTAL_AUDIO_ANCHOR_SPANS : 0,
  };
  const voiceover = parseAudioClips(value['voiceover'], false, budget, format);
  const music = parseAudioClips(
    value['music'],
    supportsAdvancedSchema(version, 52),
    budget,
    format
  );
  if (!original || !voiceover || !music) return null;
  const clips = [...voiceover, ...music];
  if (!supportsAdvancedSchema(version, 60) && clips.some((clip) => clip.binding !== undefined))
    return null;
  if (!supportsAdvancedSchema(version, 56) && clips.some((clip) => clip.beatMarkers !== undefined))
    return null;
  if (!supportsAdvancedSchema(version, 55) && clips.some((clip) => clip.gainPoints !== undefined))
    return null;
  const segments =
    value['voiceoverSegments'] === undefined
      ? undefined
      : parseVoiceoverSegments(value['voiceoverSegments'], format);
  if (
    segments === null ||
    (!segments && clips.some((clip) => clip.sourceAnchor)) ||
    !heldAudioProjectionFits(clips, segments) ||
    music.some((clip) => clip.tempo !== undefined)
  )
    return null;
  if (segments && !audioPlacementsFit(clips, segments.at(-1)?.sourceEnd ?? 0)) return null;
  const chains = value['roleProcessing'];
  const roleProcessing: NonNullable<QuickEditAudioState['roleProcessing']> = {};
  if (chains !== undefined) {
    if (!supportsAdvancedSchema(version, 54) || !isRecord(chains)) return null;
    for (const [role, raw] of Object.entries(chains)) {
      if (role !== 'voiceover' && role !== 'music' && role !== 'ambience' && role !== 'sfx')
        return null;
      const chain = parseAudioProcessing(raw);
      if (!chain) return null;
      roleProcessing[role] = chain;
    }
  }
  const modes = value['roleModes'];
  const roleModes: NonNullable<QuickEditAudioState['roleModes']> = {};
  if (modes !== undefined) {
    if (!supportsAdvancedSchema(version, 53) || !isRecord(modes)) return null;
    for (const [role, mode] of Object.entries(modes)) {
      if (role !== 'voiceover' && role !== 'music' && role !== 'sfx' && role !== 'ambience')
        return null;
      if (!isAudioMixMode(mode)) return null;
      roleModes[role] = mode;
    }
  }
  const timing = {
    ...(normalization === 'tutorial-v1' ? { normalization: 'tutorial-v1' as const } : {}),
    ...(reduction ? { peakReduction: reduction } : {}),
    ...(modes !== undefined ? { roleModes } : {}),
    ...(chains !== undefined ? { roleProcessing } : {}),
    ...(segments ? { voiceoverSegments: segments } : {}),
    ...(originalSpeech ? { originalSpeech } : {}),
    ...(speechEnhancement ? { speechEnhancement } : {}),
  };
  const gains = value['laneVolumes'];
  if (!validOriginalAudioMuteBindings({ original, voiceover, music, ...timing })) return null;
  if (gains === undefined) return { original, voiceover, music, ...timing };
  if (!isRecord(gains)) return null;
  const voiceoverVolume = gains['voiceover'];
  const musicVolume = gains['music'];
  const extra: Pick<NonNullable<QuickEditAudioState['laneVolumes']>, 'sfx' | 'ambience'> = {};
  for (const role of ['sfx', 'ambience'] as const) {
    const gain = gains[role];
    if (gain === undefined) continue;
    if (
      !supportsAdvancedSchema(version, 52) ||
      !isBoundedNumber(gain, 0, MAX_QUICK_EDIT_CLIP_VOLUME)
    )
      return null;
    extra[role] = gain;
  }
  if (
    !isBoundedNumber(voiceoverVolume, 0, MAX_QUICK_EDIT_CLIP_VOLUME) ||
    !isBoundedNumber(musicVolume, 0, MAX_QUICK_EDIT_CLIP_VOLUME)
  )
    return null;
  return {
    original,
    voiceover,
    music,
    laneVolumes: { voiceover: voiceoverVolume, music: musicVolume, ...extra },
    ...timing,
  };
}

function audioPlacementsFit(clips: readonly QuickEditAudioClip[], duration: number) {
  return clips.every(
    (clip) =>
      !clip.sourceAnchor?.some((span) => span.ramp && span.ramp.sourceEnd > duration) &&
      !clip.freezePlacement?.some((span) => span.ramp && span.ramp.sourceEnd > duration)
  );
}

/** A retained phase can outlive the speed edit, but not the bounds of its source. */
export function reviewMotionFits(content: QuickEditAdvancedContent, duration: number) {
  const effects = content.annotationEffects;
  const exceeds = (anchor: ReviewVisualPlacement['visualAnchor']) =>
    anchor?.some((span) => span.ramp && span.ramp.sourceEnd > duration);
  const outside = (item: Pick<ReviewVisualPlacement, 'visualAnchor'>) => exceeds(item.visualAnchor);
  return !(
    content.zoom.regions.some(outside) ||
    content.sourceStyles?.some(outside) ||
    content.cursorMotions?.some(outside) ||
    content.webcam?.positions.some((item) => exceeds(item.transitionAnchor)) ||
    content.webcam?.hiddenRanges.some(outside) ||
    content.interactionTimeline?.presses.some(outside) ||
    content.interactionTimeline?.overrides.some(outside) ||
    effects?.shapeClips?.some(outside) ||
    effects?.textClips?.some(outside) ||
    effects?.instances.some(outside) ||
    !audioPlacementsFit([...content.audio.voiceover, ...content.audio.music], duration) ||
    content.audio.voiceoverSegments?.some(
      (part) => part.ramp && part.ramp.profile.sourceEnd > duration
    )
  );
}

/**
 * Single load point for persisted advanced content (history `advancedContent`
 * operations): the ui chrome is absent by contract and malformed content
 * rejects the operation at the workspace boundary.
 */
export function loadQuickEditAdvancedContentState(
  raw: unknown,
  format?: RampFormat
): QuickEditAdvancedContent | null {
  if (!isRecord(raw) || !supportsAdvancedSchema(raw['schemaVersion'], 2) || 'ui' in raw)
    return null;
  return parseAdvancedContentFields(raw, format);
}

function parseAdvancedContentFields(
  raw: Record<string, unknown>,
  format?: RampFormat
): QuickEditAdvancedContent | null {
  if (
    isRecord(raw['audio']) &&
    Array.isArray(raw['audio']['music']) &&
    raw['audio']['music'].some(
      (clip: unknown) => isRecord(clip) && clip['sourceAnchor'] !== undefined
    ) &&
    !supportsAdvancedSchema(raw['schemaVersion'], 34)
  )
    return null;
  const sourceFilters =
    raw['sourceFilters'] === undefined
      ? undefined
      : parseSourceImageFilterStack(raw['sourceFilters']);
  if (
    sourceFilters === null ||
    (sourceFilters && !supportsAdvancedSchema(raw['schemaVersion'], 30))
  )
    return null;
  const sourceStyles =
    raw['sourceStyles'] === undefined
      ? undefined
      : parseSourceStyles(
          raw['sourceStyles'],
          supportsAdvancedSchema(raw['schemaVersion'], 39),
          format
        );
  if (
    sourceStyles === null ||
    (sourceStyles !== undefined && !supportsAdvancedSchema(raw['schemaVersion'], 37))
  )
    return null;
  const cameraFollowDefaults =
    raw['cameraFollowDefaults'] === undefined
      ? undefined
      : parseCameraFollowSettings(raw['cameraFollowDefaults']);
  if (
    cameraFollowDefaults === null ||
    (cameraFollowDefaults && !supportsAdvancedSchema(raw['schemaVersion'], 20))
  )
    return null;
  const cursorAppearance =
    raw['cursorAppearance'] === undefined
      ? undefined
      : parseQuickEditCursorAppearance(raw['cursorAppearance']);
  if (
    cursorAppearance === null ||
    (cursorAppearance !== undefined && !supportsAdvancedSchema(raw['schemaVersion'], 42))
  )
    return null;
  const cursorMotionEnabled = raw['cursorMotionEnabled'];
  if (
    cursorMotionEnabled !== undefined &&
    (typeof cursorMotionEnabled !== 'boolean' || !supportsAdvancedSchema(raw['schemaVersion'], 29))
  )
    return null;
  const cursorMotions =
    raw['cursorMotions'] === undefined
      ? undefined
      : parseReviewCursorMotions(
          raw['cursorMotions'],
          supportsAdvancedSchema(raw['schemaVersion'], 38),
          supportsAdvancedSchema(raw['schemaVersion'], 42),
          format
        );
  if (
    cursorMotions === null ||
    (cursorMotions && !supportsAdvancedSchema(raw['schemaVersion'], 29))
  )
    return null;
  const cursorFocusPath =
    raw['cursorFocusPath'] === undefined ? undefined : parseCursorFocusPath(raw['cursorFocusPath']);
  if (
    cursorFocusPath === null ||
    (cursorFocusPath && !supportsAdvancedSchema(raw['schemaVersion'], 18))
  )
    return null;
  const actionAudio = parseReviewActionAudio(raw['actionAudio']);
  if (actionAudio === null || (actionAudio && !supportsAdvancedSchema(raw['schemaVersion'], 17)))
    return null;
  const text =
    isRecord(raw) && raw['text'] !== undefined ? parseReviewTextDocument(raw['text']) : undefined;
  const captions =
    isRecord(raw) && raw['captions'] !== undefined
      ? parseReviewCaptionSettings(raw['captions'])
      : undefined;
  const annotationEffects =
    isRecord(raw) && raw['annotationEffects'] !== undefined
      ? parseReviewAnnotationEffects(raw['annotationEffects'], undefined, format)
      : undefined;
  if (
    (text?.fragments.some((fragment) => fragment.sourceAnchor) &&
      !supportsAdvancedSchema(raw['schemaVersion'], 27)) ||
    text === null ||
    captions === null ||
    annotationEffects === null ||
    (annotationEffects?.shapeClips?.some((c) => c.privacy) &&
      !supportsAdvancedSchema(raw['schemaVersion'], 68)) ||
    (usesGraphicGroupsSchema(annotationEffects) &&
      !supportsAdvancedSchema(raw['schemaVersion'], 66)) ||
    ((cursorMotions?.some((c) => c.binding !== undefined) ||
      annotationEffects?.instances.some((c) => c.binding !== undefined) ||
      annotationEffects?.shapeClips?.some((c) => c.binding !== undefined) ||
      annotationEffects?.textClips?.some((c) => c.binding !== undefined)) &&
      !supportsAdvancedSchema(raw['schemaVersion'], 63)) ||
    (annotationEffects?.textClips?.some((c) => c.parent || c.clipToBox) &&
      !supportsAdvancedSchema(raw['schemaVersion'], 59)) ||
    (annotationEffects?.shapeClips?.some((c) => c.kind !== 'rectangle') &&
      !supportsAdvancedSchema(raw['schemaVersion'], 57)) ||
    (annotationEffects?.shapeClips?.some((c) => c.sourceX !== undefined) &&
      !supportsAdvancedSchema(raw['schemaVersion'], 51)) ||
    (annotationEffects?.shapeClips?.length && !supportsAdvancedSchema(raw['schemaVersion'], 50)) ||
    (annotationEffects && !supportsAdvancedSchema(raw['schemaVersion'], 15)) ||
    (annotationEffects?.textClips?.length && !supportsAdvancedSchema(raw['schemaVersion'], 35)) ||
    (annotationEffects?.textClips?.some((clip) => clip.attachment !== undefined) &&
      !supportsAdvancedSchema(raw['schemaVersion'], 36)) ||
    (annotationEffects?.textClips?.some((clip) => clip.visualAnchor !== undefined) &&
      !supportsAdvancedSchema(raw['schemaVersion'], 43))
  )
    return null;
  if (raw['webcam'] !== undefined && !supportsAdvancedSchema(raw['schemaVersion'], 3)) return null;
  const zoom = parseZoomState(raw['zoom'], supportsAdvancedSchema(raw['schemaVersion'], 3), format);
  if (
    zoom?.regions.some((r) => r.binding !== undefined) &&
    !supportsAdvancedSchema(raw['schemaVersion'], 61)
  )
    return null;
  if (zoom?.regions.some(usesFocusSpeed) && !supportsAdvancedSchema(raw['schemaVersion'], 62))
    return null;
  if (zoom?.regions.some(usesCameraLens) && !supportsAdvancedSchema(raw['schemaVersion'], 58))
    return null;
  if (
    zoom?.regions.some((r) => r.keys !== undefined) &&
    !supportsAdvancedSchema(raw['schemaVersion'], 38)
  )
    return null;
  if (
    zoom?.regions.some((r) =>
      r.keys?.some((key) => key.family === '3d' && key.cursorComposition !== undefined)
    ) &&
    !supportsAdvancedSchema(raw['schemaVersion'], 40)
  )
    return null;
  if (
    zoom?.regions.some((r) =>
      r.keys?.some((key) => key.family === 'zoom' && key.motionBlur !== undefined)
    ) &&
    !supportsAdvancedSchema(raw['schemaVersion'], 41)
  )
    return null;
  if (
    zoom?.regions.some((r) => r.effect === '3d') &&
    !supportsAdvancedSchema(raw['schemaVersion'], 33)
  )
    return null;
  if (
    zoom?.regions.some((region) => requiresExtendedBorderSchema(region.border)) &&
    !supportsAdvancedSchema(raw['schemaVersion'], 26)
  )
    return null;
  if (
    zoom?.regions.some((region) => region.cameraFollow !== undefined) &&
    !supportsAdvancedSchema(raw['schemaVersion'], 20)
  )
    return null;
  if (
    zoom &&
    !supportsAdvancedSchema(raw['schemaVersion'], 19) &&
    zoom.regions.some((region) => region.followCursor !== undefined)
  )
    return null;
  const background = parseBackgroundSettings(raw['background']);
  if (
    !supportsAdvancedSchema(raw['schemaVersion'], 50) &&
    (background?.motion?.keys || sourceStyles?.some((style) => style.background?.motion?.keys))
  )
    return null;
  if (
    !supportsAdvancedSchema(raw['schemaVersion'], 28) &&
    (background?.motion !== undefined ||
      zoom?.regions.some((region) => region.cursorComposition !== undefined))
  )
    return null;
  const audio = parseAudioState(raw['audio'], raw['schemaVersion'], format);
  if (
    audio &&
    !supportsAdvancedSchema(raw['schemaVersion'], 44) &&
    [...audio.voiceover, ...audio.music].some((clip) =>
      clip.sourceAnchor?.some((span) => span.rate !== undefined)
    )
  )
    return null;
  if (
    audio &&
    !supportsAdvancedSchema(raw['schemaVersion'], 31) &&
    (audio.original.audioProcessing !== undefined ||
      [...audio.voiceover, ...audio.music].some((clip) => clip.audioProcessing !== undefined))
  )
    return null;
  const interactionTimeline = parseReviewInteractionTimeline(raw['interactionTimeline'], {
    format,
    allowVisualAnchors: supportsAdvancedSchema(raw['schemaVersion'], 45),
  });
  if (
    interactionTimeline === null ||
    (interactionTimeline && !supportsAdvancedSchema(raw['schemaVersion'], 32)) ||
    (hasReviewInteractionVisualAnchors(interactionTimeline) &&
      !supportsAdvancedSchema(raw['schemaVersion'], 45))
  )
    return null;
  const actionsEnabled = raw['actionsEnabled'];
  if (actionsEnabled !== undefined && typeof actionsEnabled !== 'boolean') return null;
  const keyAnimations = parseReviewKeyAnimations(raw['keyAnimations']);
  if (keyAnimations === null) return null;
  const clickAnimations = parseReviewClickAnimations(raw['clickAnimations']);
  if (clickAnimations === null) return null;
  if (
    !supportsAdvancedSchema(raw['schemaVersion'], 18) &&
    (clickAnimations?.some(
      (style) => style.gestureAppearance !== undefined || style.gestureArea !== undefined
    ) ||
      actionAudio?.some(
        (style) =>
          style.presetId?.endsWith('-v2') ||
          style.downEnabled !== undefined ||
          style.upEnabled !== undefined ||
          style.downGain !== undefined ||
          style.upGain !== undefined ||
          style.includeRepeats !== undefined
      ))
  )
    return null;
  const canvas = raw['canvas'] === undefined ? undefined : parseQuickEditCanvas(raw['canvas']);
  if (canvas?.crop && !supportsAdvancedSchema(raw['schemaVersion'], 21)) return null;
  const windowHeader = parseStoredWindowHeader(raw['windowHeader']);
  const webcam =
    raw['webcam'] === undefined
      ? undefined
      : parseQuickEditWebcam(raw['webcam'], {
          allowAnchors: supportsAdvancedSchema(raw['schemaVersion'], 46),
          format,
        });
  if (
    webcam &&
    !supportsAdvancedSchema(raw['schemaVersion'], 24) &&
    (webcam.screenBehavior !== undefined ||
      webcam.positions.some((position) => position.screenBehavior !== undefined))
  )
    return null;
  if (
    webcam &&
    !supportsAdvancedSchema(raw['schemaVersion'], 47) &&
    (webcam.splitFraming !== undefined ||
      webcam.positions.some((item) => item.splitFraming !== undefined))
  )
    return null;
  if (webcam?.shadowDirection !== undefined && !supportsAdvancedSchema(raw['schemaVersion'], 25))
    return null;
  if (raw['watermark'] !== undefined && !supportsAdvancedSchema(raw['schemaVersion'], 5))
    return null;
  const watermark =
    raw['watermark'] === undefined ? undefined : parseQuickEditWatermark(raw['watermark']);
  if (raw['presentation'] !== undefined && !supportsAdvancedSchema(raw['schemaVersion'], 6))
    return null;
  const presentation =
    raw['presentation'] === undefined ? undefined : parseStoredPresentation(raw['presentation']);
  if (presentation === null) return null;
  if (canvas === null || windowHeader === null || webcam === null || watermark === null)
    return null;
  if (!zoom || !background || !audio) return null;
  const content: QuickEditAdvancedContent = {
    schemaVersion: QUICK_EDIT_ADVANCED_SCHEMA_VERSION,
    ...(cameraFollowDefaults ? { cameraFollowDefaults } : {}),
    ...(cursorFocusPath ? { cursorFocusPath } : {}),
    ...(cursorAppearance ? { cursorAppearance } : {}),
    ...(cursorMotions ? { cursorMotions } : {}),
    ...(cursorMotionEnabled === undefined ? {} : { cursorMotionEnabled }),
    zoom,
    background,
    audio,
    ...(sourceFilters ? { sourceFilters } : {}),
    ...(sourceStyles ? { sourceStyles } : {}),
    ...(text ? { text } : {}),
    ...(captions ? { captions } : {}),
    ...(annotationEffects ? { annotationEffects } : {}),
    ...(actionsEnabled === undefined ? {} : { actionsEnabled }),
    ...(interactionTimeline ? { interactionTimeline } : {}),
    ...(keyAnimations ? { keyAnimations } : {}),
    ...(clickAnimations ? { clickAnimations } : {}),
    ...(actionAudio ? { actionAudio } : {}),
    ...(canvas ? { canvas } : {}),
    ...(windowHeader ? { windowHeader } : {}),
    ...(webcam ? { webcam } : {}),
    ...(watermark ? { watermark } : {}),
    ...(presentation ? { presentation } : {}),
  };
  if (!supportsAdvancedSchema(raw['schemaVersion'], 69) && hasReviewCaptionMargins(content))
    return null;
  return !supportsAdvancedSchema(raw['schemaVersion'], 64) && hasReviewLibraryFonts(content)
    ? null
    : content;
}

/** A zero margin is an explicit choice, including on hidden phrases and disabled tracks. */
export function hasReviewCaptionMargins(content: QuickEditAdvancedContent) {
  return (
    content.captions?.style.margin !== undefined ||
    !!content.text?.fragments.some((fragment) => fragment.style?.margin !== undefined)
  );
}

/** Schema 66 also retains poses, directional motion and scaled arrowheads after dissolution. */
export function usesGraphicGroupsSchema(lane: QuickEditAdvancedContent['annotationEffects']) {
  return (
    lane?.graphicGroups !== undefined ||
    !!lane?.textClips?.some((clip) => clip.motionRotation !== undefined) ||
    !!lane?.shapeClips?.some((shape) => shape.outer !== undefined || shape.headSize !== undefined)
  );
}

/** Inactive choices remain authored data and cannot be represented in a pre-64 snapshot. */
export function hasReviewLibraryFonts(content: QuickEditAdvancedContent) {
  return Boolean(
    content.captions?.style.font ||
    content.text?.fragments.some((fragment) => fragment.style?.font) ||
    content.annotationEffects?.textClips?.some((clip) => isLibraryFont(clip.appearance?.family)) ||
    isLibraryFont(content.watermark?.text.font)
  );
}

/**
 * Single load point for persisted advanced quick-editor state: absent legacy data becomes
 * defaults, malformed fields reject the whole record at the workspace boundary, and the
 * known v1 format migrates through the replayed result-time segments.
 */
export function loadQuickEditAdvancedState(
  raw: unknown,
  segments?: readonly ReviewTimeSegment[],
  format?: RampFormat
): QuickEditAdvancedState | null {
  if (raw === undefined) return createQuickEditAdvancedState();
  if (!isRecord(raw)) return null;
  const version = raw['schemaVersion'];
  if (supportsAdvancedSchema(version, 2)) return parseAdvancedFields(raw, format);
  if (version === QUICK_EDIT_ADVANCED_SCHEMA_V1 && segments) {
    const parsed = parseAdvancedFields(raw);
    if (!parsed) return null;
    const { schemaVersion: _schemaVersion, ...fields } = parsed;
    return migrateQuickEditAdvancedV1(fields, segments);
  }
  return null;
}

/** Parses the current shape; the recovery copy is an opaque string. */
function parseAdvancedFields(
  raw: Record<string, unknown>,
  format?: RampFormat
): QuickEditAdvancedState | null {
  const content = parseAdvancedContentFields(raw, format);
  const ui = parseUiState(raw['ui']);
  const recovery = raw['recoveryV1'];
  if (!content || !ui || (recovery !== undefined && typeof recovery !== 'string')) return null;
  const { schemaVersion, zoom, background, audio, ...decorations } = content;
  return {
    schemaVersion,
    ...(recovery === undefined ? {} : { recoveryV1: recovery }),
    ui,
    zoom,
    background,
    ...decorations,
    audio,
  };
}

/** Durable scene resources use the project-asset owner; pure model IDs are transport-neutral. */
function parseStoredPresentation(raw: unknown) {
  const settings = parseQuickEditPresentationSettings(raw);
  if (!settings) return null;
  for (const slot of [settings.intro, settings.outro]) {
    for (const resource of [slot.image, slot.video]) {
      if (resource && !/^project-asset:\S{1,242}$/u.test(resource.assetId)) return null;
    }
  }
  return settings;
}

/** Historical admission is explicit: never accept an unknown/fractional schema. */
export function supportsAdvancedSchema(version: unknown, firstHistorical: number): boolean {
  return (
    version === QUICK_EDIT_ADVANCED_SCHEMA_VERSION ||
    [
      2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26,
      27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49,
      50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68,
    ].some((known) => known >= firstHistorical && version === known)
  );
}
