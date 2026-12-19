import type { ReviewSelection } from '../../features/video/review/types';
import { useState, type ReactNode } from 'react';
import { Copy } from 'lucide-react';
import { translate } from '../../platform/i18n';
import type { ReviewDocument } from '../../features/video/review/types';
import type { QuickEditAdvancedState } from '../../features/video/review/advanced/types';
import { resolveQuickEditEffectiveEdits } from '../../features/video/review/advanced/effective';
import { ReviewButton, reviewTextButtonClassName } from './controls';
import { ReviewInspectorCloneContext } from './inspector-sections';
import { canCloneReviewSelection } from './timeline-clone';
import {
  tryCloneReviewTimelineSelection,
  type ReviewTimelineMutationCommands,
} from './timeline-clone-commit';

/** Single and multi-selection use the same copy planner and durable history owners. */
export function ReviewTimelineCloneScope({
  document,
  advanced,
  selection,
  commands,
  busy,
  duration,
  children,
}: {
  document: ReviewDocument;
  advanced: QuickEditAdvancedState;
  selection: ReviewSelection;
  busy: boolean;
  commands: ReviewTimelineMutationCommands;
  duration: number;
  children: ReactNode;
}) {
  const [pending, setPending] = useState(false);
  const effectiveEdits = resolveQuickEditEffectiveEdits(document.edits, advanced.ui.mode);
  // These inspectors already expose a copy command through their own authoring owner.
  const available =
    selection.kind !== 'cursor-motion' &&
    selection.kind !== 'zoom' &&
    selection.kind !== 'annotation-effect' &&
    canCloneReviewSelection(selection, advanced, [selection], effectiveEdits);
  const disabled = pending || busy;
  const copy = async () => {
    if (!available || disabled || !commands.canStart()) return;
    setPending(true);
    try {
      await commands.run(async () => {
        await (commands.drainAdvanced ? commands.drainAdvanced() : commands.flushAdvanced());
        await tryCloneReviewTimelineSelection(commands, [selection], advanced.ui.mode, duration);
      });
    } finally {
      setPending(false);
    }
  };
  return (
    <ReviewInspectorCloneContext
      value={
        available ? (
          <ReviewButton
            selectionAction="duplicate"
            label={translate('gallery.videoReview.focusDuplicate')}
            disabled={disabled}
            className={`${reviewTextButtonClassName} !w-full justify-start`}
            onClick={() => void copy()}
          >
            <Copy size={15} aria-hidden="true" />
            <span>{translate('gallery.videoReview.focusDuplicate')}</span>
          </ReviewButton>
        ) : null
      }
    >
      {children}
    </ReviewInspectorCloneContext>
  );
}
