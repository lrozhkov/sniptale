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
import { isReviewSpeedRate, isSequenceRate } from './speed';
import type { RampFormat } from './speed-ramp-storage';
import { audioClipFields, type QuickEditAudioClip } from './advanced/types';

function inRange(value: unknown, range: { min: number; max: number }): value is number {
  return isBoundedNumber(value, range.min, range.max);
}
const identity = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 256 && value.trim() === value;

/** Admits a whole audio take; derived playback slices never become saved content. */
export function parseReviewAudioClip(
  value: unknown,
  options?: {
    allowRate?: boolean;
    maxFreezePlacementSpans?: number;
    format?: RampFormat | undefined;
  }
): QuickEditAudioClip | null {
  if (
    !isRecord(value) ||
    (value['timeDomain'] !== undefined && value['timeDomain'] !== 'result') ||
    (value['binding'] !== undefined &&
      value['binding'] !== 'timeline' &&
      value['binding'] !== 'recording') ||
    (value['binding'] === 'timeline' &&
      (value['timeDomain'] !== 'result' ||
        value['sourceAnchor'] !== undefined ||
        value['freezePlacement'] !== undefined ||
        value['dormant'] === true)) ||
    !identity(value['id']) ||
    !identity(value['assetId']) ||
    (value['tempo'] !== undefined && !inRange(value['tempo'], audioClipFields.tempo)) ||
    !inRange(value['timelineStart'], audioClipFields.timelineStart) ||
    !inRange(value['sourceOffset'], audioClipFields.sourceOffset) ||
    !inRange(value['duration'], audioClipFields.duration) ||
    !inRange(value['volume'], audioClipFields.volume) ||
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
  const tempo = typeof value['tempo'] === 'number' ? value['tempo'] : 1;
  const sourceAnchor =
    value['sourceAnchor'] === undefined
      ? undefined
      : parseVoiceoverAnchors(
          value['sourceAnchor'],
          value['timelineStart'],
          value['duration'],
          options?.allowRate ? { allowRate: true, format: options.format } : undefined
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
  const freezePlacement = parseReviewVisualAnchor(rawPlacement, value['duration'] / tempo, {
    format: options?.format,
  });
  if (
    freezePlacement === null ||
    (freezePlacement &&
      (sourceAnchor ||
        value['timeDomain'] !== 'result' ||
        !isCanonicalReviewVisualAnchor(freezePlacement) ||
        freezePlacement.some(
          (span) =>
            span.rate !== 1 &&
            !(span.ramp ? isSequenceRate(span.rate) : isReviewSpeedRate(span.rate))
        )))
  )
    return null;
  return {
    ...(value['binding'] !== undefined ? { binding: value['binding'] } : {}),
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
