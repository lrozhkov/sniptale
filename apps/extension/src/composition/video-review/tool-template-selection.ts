import type { ReviewDocument, ReviewSelection } from '../../features/video/review/types';
import type { ReviewAnnotationEffectSnapshot } from '../../features/video/review/annotation-effects/types';
import type { TemplateTool, TemplateTarget } from '../../features/video/review/templates/contract';
import {
  templateSelectionKey,
  templateTargetKey,
  type TemplateRecipient,
} from '../../features/video/review/templates/plan';
import { templateTargets } from '../../features/video/review/templates/registry';
import { resolveReviewTimelineSelection } from './timeline-batch-selection';
import { templateStyleProjection } from './tool-template-sequence';
import type { ReviewAudioRole } from '../../features/video/review/advanced/types';
import { sequenceTrackHasAudio } from '../../features/video/review/montage/audio';
import { videoItemOwner } from '../../features/video/review/montage/links';
import { audioRoleTarget } from '../../features/video/review/templates/audio';

export interface TemplateSelection {
  active: ReviewSelection;
  timeline?: readonly string[] | undefined;
  graphics?: readonly string[] | undefined;
  trackTool?: TemplateTool | undefined;
  styleTrack?: string | undefined;
  audioTrack?: string | undefined;
  clips?: readonly string[] | undefined;
  audioRole?: ReviewAudioRole | undefined;
}

function bindingKind(tool: TemplateTool): Parameters<typeof videoItemOwner>[1] | undefined {
  switch (tool) {
    case 'text':
      return 'label';
    case 'shape':
      return 'shape';
    case 'graphic':
      return 'effect';
    case 'zoom':
    case 'spatial':
      return 'focus';
    case 'cursor':
      return 'cursor';
    case 'captions':
      return 'caption';
    case 'audio':
    case 'background':
    case 'source-style':
    case 'watermark':
    case 'webcam':
      return;
  }
}

function allowedTools(selection: ReviewSelection): TemplateTool[] {
  switch (selection.kind) {
    case 'annotation-effect':
      return ['text', 'shape', 'graphic'];
    case 'zoom':
      return ['zoom', 'spatial'];
    case 'audio':
      return ['audio'];
    case 'text':
      return ['captions'];
    case 'cursor-motion':
      return ['cursor'];
    case 'webcam':
      return ['webcam'];
    case 'source-style':
      return ['source-style'];
    case 'annotation':
    case 'cursor-focus':
    case 'edit':
    case 'none':
    case 'original-audio':
    case 'telemetry':
    case 'webcam-hidden':
    case 'webcam-position':
    case 'zoom-link':
      return [];
  }
}

function keysForSelection(input: TemplateSelection, document: ReviewDocument) {
  if (input.clips?.length)
    return input.clips.map((id) => ({ key: id, selection: { kind: 'source-style' as const, id } }));
  if (input.timeline && input.timeline.length > 1)
    return input.timeline.map((key) => ({
      key,
      selection: resolveReviewTimelineSelection(key, document.advancedContent),
    }));
  if (input.graphics && input.graphics.length > 1)
    return input.graphics.map((id) => ({
      key: id,
      selection: { kind: 'annotation-effect' as const, id },
    }));
  return [{ key: '', selection: input.active }];
}

/** A sequence owns its style ranges. Never persist its projected list as advanced content. */
export function resolveTemplateSelection(
  input: TemplateSelection,
  document: ReviewDocument,
  effects?: readonly ReviewAnnotationEffectSnapshot[]
) {
  const items = keysForSelection(input, document);
  const trackTool = input.trackTool;
  const tools = trackTool
    ? [trackTool]
    : [...new Set(items.flatMap(({ selection }) => (selection ? allowedTools(selection) : [])))];
  const projection =
    tools.includes('source-style') && document.sequence
      ? templateStyleProjection(
          document.sequence,
          trackTool ? 'track' : input.clips?.length ? 'clip' : 'range',
          input.styleTrack
        )
      : undefined;
  // The sequence master belongs to all video tracks. The inspector edits one track's chain.
  const original = trackTool === 'audio' && !input.audioRole ? document.sequence : undefined;
  const audioTrack = original?.tracks.find(
    (track) => track.id === input.audioTrack && sequenceTrackHasAudio(original, track)
  );
  const base = document.advancedContent;
  const content = audioTrack
    ? { ...base, audio: { ...base.audio, original: audioTrack.audio } }
    : projection
      ? { ...base, sourceStyles: projection.entries }
      : base;
  const targets = new Map<string, TemplateTarget>();
  const candidates =
    trackTool === 'audio' && input.audioRole
      ? [audioRoleTarget(content, input.audioRole)]
      : templateTargets(tools, content, effects);
  for (const raw of candidates) {
    const target = projection?.targets(raw) ?? raw;
    if (trackTool) {
      if (target.selection.kind !== 'none' && target.selection.kind !== 'webcam') continue;
      if (original && !audioTrack) continue;
      if (audioTrack) target.lane = 'track:' + audioTrack.id;
    } else if (target.selection.kind === 'none') continue;
    const sequence = document.sequence;
    const family = bindingKind(target.tool);
    if (sequence && family && 'id' in target.selection && target.lane !== 'canvas') {
      const owner = videoItemOwner(sequence, family, target.selection.id);
      if (owner && !target.lane.startsWith('track:')) target.lane = 'track:' + owner;
    }
    const locked =
      target.lane.startsWith('track:') &&
      sequence?.tracks.some((track) => track.locked && target.lane === 'track:' + track.id);
    targets.set(templateTargetKey(target), locked ? { ...target, locked: true } : target);
  }
  const keys = trackTool
    ? [...targets.keys()]
    : [
        ...new Set(
          items.map(({ selection, key }) =>
            selection ? templateSelectionKey(selection) : JSON.stringify(['unknown', key])
          )
        ),
      ];
  const selected: TemplateRecipient[] = keys.map((key) => {
    const target = targets.get(key);
    return target ? { key, target } : { key };
  });
  const byTool = new Map<TemplateTool, TemplateTarget[]>();
  for (const { target } of selected) {
    if (!target) continue;
    const rows = byTool.get(target.tool) ?? [];
    rows.push(target);
    byTool.set(target.tool, rows);
  }
  const single = selected.length === 1 ? selected[0]?.target : undefined;
  const others: TemplateRecipient[] = [];
  if (single && single.selection.kind !== 'none') {
    for (const [key, target] of targets) {
      if (
        target.tool === single.tool &&
        key !== selected[0]?.key &&
        target.selection.kind !== 'none'
      )
        others.push({ key, target });
    }
  }
  return { basis: document, content, selected, byTool, single, others, projection, audioTrack };
}

export type ResolvedTemplates = ReturnType<typeof resolveTemplateSelection>;
