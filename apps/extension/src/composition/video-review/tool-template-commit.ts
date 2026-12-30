import { isPlainRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { sameReviewValue } from '../../features/video/review/history-equality';
import type { ReviewDocument } from '../../features/video/review/types';
import type { QuickEditUiState } from '../../features/video/review/advanced/types';
import type { TemplateSnapshot } from '../../features/video/review/templates/contract';
import { planTemplate, type TemplatePlan } from '../../features/video/review/templates/plan';
import { prepareLibraryFonts } from '../../workflows/fonts/prepare';
import type { ReviewOperation } from '../../features/video/review/types';
import type { ReviewAnnotationEffectSnapshot } from '../../features/video/review/annotation-effects/types';
import {
  differenceOfSequence,
  planSequenceEdit,
} from '../../features/video/review/montage/history';
import { resolveTemplateSelection, type TemplateSelection } from './tool-template-selection';
import type { TemplateStyleCommand } from './tool-template-sequence';
import type { SequenceCommand } from '../../features/video/review/montage/commands';

export type TemplateSequenceCommand =
  | Extract<SequenceCommand, { kind: 'track-audio' }>
  | TemplateStyleCommand;

export type TemplateSubmission = {
  basis: ReviewDocument;
  selection: TemplateSelection;
  ui: QuickEditUiState;
  snapshot: TemplateSnapshot;
  excluded: ReadonlySet<string>;
  others: boolean;
  forecast: TemplatePlan;
};

export function prepareTemplateFonts(snapshot: TemplateSnapshot, signal?: AbortSignal) {
  const { font, style } = snapshot.groups;
  const fonts = [
    isPlainRecord(font) ? font['family'] : undefined,
    isPlainRecord(style) ? style['font'] : undefined,
  ];
  return prepareLibraryFonts(fonts, { strict: true, ...(signal ? { signal } : {}) });
}

export type TemplateCommitResult = 'changed' | 'same' | 'stale' | 'failed' | 'font';

export interface TemplateCommands {
  session: {
    getSnapshot(): {
      document: ReviewDocument;
      snapshot: {
        workspace: {
          advanced: { ui: QuickEditUiState };
          effectSnapshots?: readonly ReviewAnnotationEffectSnapshot[] | undefined;
        };
      };
    };
    commit(operation: ReviewOperation): Promise<unknown>;
    commitSequenceTemplate?(commands: TemplateSequenceCommand[]): Promise<unknown>;
  };
  canStart(): boolean;
  run(action: () => Promise<unknown>): Promise<unknown>;
  flush(): Promise<void>;
}

/** Admission re-reads authored content after any field gesture or buffered edit has settled. */
export async function commitTemplate(
  commands: TemplateCommands,
  request: TemplateSubmission,
  current: () => boolean
): Promise<TemplateCommitResult> {
  if (!request.forecast.changes) return 'same';
  if (!commands.canStart() || !current()) return 'stale';
  let result: TemplateCommitResult = 'failed';
  try {
    await commands.run(async () => {
      await commands.flush();
      if (!current()) return;
      try {
        await prepareTemplateFonts(request.snapshot);
      } catch {
        result = 'font';
        return;
      }
      if (!current()) return;
      const { document, snapshot } = commands.session.getSnapshot();
      const { ui } = snapshot.workspace.advanced;
      if (
        ui.mode !== 'advanced' ||
        !sameReviewValue(document, request.basis) ||
        !sameReviewValue(ui.lockedTracks, request.ui.lockedTracks)
      ) {
        result = 'stale';
        return;
      }
      const resolved = resolveTemplateSelection(
        request.selection,
        document,
        snapshot.workspace.effectSnapshots
      );
      const plan = planTemplate(
        resolved.content,
        ui,
        request.others ? resolved.others : resolved.selected,
        request.snapshot,
        request.excluded
      );
      const outcomes = (item: TemplatePlan) => item.rows.map(({ key, outcome }) => [key, outcome]);
      if (!plan.changes || !sameReviewValue(outcomes(request.forecast), outcomes(plan))) {
        result = 'stale';
        return;
      }
      if (resolved.audioTrack && document.sequence) {
        const { muted, volume, audioProcessing } = plan.after.audio.original;
        const command = {
          kind: 'track-audio' as const,
          trackId: resolved.audioTrack.id,
          audio: { muted, volume, ...(audioProcessing ? { audioProcessing } : {}) },
        };
        if (commands.session.commitSequenceTemplate) {
          await commands.session.commitSequenceTemplate([command]);
          result = 'changed';
          return;
        }
        const change = planSequenceEdit(document.sequence, command, () => crypto.randomUUID());
        if (!change) return;
        await commands.session.commit({
          id: crypto.randomUUID(),
          at: Date.now(),
          target: 'sequence',
          action: 'track-audio',
          change: change.change,
        });
      } else if (
        resolved.projection &&
        document.sequence &&
        request.snapshot.tool === 'source-style'
      ) {
        const steps: TemplateStyleCommand[] = [];
        const projected = resolved.projection.propose(plan.after, steps);
        if (!projected || projected === document.sequence) return;
        if (commands.session.commitSequenceTemplate) {
          await commands.session.commitSequenceTemplate(steps);
          result = 'changed';
          return;
        }
        await commands.session.commit({
          id: crypto.randomUUID(),
          at: Date.now(),
          target: 'sequence',
          action: resolved.projection.owner === 'range' ? 'style' : 'appearance',
          change: differenceOfSequence(document.sequence, projected),
        });
      } else {
        const after = plan.after;
        if (resolved.projection) {
          if (document.advancedContent.sourceStyles)
            after.sourceStyles = document.advancedContent.sourceStyles;
          else delete after.sourceStyles;
        }
        await commands.session.commit({
          target: 'advancedContent',
          id: crypto.randomUUID(),
          at: Date.now(),
          before: document.advancedContent,
          after,
        });
      }
      result = 'changed';
    });
  } catch {
    return 'failed';
  }
  return result;
}
