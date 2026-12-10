import type {
  ReviewDocument,
  ReviewOperation,
  ReviewSelection,
} from '../../features/video/review/types';
import type { QuickEditAdvancedState } from '../../features/video/review/advanced/types';
import {
  resolveQuickEditEffectiveEdits,
  resolveQuickEditSimpleEditPlanConflict,
} from '../../features/video/review/advanced/effective';
import { translate } from '../../platform/i18n';
import { simpleEditConflictMessageKey } from './use-edits';
import type { LoadedReview } from './use-session';
import { cloneReviewTimelineSelection } from './timeline-clone';

/** Ordered timeline mutation commands shared by single- and multi-selection inspectors. */
export type ReviewTimelineMutationCommands = {
  session: LoadedReview['session'];
  run(action: () => Promise<unknown>): Promise<unknown>;
  drainAdvanced?: (() => Promise<void>) | undefined;
  flushAdvanced(): Promise<void>;
  canStart(): boolean;
  setMessage(message: string): void;
};

/** Publishes a completed clone plan through the existing ordered session command owner. */
async function commitReviewTimelineClonePlan(
  session: { commit(operation: ReviewOperation): Promise<unknown> },
  document: Pick<ReviewDocument, 'advancedContent'>,
  plan: NonNullable<ReturnType<typeof cloneReviewTimelineSelection>>,
  advancedContentChanged: boolean
): Promise<void> {
  if (advancedContentChanged)
    await session.commit({
      id: crypto.randomUUID(),
      at: Date.now(),
      target: 'advancedContent',
      before: document.advancedContent,
      after: plan.content,
    });
  for (const after of plan.edits)
    await session.commit({
      id: crypto.randomUUID(),
      at: Date.now(),
      target: 'edit',
      before: null,
      after,
    });
}

/** Checks a fresh snapshot after pending advanced edits have been flushed. */
export async function tryCloneReviewTimelineSelection(
  commands: {
    session: LoadedReview['session'];
    setMessage(message: string): void;
  },
  selections: readonly ReviewSelection[],
  fallbackMode: QuickEditAdvancedState['ui']['mode'],
  duration: number
): Promise<boolean> {
  const snapshot = commands.session.getSnapshot();
  const document = snapshot.document;
  const mode = snapshot.snapshot?.workspace.advanced.ui.mode ?? fallbackMode;
  const source = snapshot.snapshot?.workspace.source ?? {
    duration,
    width: 1,
    height: 1,
    mimeType: 'video/webm',
    size: 1,
  };
  const plan = cloneReviewTimelineSelection({
    content: document.advancedContent,
    edits: resolveQuickEditEffectiveEdits(document.edits, mode),
    selections,
    duration,
  });
  if (!plan) {
    commands.setMessage(translate('gallery.videoReview.timelineSelectionCloneUnavailable'));
    return false;
  }
  const conflict = resolveQuickEditSimpleEditPlanConflict({
    mode,
    document,
    source,
    operations: plan.edits.map((copy) => ({ before: null, after: copy })),
  });
  if (conflict) {
    commands.setMessage(translate(simpleEditConflictMessageKey(conflict)));
    return false;
  }
  await commitReviewTimelineClonePlan(
    commands.session,
    document,
    plan,
    selections.some((selection) => selection.kind !== 'edit')
  );
  return true;
}
