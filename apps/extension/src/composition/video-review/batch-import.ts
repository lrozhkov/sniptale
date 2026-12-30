import {
  blobsHaveSameContent,
  matchesMediaFile,
} from '../../features/media-hub/media-file-conflicts';
import { resolveMediaImportMimeType } from '../../features/media-hub/media-import-profile';
import { clipEnd, sequenceDuration } from '../../features/video/review/montage/clock';
import { planClipPlacement, type ClipPlacement } from '../../features/video/review/montage/clips';
import { STILL_CLIP_SECONDS, type ReviewSequence } from '../../features/video/review/montage/model';
import type { QuickEditAudioClip } from '../../features/video/review/advanced/types';
import {
  inspectReviewAudio,
  UnsupportedAudioFileError,
} from '../../workflows/video-review/audio-import';
import type {
  ReviewLibraryInsert,
  ReviewSequenceAdmission,
  ReviewSequencePreview,
} from '../../workflows/video-review/session-types';
import type { ReviewPresentationSource } from './review-resources';
import { importSequenceImage, type StillInput } from './sequence-image';
import { importSequenceAudio, importSequenceVideoDetailed } from './sequence-import';
import { preparePickerMedia, type PickerChoice } from '../library-preview/catalog';

type BatchMediaKind = 'video' | 'image' | 'audio';
export type BatchAudioLane = 'music' | 'voiceover';
type BatchItemStatus = 'queued' | 'processing' | 'ready' | 'duplicate' | 'error' | 'skipped';
export type BatchDuplicateResolution = 'existing' | 'copy' | 'skip';

export type BatchSourceInput =
  | { kind: 'file'; file: File }
  | {
      kind: 'library';
      mediaId: string;
      choice?: PickerChoice;
      mediaKind: BatchMediaKind;
      filename: string;
      duration?: number | null;
      still?: StillInput;
    };

type BatchAudioInsert = {
  mediaId: string;
  lane: BatchAudioLane;
  time: number;
  duration: number;
};

export type SequenceBatchCommand = {
  kind: 'insert-batch';
  items: ReviewLibraryInsert[];
  audio: BatchAudioInsert[];
};

export interface BatchEntry {
  id: string;
  attemptId: string;
  source: BatchSourceInput;
  filename: string;
  mediaKind: BatchMediaKind | 'unknown';
  status: BatchItemStatus;
  mediaId?: string | undefined;
  preview?: ReviewSequencePreview | undefined;
  duration: number;
  audioLane: BatchAudioLane;
  duplicate?:
    | {
        existingId: string;
        existingFilename?: string | undefined;
        inBatch?: boolean | undefined;
      }
    | undefined;
  error?: string | undefined;
  savedToLibrary?: boolean | undefined;
}

export const MIN_STILL_BATCH_SECONDS = 0.25;
export const MAX_STILL_BATCH_SECONDS = 120;

/** Browsers may withhold the file list until drop while advertising the Files type. */
export function hasBatchFilePayload(transfer: DataTransfer): boolean {
  return transfer.files.length > 0 || Array.from(transfer.types).includes('Files');
}

export function classifyBatchFile(file: File): BatchMediaKind | null {
  const mime = resolveMediaImportMimeType(file);
  if (!mime) return null;
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('audio/')) return 'audio';
  return null;
}

export function createBatchEntries(
  inputs: readonly BatchSourceInput[],
  defaultAudioLane: BatchAudioLane = 'music'
): BatchEntry[] {
  return inputs.map((source) => {
    const id = crypto.randomUUID();
    const attemptId = crypto.randomUUID();
    if (source.kind === 'file') {
      const kind = classifyBatchFile(source.file);
      return {
        id,
        attemptId,
        source,
        filename: source.file.name,
        mediaKind: kind ?? 'unknown',
        status: kind ? 'queued' : 'error',
        duration: kind === 'image' ? STILL_CLIP_SECONDS : 0,
        audioLane: defaultAudioLane,
        ...(kind ? {} : { error: 'unsupported' }),
      };
    }
    const duration =
      source.mediaKind === 'image'
        ? STILL_CLIP_SECONDS
        : typeof source.duration === 'number' &&
            Number.isFinite(source.duration) &&
            source.duration > 0
          ? source.duration
          : 0;
    return {
      id,
      attemptId,
      source,
      filename: source.filename,
      mediaKind: source.mediaKind,
      status: !source.choice && source.mediaKind === 'audio' && duration > 0 ? 'ready' : 'queued',
      ...(!source.choice && { mediaId: source.mediaId }),
      duration,
      audioLane: defaultAudioLane,
    };
  });
}

export function moveBatchEntry(
  entries: readonly BatchEntry[],
  fromIndex: number,
  toIndex: number
): BatchEntry[] {
  if (
    fromIndex < 0 ||
    fromIndex >= entries.length ||
    toIndex < 0 ||
    toIndex >= entries.length ||
    fromIndex === toIndex
  ) {
    return [...entries];
  }
  const next = [...entries];
  const [item] = next.splice(fromIndex, 1);
  if (item) next.splice(toIndex, 0, item);
  return next;
}

export function updateBatchEntryDuration(
  entries: readonly BatchEntry[],
  id: string,
  duration: number
): BatchEntry[] {
  if (!Number.isFinite(duration)) return [...entries];
  const clamped = Math.max(MIN_STILL_BATCH_SECONDS, Math.min(MAX_STILL_BATCH_SECONDS, duration));
  return entries.map((entry) =>
    entry.id === id && entry.mediaKind === 'image' ? { ...entry, duration: clamped } : entry
  );
}

export function updateBatchEntryAudioLane(
  entries: readonly BatchEntry[],
  id: string,
  lane: BatchAudioLane
): BatchEntry[] {
  return entries.map((entry) =>
    entry.id === id && entry.mediaKind === 'audio' ? { ...entry, audioLane: lane } : entry
  );
}

export function removeBatchEntry(entries: readonly BatchEntry[], id: string): BatchEntry[] {
  return entries.filter((entry) => entry.id !== id);
}

interface PrepareBatchDeps {
  connection: ReviewPresentationSource | null;
  previewSequenceInsert(
    mediaId: string,
    admission: ReviewSequenceAdmission
  ): Promise<ReviewSequencePreview>;
  admission: ReviewSequenceAdmission;
}

interface PrepareBatchEntryOptions {
  copy?: boolean;
  existingId?: string;
}

function classifyImportFailure(error: unknown): string {
  if (error instanceof UnsupportedAudioFileError) return `audio-${error.reason}`;
  if (error instanceof DOMException && error.name === 'QuotaExceededError') return 'storage';
  if (error instanceof Error) {
    const msg = error.message.toLowerCase();
    if (msg.includes('quota') || msg.includes('storage')) return 'storage';
    if (
      msg.includes('unsupported') ||
      msg.includes('video-required') ||
      msg.includes('audio-required')
    ) {
      return 'unsupported';
    }
    if (msg.includes('stale')) return 'stale';
  }
  return 'failed';
}

async function findInBatchDuplicate(
  entry: BatchEntry,
  allEntries: readonly BatchEntry[],
  signal: AbortSignal
): Promise<BatchEntry | null> {
  if (entry.source.kind !== 'file') return null;
  const matcher = matchesMediaFile(entry.source.file);
  for (const earlier of allEntries) {
    if (earlier.id === entry.id) break;
    if (earlier.source.kind !== 'file') continue;
    if (earlier.status === 'skipped' || earlier.status === 'error') continue;
    if (!matcher({ filename: earlier.source.file.name, size: earlier.source.file.size })) continue;
    signal.throwIfAborted();
    if (await blobsHaveSameContent(entry.source.file, earlier.source.file)) {
      return earlier;
    }
  }
  return null;
}

async function prepareBatchImage(
  entry: BatchEntry,
  still: StillInput,
  deps: PrepareBatchDeps,
  signal: AbortSignal
): Promise<BatchEntry> {
  const mediaId =
    entry.source.kind === 'library' && entry.mediaId?.startsWith('recording:still-')
      ? entry.mediaId
      : deps.connection
        ? await deps.connection.importVideo?.(still, false, signal)
        : await importSequenceImage(still, signal);
  signal.throwIfAborted();
  if (!mediaId) throw new Error('image-unavailable');
  const preview = await deps.previewSequenceInsert(mediaId, deps.admission);
  signal.throwIfAborted();
  return {
    ...entry,
    status: 'ready',
    mediaId,
    preview,
    duration: entry.duration > 0 ? entry.duration : STILL_CLIP_SECONDS,
    ...(entry.source.kind === 'file' && { duplicate: undefined }),
    error: undefined,
  };
}

/** Process a single batch entry sequentially without holding other decoded videos in memory. */
export async function prepareBatchEntry(
  entry: BatchEntry,
  allEntries: readonly BatchEntry[],
  deps: PrepareBatchDeps,
  options: PrepareBatchEntryOptions = {}
): Promise<BatchEntry> {
  const signal = deps.admission.signal ?? new AbortController().signal;
  signal.throwIfAborted();
  if (entry.mediaKind === 'unknown') {
    return { ...entry, status: 'error', error: 'unsupported' };
  }

  try {
    if (options.existingId) {
      if (entry.mediaKind === 'audio') {
        const duration =
          entry.duration > 0
            ? entry.duration
            : entry.source.kind === 'file'
              ? await inspectReviewAudio(entry.source.file, signal)
              : 0;
        if (!(duration > 0)) return { ...entry, status: 'error', error: 'audio-duration' };
        return {
          ...entry,
          status: 'ready',
          mediaId: options.existingId,
          duration,
          duplicate: undefined,
          error: undefined,
        };
      }
      const preview = await deps.previewSequenceInsert(options.existingId, deps.admission);
      signal.throwIfAborted();
      return {
        ...entry,
        status: 'ready',
        mediaId: options.existingId,
        preview,
        duration:
          entry.mediaKind === 'image' ? entry.duration || STILL_CLIP_SECONDS : preview.duration,
        duplicate: undefined,
        error: undefined,
      };
    }

    if (entry.source.kind === 'library') {
      const selectedId = entry.source.choice
        ? await preparePickerMedia(entry.source.choice, signal)
        : entry.source.mediaId;
      signal.throwIfAborted();
      if (entry.mediaKind === 'audio') {
        if (!(entry.duration > 0)) {
          return { ...entry, status: 'error', error: 'audio-duration' };
        }
        return { ...entry, status: 'ready', mediaId: selectedId, error: undefined };
      }
      if (entry.mediaKind === 'image') {
        const still: StillInput = entry.source.choice
          ? { libraryId: selectedId }
          : (entry.source.still ?? { libraryId: selectedId });
        return await prepareBatchImage(entry, still, deps, signal);
      }
      const preview = await deps.previewSequenceInsert(selectedId, deps.admission);
      signal.throwIfAborted();
      return {
        ...entry,
        status: 'ready',
        mediaId: selectedId,
        preview,
        duration: preview.duration,
        error: undefined,
      };
    }

    const file = entry.source.file;
    if (!options.copy) {
      const inBatch = await findInBatchDuplicate(entry, allEntries, signal);
      if (inBatch && inBatch.mediaId) {
        return {
          ...entry,
          status: 'duplicate',
          duration: inBatch.duration || entry.duration,
          duplicate: {
            existingId: inBatch.mediaId,
            existingFilename: inBatch.filename,
            inBatch: true,
          },
          error: undefined,
        };
      }
    }

    if (entry.mediaKind === 'image') {
      return await prepareBatchImage(entry, { file }, deps, signal);
    }

    if (deps.connection) {
      if (entry.mediaKind === 'audio') {
        if (!deps.connection.importAudio) {
          return { ...entry, status: 'error', error: 'audio-unavailable' };
        }
        const imported = await deps.connection.importAudio(file, !!options.copy, signal);
        signal.throwIfAborted();
        if (imported === 'duplicate') {
          return {
            ...entry,
            status: 'duplicate',
            duplicate: { existingId: '' },
            error: undefined,
          };
        }
        const duration = await inspectReviewAudio(file, signal);
        return {
          ...entry,
          status: 'ready',
          mediaId: imported,
          duration,
          savedToLibrary: true,
          duplicate: undefined,
          error: undefined,
        };
      }
      const id = await deps.connection.importVideo?.(file, !!options.copy, signal);
      signal.throwIfAborted();
      if (!id) throw new Error('video-required');
      if (id === 'duplicate') {
        return {
          ...entry,
          status: 'duplicate',
          duplicate: { existingId: '' },
          error: undefined,
        };
      }
      const preview = await deps.previewSequenceInsert(id, deps.admission);
      signal.throwIfAborted();
      return {
        ...entry,
        status: 'ready',
        mediaId: id,
        preview,
        duration: preview.duration,
        savedToLibrary: true,
        duplicate: undefined,
        error: undefined,
      };
    }

    const importFile =
      entry.mediaKind === 'audio' ? importSequenceAudio : importSequenceVideoDetailed;
    const result = await importFile(file, !!options.copy, signal, entry.attemptId);
    signal.throwIfAborted();
    if (result.kind === 'duplicate') {
      return {
        ...entry,
        status: 'duplicate',
        duration: result.duration ?? entry.duration,
        duplicate: {
          existingId: result.existingId,
          existingFilename: result.existingFilename,
        },
        error: undefined,
      };
    }
    if (entry.mediaKind === 'audio') {
      return {
        ...entry,
        status: 'ready',
        mediaId: result.mediaId,
        duration: result.duration ?? entry.duration,
        savedToLibrary: true,
        duplicate: undefined,
        error: undefined,
      };
    }
    const preview = await deps.previewSequenceInsert(result.mediaId, deps.admission);
    signal.throwIfAborted();
    return {
      ...entry,
      status: 'ready',
      mediaId: result.mediaId,
      preview,
      duration: preview.duration,
      savedToLibrary: true,
      duplicate: undefined,
      error: undefined,
    };
  } catch (error) {
    if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
      throw error;
    }
    return {
      ...entry,
      status: 'error',
      error: classifyImportFailure(error),
    };
  }
}

interface BatchPlacementInput {
  sequence: ReviewSequence;
  entries: readonly BatchEntry[];
  trackId: string;
  newTrack: boolean;
  camera?: boolean;
  time: number;
  mode: ClipPlacement;
  sync?: readonly string[];
  existingAudio?: {
    music: readonly QuickEditAudioClip[];
    voiceover: readonly QuickEditAudioClip[];
  };
}

export interface BatchPlacementPlan {
  visualItems: ReviewLibraryInsert[];
  audioItems: BatchAudioInsert[];
  visualPlan: ReturnType<typeof planClipPlacement> | undefined;
  totalVisualDuration: number;
  totalAudioDuration: number;
  resultEnd: number;
  extension: number | null;
  conflict: boolean;
  replacing: boolean;
  ripple: boolean;
  audioConflicts: { lane: BatchAudioLane; time: number; filename: string }[];
  counts: {
    total: number;
    ready: number;
    error: number;
    duplicate: number;
    pending: number;
    skipped: number;
    visualReady: number;
    audioReady: number;
  };
}

/** Calculate sequential visual + audio placements and overall timeline consequences. */
export function planBatchPlacement(input: BatchPlacementInput): BatchPlacementPlan {
  const { sequence, entries, trackId, newTrack, camera, time, mode, sync, existingAudio } = input;
  const counts = {
    total: entries.length,
    ready: 0,
    error: 0,
    duplicate: 0,
    pending: 0,
    skipped: 0,
    visualReady: 0,
    audioReady: 0,
  };
  const readyVisual: BatchEntry[] = [];
  const readyAudio: BatchEntry[] = [];

  for (const entry of entries) {
    if (entry.status === 'ready') {
      counts.ready += 1;
      if (entry.mediaKind === 'audio') {
        counts.audioReady += 1;
        readyAudio.push(entry);
      } else if (entry.mediaId && entry.preview) {
        counts.visualReady += 1;
        readyVisual.push(entry);
      }
    } else if (entry.status === 'error') {
      counts.error += 1;
    } else if (entry.status === 'duplicate') {
      counts.duplicate += 1;
    } else if (entry.status === 'skipped') {
      counts.skipped += 1;
    } else {
      counts.pending += 1;
    }
  }

  const totalVisualDuration = readyVisual.reduce(
    (sum, entry) => sum + Math.max(0, entry.duration),
    0
  );
  const effectiveMode: ClipPlacement = newTrack ? 'free' : mode;
  const track = newTrack ? undefined : sequence.tracks.find((row) => row.id === trackId);
  const visualPlan =
    totalVisualDuration > 0 && track
      ? planClipPlacement(track, time, totalVisualDuration, effectiveMode)
      : undefined;

  const conflict = totalVisualDuration > 0 && !newTrack && (!visualPlan || visualPlan.conflict);
  const shift = visualPlan?.shift ?? 0;
  const ripple = shift > 0;
  const replacing = effectiveMode === 'overwrite' && !!visualPlan?.occupied.length && !conflict;
  const mute = newTrack && sequence.tracks.some((item) => item.clips.some((clip) => !clip.cut));

  const visualItems: ReviewLibraryInsert[] = [];
  let visualCursor = time;
  readyVisual.forEach((entry, index) => {
    const preview = entry.preview!;
    const mediaId = entry.mediaId!;
    const duration = entry.duration > 0 ? entry.duration : preview.duration;
    const isStill = entry.mediaKind === 'image';
    const expected = { id: preview.id, duration: preview.duration };
    const insertRange =
      isStill || duration !== preview.duration ? { start: 0, end: duration } : undefined;

    visualItems.push({
      kind: 'insert',
      ...(replacing ? { overwrite: true as const } : {}),
      ...(insertRange ? { insertRange } : {}),
      ...(isStill ? { still: true as const } : {}),
      trackId,
      mediaId,
      ...(ripple && sync?.length ? { sync: [...sync] } : {}),
      time: visualCursor,
      newTrack: index === 0 ? newTrack : false,
      ripple,
      mute: index === 0 ? mute : false,
      expected,
      ...(index === 0 && newTrack && (camera ?? preview.role === 'camera') ? { camera: true } : {}),
    });
    visualCursor += duration;
  });

  const audioItems: BatchAudioInsert[] = [];
  const audioCursors: Record<BatchAudioLane, number> = { music: time, voiceover: time };
  const audioConflicts: { lane: BatchAudioLane; time: number; filename: string }[] = [];
  for (const entry of readyAudio) {
    if (!entry.mediaId || !(entry.duration > 0)) continue;
    const lane = entry.audioLane;
    const start = audioCursors[lane];
    const end = start + entry.duration;
    const existing = existingAudio?.[lane] ?? [];
    const overlaps = existing.some(
      (clip) =>
        clip.timelineStart < end - 1e-7 &&
        clip.timelineStart + clip.duration / (clip.tempo ?? 1) > start + 1e-7
    );
    if (overlaps) {
      audioConflicts.push({ lane, time: start, filename: entry.filename });
    }
    audioItems.push({
      mediaId: entry.mediaId,
      lane,
      time: start,
      duration: entry.duration,
    });
    audioCursors[lane] = end;
  }

  const totalAudioDuration = Math.max(audioCursors.music - time, audioCursors.voiceover - time, 0);
  const previousEnd = sequenceDuration(sequence);
  const visualEnd =
    visualPlan?.shifted.reduce(
      (latest, clip) => Math.max(latest, clipEnd(clip) + shift),
      time + totalVisualDuration
    ) ?? time + totalVisualDuration;
  const audioEnd = Math.max(audioCursors.music, audioCursors.voiceover);
  const resultEnd = Math.max(previousEnd, visualEnd, audioEnd);
  const extension = resultEnd > previousEnd ? resultEnd : null;

  return {
    visualItems,
    audioItems,
    visualPlan,
    totalVisualDuration,
    totalAudioDuration,
    resultEnd,
    extension,
    conflict,
    replacing,
    ripple,
    audioConflicts,
    counts,
  };
}

/** Partition multi-file start selection: first valid video starts the project, rest queue for batch insert. */
export function partitionStartFiles(files: readonly File[]): {
  primaryVideo: File | null;
  remainingFiles: File[];
} {
  const index = files.findIndex((file) => classifyBatchFile(file) === 'video');
  if (index === -1) {
    return { primaryVideo: null, remainingFiles: [...files] };
  }
  const primaryVideo = files[index] ?? null;
  const remainingFiles = files.filter((_, i) => i !== index);
  return { primaryVideo, remainingFiles };
}

let pendingStartFiles: File[] = [];

export function setPendingStartBatchFiles(files: readonly File[]): void {
  pendingStartFiles = [...files];
}

export function peekPendingStartBatchFiles(): readonly File[] {
  return pendingStartFiles;
}

export function consumePendingStartBatchFiles(): File[] {
  const files = pendingStartFiles;
  pendingStartFiles = [];
  return files;
}

interface ReviewInternalDragPayload {
  kind: 'inspector-media';
  items: BatchSourceInput[];
  label: string;
}

let activeInternalDrag: ReviewInternalDragPayload | null = null;
const internalDragListeners = new Set<(payload: ReviewInternalDragPayload | null) => void>();

export function startInternalDrag(payload: ReviewInternalDragPayload): void {
  activeInternalDrag = payload;
  for (const listener of internalDragListeners) listener(payload);
}

export function clearInternalDrag(): void {
  if (!activeInternalDrag) return;
  activeInternalDrag = null;
  for (const listener of internalDragListeners) listener(null);
}

export function getInternalDrag(): ReviewInternalDragPayload | null {
  return activeInternalDrag;
}

export function subscribeInternalDrag(
  listener: (payload: ReviewInternalDragPayload | null) => void
): () => void {
  internalDragListeners.add(listener);
  return () => {
    internalDragListeners.delete(listener);
  };
}

export type TimelineDropRequest =
  | {
      kind: 'files';
      files: File[];
      trackId?: string;
      audioLane?: BatchAudioLane;
      time?: number;
    }
  | {
      kind: 'inspector';
      items: BatchSourceInput[];
      trackId?: string;
      audioLane?: BatchAudioLane;
      time?: number;
    };

const timelineDropListeners = new Set<(request: TimelineDropRequest) => void>();

export function dispatchTimelineDrop(request: TimelineDropRequest): boolean {
  const listener = Array.from(timelineDropListeners).at(-1);
  if (!listener) return false;
  listener(request);
  return true;
}

export function subscribeTimelineDrop(
  listener: (request: TimelineDropRequest) => void
): () => void {
  timelineDropListeners.add(listener);
  return () => {
    timelineDropListeners.delete(listener);
  };
}
