import { parseBeatMarkers } from '../../audio/rhythm';
import { parseAudioGainPoints } from '../../audio/source-envelope';
import { MAX_RECTANGLE_KEYS, rectangleKeyCount, validNativeRectangle } from '../motion/rectangle';
import { validAnimationClock } from '../effect-instance/timing';
import { validAnimatedTitle, validAnimatedTitleWork } from '../text/animated-title';
import { validVideoSourceStyles } from '../scene/source-styles';
import { parseAudioProcessing } from '@sniptale/runtime-contracts/audio-effects';
import { parseSourceImageFilterStack } from '../../../image-filters/contract';
import { isCameraShadowDirection } from '../camera/shadow-direction';
import { parseReviewSpeechTranscript } from '../../review/speech-validation';
import { parseMediaSourceCrop } from '../media-crop';
import {
  MAX_CAMERA_HIDDEN_RANGES,
  MAX_RETAINED_CAMERA_HIDDEN_RANGES,
  parseCameraHiddenRanges,
} from '../camera/visibility';
import { isCameraSplitSide, isCameraScreenBehavior, isCameraSplitFraming } from '../camera/split';
import { MAX_CAMERA_PROJECT_PHASE_UNITS } from '../camera/transition-phase';
import { parseColor } from '@sniptale/foundation/color';
import { parseWindowHeaderPresentation } from '@sniptale/runtime-contracts/window-header';
import { isCameraAppearance, isCameraCrop } from '../camera/appearance';
import type { VideoProjectClip } from '../types/index';
import {
  VideoClipLinkMode,
  VideoClipTransitionKind,
  VideoMediaFitMode,
  VideoMediaShadowMode,
  VideoProjectClipType,
  isVideoProjectDurationMode,
  VideoProjectShapeType,
} from '../types/index';
import {
  MAX_VIDEO_PROJECT_ITEMS,
  isBoolean,
  isBoundedArray,
  isBoundedNumber,
  isBoundedString,
  isColorString,
  isCoordinate,
  isEnumValue,
  isNullable,
  isPlaybackRate,
  isPositiveStyleSize,
  isProjectDimension,
  isRecord,
  isRect,
  isString,
  isStyleSize,
  isUnitInterval,
  isVolume,
  MAX_VIDEO_PROJECT_DURATION_SECONDS,
} from './primitives';
import { hasAnnotationFields } from './annotations';
import { parseVideoProjectVoiceTextSnapshot } from '../text/voice-take';

/** Refuses unsupported retained fields that the shared parser would normalize away. */
function isRetainedPresentationClock(value: unknown): boolean {
  return (
    isRecord(value) &&
    Object.keys(value).every((key) => key === 'time' || key === 'sourceTime' || key === 'rate') &&
    isBoundedNumber(
      value['time'],
      -MAX_VIDEO_PROJECT_DURATION_SECONDS,
      MAX_VIDEO_PROJECT_DURATION_SECONDS
    ) &&
    isBoundedNumber(value['sourceTime'], 0, MAX_VIDEO_PROJECT_DURATION_SECONDS) &&
    isPlaybackRate(value['rate'])
  );
}

function isRetainedAudioTranscript(value: unknown): boolean {
  const parsed = parseReviewSpeechTranscript(value);
  if (!parsed || !isRecord(value)) return false;
  if (
    Object.keys(value).some(
      (key) =>
        !['version', 'phrases', 'replacements', 'profile', 'transcriptionModelId'].includes(key)
    )
  )
    return false;
  if (!Array.isArray(value['phrases']) || !Array.isArray(value['replacements'])) return false;
  const profiles = [value['profile']];
  for (const phrase of value['phrases']) {
    if (
      !isRecord(phrase) ||
      Object.keys(phrase).some(
        (key) =>
          ![
            'id',
            'start',
            'end',
            'text',
            'originalText',
            'revision',
            'alignment',
            'words',
          ].includes(key)
      )
    )
      return false;
    if (
      Array.isArray(phrase['words']) &&
      phrase['words'].some(
        (word: unknown) =>
          !isRecord(word) ||
          Object.keys(word).some((key) => !['text', 'start', 'end'].includes(key))
      )
    )
      return false;
  }
  for (const replacement of value['replacements']) {
    if (
      !isRecord(replacement) ||
      Object.keys(replacement).some(
        (key) =>
          ![
            'id',
            'start',
            'end',
            'assetId',
            'duration',
            'phraseId',
            'revision',
            'text',
            'textSignature',
            'profile',
          ].includes(key)
      )
    )
      return false;
    profiles.push(replacement['profile']);
  }
  return profiles.every(
    (profile) =>
      profile === undefined ||
      (isRecord(profile) &&
        Object.keys(profile).every((key) =>
          ['modelId', 'voiceId', 'responseFormat', 'speed', 'instructions'].includes(key)
        ))
  );
}

function isTransform(value: unknown): boolean {
  return (
    isRecord(value) &&
    isCoordinate(value['x']) &&
    isCoordinate(value['y']) &&
    isProjectDimension(value['width']) &&
    isProjectDimension(value['height']) &&
    isBoundedNumber(value['rotation'], -3600, 3600) &&
    isUnitInterval(value['opacity'])
  );
}

function isEffectAttachment(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (value['kind'] === 'viewport') return Object.keys(value).length === 1;
  return (
    value['kind'] === 'source' &&
    Object.keys(value).length === 3 &&
    isBoundedString(value['assetId'], 256) &&
    isString(value['assetId']) &&
    value['assetId'].length > 0 &&
    value['assetId'].trim() === value['assetId'] &&
    isBoundedString(value['sourceInstanceId'], 256) &&
    isString(value['sourceInstanceId']) &&
    value['sourceInstanceId'].length > 0 &&
    value['sourceInstanceId'].trim() === value['sourceInstanceId']
  );
}

function isEffectSourceRange(value: unknown): boolean {
  return (
    isRecord(value) &&
    Object.keys(value).every((key) =>
      ['assetId', 'sourceInstanceId', 'start', 'end', 'dormant'].includes(key)
    ) &&
    isEffectAttachment({
      kind: 'source',
      assetId: value['assetId'],
      sourceInstanceId: value['sourceInstanceId'],
    }) &&
    isBoundedNumber(value['start'], 0, MAX_VIDEO_PROJECT_DURATION_SECONDS) &&
    isBoundedNumber(value['end'], 0, MAX_VIDEO_PROJECT_DURATION_SECONDS) &&
    value['end'] > value['start'] &&
    (value['dormant'] === undefined || value['dormant'] === true)
  );
}

function isPlaybackPhase(value: unknown): boolean {
  return (
    isRecord(value) &&
    Object.keys(value).every((key) => ['offset', 'duration'].includes(key)) &&
    isBoundedNumber(
      value['offset'],
      -MAX_VIDEO_PROJECT_DURATION_SECONDS,
      MAX_VIDEO_PROJECT_DURATION_SECONDS
    ) &&
    isBoundedNumber(value['duration'], Number.MIN_VALUE, MAX_VIDEO_PROJECT_DURATION_SECONDS)
  );
}

function isPlaybackWindow(value: unknown, duration: number): boolean {
  return (
    isRecord(value) &&
    Object.keys(value).every((key) =>
      ['offset', 'extent', 'holdAt', 'fadePhase', 'gainPhase'].includes(key)
    ) &&
    isBoundedNumber(value['offset'], 0, MAX_VIDEO_PROJECT_DURATION_SECONDS) &&
    (value['extent'] === undefined ||
      (isBoundedNumber(value['extent'], Number.MIN_VALUE, MAX_VIDEO_PROJECT_DURATION_SECONDS) &&
        typeof value['extent'] === 'number' &&
        typeof value['offset'] === 'number' &&
        value['offset'] + duration <= value['extent'] + 0.000_001)) &&
    (value['holdAt'] === undefined ||
      isBoundedNumber(value['holdAt'], 0, MAX_VIDEO_PROJECT_DURATION_SECONDS)) &&
    (value['fadePhase'] === undefined || isPlaybackPhase(value['fadePhase'])) &&
    (value['gainPhase'] === undefined || isPlaybackPhase(value['gainPhase']))
  );
}

function hasBaseClipFields(value: Record<string, unknown>): boolean {
  return (
    (value['sourceStyles'] === undefined ||
      (value['type'] === VideoProjectClipType.VIDEO &&
        validVideoSourceStyles(value['sourceStyles'], isRememberedWindowLayout))) &&
    (value['sourceFilters'] === undefined ||
      (value['type'] === VideoProjectClipType.VIDEO &&
        parseSourceImageFilterStack(value['sourceFilters']) !== null)) &&
    (value['sourceRange'] === undefined ||
      (value['type'] === VideoProjectClipType.EFFECT &&
        value['attachment'] !== undefined &&
        isEffectSourceRange(value['sourceRange']))) &&
    (value['rectangle'] === undefined ||
      (value['type'] === 'SHAPE' &&
        (value['shapeType'] === 'RECTANGLE' ||
          (isRecord(value['rectangle']) &&
            value['rectangle']['live'] === undefined &&
            !value['rectangle']['fullFrame'])) &&
        value['embeddedAsset'] === undefined &&
        validNativeRectangle(value['rectangle']))) &&
    (value['animationClock'] === undefined ||
      ((value['type'] === 'EFFECT' ||
        (value['type'] === 'SHAPE' && value['rectangle'] !== undefined) ||
        (value['type'] === 'TEXT' && value['title'] !== undefined)) &&
        value['playbackWindow'] !== undefined &&
        validAnimationClock(value['animationClock']))) &&
    (value['title'] === undefined ||
      (value['type'] === 'TEXT' &&
        isEffectAttachment(value['attachment']) &&
        validAnimatedTitle(value['title'], value['text']) &&
        ((!value['title'].parent && !value['title'].clipToBox) ||
          (isRecord(value['attachment']) && value['attachment']['kind'] === 'viewport')))) &&
    (value['attachment'] === undefined ||
      ((value['type'] === VideoProjectClipType.EFFECT ||
        (value['type'] === 'TEXT' && value['title'] !== undefined)) &&
        isEffectAttachment(value['attachment']))) &&
    isString(value['id']) &&
    isString(value['trackId']) &&
    isEnumValue(value['type'], VideoProjectClipType) &&
    isString(value['name']) &&
    isNullable(value['groupId'], isString) &&
    isEnumValue(value['linkMode'], VideoClipLinkMode) &&
    isBoundedNumber(value['startTime'], 0, MAX_VIDEO_PROJECT_DURATION_SECONDS) &&
    isBoundedNumber(value['duration'], 0, MAX_VIDEO_PROJECT_DURATION_SECONDS) &&
    (value['playbackWindow'] === undefined ||
      (typeof value['duration'] === 'number' &&
        (value['duration'] > 0 ||
          ((value['type'] === VideoProjectClipType.VIDEO ||
            value['type'] === VideoProjectClipType.AUDIO) &&
            isRecord(value['playbackWindow']) &&
            typeof value['playbackWindow']['extent'] === 'number' &&
            value['playbackWindow']['extent'] > 0)) &&
        isPlaybackWindow(value['playbackWindow'], value['duration']))) &&
    (value['effectsBypassed'] === undefined || isBoolean(value['effectsBypassed'])) &&
    isBoolean(value['muted']) &&
    isVolume(value['volume']) &&
    (value['audioGainStart'] === undefined || isVolume(value['audioGainStart'])) &&
    (value['audioGainEnd'] === undefined || isVolume(value['audioGainEnd'])) &&
    (value['volumeEnvelopeStart'] === undefined || isVolume(value['volumeEnvelopeStart'])) &&
    (value['volumeEnvelopeEnd'] === undefined || isVolume(value['volumeEnvelopeEnd'])) &&
    isBoundedNumber(value['fadeInMs'], 0, MAX_VIDEO_PROJECT_DURATION_SECONDS * 1000) &&
    isBoundedNumber(value['fadeOutMs'], 0, MAX_VIDEO_PROJECT_DURATION_SECONDS * 1000) &&
    isEnumValue(value['transitionIn'], VideoClipTransitionKind) &&
    isEnumValue(value['transitionOut'], VideoClipTransitionKind) &&
    isTransform(value['transform'])
  );
}

type CameraClipBudget = { remaining: number; allowSplitFraming: boolean };

function hasAdmittedSplitFraming(value: Record<string, unknown>, allowed: boolean) {
  const framing = value['cameraSplitFraming'];
  return framing === undefined || (allowed && isCameraSplitFraming(framing));
}

function hasCameraPhaseFrom(value: unknown, allowSplitFraming: boolean): boolean {
  if (value === undefined) return true;
  return (
    isRecord(value) &&
    isTransform(value['transform']) &&
    isEnumValue(value['fitMode'], VideoMediaFitMode) &&
    (value['crop'] === undefined || isCameraCrop(value['crop'])) &&
    (value['cameraSplit'] === undefined ||
      value['cameraSplit'] === null ||
      isCameraSplitSide(value['cameraSplit'])) &&
    (value['cameraScreenBehavior'] === undefined ||
      isCameraScreenBehavior(value['cameraScreenBehavior'])) &&
    hasAdmittedSplitFraming(value, allowSplitFraming)
  );
}

function countCameraPhaseSlices(
  value: unknown,
  transitionDuration: number,
  limit: number,
  allowSplitFraming: boolean
): number | null {
  if (
    !isRecord(value) ||
    !isBoundedNumber(value['duration'], Number.MIN_VALUE, transitionDuration) ||
    !Array.isArray(value['slices']) ||
    value['slices'].length > limit ||
    !hasCameraPhaseFrom(value['from'], allowSplitFraming)
  )
    return null;
  const slices: readonly unknown[] = value['slices'];
  let previousEnd = 0;
  for (const slice of slices) {
    if (
      !isRecord(slice) ||
      !isBoundedNumber(slice['start'], 0, MAX_VIDEO_PROJECT_DURATION_SECONDS) ||
      !isBoundedNumber(slice['end'], 0, MAX_VIDEO_PROJECT_DURATION_SECONDS) ||
      slice['start'] < previousEnd - 1e-7 ||
      slice['end'] <= slice['start'] ||
      !isBoundedNumber(slice['offset'], 0, value['duration'] + 1e-7) ||
      !isBoundedNumber(slice['rate'], 0, MAX_VIDEO_PROJECT_DURATION_SECONDS) ||
      slice['offset'] + (slice['end'] - slice['start']) * slice['rate'] > value['duration'] + 1e-7
    )
      return null;
    previousEnd = slice['end'];
  }
  return slices.length;
}

function hasCameraPositions(
  value: unknown,
  allowPhase: boolean,
  budget: CameraClipBudget | undefined
): boolean {
  if (value === undefined) return true;
  if (!Array.isArray(value) || value.length > 512) return false;
  const ids = new Set<string>();
  let previous = -1;
  let remainingPhaseSlices = 16_384;
  return value.every((item: unknown) => {
    if (
      !isRecord(item) ||
      !isBoundedString(item['id'], 256) ||
      !isString(item['id']) ||
      ids.has(item['id']) ||
      !isBoundedNumber(item['sourceTime'], 0, MAX_VIDEO_PROJECT_DURATION_SECONDS) ||
      typeof item['sourceTime'] !== 'number' ||
      item['sourceTime'] <= previous ||
      (item['crop'] !== undefined && !isCameraCrop(item['crop'])) ||
      (item['cameraScreenBehavior'] !== undefined &&
        !isCameraScreenBehavior(item['cameraScreenBehavior'])) ||
      !hasAdmittedSplitFraming(item, budget?.allowSplitFraming ?? true) ||
      (item['cameraSplit'] !== undefined &&
        item['cameraSplit'] !== null &&
        !isCameraSplitSide(item['cameraSplit'])) ||
      !isTransform(item['transform']) ||
      !isRecord(item['transform']) ||
      Number(item['transform']['width']) <= 0 ||
      Number(item['transform']['height']) <= 0 ||
      !isEnumValue(item['fitMode'], VideoMediaFitMode) ||
      !isRecord(item['transition']) ||
      !(
        item['transition']['kind'] === 'instant' ||
        item['transition']['kind'] === 'smooth' ||
        item['transition']['kind'] === 'shrink'
      ) ||
      !isBoundedNumber(item['transition']['duration'], 0, MAX_VIDEO_PROJECT_DURATION_SECONDS)
    )
      return false;
    if (item['phase'] !== undefined) {
      if (!allowPhase || item['transition']['kind'] === 'instant') return false;
      const limit = Math.min(remainingPhaseSlices, budget ? budget.remaining - 1 : Infinity);
      const count = countCameraPhaseSlices(
        item['phase'],
        item['transition']['duration'],
        limit,
        budget?.allowSplitFraming ?? true
      );
      if (count === null) return false;
      remainingPhaseSlices -= count;
      if (budget) budget.remaining -= 1 + count;
    }
    ids.add(item['id']);
    previous = item['sourceTime'];
    return true;
  });
}

function isRememberedWindowLayout(value: unknown): boolean {
  return (
    isRecord(value) &&
    isBoundedNumber(value['padding'], 0, 4096) &&
    isBoundedNumber(value['windowCornerRadius'], 0, 4096) &&
    (value['shadowIntensity'] === undefined || isBoundedNumber(value['shadowIntensity'], 0, 100)) &&
    (value['shadowColor'] === undefined ||
      (isColorString(value['shadowColor']) && parseColor(value['shadowColor']) !== null)) &&
    (value['shadowMode'] === undefined || isEnumValue(value['shadowMode'], VideoMediaShadowMode))
  );
}

function hasMediaVisualFields(value: Record<string, unknown>): boolean {
  return (
    (value['rememberedWindowLayout'] === undefined ||
      isRememberedWindowLayout(value['rememberedWindowLayout'])) &&
    (value['windowHeader'] === undefined ||
      parseWindowHeaderPresentation(value['windowHeader']) !== null) &&
    (value['rememberedWindowHeader'] === undefined ||
      parseWindowHeaderPresentation(value['rememberedWindowHeader']) !== null) &&
    isEnumValue(value['fitMode'], VideoMediaFitMode) &&
    (value['fitScalePercent'] === undefined ||
      isBoundedNumber(value['fitScalePercent'], 1, 1000)) &&
    (value['shadowIntensity'] === undefined || isBoundedNumber(value['shadowIntensity'], 0, 100))
  );
}

function isTextStyle(value: unknown): boolean {
  return (
    isRecord(value) &&
    isPositiveStyleSize(value['fontSize']) &&
    isBoundedString(value['fontFamily'], 256) &&
    isBoundedNumber(value['fontWeight'], 1, 1000) &&
    isColorString(value['color']) &&
    isColorString(value['backgroundColor']) &&
    isColorString(value['borderColor']) &&
    isStyleSize(value['borderWidth']) &&
    isStyleSize(value['padding']) &&
    isStyleSize(value['borderRadius']) &&
    isBoundedNumber(value['lineHeight'], 0.1, 8) &&
    (value['textAlign'] === 'left' ||
      value['textAlign'] === 'center' ||
      value['textAlign'] === 'right')
  );
}

function isShapeStyle(value: unknown): boolean {
  return (
    isRecord(value) &&
    isColorString(value['fillColor']) &&
    isColorString(value['strokeColor']) &&
    isStyleSize(value['strokeWidth']) &&
    isStyleSize(value['borderRadius'])
  );
}

function isEmbeddedShapeAsset(value: unknown): boolean {
  return (
    isRecord(value) &&
    isString(value['assetId']) &&
    (value['opacity'] === undefined || isUnitInterval(value['opacity'])) &&
    isRect(value['placement'])
  );
}

function hasOriginalAudioMute(value: Record<string, unknown>): boolean {
  const mute = value['originalAudioMute'];
  if (mute === undefined) return true;
  if (
    value['type'] !== VideoProjectClipType.AUDIO ||
    !isRecord(mute) ||
    Object.keys(mute).some((key) => !['volume', 'targets'].includes(key)) ||
    !isUnitInterval(mute['volume']) ||
    !Array.isArray(mute['targets']) ||
    !mute['targets'].length ||
    mute['targets'].length > 512
  )
    return false;
  const identities = new Set<string>();
  return mute['targets'].every((target: unknown) => {
    if (
      !isRecord(target) ||
      Object.keys(target).some((key) => !['assetId', 'sourceInstanceId'].includes(key))
    )
      return false;
    const assetId = target['assetId'],
      sourceInstanceId = target['sourceInstanceId'];
    if (
      typeof assetId !== 'string' ||
      !assetId ||
      assetId.trim() !== assetId ||
      assetId.length > 256 ||
      typeof sourceInstanceId !== 'string' ||
      !sourceInstanceId ||
      sourceInstanceId.trim() !== sourceInstanceId ||
      sourceInstanceId.length > 256 ||
      (assetId === value['assetId'] &&
        sourceInstanceId === (value['sourceInstanceId'] ?? value['id']))
    )
      return false;
    const key = JSON.stringify([assetId, sourceInstanceId]);
    if (identities.has(key)) return false;
    identities.add(key);
    return true;
  });
}

export function isVideoProjectClip(value: unknown): value is VideoProjectClip {
  return admitVideoProjectClip(value);
}

/** Bound retained phase work across all clips before accepting project data. */
export function isVideoProjectClipCollection(
  value: unknown,
  allowSplitFraming = true
): value is VideoProjectClip[] {
  const budget = { remaining: MAX_CAMERA_PROJECT_PHASE_UNITS, allowSplitFraming };
  let remainingKeys = MAX_RECTANGLE_KEYS;
  let remainingSlices = 65536;
  let remainingStyles = MAX_VIDEO_PROJECT_ITEMS;
  let remainingFreezes = MAX_VIDEO_PROJECT_ITEMS;
  const titles: VideoProjectClip[] = [];
  const valid = isBoundedArray<VideoProjectClip>(value, (clip) => {
    if (!admitVideoProjectClip(clip, budget)) return false;
    if (clip.type === 'SHAPE' && clip.rectangle) {
      remainingKeys -= rectangleKeyCount(clip.rectangle);
      if (
        remainingKeys < 0 ||
        (clip.animationClock && clip.animationClock.duration !== clip.rectangle.duration)
      )
        return false;
    }
    if (
      (clip.type === 'TEXT' || clip.type === 'EFFECT' || clip.type === 'SHAPE') &&
      clip.animationClock
    ) {
      remainingSlices -= clip.animationClock.slices.length;
      if (remainingSlices < 0) return false;
    }
    if (clip.type === 'TEXT' && clip.title) titles.push(clip);
    if (clip.type === 'VIDEO') remainingFreezes -= clip.disabledFreezes?.length ?? 0;
    if (clip.type === 'VIDEO') {
      remainingStyles -= clip.sourceStyles?.length ?? 0;
      for (const hold of clip.disabledFreezes ?? []) {
        remainingStyles -= hold.sourceStyles?.length ?? 0;
        for (const entry of hold.annotations ?? []) {
          remainingSlices -= entry.clock.slices.length;
          if (remainingSlices < 0) return false;
        }
      }
    }
    return remainingFreezes >= 0 && remainingStyles >= 0;
  });
  if (!valid || !validAnimatedTitleWork(titles)) return false;
  if (titles.some((c) => c.type === 'TEXT' && c.title?.parent)) {
    const parents = new Set(
      value.filter((c) => c.type === 'SHAPE' && c.rectangle).map((c) => c.id)
    );
    return titles.every(
      (c) => c.type !== 'TEXT' || !c.title?.parent || parents.has(c.title.parent.id)
    );
  }
  return true;
}

function validDisabledFreezes(value: unknown): boolean {
  const ids = new Set<string>();
  const keys = new Set([
    'id',
    'sourceTime',
    'duration',
    'frameTime',
    'frameDuration',
    'shiftCamera',
    'cameraSourceInstanceId',
    'shiftAudio',
    'annotations',
    'sourceStyles',
  ]);
  return isBoundedArray(value, (entry) => {
    if (!isRecord(entry) || Object.keys(entry).some((key) => !keys.has(key))) return false;
    const id = entry['id'];
    if (!isString(id) || !id.trim() || !isBoundedString(id, 256) || ids.has(id)) return false;
    ids.add(id);
    const camera = entry['cameraSourceInstanceId'];
    if (
      camera !== undefined &&
      (!isString(camera) || !isBoundedString(camera, 256) || !camera || camera.trim() !== camera)
    )
      return false;
    const duration = entry['duration'];
    const hosts = new Set<string>();
    if (
      entry['annotations'] !== undefined &&
      !isBoundedArray(entry['annotations'], (item) => {
        if (
          !isRecord(item) ||
          !isString(item['clipId']) ||
          !isBoundedString(item['clipId'], 512) ||
          !item['clipId'] ||
          hosts.has(item['clipId']) ||
          !validAnimationClock(item['clock']) ||
          typeof duration !== 'number' ||
          item['clock'].slices.at(-1)!.end > duration + 1e-7
        )
          return false;
        hosts.add(item['clipId']);
        return true;
      })
    )
      return false;
    return (
      isBoundedNumber(entry['sourceTime'], 0, MAX_VIDEO_PROJECT_DURATION_SECONDS) &&
      isBoundedNumber(entry['duration'], Number.MIN_VALUE, 600) &&
      (entry['sourceStyles'] === undefined ||
        validVideoSourceStyles(entry['sourceStyles'], isRememberedWindowLayout)) &&
      isBoundedNumber(entry['frameTime'], 0, MAX_VIDEO_PROJECT_DURATION_SECONDS) &&
      isBoundedNumber(entry['frameDuration'], Number.MIN_VALUE, 172800) &&
      (entry['shiftAudio'] === undefined || isBoolean(entry['shiftAudio'])) &&
      (entry['shiftCamera'] === undefined || isBoolean(entry['shiftCamera']))
    );
  });
}

function admitVideoProjectClip(
  value: unknown,
  budget?: CameraClipBudget
): value is VideoProjectClip {
  if (!isRecord(value) || !hasBaseClipFields(value) || !hasOriginalAudioMute(value)) {
    return false;
  }

  if (
    value['disabledFreezes'] !== undefined &&
    (value['type'] !== VideoProjectClipType.VIDEO ||
      !validDisabledFreezes(value['disabledFreezes']))
  )
    return false;

  if (
    value['beatMarkers'] !== undefined &&
    (value['type'] !== VideoProjectClipType.AUDIO || !parseBeatMarkers(value['beatMarkers']))
  )
    return false;
  if (
    value['gainPoints'] !== undefined &&
    (value['type'] !== VideoProjectClipType.AUDIO || !parseAudioGainPoints(value['gainPoints']))
  )
    return false;
  if (
    value['audioProcessing'] !== undefined &&
    ((value['type'] !== VideoProjectClipType.VIDEO &&
      value['type'] !== VideoProjectClipType.AUDIO) ||
      parseAudioProcessing(value['audioProcessing']) === null)
  )
    return false;

  if (
    value['sourceInteractionTiming'] !== undefined &&
    (value['type'] !== VideoProjectClipType.VIDEO ||
      !isRetainedPresentationClock(value['sourceInteractionTiming']))
  )
    return false;

  const timing = value['cameraTiming'];
  if (
    timing !== undefined &&
    (value['type'] !== VideoProjectClipType.VIDEO ||
      !isRecord(timing) ||
      Object.keys(timing).some(
        (key) =>
          key !== 'offsetSeconds' &&
          key !== 'transitions' &&
          key !== 'timeDomain' &&
          key !== 'layoutClock'
      ) ||
      (timing['timeDomain'] !== undefined && timing['timeDomain'] !== 'result') ||
      (timing['timeDomain'] === 'result'
        ? !isRetainedPresentationClock(timing['layoutClock'])
        : timing['layoutClock'] !== undefined) ||
      !isBoundedNumber(timing['offsetSeconds'], -86400, 86400) ||
      timing['transitions'] !== 'bounded')
  )
    return false;

  if (
    isRecord(value['cameraAppearance']) &&
    value['cameraAppearance']['shape'] === 'circle' &&
    value['type'] !== VideoProjectClipType.VIDEO
  )
    return false;

  if (
    value['windowCornerRadius'] !== undefined &&
    ((value['type'] !== VideoProjectClipType.VIDEO &&
      value['type'] !== VideoProjectClipType.IMAGE) ||
      !isBoundedNumber(value['windowCornerRadius'], 0, 4096))
  )
    return false;

  for (const field of ['sourceCrop', 'rememberedSourceCrop']) {
    if (
      value[field] !== undefined &&
      ((value['type'] !== VideoProjectClipType.VIDEO &&
        value['type'] !== VideoProjectClipType.IMAGE) ||
        parseMediaSourceCrop(value[field]) === null)
    )
      return false;
  }

  if (
    value['shadowColor'] !== undefined &&
    ((value['type'] !== VideoProjectClipType.VIDEO &&
      value['type'] !== VideoProjectClipType.IMAGE) ||
      !isColorString(value['shadowColor']) ||
      parseColor(value['shadowColor']) === null)
  )
    return false;

  if (
    value['cameraShadowDirection'] !== undefined &&
    (value['type'] !== VideoProjectClipType.VIDEO ||
      !isCameraShadowDirection(value['cameraShadowDirection']))
  )
    return false;

  if (
    value['cameraMirrored'] !== undefined &&
    (value['type'] !== VideoProjectClipType.VIDEO || typeof value['cameraMirrored'] !== 'boolean')
  )
    return false;

  if (
    value['cameraScreenBehavior'] !== undefined &&
    (value['type'] !== VideoProjectClipType.VIDEO ||
      !isCameraScreenBehavior(value['cameraScreenBehavior']))
  )
    return false;
  if (
    !hasAdmittedSplitFraming(
      value,
      value['type'] === VideoProjectClipType.VIDEO && (budget?.allowSplitFraming ?? true)
    )
  )
    return false;
  if (
    value['cameraSplit'] !== undefined &&
    (value['type'] !== VideoProjectClipType.VIDEO || !isCameraSplitSide(value['cameraSplit']))
  )
    return false;

  const hiddenRanges = value['cameraHiddenRanges'];
  if (hiddenRanges !== undefined) {
    if (value['type'] !== VideoProjectClipType.VIDEO) return false;
    const extended = Array.isArray(hiddenRanges) && hiddenRanges.length > MAX_CAMERA_HIDDEN_RANGES;
    if (extended && (!isRecord(timing) || timing['timeDomain'] !== 'result')) return false;
    const limit = extended
      ? Math.min(budget?.remaining ?? Infinity, MAX_RETAINED_CAMERA_HIDDEN_RANGES)
      : MAX_CAMERA_HIDDEN_RANGES;
    const admitted = parseCameraHiddenRanges(hiddenRanges, limit);
    if (!admitted) return false;
    if (extended && budget) budget.remaining -= admitted.length;
  }

  if (
    value['type'] !== VideoProjectClipType.VIDEO &&
    Array.isArray(value['cameraPositions']) &&
    value['cameraPositions'].some(
      (position: unknown) =>
        isRecord(position) &&
        (position['crop'] !== undefined ||
          position['phase'] !== undefined ||
          position['cameraSplitFraming'] !== undefined)
    )
  )
    return false;

  if (
    value['durationMode'] !== undefined &&
    (value['type'] !== VideoProjectClipType.AUDIO ||
      !isVideoProjectDurationMode(value['durationMode']))
  )
    return false;

  if (
    value['transcript'] !== undefined &&
    (value['type'] !== VideoProjectClipType.AUDIO ||
      !isRetainedAudioTranscript(value['transcript']))
  )
    return false;

  if (
    value['textSnapshot'] !== undefined &&
    (value['type'] !== VideoProjectClipType.AUDIO ||
      !parseVideoProjectVoiceTextSnapshot(value['textSnapshot']))
  )
    return false;

  if (
    value['type'] === VideoProjectClipType.VIDEO ||
    value['type'] === VideoProjectClipType.AUDIO
  ) {
    return (
      isString(value['assetId']) &&
      isBoundedNumber(value['sourceStart'], 0, MAX_VIDEO_PROJECT_DURATION_SECONDS) &&
      isBoundedNumber(value['sourceDuration'], 0, MAX_VIDEO_PROJECT_DURATION_SECONDS) &&
      (value['playbackRate'] === undefined || isPlaybackRate(value['playbackRate'])) &&
      (value['sourceInstanceId'] === undefined || isString(value['sourceInstanceId'])) &&
      (value['type'] === VideoProjectClipType.AUDIO ||
        (hasMediaVisualFields(value) &&
          hasCameraPositions(
            value['cameraPositions'],
            isRecord(timing) && timing['timeDomain'] === 'result',
            budget
          ) &&
          (value['cameraAppearance'] === undefined ||
            isCameraAppearance(value['cameraAppearance']))))
    );
  }
  if (value['type'] === VideoProjectClipType.IMAGE) {
    return isString(value['assetId']) && hasMediaVisualFields(value);
  }
  if (value['type'] === VideoProjectClipType.TEXT) {
    return isString(value['text']) && isTextStyle(value['style']);
  }
  if (value['type'] === VideoProjectClipType.SUBTITLE) {
    return isString(value['text']);
  }
  if (value['type'] === VideoProjectClipType.SHAPE) {
    return (
      isEnumValue(value['shapeType'], VideoProjectShapeType) &&
      isShapeStyle(value['style']) &&
      (value['embeddedAsset'] === undefined || isEmbeddedShapeAsset(value['embeddedAsset']))
    );
  }
  if (value['type'] === VideoProjectClipType.EFFECT) {
    return isString(value['effectInstanceId']);
  }
  return value['type'] === VideoProjectClipType.ANNOTATION && hasAnnotationFields(value);
}
