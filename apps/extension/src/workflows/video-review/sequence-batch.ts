import {
  prepareLibraryAudioBinding,
  readLibraryAudioBindingSource,
} from '../../composition/persistence/projects/library-asset-binding';
import { retainReviewAttachmentLock } from '../../composition/persistence/projects/voiceover-publication-lock';
import { createQuickEditAudioClip } from '../../features/video/review/advanced/audio';
import type {
  QuickEditAdvancedContent,
  QuickEditUiState,
} from '../../features/video/review/advanced/types';
import { sameReviewValue } from '../../features/video/review/history-value';
import {
  differenceOfSequence,
  planSequenceEdit,
} from '../../features/video/review/montage/history';
import type { ReviewSequence, SequenceSource } from '../../features/video/review/montage/model';
import type { ReviewOperation } from '../../features/video/review/types';
import { inspectReviewAudio } from './audio-import';
import type { ReviewLibraryBatch } from './session-types';

type PreparedItem = ReviewLibraryBatch['items'][number] & { source: SequenceSource };
type AudioItem = ReviewLibraryBatch['audio'][number] & { assetId: string; clipId: string };
const uid = () => crypto.randomUUID();

export function batchOperation(
  basis: ReviewSequence,
  before: QuickEditAdvancedContent,
  items: PreparedItem[],
  audio: AudioItem[],
  locks?: QuickEditUiState['lockedTracks']
): ReviewOperation {
  let sequence = basis;
  let content = before;
  if (!items.length && !audio.length) throw Error('invalid');
  const locked = new Set((['voiceover', 'music'] as const).filter((lane) => locks?.[lane]));
  for (const { mediaId, expected, ...item } of items) {
    if (
      item.source.id !== expected.id ||
      item.source.duration !== expected.duration ||
      item.source.mediaId !== mediaId
    )
      throw Error('changed-source');
    const result = planSequenceEdit(sequence, item, uid, locked, content, locks);
    if (!result) throw Error('invalid');
    sequence = result.after;
    content = result.content?.after ?? content;
  }
  for (const { assetId, clipId, lane, time, duration } of audio) {
    if (locked.has(lane)) throw Error('track-locked');
    const clip = {
      ...createQuickEditAudioClip({
        assetId,
        id: clipId,
        timelineStart: time,
        duration,
        endMax: time + duration,
      }),
      binding: 'timeline' as const,
      timeDomain: 'result' as const,
    };
    if (Math.abs(clip.duration - duration) > 1e-7 || clip.timelineStart !== time)
      throw Error('invalid');
    if (
      lane === 'music' &&
      content.audio.music.some(
        (item) =>
          item.timelineStart < time + duration - 1e-7 &&
          item.timelineStart + item.duration / (item.tempo ?? 1) > time + 1e-7
      )
    )
      throw Error('occupied-clip');
    content = { ...content, audio: { ...content.audio, [lane]: [...content.audio[lane], clip] } };
  }
  const header = { id: uid(), at: Date.now() };
  if (!items.length) return { ...header, target: 'advancedContent', before, after: content };
  return {
    ...header,
    target: 'sequence',
    action: 'insert',
    change: differenceOfSequence(basis, sequence),
    ...(!sameReviewValue(before, content) && { content: { before, after: content } }),
  };
}

/** Resolve each file once. Take locks in stable order and retain claims on uncertain writes. */
export async function withBatchAudio<T>(
  input: ReviewLibraryBatch['audio'],
  aggregateId: string,
  signal: AbortSignal,
  check: () => void,
  retained: (clipId: string, assetId: string) => Promise<boolean>,
  commit: (audio: AudioItem[]) => Promise<T>
) {
  const sources = new Map<
    string,
    {
      source: Awaited<ReturnType<typeof readLibraryAudioBindingSource>>;
      asset: string;
      clipId: string;
      duration: number;
    }
  >();
  for (const { mediaId, duration } of input) {
    check();
    let item = sources.get(mediaId);
    if (!item) {
      const source = await readLibraryAudioBindingSource(mediaId);
      item = {
        source,
        asset: source.entry?.id ?? uid(),
        clipId: 'audio-' + uid(),
        duration: await inspectReviewAudio(source.file, signal),
      };
      sources.set(mediaId, item);
    }
    if (duration > item.duration + 1e-6) throw Error('changed-source');
  }
  const releases: (() => Promise<void>)[] = [];
  const claims: {
    binding: Awaited<ReturnType<typeof prepareLibraryAudioBinding>>;
    clipId: string;
  }[] = [];
  let attempted = false;
  let accepted = false;
  try {
    for (const id of [...new Set([...sources.values()].map((item) => item.asset))].sort()) {
      check();
      releases.push(await retainReviewAttachmentLock('project-asset:' + id));
    }
    for (const { source, asset, clipId } of sources.values()) {
      check();
      const binding = await prepareLibraryAudioBinding(source, { aggregateId, clipId }, asset);
      claims.push({ binding, clipId });
    }
    check();
    const seen = new Set<string>();
    const audio = input.map((item) => {
      const { asset, clipId } = sources.get(item.mediaId)!;
      const id = seen.has(item.mediaId) ? 'audio-' + uid() : clipId;
      seen.add(item.mediaId);
      return { ...item, assetId: 'project-asset:' + asset, clipId: id };
    });
    attempted = true;
    const result = await commit(audio);
    accepted = true;
    await Promise.allSettled(claims.map(({ binding }) => binding.publish()));
    return result;
  } finally {
    if (!accepted)
      await Promise.allSettled(
        claims.map(async ({ binding, clipId }) => {
          if (!attempted || !(await retained(clipId, binding.assetId))) await binding.cancel();
        })
      );
    await Promise.allSettled(releases.map((release) => release()));
  }
}
