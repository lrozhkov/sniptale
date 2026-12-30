import type {
  QuickEditAdvancedContent,
  QuickEditAdvancedState,
} from '../../features/video/review/advanced/types';
import { projectSequenceVisuals } from '../../features/video/review/montage/materials';
import { layerContent } from '../../features/video/review/montage/layer-content';
import type { ReviewDocument } from '../../features/video/review/types';
import {
  prepareSequenceExecution,
  type ReviewSequenceExecution,
} from '../../workflows/video-review/sequence-frames';
import type { TemplateTool } from '../../features/video/review/templates/contract';
import type { ReviewSequence } from '../../features/video/review/montage/model';

export interface TemplatePreview {
  basis: ReviewDocument;
  after: QuickEditAdvancedContent;
  tool: TemplateTool;
  sequence?: ReviewSequence | undefined;
}

/** Compose a disposable render input. Keep the editor's clocks, locks and accepted document. */
export function templatePreviewState(
  advanced: QuickEditAdvancedState,
  preview: TemplatePreview
): QuickEditAdvancedState {
  const { ui, cameraTimeline, focusTimeline, audioTimeline } = advanced;
  return {
    ...projectSequenceVisuals(preview.basis.sequence, preview.after),
    ui,
    ...(cameraTimeline ? { cameraTimeline } : {}),
    ...(focusTimeline ? { focusTimeline } : {}),
    ...(audioTimeline ? { audioTimeline } : {}),
  };
}

export function previewTemplateSequence(
  execution: ReviewSequenceExecution | undefined,
  preview: TemplatePreview | null
) {
  if (!execution || !preview || !preview.basis.sequence) return execution;
  const sequence = preview.sequence ?? execution.sequence;
  const layer = execution.layerContext;
  if (!preview.sequence && (!layer?.ui || layer.eventsOnly)) return execution;
  const content =
    layer?.ui && preview.tool !== 'source-style'
      ? layerContent(preview.after, layer.ui)
      : layer?.content;
  return {
    ...prepareSequenceExecution(
      sequence,
      execution.canvas,
      execution.media,
      content,
      layer?.snapshots,
      layer?.ui
    ),
    live: true,
  };
}
