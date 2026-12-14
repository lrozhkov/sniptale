import { parseBeatMarkers } from '../audio/rhythm';
import { parseAudioGainPoints } from '../audio/source-envelope';
import { parseAudioProcessing } from '@sniptale/runtime-contracts/audio-effects';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { isBoundedNumber } from '../project/validation/primitives';
import { MAX_AUDIO_FADE_SECONDS } from '../audio/fades';
import { parseVoiceoverAnchors } from './voiceover-validation';
import { parseReviewSpeechTranscript } from './speech-validation';
import { parseReviewVoiceTextSnapshot } from './text-validation';
import { isCanonicalReviewVisualAnchor, parseReviewVisualAnchor } from './visual-anchor';
import { isReviewSpeedRate } from './speed';
import type { QuickEditAudioClip } from './advanced/types';

const MAX_QUICK_EDIT_TIME = 86_400;
const MAX_QUICK_EDIT_CLIP_VOLUME = 2;
const identity = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 256 && value.trim() === value;

/** Admits a whole audio take; derived playback slices never become saved content. */
export function parseReviewAudioClip(
  value: unknown,
  options?: { allowRate?: boolean; maxFreezePlacementSpans?: number }
): QuickEditAudioClip | null {
  if (
    !isRecord(value) ||
    (value['timeDomain'] !== undefined && value['timeDomain'] !== 'result') ||
    !identity(value['id']) ||
    !identity(value['assetId']) ||
    (value['tempo'] !== undefined && !isBoundedNumber(value['tempo'], 0.25, 4)) ||
    !isBoundedNumber(value['timelineStart'], 0, MAX_QUICK_EDIT_TIME) ||
    !isBoundedNumber(value['sourceOffset'], 0, MAX_QUICK_EDIT_TIME) ||
    !isBoundedNumber(value['duration'], 0.001, MAX_QUICK_EDIT_TIME) ||
    !isBoundedNumber(value['volume'], 0, MAX_QUICK_EDIT_CLIP_VOLUME) ||
    typeof value['muted'] !== 'boolean' ||
    !isBoundedNumber(value['fadeIn'], 0, MAX_AUDIO_FADE_SECONDS) ||
    !isBoundedNumber(value['fadeOut'], 0, MAX_AUDIO_FADE_SECONDS)
  )
    return null;
  const beatMarkers =
    value['beatMarkers'] === undefined ? undefined : parseBeatMarkers(value['beatMarkers']);
  if (beatMarkers === null) return null;
  const gainPoints =
    value['gainPoints'] === undefined ? undefined : parseAudioGainPoints(value['gainPoints']);
  if (gainPoints === null) return null;
  const audioProcessing =
    value['audioProcessing'] === undefined
      ? undefined
      : parseAudioProcessing(value['audioProcessing']);
  if (audioProcessing === null) return null;
  const sourceAnchor =
    value['sourceAnchor'] === undefined
      ? undefined
      : parseVoiceoverAnchors(
          value['sourceAnchor'],
          value['timelineStart'],
          value['duration'],
          options?.allowRate ? { allowRate: true } : undefined
        );
  const transcript =
    value['transcript'] === undefined
      ? undefined
      : parseReviewSpeechTranscript(value['transcript']);
  const textSnapshot =
    value['textSnapshot'] === undefined
      ? undefined
      : parseReviewVoiceTextSnapshot(value['textSnapshot']);
  if (sourceAnchor === null || transcript === null || textSnapshot === null) return null;
  const rawPlacement = value['freezePlacement'];
  if (
    rawPlacement !== undefined &&
    (!Array.isArray(rawPlacement) || rawPlacement.length > (options?.maxFreezePlacementSpans ?? 0))
  )
    return null;
  const tempo = typeof value['tempo'] === 'number' ? value['tempo'] : 1;
  const freezePlacement = parseReviewVisualAnchor(rawPlacement, value['duration'] / tempo);
  if (
    freezePlacement === null ||
    (freezePlacement &&
      (sourceAnchor ||
        value['timeDomain'] !== 'result' ||
        !isCanonicalReviewVisualAnchor(freezePlacement) ||
        freezePlacement.some((span) => span.rate !== 1 && !isReviewSpeedRate(span.rate))))
  )
    return null;
  return {
    ...(value['timeDomain'] === 'result' ? { timeDomain: 'result' as const } : {}),
    ...(beatMarkers ? { beatMarkers } : {}),
    ...(gainPoints ? { gainPoints } : {}),
    ...(audioProcessing ? { audioProcessing } : {}),
    ...(textSnapshot ? { textSnapshot } : {}),
    ...(sourceAnchor ? { sourceAnchor } : {}),
    ...(freezePlacement ? { freezePlacement } : {}),
    ...(transcript ? { transcript } : {}),
    ...(typeof value['tempo'] === 'number' ? { tempo: value['tempo'] } : {}),
    id: value['id'],
    assetId: value['assetId'],
    timelineStart: value['timelineStart'],
    sourceOffset: value['sourceOffset'],
    duration: value['duration'],
    volume: value['volume'],
    muted: value['muted'],
    fadeIn: value['fadeIn'],
    fadeOut: value['fadeOut'],
    ...(typeof value['dormant'] === 'boolean' ? { dormant: value['dormant'] } : {}),
  };
}
