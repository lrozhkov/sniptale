import { parseVoiceoverAnchors } from './voiceover-validation';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { isLibraryFont } from '@sniptale/runtime-contracts/validation/text';
import { normalizePaintColor } from '@sniptale/foundation/paint';
import { parseReviewSpeechPhrase, parseReviewSpeechProfile } from './speech-validation';
import type {
  ReviewCaptionSettings,
  ReviewCaptionStyle,
  ReviewTextDocument,
  ReviewTextFragment,
  ReviewTextOrigin,
  ReviewVoiceTextSnapshot,
} from './text-types';

const identity = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 256 && value.trim() === value;
const revision = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const time = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 86_400;

/** Frame-height fractions shared by the style editor and the final placement plan. */
export const reviewCaptionMargin = { default: 0.05, max: 0.5 } as const;

/** Same strict style contract is used by scene defaults and individual overrides. */
function parseReviewCaptionStyle(value: unknown): ReviewCaptionStyle | null {
  if (
    !isRecord(value) ||
    (value['position'] !== 'top' && value['position'] !== 'bottom') ||
    (value['font'] !== undefined && !isLibraryFont(value['font'])) ||
    (value['margin'] !== undefined &&
      (typeof value['margin'] !== 'number' ||
        !Number.isFinite(value['margin']) ||
        value['margin'] < 0 ||
        value['margin'] > reviewCaptionMargin.max)) ||
    typeof value['fontSize'] !== 'number' ||
    !Number.isFinite(value['fontSize']) ||
    value['fontSize'] < 0.015 ||
    value['fontSize'] > 0.15 ||
    typeof value['color'] !== 'string' ||
    typeof value['background'] !== 'string'
  )
    return null;
  const color = normalizePaintColor(value['color']);
  const background = normalizePaintColor(value['background']);
  return color && background
    ? {
        position: value['position'],
        ...(value['margin'] === undefined ? {} : { margin: value['margin'] }),
        ...(value['font'] === undefined ? {} : { font: value['font'] }),
        fontSize: value['fontSize'],
        color,
        background,
      }
    : null;
}

/** Missing settings are handled by the caller; malformed authored settings are not silently discarded. */
export function parseReviewCaptionSettings(value: unknown): ReviewCaptionSettings | null {
  if (!isRecord(value) || typeof value['enabled'] !== 'boolean') return null;
  const style = parseReviewCaptionStyle(value['style']);
  return style ? { enabled: value['enabled'], style } : null;
}

function parseOrigin(value: unknown): ReviewTextOrigin | null {
  if (
    !isRecord(value) ||
    (value['kind'] !== 'original' && value['kind'] !== 'voiceover') ||
    !time(value['start']) ||
    !time(value['end']) ||
    value['start'] >= value['end'] ||
    (value['kind'] === 'voiceover' && !identity(value['clipId'])) ||
    (value['kind'] === 'original' && value['clipId'] !== undefined) ||
    (value['occurrenceId'] !== undefined &&
      (value['kind'] !== 'original' || !identity(value['occurrenceId'])))
  )
    return null;
  const phrase = parseReviewSpeechPhrase({
    id: 'origin',
    start: value['start'],
    end: value['end'],
    text: '',
    originalText: '',
    revision: 0,
    alignment: 'range',
    ...(value['words'] === undefined ? {} : { words: value['words'] }),
  });
  if (!phrase) return null;
  return {
    kind: value['kind'],
    start: value['start'],
    end: value['end'],
    ...(typeof value['clipId'] === 'string' ? { clipId: value['clipId'] } : {}),
    ...(typeof value['occurrenceId'] === 'string' ? { occurrenceId: value['occurrenceId'] } : {}),
    ...(phrase.words ? { words: phrase.words } : {}),
  };
}

/** Native placement retains complete coverage through cuts and validates its own word clock. */
function parseTextAnchor(value: unknown): ReviewTextFragment['sourceAnchor'] | null {
  if (!isRecord(value) || !time(value['duration']) || value['duration'] <= 0) return null;
  const rawSpans = value['spans'];
  if (!Array.isArray(rawSpans) || !isRecord(rawSpans[0]) || !time(rawSpans[0]['start']))
    return null;
  const spans = parseVoiceoverAnchors(rawSpans, rawSpans[0]['start'], value['duration']);
  const phrase = parseReviewSpeechPhrase({
    id: 'native-text',
    start: 0,
    end: value['duration'],
    text: '',
    originalText: '',
    revision: 0,
    alignment: 'range',
    ...(value['words'] === undefined ? {} : { words: value['words'] }),
  });
  if (!spans || !phrase) return null;
  return { duration: value['duration'], spans, ...(phrase.words ? { words: phrase.words } : {}) };
}

/** Standalone text permits overlaps and mixed clocks, while retaining bounded immutable provenance. */
function parseReviewTextFragment(value: unknown): ReviewTextFragment | null {
  if (
    !isRecord(value) ||
    !revision(value['timingRevision']) ||
    typeof value['showInVideo'] !== 'boolean' ||
    (value['timeDomain'] !== 'source' && value['timeDomain'] !== 'result') ||
    (value['language'] !== undefined && !identity(value['language'])) ||
    (value['variantId'] !== undefined && !identity(value['variantId']))
  )
    return null;
  const sourceAnchor =
    value['sourceAnchor'] === undefined ? undefined : parseTextAnchor(value['sourceAnchor']);
  if (sourceAnchor === null || (sourceAnchor && value['timeDomain'] !== 'result')) return null;
  const phrase = parseReviewSpeechPhrase(value);
  const style = value['style'] === undefined ? undefined : parseReviewCaptionStyle(value['style']);
  const origin = value['origin'] === undefined ? undefined : parseOrigin(value['origin']);
  if (!phrase || style === null || origin === null) return null;
  let origins: ReviewTextOrigin[] | undefined;
  if (value['origins'] !== undefined) {
    if (
      origin ||
      !Array.isArray(value['origins']) ||
      value['origins'].length === 0 ||
      value['origins'].length > 2_000
    )
      return null;
    origins = [];
    const seen = new Set<string>();
    for (const raw of value['origins']) {
      const entry = parseOrigin(raw);
      if (!entry || seen.has(JSON.stringify(entry))) return null;
      seen.add(JSON.stringify(entry));
      origins.push(entry);
    }
  }
  let derivedFrom: string[] | undefined;
  if (value['derivedFrom'] !== undefined) {
    if (
      !Array.isArray(value['derivedFrom']) ||
      value['derivedFrom'].length > 2_000 ||
      !value['derivedFrom'].every(identity) ||
      new Set(value['derivedFrom']).size !== value['derivedFrom'].length
    )
      return null;
    derivedFrom = [...value['derivedFrom']];
  }
  return {
    ...phrase,
    ...(sourceAnchor ? { sourceAnchor } : {}),
    timeDomain: value['timeDomain'],
    timingRevision: value['timingRevision'],
    showInVideo: value['showInVideo'],
    ...(style ? { style } : {}),
    ...(origin ? { origin } : {}),
    ...(origins ? { origins } : {}),
    ...(typeof value['language'] === 'string' ? { language: value['language'] } : {}),
    ...(typeof value['variantId'] === 'string' ? { variantId: value['variantId'] } : {}),
    ...(derivedFrom ? { derivedFrom } : {}),
  };
}

/** Parses current authored content without interpreting an embedded legacy transcript as a second document. */
export function parseReviewTextDocument(value: unknown): ReviewTextDocument | null {
  if (
    !isRecord(value) ||
    value['version'] !== 1 ||
    !Array.isArray(value['fragments']) ||
    value['fragments'].length > 2_000
  )
    return null;
  const fragments: ReviewTextFragment[] = [];
  const ids = new Set<string>();
  let words = 0;
  let textUnits = 0;
  let anchors = 0;
  for (const raw of value['fragments']) {
    const fragment = parseReviewTextFragment(raw);
    if (!fragment || ids.has(fragment.id)) return null;
    ids.add(fragment.id);
    words +=
      Math.max(fragment.words?.length ?? 0, fragment.sourceAnchor?.words?.length ?? 0) +
      (fragment.origin?.words?.length ?? 0) +
      (fragment.origins?.reduce((total, origin) => total + (origin.words?.length ?? 0), 0) ?? 0);
    anchors += fragment.sourceAnchor?.spans.length ?? 0;
    if (anchors > 40_000) return null;
    textUnits += fragment.text.length + fragment.originalText.length;
    if (words > 40_000 || textUnits > 2_000_000) return null;
    fragments.push(fragment);
  }
  return { version: 1, fragments };
}

/** Accepted audio retains its prior text even when the referenced fragment no longer exists. */
export function parseReviewVoiceTextSnapshot(value: unknown): ReviewVoiceTextSnapshot | null {
  if (
    !isRecord(value) ||
    (value['kind'] !== 'ai' && value['kind'] !== 'microphone' && value['kind'] !== 'gallery') ||
    !identity(value['textId']) ||
    (value['occurrenceId'] !== undefined && !identity(value['occurrenceId'])) ||
    !revision(value['revision']) ||
    !revision(value['timingRevision']) ||
    typeof value['text'] !== 'string' ||
    value['text'].length > 16_000 ||
    !time(value['start']) ||
    !time(value['end']) ||
    value['start'] >= value['end'] ||
    (value['timeDomain'] !== 'source' && value['timeDomain'] !== 'result')
  )
    return null;
  const profile =
    value['profile'] === undefined ? undefined : parseReviewSpeechProfile(value['profile']);
  if (profile === null || (value['kind'] === 'ai' && !profile)) return null;
  return {
    kind: value['kind'],
    textId: value['textId'],
    ...(typeof value['occurrenceId'] === 'string' ? { occurrenceId: value['occurrenceId'] } : {}),
    revision: value['revision'],
    timingRevision: value['timingRevision'],
    text: value['text'],
    start: value['start'],
    end: value['end'],
    timeDomain: value['timeDomain'],
    ...(profile ? { profile } : {}),
  };
}
