import { isSha256Digest } from '@sniptale/platform/security/digest';

import { VIDEO_PREVIEW_CACHE_MAX_BYTES } from './constants';

export const VIDEO_PREVIEW_CACHE_SCHEMA_VERSION = 2 as const;
export const VIDEO_PREVIEW_CACHE_MIME_TYPE = 'video/mp4' as const;
const AVC_CODEC_PATTERN = /^avc1\.[a-f0-9]{6}$/iu;

export interface VideoPreviewCacheRange {
  endFrame: number;
  startFrame: number;
}

export interface VideoPreviewCacheSegment {
  blob: Blob;
  endFrame: number;
  fingerprint: string;
  index: number;
  startFrame: number;
}

export interface VideoPreviewCacheRecord {
  byteLength: number;
  codec: string;
  contentRevision: string;
  createdAt: number;
  fps: number;
  height: number;
  lastAccessedAt: number;
  mimeType: typeof VIDEO_PREVIEW_CACHE_MIME_TYPE | 'video/webm';
  /** Completed export intermediates are derived data, not a published media item. */
  purpose?: 'export';
  /** Opaque Library identities only, including previously used visual resources. */
  mediaDependencies?: string[];
  projectId: string;
  range: VideoPreviewCacheRange;
  schemaVersion: typeof VIDEO_PREVIEW_CACHE_SCHEMA_VERSION;
  segments: VideoPreviewCacheSegment[];
  storageKey: string;
  width: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSafeNonNegativeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && typeof value === 'number' && value >= 0;
}

function parseRange(value: unknown): VideoPreviewCacheRange | null {
  if (!isRecord(value)) return null;
  const startFrame = value['startFrame'];
  const endFrame = value['endFrame'];
  return isSafeNonNegativeInteger(startFrame) &&
    isSafeNonNegativeInteger(endFrame) &&
    startFrame < endFrame
    ? { endFrame, startFrame }
    : null;
}

function parseSegment(
  value: unknown,
  range: VideoPreviewCacheRange,
  mimeType: VideoPreviewCacheRecord['mimeType']
): VideoPreviewCacheSegment | null {
  if (!isRecord(value)) return null;
  const blob = value['blob'];
  const startFrame = value['startFrame'];
  const endFrame = value['endFrame'];
  const fingerprint = value['fingerprint'];
  const index = value['index'];
  if (!(blob instanceof Blob) || blob.size <= 0 || blob.size > VIDEO_PREVIEW_CACHE_MAX_BYTES)
    return null;
  if (blob.type !== mimeType) return null;
  if (!isSafeNonNegativeInteger(startFrame) || !isSafeNonNegativeInteger(endFrame)) return null;
  if (startFrame >= endFrame || startFrame < range.startFrame || endFrame > range.endFrame)
    return null;
  if (typeof fingerprint !== 'string' || !isSha256Digest(fingerprint)) return null;
  if (!isSafeNonNegativeInteger(index)) return null;
  return { blob, endFrame, fingerprint, index, startFrame };
}

function parseSegments(
  value: unknown,
  range: VideoPreviewCacheRange,
  mimeType: VideoPreviewCacheRecord['mimeType']
): VideoPreviewCacheSegment[] | null {
  if (!Array.isArray(value)) return null;
  const segments: VideoPreviewCacheSegment[] = [];
  const indexes = new Set<number>();
  for (const rawSegment of value) {
    const segment = parseSegment(rawSegment, range, mimeType);
    if (!segment || indexes.has(segment.index)) return null;
    indexes.add(segment.index);
    segments.push(segment);
  }
  segments.sort((left, right) => left.index - right.index);
  for (let index = 1; index < segments.length; index += 1) {
    if (segments[index]!.startFrame < segments[index - 1]!.endFrame) return null;
  }
  return segments;
}

function isValidRasterDimension(value: unknown): value is number {
  return isSafeNonNegativeInteger(value) && value > 0 && value <= 4096 && value % 2 === 0;
}

export function isVideoPreviewCacheCodec(value: unknown): value is string {
  return typeof value === 'string' && AVC_CODEC_PATTERN.test(value);
}

export function createVideoPreviewCacheMediaType(codec: string): string {
  if (!isVideoPreviewCacheCodec(codec)) throw new Error('Invalid video preview cache codec');
  return `${VIDEO_PREVIEW_CACHE_MIME_TYPE}; codecs="${codec}"`;
}

function parseRecordMetadata(value: Record<string, unknown>) {
  const range = parseRange(value['range']);
  if (
    !range ||
    !isValidRasterDimension(value['width']) ||
    !isValidRasterDimension(value['height'])
  ) {
    return null;
  }
  if (value['width'] * value['height'] > 3840 * 2160) return null;
  const fps = value['fps'];
  if (typeof fps !== 'number' || !Number.isFinite(fps) || fps <= 0 || fps > 240) return null;
  const createdAt = value['createdAt'];
  const lastAccessedAt = value['lastAccessedAt'];
  if (!isSafeNonNegativeInteger(createdAt) || !isSafeNonNegativeInteger(lastAccessedAt))
    return null;
  if (lastAccessedAt < createdAt) return null;
  return { createdAt, fps, height: value['height'], lastAccessedAt, range, width: value['width'] };
}

function isExportCodec(
  value: unknown,
  mimeType: VideoPreviewCacheRecord['mimeType']
): value is string {
  return (
    typeof value === 'string' &&
    (mimeType === 'video/mp4'
      ? /^(avc1\.[a-f0-9]{6}|hvc1\.[a-z0-9.]+|vp09\.[0-9.]+)$/iu.test(value)
      : /^(vp8|vp09\.[0-9.]+|av01\.0\.(?:00|01|04|05|08|09|12|13|14|16|17|18)M\.08)$/u.test(
          value
        )) &&
    value.length <= 128
  );
}

export function parseVideoPreviewCacheRecord(value: unknown): VideoPreviewCacheRecord | null {
  if (!isRecord(value)) return null;
  const metadata = parseRecordMetadata(value);
  if (!metadata) return null;
  const projectId = value['projectId'];
  const storageKey = value['storageKey'];
  const contentRevision = value['contentRevision'];
  if (typeof projectId !== 'string' || projectId.length === 0 || projectId.length > 512)
    return null;
  if (typeof storageKey !== 'string' || !isSha256Digest(storageKey)) return null;
  if (typeof contentRevision !== 'string' || !isSha256Digest(contentRevision)) return null;
  if (value['schemaVersion'] !== VIDEO_PREVIEW_CACHE_SCHEMA_VERSION) return null;
  const purpose = value['purpose'];
  const mimeType = value['mimeType'];
  const codec = value['codec'];
  if (purpose !== undefined && purpose !== 'export') return null;
  const dependencyInput = value['mediaDependencies'];
  let mediaDependencies: string[] | undefined;
  if (dependencyInput !== undefined) {
    if (
      purpose !== 'export' ||
      !Array.isArray(dependencyInput) ||
      dependencyInput.length === 0 ||
      dependencyInput.length > 1024 ||
      dependencyInput.some((id) => typeof id !== 'string' || id.length === 0 || id.length > 512)
    )
      return null;
    mediaDependencies = [...new Set(dependencyInput as string[])].sort();
    if (mediaDependencies.length !== dependencyInput.length) return null;
  }
  if (mimeType !== VIDEO_PREVIEW_CACHE_MIME_TYPE && mimeType !== 'video/webm') return null;
  if (
    purpose === 'export'
      ? !isExportCodec(codec, mimeType)
      : mimeType !== VIDEO_PREVIEW_CACHE_MIME_TYPE || !isVideoPreviewCacheCodec(codec)
  )
    return null;
  if (typeof codec !== 'string') return null;
  const segments = parseSegments(value['segments'], metadata.range, mimeType);
  if (!segments) return null;
  const byteLength = segments.reduce((sum, segment) => sum + segment.blob.size, 0);
  if (!Number.isSafeInteger(byteLength) || byteLength > VIDEO_PREVIEW_CACHE_MAX_BYTES) return null;
  return {
    ...metadata,
    byteLength,
    codec,
    contentRevision,
    mimeType,
    ...(purpose === 'export' ? { purpose } : {}),
    ...(mediaDependencies ? { mediaDependencies } : {}),
    projectId,
    schemaVersion: VIDEO_PREVIEW_CACHE_SCHEMA_VERSION,
    segments,
    storageKey,
  };
}

export function readVideoPreviewCacheProjectId(value: unknown): string | null {
  if (!isRecord(value)) return null;
  const projectId = value['projectId'];
  return typeof projectId === 'string' && projectId.length > 0 && projectId.length <= 512
    ? projectId
    : null;
}
