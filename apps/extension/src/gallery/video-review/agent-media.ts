import { fetchEditorResource } from '../../platform/runtime-messaging/standalone';
import { resolveGalleryMediaImportMimeType } from '../library/media-import-profile';
import type { EditingRequest } from '@sniptale/runtime-contracts/video/editing';
import { createReviewCut, createReviewSpeed } from '../../features/video/review/cuts';
import { createReviewFreeze } from '../../features/video/review/editing-commands';
import { isReviewSpeedRate } from '../../features/video/review/speed';
import { parseReviewTransitionSettings } from '../../features/video/review/transition-edit';
import { readReviewFreezeFrame } from '../../workflows/video-review/freeze-frame';
import {
  applyReviewTextTakeBatch,
  reviewTextTakeRecovery,
} from '../../workflows/video-review/text-take-batch';
import {
  prepareReviewLocalTextVoice,
  type ReviewLocalTextVoicePreview,
} from '../../workflows/video-review/text-voice-local';
import type { OutputContext } from './agent-output';

export async function planTimelineEdit(
  { resource, exporter }: OutputContext,
  edit: Extract<EditingRequest, { type: 'timeline.edit' }>['edit'],
  signal: AbortSignal
) {
  const {
    document,
    snapshot: { workspace },
  } = resource.session.getSnapshot();
  const duration = workspace.source.duration;
  const edits = document.edits;
  if (edit.kind === 'freeze') {
    if (edits.some((item) => item.kind === 'cut' && edit.at >= item.start && edit.at < item.end))
      throw new Error('removed-range');
    const frame = await readReviewFreezeFrame(resource.file, edit.at, duration, signal);
    return createReviewFreeze(edit.at, edit.duration, frame);
  }
  if (!exporter.index) throw new Error('indexing');
  const range = {
    id: crypto.randomUUID(),
    selection: { kind: 'range' as const, start: edit.start, end: edit.end },
    boundaries: exporter.index.boundaries,
    snapToKeyframes: false,
    duration,
    edits,
  };
  if (edit.kind === 'speed') {
    if (!isReviewSpeedRate(edit.rate)) throw new Error('unsupported-rate');
    return createReviewSpeed({ ...range, rate: edit.rate, audio: edit.audio });
  }
  const cut = createReviewCut(range);
  if (!edit.dissolve || cut?.kind !== 'cut') return cut;
  const transition = parseReviewTransitionSettings({ type: 'dissolve', ...edit.dissolve });
  if (!transition) throw new Error('invalid-transition');
  return { ...cut, transition };
}

type VoiceEntry = { preview: ReviewLocalTextVoicePreview; filename: string };
export function createVoiceAttachment() {
  let pending: { id: string; entries: VoiceEntry[] } | undefined;
  async function attach(
    { resource, exporter }: OutputContext,
    request: Extract<EditingRequest, { type: 'voice.attach' }>,
    signal: AbortSignal,
    available: () => boolean
  ) {
    const { session } = resource;
    const { document } = session.getSnapshot();
    const entries = pending?.entries ?? [];
    try {
      if (!pending)
        for (const [index, take] of request.takes.entries()) {
          const response = await fetchEditorResource('/audio/' + encodeURIComponent(take.file), {
            signal,
          });
          if (!response.ok) throw new Error('take:' + index + ':unavailable');
          const blob = await response.blob();
          const type = resolveGalleryMediaImportMimeType(new File([], take.file))?.replace(
            'video/webm',
            'audio/webm'
          );
          if (!type?.startsWith('audio/')) throw new Error('unsupported-audio');
          const file = new File([blob], take.file, { type });
          const preview = await prepareReviewLocalTextVoice({
            session,
            fragmentId: take.textId,
            selection: { kind: 'file', file },
            kind: 'gallery',
            trimOffset: take.offset ?? 0,
            signal,
          });
          entries.push({ preview, filename: take.file });
        }
      if (!available() || session.getSnapshot().document !== document) throw new Error('stale');
      await applyReviewTextTakeBatch({
        session,
        entries,
        signal,
        options: {
          muteSource: request.muteSource ?? false,
          volume: request.volume ?? 1,
          sourceAudioAvailable: () => Boolean(exporter.index?.audioCodec),
        },
      });
      pending = undefined;
      return entries.map(({ preview }) => preview.clipId);
    } catch (error) {
      const recovery =
        !signal.aborted && entries[0] && reviewTextTakeRecovery(session, entries[0].preview);
      if (recovery) {
        pending = { id: request.requestId, entries };
        const code = recovery === 'publication' ? 'retry-publication' : 'voice-commit-unknown';
        throw new Error(code, { cause: error });
      }
      pending = undefined;
      throw error;
    } finally {
      if (!pending) for (const { preview } of entries) URL.revokeObjectURL(preview.url);
    }
  }
  return {
    attach,
    pendingId: () => pending?.id,
    close() {
      for (const { preview } of pending?.entries ?? []) URL.revokeObjectURL(preview.url);
      pending = undefined;
    },
  };
}
