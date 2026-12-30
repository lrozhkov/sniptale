import { useMemo } from 'react';
import { createSequenceAudioPlan } from '../../features/video/review/montage/audio';
import { useSequenceExecution } from './use-sequence';
import type {
  QuickEditAdvancedContent,
  ReviewAudioRole,
} from '../../features/video/review/advanced/types';
import type { ReviewSelection } from '../../features/video/review/types';
import { useReviewAudioExamples } from './audio-preset-drawer';
import type { TemplateController, TemplateOption } from './use-tool-templates';

export interface LibraryOption extends TemplateOption {
  value: string;
  label: string;
  categories: string[];
  disabled: boolean;
}

function source(content: QuickEditAdvancedContent, selection: ReviewSelection | undefined) {
  if (selection?.kind === 'none') return content.audio.original;
  if (selection?.kind === 'audio')
    return content.audio[selection.lane].find((item) => item.id === selection.id);
}

export function useRoleAudition(
  audio: QuickEditAdvancedContent['audio'],
  role: ReviewAudioRole | false | undefined
) {
  const clip = !role
    ? undefined
    : role === 'voiceover'
      ? audio.voiceover[0]
      : audio.music.find((item) => (item.role ?? 'music') === role);
  const execution = useSequenceExecution();
  return useMemo(() => {
    if (clip)
      return {
        asset: clip.assetId,
        start: () => clip.sourceOffset,
        end: clip.sourceOffset + clip.duration,
      };
    if (!execution || (role !== 'voiceover' && role !== 'music')) return;
    const { sequence, media } = execution;
    if (!sequence.sounds.some((sound) => sound.lane === role)) return;
    const entry = createSequenceAudioPlan(sequence)
      .entries()
      .find((item) => item.lane === role);
    if (!entry || entry.source.kind !== 'sequence') return;
    const { sourceId } = entry.source;
    return {
      asset: async (signal: AbortSignal) => (await media.read(sourceId, signal)).file,
      start: () => entry.sourceOffset,
      end: entry.sourceOffset + entry.duration * (entry.playbackRate ?? 1),
    };
  }, [clip, execution, role]);
}

export function useTemplateAudio(owner: TemplateController) {
  const { content, byTool } = owner.resolved;
  const target =
    owner.plan.rows.find(
      ({ target, outcome }) =>
        target?.tool === 'audio' && (outcome === 'changed' || outcome === 'same')
    )?.target ?? byTool.get('audio')?.[0];
  const role = owner.selection.trackTool === 'audio' && owner.selection.audioRole;
  const roleSample = useRoleAudition(content.audio, role);
  const clip = source(content, target?.selection);
  const audition = role
    ? roleSample
    : clip && 'assetId' in clip
      ? {
          asset: clip.assetId,
          start: () => clip.sourceOffset,
          end: clip.sourceOffset + clip.duration,
        }
      : target?.selection.kind === 'none'
        ? owner.original
        : undefined;
  return useReviewAudioExamples<LibraryOption>({
    audition,
    prepare(option) {
      const after =
        owner.draft?.option?.id === option.id
          ? owner.snapshot && owner.plan.after
          : target?.apply(content, option.snapshot);
      if (!after) return null;
      return (
        (role
          ? after.audio.roleProcessing?.[role]
          : source(after, target?.selection)?.audioProcessing) ?? null
      );
    },
  });
}
