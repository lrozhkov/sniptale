import { useReviewRemoval } from './review-removal';
import { useContext, useLayoutEffect, useState } from 'react';
import { Copy, Trash2, Volume2, VolumeX, X } from 'lucide-react';
import { translate } from '../../platform/i18n';
import type { ReviewSelection } from '../../features/video/review/types';
import type { ReviewDocument } from '../../features/video/review/types';
import { buildReviewAudioTimeMap } from '../../features/video/review/timeline';
import type { QuickEditAdvancedState } from '../../features/video/review/advanced/types';
import {
  resolveQuickEditEffectiveEdits,
  resolveQuickEditSimpleEditPlanConflict,
} from '../../features/video/review/advanced/effective';
import {
  applyReviewOperation,
  CANONICAL_REVIEW_EDIT_FLAGS,
  createReviewEditDeleteOperation,
  createReviewTimelineDeleteOperation,
} from '../../features/video/review/document';
import { simpleEditConflictMessageKey } from './use-edits';
import { ReviewTimelineMultiSelectionContext } from './selection-actions';
import {
  resolveReviewTimelineSelection,
  removeReviewTimelineSelection,
} from './timeline-batch-selection';
import { canCloneReviewSelection } from './timeline-clone';
import {
  tryCloneReviewTimelineSelection,
  type ReviewTimelineMutationCommands,
} from './timeline-clone-commit';
import { reviewSelectionExists } from './use-review-selection';
import {
  ReviewInspectorActionTrayContext,
  ReviewInspectorSections,
  reviewInspectorActions,
} from './inspector-sections';
import { ReviewButton, reviewDeleteButtonClassName, reviewTextButtonClassName } from './controls';

/** Only the intersection of supported commands is offered for a mixed timeline selection. */
export function ReviewTimelineBatchInspector({
  document,
  advanced,
  markers,
  cursorFocusPath,
  cursorFocusKeys,
  commands,
  busy,
  duration,
}: {
  document: ReviewDocument;
  advanced: QuickEditAdvancedState;
  markers: readonly import('../../features/video/review/telemetry').ReviewTelemetryMarker[];
  cursorFocusPath: import('../../features/video/project/cursor-focus-path/types').CursorFocusPath;
  cursorFocusKeys: readonly import('../../features/video/project/cursor-focus-path/timeline').CursorFocusTimelineKey[];
  busy: boolean;
  commands: ReviewTimelineMutationCommands;
  duration: number;
}) {
  const group = useContext(ReviewTimelineMultiSelectionContext);
  const [pending, setPending] = useState(false);
  const selections = (group?.keys ?? [])
    .map((key) => resolveReviewTimelineSelection(key, advanced))
    .filter(
      (item): item is ReviewSelection =>
        !!item &&
        reviewSelectionExists(item, document, advanced, markers, cursorFocusPath, cursorFocusKeys)
    );
  const complete = selections.length === group?.keys.length && selections.length > 1;
  const removable =
    complete &&
    selections.every(
      (item) =>
        item.kind !== 'none' &&
        item.kind !== 'telemetry' &&
        item.kind !== 'webcam' &&
        (item.kind !== 'original-audio' ||
          !document.sequence?.tracks.some((track) =>
            track.gains.some((gain) => gain.id === item.id)
          )) &&
        (item.kind !== 'cursor-focus' ||
          cursorFocusPath?.segments.some((part) =>
            part.keys.some((key) => key.id === item.id && key.anchor === 'manual')
          ))
    );
  const effectiveEdits = resolveQuickEditEffectiveEdits(document.edits, advanced.ui.mode);
  const cloneable =
    complete &&
    selections.every((item) => canCloneReviewSelection(item, advanced, selections, effectiveEdits));
  const mutableAudio = complete && selections.every((item) => item.kind === 'audio');
  const mutedCount = mutableAudio
    ? selections.filter(
        (item) =>
          item.kind === 'audio' &&
          advanced.audio[item.lane].some(
            (clip) => clip.id === item.id && (clip.muted || clip.volume === 0)
          )
      ).length
    : 0;
  const allMuted = mutableAudio && mutedCount === selections.length;
  const mixedMute = mutedCount > 0 && !allMuted;
  const disabled = pending || busy;
  const requestRemoval = useReviewRemoval();
  const apply = (operation: 'remove' | 'mute' | 'clone') => {
    if (operation === 'remove')
      requestRemoval(selections, (valid) => void execute(operation, valid));
    else void execute(operation);
  };
  const execute = async (operation: 'remove' | 'mute' | 'clone', valid?: () => boolean) => {
    if (
      disabled ||
      !commands.canStart() ||
      (operation === 'remove' ? !removable : operation === 'clone' ? !cloneable : !mutableAudio)
    )
      return;
    setPending(true);
    let completed = false;
    try {
      await commands.run(async () => {
        await (commands.drainAdvanced ? commands.drainAdvanced() : commands.flushAdvanced());
        if (valid && !valid()) return;
        if (operation === 'clone') {
          completed = await tryCloneReviewTimelineSelection(
            commands,
            selections,
            advanced.ui.mode,
            duration
          );
          return;
        }
        const snapshot = commands.session.getSnapshot();
        const currentDocument = snapshot.document;
        const activeMode = snapshot.snapshot?.workspace.advanced.ui.mode ?? advanced.ui.mode;
        const audioTimeline =
          operation === 'remove' && selections.some((item) => item.kind === 'original-audio')
            ? buildReviewAudioTimeMap(
                duration,
                resolveQuickEditEffectiveEdits(currentDocument.edits, activeMode)
              )
            : undefined;
        if (operation === 'remove') {
          const source = snapshot.snapshot?.workspace.source ?? {
            duration,
            width: 1,
            height: 1,
            mimeType: 'video/webm',
            size: 1,
          };
          const selectedEdits = selections
            .filter(
              (item): item is Extract<ReviewSelection, { kind: 'edit' }> => item.kind === 'edit'
            )
            .map((item) => currentDocument.edits.find((edit) => edit.id === item.id))
            .filter((edit): edit is NonNullable<typeof edit> => !!edit);
          const removeOps = selectedEdits.map((before) => ({ before, after: null }));
          const conflict = resolveQuickEditSimpleEditPlanConflict({
            mode: activeMode,
            document: currentDocument,
            source,
            operations: removeOps,
          });
          if (conflict) {
            commands.setMessage(translate(simpleEditConflictMessageKey(conflict)));
            return;
          }
          const editOperation = createReviewEditDeleteOperation({
            id: crypto.randomUUID(),
            at: Date.now(),
            edits: selectedEdits,
          });
          if (selections.every((item) => item.kind === 'edit')) {
            if (editOperation) await commands.session.commit(editOperation);
            completed = true;
            return;
          }
          if (editOperation) {
            const projected = applyReviewOperation(
              currentDocument,
              { ...editOperation, ...CANONICAL_REVIEW_EDIT_FLAGS },
              source
            );
            const before = projected.advancedContent;
            const after = removeReviewTimelineSelection(
              before,
              selections,
              duration,
              audioTimeline
            );
            const mixedOperation =
              after !== before
                ? createReviewTimelineDeleteOperation({
                    id: editOperation.id,
                    at: editOperation.at,
                    edits: selectedEdits,
                    before,
                    after,
                  })
                : null;
            await commands.session.commit(mixedOperation ?? editOperation);
            completed = true;
            return;
          }
        }
        const before = currentDocument.advancedContent;
        const after =
          operation === 'remove'
            ? removeReviewTimelineSelection(before, selections, duration, audioTimeline)
            : {
                ...before,
                audio: {
                  ...before.audio,
                  voiceover: before.audio.voiceover.map((clip) =>
                    selections.some(
                      (item) =>
                        item.kind === 'audio' && item.lane === 'voiceover' && item.id === clip.id
                    )
                      ? {
                          ...clip,
                          muted: !allMuted,
                          volume: allMuted && clip.volume === 0 ? 1 : clip.volume,
                        }
                      : clip
                  ),
                  music: before.audio.music.map((clip) =>
                    selections.some(
                      (item) =>
                        item.kind === 'audio' && item.lane === 'music' && item.id === clip.id
                    )
                      ? {
                          ...clip,
                          muted: !allMuted,
                          volume: allMuted && clip.volume === 0 ? 1 : clip.volume,
                        }
                      : clip
                  ),
                },
              };
        if (after !== before)
          await commands.session.commit({
            id: crypto.randomUUID(),
            at: Date.now(),
            target: 'advancedContent',
            before,
            after,
          });
        completed = true;
      });
      if (completed && operation === 'remove') group?.clear();
    } finally {
      setPending(false);
    }
  };
  useLayoutEffect(() => {
    if (!group) return;
    const deleteAction = group.deleteAction;
    deleteAction.current = removable && !disabled ? () => void apply('remove') : null;
    return () => {
      deleteAction.current = null;
    };
  });
  return (
    <div
      data-ui="gallery.videoReview.timelineBatchInspector"
      className="review-inspector-section-body"
    >
      <p className="sr-only" role="status">
        {translate('gallery.videoReview.timelineSelectionCount').replace(
          '{count}',
          String(group?.keys.length ?? 0)
        )}
      </p>
      <ReviewInspectorActionTrayContext value={null}>
        <ReviewInspectorSections
          sections={[
            reviewInspectorActions(
              <>
                {cloneable ? (
                  <ReviewButton
                    selectionAction="duplicate"
                    label={translate('gallery.videoReview.timelineSelectionClone')}
                    disabled={disabled}
                    className={`${reviewTextButtonClassName} !w-full justify-start`}
                    onClick={() => void apply('clone')}
                  >
                    <Copy size={15} aria-hidden="true" />
                    <span>{translate('gallery.videoReview.timelineSelectionClone')}</span>
                  </ReviewButton>
                ) : null}
                {mutableAudio ? (
                  <ReviewButton
                    label={translate(
                      allMuted
                        ? 'gallery.videoReview.timelineSelectionUnmute'
                        : 'gallery.videoReview.timelineSelectionMute'
                    )}
                    aria-pressed={mixedMute ? 'mixed' : allMuted}
                    disabled={disabled}
                    className={`${reviewTextButtonClassName} !w-full justify-start`}
                    onClick={() => void apply('mute')}
                  >
                    {allMuted ? (
                      <Volume2 size={15} aria-hidden="true" />
                    ) : (
                      <VolumeX size={15} aria-hidden="true" />
                    )}
                    <span>
                      {translate(
                        allMuted
                          ? 'gallery.videoReview.timelineSelectionUnmute'
                          : 'gallery.videoReview.timelineSelectionMute'
                      )}
                    </span>
                    {mixedMute ? (
                      <span className="shrink-0 text-xs text-[var(--sniptale-color-text-muted)]">
                        {translate('gallery.videoReview.clickMixed')}
                      </span>
                    ) : null}
                  </ReviewButton>
                ) : null}
                {removable ? (
                  <ReviewButton
                    selectionAction="delete"
                    label={translate('gallery.videoReview.timelineSelectionDelete')}
                    disabled={disabled}
                    className={`${reviewDeleteButtonClassName} !w-full justify-start`}
                    onClick={() => void apply('remove')}
                  >
                    <Trash2 size={15} aria-hidden="true" />
                    <span>{translate('gallery.videoReview.timelineSelectionDelete')}</span>
                  </ReviewButton>
                ) : null}
                <ReviewButton
                  selectionAction="reset"
                  label={translate('gallery.videoReview.timelineSelectionClear')}
                  disabled={disabled}
                  className={`${reviewTextButtonClassName} !w-full justify-start`}
                  onClick={group?.clear}
                >
                  <X size={15} aria-hidden="true" />
                  <span>{translate('gallery.videoReview.timelineSelectionClear')}</span>
                </ReviewButton>
              </>
            ),
          ]}
        />
      </ReviewInspectorActionTrayContext>
    </div>
  );
}
