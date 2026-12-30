import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import type { ReviewDocument, ReviewSource } from './types';
import type { SequenceSource } from './montage/model';

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

function isVideoMimeType(value: unknown): value is string {
  if (typeof value !== 'string' || value.includes('\r') || value.includes('\n')) return false;
  const separator = value.indexOf(';');
  const essence = separator < 0 ? value : value.slice(0, separator);
  return /^video\/[a-z0-9.+-]+$/i.test(essence);
}

/** Associates decoder MIME facts with original bytes without discarding stored codec parameters. */
export function sameReviewVideoContainer(inspected: string, original: string): boolean {
  return (
    isVideoMimeType(inspected) &&
    isVideoMimeType(original) &&
    inspected.split(';', 1)[0]!.toLowerCase() === original.split(';', 1)[0]!.toLowerCase()
  );
}

/** Parses immutable media facts at the review boundary. */
export function parseReviewSource(value: unknown): ReviewSource | null {
  if (!isRecord(value)) return null;
  const { duration, width, height, mimeType, size } = value;
  if (
    !finite(duration) ||
    duration <= 0 ||
    !finite(width) ||
    !Number.isSafeInteger(width) ||
    width <= 0 ||
    !finite(height) ||
    !Number.isSafeInteger(height) ||
    height <= 0 ||
    !isVideoMimeType(mimeType) ||
    !finite(size) ||
    !Number.isSafeInteger(size) ||
    size <= 0
  )
    return null;
  return { duration, width, height, mimeType, size };
}

export function isSequenceVideo(source: SequenceSource): boolean {
  return source.width > 0 && source.height > 0;
}

/** Some recorders label an audio-only WebM file as video/webm. Only a group microphone
 * with an independently inspected audio track may use that container without video. */
function isRecordingAudioContainer(mimeType: unknown): mimeType is string {
  return (
    typeof mimeType === 'string' &&
    !/[\r\n]/.test(mimeType) &&
    /^(?:audio|video)\/webm$/i.test(mimeType.split(';', 1)[0]!)
  );
}

export function parseSequenceSourceFacts(value: unknown): ReviewSource | null {
  if (!isRecord(value)) return null;
  const recording = value['recording'];
  if (!isRecord(recording) || recording['role'] !== 'microphone') return parseReviewSource(value);
  const { duration, width, height, mimeType, size } = value;
  if (
    value['hasAudio'] !== true ||
    width !== 0 ||
    height !== 0 ||
    !isRecordingAudioContainer(mimeType) ||
    !finite(duration) ||
    duration <= 0 ||
    !finite(size) ||
    !Number.isSafeInteger(size) ||
    size <= 0
  )
    return null;
  return { duration, width, height, mimeType, size };
}

export function sameSequenceContainer(source: SequenceSource, mimeType: string): boolean {
  if (isSequenceVideo(source)) return sameReviewVideoContainer(source.mimeType, mimeType);
  return (
    source.recording?.role === 'microphone' &&
    isRecordingAudioContainer(source.mimeType) &&
    isRecordingAudioContainer(mimeType)
  );
}

/** Codec parameters are inspection metadata, not part of the stored container MIME. */
export function sameReviewSourceIdentity(
  ref: { assetId: string; size: number; mimeType: string },
  assetId: string,
  source: { size: number; mimeType: string }
): boolean {
  return (
    ref.assetId === assetId &&
    ref.size === source.size &&
    ref.mimeType.split(';', 1)[0]?.trim().toLowerCase() ===
      source.mimeType.split(';', 1)[0]?.trim().toLowerCase()
  );
}

/** Only audible material still used by the document can authorize a new job on its original. */
export function reviewAudioOriginal(
  workspace: {
    aggregateId: string;
    formatVersion: number;
    sourceMediaId?: string;
    sourceAssetId: string;
    source: ReviewSource;
  },
  { sequence }: ReviewDocument,
  scope: { workspaceId: string; assetId: string }
) {
  if (workspace.aggregateId !== scope.workspaceId) return null;
  if (!sequence) {
    if (
      workspace.formatVersion === 5 ||
      workspace.formatVersion === 7 ||
      workspace.sourceAssetId !== scope.assetId
    )
      return null;
    return {
      mediaId: workspace.sourceMediaId ?? workspace.aggregateId,
      source: workspace.source,
      ranges: null,
    };
  }
  if (workspace.formatVersion !== 5 && workspace.formatVersion !== 7) return null;
  const source = sequence.sources.find((item) => item.assetId === scope.assetId && item.hasAudio);
  if (!source?.mediaId) return null;
  const ranges = sequence.tracks
    .flatMap((track) =>
      track.clips
        .filter((clip) => clip.sourceId === source.id && !clip.cut && !clip.audio?.detached)
        .map((clip) => ({ start: clip.sourceStart, end: clip.sourceEnd }))
    )
    .sort((a, b) => a.start - b.start);
  return ranges.length ? { mediaId: source.mediaId, source, ranges } : null;
}
