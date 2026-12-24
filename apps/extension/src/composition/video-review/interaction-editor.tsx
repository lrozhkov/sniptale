import { ClipOwnerField } from './clip-owner-field';
import { reviewInsertionRange } from './range-placement';
import {
  reviewCommandInsertion,
  type ReviewCommandContext,
  type ReviewCommandPort,
} from './command-context';
import { createTrackProjection } from './track-projection';
import { ReviewInspectorSections, reviewInspectorActions } from './inspector-sections';
import { evaluateCursorMotion } from '../../features/video/project/cursor-motion';
import { Keyboard, Mouse, Copy, Trash2 } from 'lucide-react';
import { useContext, useRef, type ReactNode } from 'react';
import { ReviewTimelineMultiSelectionContext } from './selection-actions';
import { ReviewKeyboardChord } from './keyboard-chord';
import { translate } from '../../platform/i18n';
import type { QuickEditAdvancedState } from '../../features/video/review/advanced/types';
import type { useReviewAdvancedContent } from './use-advanced-content';
import type { ReviewSelection } from '../../features/video/review/types';
import type { ReviewSelectionSeekIntent } from './use-review-selection';
import type { ReviewBeforeAction } from './note-transitions';
import type { ReviewTelemetryMarker } from '../../features/video/review/telemetry';
import {
  reviewInteractionFamily,
  reviewMarkerVisualAnchor,
} from '../../features/video/review/interaction-timeline';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import {
  projectReviewVisualAnchor,
  type ReviewVisualPlacement,
} from '../../features/video/review/visual-anchor';
import type {
  ReviewInteractionFamily,
  ReviewAuthoredPress,
} from '../../features/video/review/interaction-types';
import { REVIEW_KEY_DEFAULT } from '../../features/video/project/action-feedback/key-animation';
import { REVIEW_CLICK_DEFAULT } from '../../features/video/review/advanced/click-animation';
import {
  ReviewButton,
  ReviewInterval,
  reviewTextButtonClassName,
  reviewIconButtonClassName,
  reviewDeleteButtonClassName,
} from './controls';
import { DraftNumericRow } from '../../ui/compact-inspector-controls/numeric-preview';
import { SegmentedRow } from '../../ui/compact-inspector-controls';
import type { ReviewAnchor } from '../../features/video/review/types';

export type ReviewPendingKeyPress = {
  id: string;
  start: number;
  end: number;
  x: number;
  y: number;
  context: ReviewCommandContext;
};

type Input = Pick<
  ReturnType<typeof useReviewAdvancedContent>['commands'],
  'setInteractionTimeline' | 'setKeyAnimations' | 'setClickAnimations'
> & {
  commands: ReviewCommandPort;
  advanced: QuickEditAdvancedState;
  setMode(mode: 'basic' | 'advanced'): void;
  setActiveSelection(
    value: ReviewSelection,
    context?: ReviewCommandContext,
    intent?: ReviewSelectionSeekIntent
  ): void | boolean;
  pendingKeyPress?: ReviewPendingKeyPress | null | undefined;
  readPendingKeyPress?(): ReviewPendingKeyPress | null;
  setPendingKeyPress?(value: ReviewPendingKeyPress | null): void;
  discardPendingKeyPress?(): void;
  seek(time: number, snap?: boolean): void;
  seekResult?(time: number): void;
  sourceDuration?: number;
  toResult?(time: number): number;
  time: number;
  insertionRange?: { start: number; end: number } | null;
  pause?(): void;
  blockedRanges?: readonly { start: number; end: number }[];
  insertionPoint?(time: number): { x: number; y: number } | null;
  beforeAction: ReviewBeforeAction;
  canStart(): boolean;
  duration: number;
};

/** Existing advanced-content staging owns persistence and Undo; this editor owns commands only. */
export function createReviewInteractionEditor(input: Input) {
  const select = (
    marker: ReviewTelemetryMarker,
    context?: ReviewCommandContext,
    intent?: ReviewSelectionSeekIntent
  ) => {
    if (!context) {
      const captured = input.commands.capture();
      if (captured) input.commands.admit(captured, (accepted) => select(marker, accepted, intent));
      return;
    }
    if (intent) input.setActiveSelection({ kind: 'telemetry', ref: marker.ref }, context, intent);
    else input.setActiveSelection({ kind: 'telemetry', ref: marker.ref }, context);
  };
  const update = (
    marker: ReviewTelemetryMarker,
    start: number,
    end: number,
    enabled = true,
    visualAnchor?: ReviewVisualPlacement['visualAnchor']
  ) =>
    input.beforeAction(() => {
      const maxEnd =
        !enabled || visualAnchor?.length
          ? 86400
          : marker.timeDomain === 'result'
            ? input.duration
            : (input.sourceDuration ?? input.duration);
      if (
        !input.canStart() ||
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        start < 0 ||
        end < start ||
        end > maxEnd
      )
        return;
      input.setInteractionTimeline((current) => ({
        ...current,
        overrides: [
          ...current.overrides.filter(
            (p) => p.ref.kind !== marker.ref.kind || p.ref.id !== marker.ref.id
          ),
          {
            ref: marker.ref,
            ...(marker.timeDomain ? { timeDomain: marker.timeDomain } : {}),
            ...(marker.timeDomain === 'result' && visualAnchor?.length ? { visualAnchor } : {}),
            start,
            end,
            enabled,
            ...(!current.presses.some((p) => p.id === marker.ref.id)
              ? {
                  sourceRange: current.overrides.find(
                    (p) => p.ref.kind === marker.ref.kind && p.ref.id === marker.ref.id
                  )?.sourceRange ?? { start: marker.start, end: marker.end },
                }
              : {}),
            ...(!current.presses.some((p) => p.id === marker.ref.id) &&
            marker.ref.kind === 'action' &&
            (!marker.target || marker.target.length <= 120) &&
            (marker.mouseButton === undefined || marker.mouseButton <= 2) &&
            (marker.eventType === 'KEY' ||
              (marker.eventType === 'CLICK' &&
                (!marker.gesture || marker.gesture.type === 'click') &&
                marker.focusPoint))
              ? {
                  source: current.overrides.find(
                    (p) => p.ref.kind === marker.ref.kind && p.ref.id === marker.ref.id
                  )?.source ?? {
                    id: marker.ref.id,
                    family: marker.eventType === 'KEY' ? ('keyboard' as const) : ('mouse' as const),
                    start: marker.start,
                    end: Math.max(marker.start + 0.001, marker.end),
                    label: marker.target || translate('gallery.videoReview.eventClick'),
                    button: marker.mouseButton ?? 0,
                    x: marker.focusPoint?.x ?? 0.5,
                    y: marker.focusPoint?.y ?? 0.5,
                  },
                }
              : {}),
          },
        ],
      }));
    });
  const insertionRange = (range?: { start: number; end: number }) =>
    reviewInsertionRange({
      time: range?.start ?? input.time,
      duration: input.duration,
      seconds: 0.2,
      range: range ?? input.insertionRange,
      occupied: input.blockedRanges,
    });
  const currentPendingKeyPress = () =>
    input.readPendingKeyPress ? input.readPendingKeyPress() : (input.pendingKeyPress ?? null);
  const discardKeyboardDraft = (id?: string) => {
    const pending = currentPendingKeyPress();
    if (!pending || (id !== undefined && pending.id !== id)) return;
    if (input.discardPendingKeyPress) {
      input.discardPendingKeyPress();
      return;
    }
    input.setPendingKeyPress?.(null);
    input.setActiveSelection({ kind: 'none' });
  };
  const admitPressInsertion = (
    range: Extract<ReviewAnchor, { kind: 'range' }> | undefined,
    captured: ReviewCommandContext | undefined,
    apply: (insertion: {
      accepted: ReviewCommandContext;
      advanced: ReviewCommandContext['advanced'];
      start: number;
      end: number;
      cursor: { x: number; y: number } | null | undefined;
    }) => void
  ) => {
    if (!input.canStart()) return;
    const context = captured ?? input.commands.capture();
    if (!context) return;
    input.commands.admit(context, (accepted) => {
      const insertion = reviewCommandInsertion(accepted, 'result');
      if (!insertion) return;
      const advanced = accepted.advanced;
      if (
        !input.canStart() ||
        insertion.duration < 0.05 ||
        (advanced.interactionTimeline?.presses.length ?? 0) >= 10000
      )
        return;
      const target = reviewInsertionRange({
        ...insertion,
        seconds: 0.2,
        range: range ?? insertion.range,
        occupied: input.blockedRanges,
      });
      if (!target) return;
      const { start, end } = target;
      const cursor =
        input.insertionPoint?.(start) ?? evaluateCursorMotion(advanced.cursorMotions, start);
      apply({ accepted, advanced, start, end, cursor });
    });
  };
  const startKeyboardDraft = (
    range?: Extract<ReviewAnchor, { kind: 'range' }>,
    onAdded?: () => void,
    captured?: ReviewCommandContext
  ) => {
    admitPressInsertion(range, captured, ({ accepted, start, end, cursor }) => {
      const draft: ReviewPendingKeyPress = {
        id: `authored-press:${crypto.randomUUID()}`,
        start,
        end,
        x: cursor?.x ?? 0.5,
        y: cursor?.y ?? 0.5,
        context: accepted,
      };
      input.setPendingKeyPress?.(draft);
      const selected = input.setActiveSelection(
        { kind: 'telemetry', ref: { kind: 'action', id: draft.id } },
        accepted,
        { kind: 'preserve' }
      );
      if (selected === false) {
        input.setPendingKeyPress?.(null);
        return;
      }
      onAdded?.();
    });
  };
  const commitKeyboardDraft = (
    id: string,
    label: string,
    keys: readonly string[],
    onCommitted?: () => void
  ) => {
    const normalizedLabel = label.trim();
    if (!normalizedLabel || !keys.length || keys.length > 8 || !input.canStart()) return;
    const pending = currentPendingKeyPress();
    if (!pending || pending.id !== id) return;
    const context = input.commands.capture();
    if (!context || !input.commands.isCurrent(pending.context, 'temporal')) {
      discardKeyboardDraft(id);
      return;
    }
    input.commands.admit(context, (accepted) => {
      const live = currentPendingKeyPress();
      if (!live || live.id !== id) return;
      if (
        !input.commands.isCurrent(live.context, 'temporal') ||
        (accepted.selection.kind !== 'none' &&
          (accepted.selection.kind !== 'telemetry' ||
            accepted.selection.ref.kind !== 'action' ||
            accepted.selection.ref.id !== id))
      ) {
        discardKeyboardDraft(id);
        return;
      }
      if (!input.canStart()) return;
      const insertion = reviewCommandInsertion(accepted, 'result');
      const advanced = accepted.advanced;
      if (
        !insertion ||
        insertion.duration < 0.05 ||
        (advanced.interactionTimeline?.presses.length ?? 0) >= 10000 ||
        !Number.isFinite(live.start) ||
        !Number.isFinite(live.end) ||
        live.start < 0 ||
        live.end <= live.start ||
        live.end > insertion.duration
      ) {
        discardKeyboardDraft(id);
        return;
      }
      const press: ReviewAuthoredPress = {
        timeDomain: 'result',
        id: live.id,
        family: 'keyboard',
        start: live.start,
        end: live.end,
        label: normalizedLabel,
        keys: [...keys],
        button: 0,
        x: live.x,
        y: live.y,
      };
      // Press and key animation stage synchronously in one commandGroup for a single Undo step.
      onCommitted?.();
      input.setInteractionTimeline((current) => ({
        ...current,
        presses: [...current.presses, press],
      }));
      if (advanced.ui.mode !== 'advanced') input.setMode('advanced');
      input.setKeyAnimations((current) => [
        ...current.filter((item) => item.id !== press.id),
        {
          ...REVIEW_KEY_DEFAULT,
          id: press.id,
          enabled: true,
        },
      ]);
      input.setPendingKeyPress?.(null);
      select(
        {
          timeDomain: 'result',
          ref: { kind: 'action', id: press.id },
          eventType: 'KEY',
          start: press.start,
          end: press.end,
          target: press.label,
        },
        accepted,
        { kind: 'preserve' }
      );
    });
  };
  const add = (
    family: ReviewInteractionFamily,
    range?: Extract<ReviewAnchor, { kind: 'range' }>,
    original?: ReviewTelemetryMarker,
    onAdded?: () => void,
    key?: string,
    captured?: ReviewCommandContext
  ) => {
    if (family === 'keyboard' && !original && !key) {
      startKeyboardDraft(range, onAdded, captured);
      return;
    }
    admitPressInsertion(range, captured, ({ accepted, advanced, start, end, cursor }) => {
      const originalPress = original
        ? advanced.interactionTimeline?.presses.find((item) => item.id === original.ref.id)
        : undefined;
      const label =
        original?.target ??
        (family === 'keyboard' ? key : translate('gallery.videoReview.eventClick'));
      if (family === 'keyboard' && !label) return;
      const keys = key ? [key] : originalPress?.keys;
      const p: ReviewAuthoredPress = {
        timeDomain: 'result',
        id: `authored-press:${crypto.randomUUID()}`,
        family,
        start,
        end,
        label: label ?? translate('gallery.videoReview.eventClick'),
        ...(keys?.length ? { keys: [...keys] } : {}),
        button: original?.mouseButton ?? 0,
        x: original?.focusPoint?.x ?? cursor?.x ?? 0.5,
        y: original?.focusPoint?.y ?? cursor?.y ?? 0.5,
      };
      input.setInteractionTimeline((current) => ({ ...current, presses: [...current.presses, p] }));
      if (advanced.ui.mode !== 'advanced') input.setMode('advanced');
      if (family === 'keyboard')
        input.setKeyAnimations((current) => [
          ...current,
          {
            ...REVIEW_KEY_DEFAULT,
            ...advanced.keyAnimations?.find((s) => s.id === original?.ref.id),
            id: p.id,
            enabled: true,
          },
        ]);
      else
        input.setClickAnimations((current) => [
          ...current,
          {
            ...REVIEW_CLICK_DEFAULT,
            ...advanced.clickAnimations?.find((s) => s.id === original?.ref.id),
            id: p.id,
            effect:
              advanced.clickAnimations?.find((s) => s.id === original?.ref.id)?.effect ?? 'ripple',
          },
        ]);
      select(
        {
          timeDomain: 'result',
          ref: { kind: 'action', id: p.id },
          eventType: family === 'keyboard' ? 'KEY' : 'CLICK',
          start,
          end,
          target: p.label,
        },
        accepted,
        { kind: 'preserve' }
      );
      onAdded?.();
    });
  };
  const changePress = (
    id: string,
    patch: Partial<Pick<ReviewAuthoredPress, 'label' | 'keys' | 'button' | 'x' | 'y'>>
  ) => {
    if (input.canStart())
      input.setInteractionTimeline((current) => ({
        ...current,
        presses: current.presses.map((p) => (p.id === id ? { ...p, ...patch } : p)),
      }));
  };
  return {
    add,
    startKeyboardDraft,
    commitKeyboardDraft,
    discardKeyboardDraft,
    pendingKeyPress: input.pendingKeyPress ?? null,
    insertionRange,
    select,
    update,
    changePress,
    presses: input.advanced.interactionTimeline?.presses ?? [],
    duration: input.duration,
    remove: (marker: ReviewTelemetryMarker) => {
      if (input.pendingKeyPress?.id === marker.ref.id) {
        discardKeyboardDraft(marker.ref.id);
        return;
      }
      const press = input.advanced.interactionTimeline?.presses.find(
        (item) => item.id === marker.ref.id
      );
      if (!press) return;
      update(marker, press.start, press.end, false);
      input.setActiveSelection({ kind: 'none' });
    },
    copy: (marker: ReviewTelemetryMarker) => {
      const context = input.commands.capture();
      if (!context) return;
      const family = reviewInteractionFamily(marker);
      if (!family) return;
      const projection = createTrackProjection(
        context.scope.sourceDuration,
        context.document.edits
      );
      let end: number;
      let spanDuration: number;
      if (marker.timeDomain === 'result') {
        const timeline = context.advanced.interactionTimeline;
        const override = timeline?.overrides.find(
          (item) => item.ref.kind === marker.ref.kind && item.ref.id === marker.ref.id
        );
        if (override && !override.enabled) return;
        const press =
          marker.ref.kind === 'action'
            ? timeline?.presses.find((item) => item.id === marker.ref.id)
            : undefined;
        const visualAnchor = override
          ? override.visualAnchor
          : (press?.visualAnchor ?? reviewMarkerVisualAnchor(marker));
        if (visualAnchor?.length) {
          const segments = buildReviewTimeMap(context.scope.sourceDuration, context.document.edits);
          const slices = projectReviewVisualAnchor(visualAnchor, segments);
          if (!slices.length) return;
          end = slices.at(-1)!.end;
          spanDuration = slices.reduce((sum, slice) => sum + (slice.end - slice.start), 0);
        } else {
          end = marker.end;
          spanDuration = marker.end - marker.start;
        }
      } else {
        const start = projection.output(marker.start);
        end = projection.output(marker.end);
        spanDuration = end - start;
      }
      const limit = projection.resultDuration;
      add(
        family,
        {
          kind: 'range',
          start: Math.max(0, Math.min(end, limit - 0.05)),
          end: Math.min(limit, end + Math.max(0.05, spanDuration)),
        },
        marker,
        undefined,
        undefined,
        context
      );
    },
  };
}
export type ReviewInteractionEditor = ReturnType<typeof createReviewInteractionEditor>;
function restoreFocusAfterKeyboardDraftCancel(origin: Element | null) {
  const workspace = origin?.closest('[data-ui="gallery.videoReview.workspace"]');
  if (!workspace) return;
  const focusable = (button: HTMLButtonElement | null): button is HTMLButtonElement =>
    !!button &&
    button.isConnected &&
    !button.disabled &&
    !button.closest('[hidden],[inert],fieldset:disabled');
  const addButton = workspace.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.toolbar"] button[data-ui="gallery.videoReview.addKeyPress"]'
  );
  if (focusable(addButton)) {
    addButton.focus({ preventScroll: true });
    return;
  }
  const toolbarButton = [
    ...workspace.querySelectorAll<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.toolbar"] button'
    ),
  ].find(focusable);
  if (toolbarButton) {
    toolbarButton.focus({ preventScroll: true });
    return;
  }
  const inspectorButton = [
    ...workspace.querySelectorAll<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.inspector"] button'
    ),
  ].find(
    (button) =>
      focusable(button) && !button.closest('[data-ui="gallery.videoReview.actionProperties"]')
  );
  inspectorButton?.focus({ preventScroll: true });
}

export function useAddInteraction(
  editor: ReviewInteractionEditor,
  family: ReviewInteractionFamily | undefined,
  onAdded: () => void,
  range?: Extract<ReviewAnchor, { kind: 'range' }>
) {
  const multiSelection = useContext(ReviewTimelineMultiSelectionContext);
  if (!family) return undefined;
  return () => {
    if (family === 'keyboard') {
      editor.startKeyboardDraft(range, () => {
        multiSelection?.clear();
        onAdded();
      });
    } else {
      editor.add(family, range, undefined, onAdded);
    }
  };
}

export function ReviewInteractionAdd({
  editor,
  family,
  range,
  onAdded,
}: {
  editor: ReviewInteractionEditor;
  family: ReviewInteractionFamily;
  range?: Extract<ReviewAnchor, { kind: 'range' }> | undefined;
  onAdded(): void;
}) {
  const add = useAddInteraction(editor, family, onAdded, range);
  const keyboard = family === 'keyboard';
  const label = translate(
    keyboard ? 'gallery.videoReview.addKeyPress' : 'gallery.videoReview.addMousePress'
  );
  const Icon = keyboard ? Keyboard : Mouse;
  return (
    <ReviewButton
      trackTool
      data-ui={keyboard ? 'gallery.videoReview.addKeyPress' : undefined}
      label={label}
      className={reviewIconButtonClassName}
      disabled={!editor.insertionRange(range)}
      toolbarLabel={label}
      onClick={() => add?.()}
    >
      <Icon size={16} aria-hidden="true" />
    </ReviewButton>
  );
}

function draftOwnsFocus(root: HTMLElement | null): boolean {
  if (!root) return false;
  const active = root.ownerDocument.activeElement;
  if (!(active instanceof Element)) return false;
  if (root.contains(active)) return true;
  const ownerId = active.closest<HTMLElement>('[data-floating-ui-owned-by]')?.dataset[
    'floatingUiOwnedBy'
  ];
  return (
    !!ownerId &&
    [...root.querySelectorAll<HTMLElement>('[data-floating-ui-owner-id]')].some(
      (node) => node.dataset['floatingUiOwnerId'] === ownerId
    )
  );
}

export function ReviewInteractionProperties({
  editor,
  marker,
  part = 'all',
  onKeyboardDraftCommitted,
}: {
  editor: ReviewInteractionEditor;
  marker: ReviewTelemetryMarker;
  part?: 'all' | 'fields' | 'actions';
  onKeyboardDraftCommitted?: ((id: string, ownedFocus: boolean) => void) | undefined;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const p = editor.presses.find((p) => p.id === marker.ref.id);
  const draft =
    !p && marker.ref.kind === 'action' && editor.pendingKeyPress?.id === marker.ref.id
      ? editor.pendingKeyPress
      : null;
  if (!p && !draft && part === 'fields') return null;
  const row = (key: 'x' | 'y', label: string) =>
    p ? (
      <DraftNumericRow
        label={label}
        value={p[key] * 100}
        min={0}
        max={100}
        step={1}
        unit="%"
        enterBehavior="blur"
        rangePresentation="field"
        scrubMin={0}
        scrubMax={100}
        scrubStep={1}
        onChange={(v) => editor.changePress(p.id, { [key]: v / 100 })}
      />
    ) : null;
  const fields: ReactNode = draft ? (
    <ReviewKeyboardChord
      key={draft.id}
      label=""
      keys={[]}
      autoFocus
      onCancel={() => {
        const origin = document.activeElement;
        editor.discardKeyboardDraft(draft.id);
        restoreFocusAfterKeyboardDraftCancel(origin);
      }}
      onChange={(label, keys) =>
        editor.commitKeyboardDraft(draft.id, label, keys, () =>
          onKeyboardDraftCommitted?.(draft.id, draftOwnsFocus(rootRef.current))
        )
      }
    />
  ) : p ? (
    <>
      <ClipOwnerField kind="press" itemId={p.id} />
      {p.family === 'keyboard' ? (
        <ReviewKeyboardChord
          key={p.id}
          label={p.label}
          keys={p.keys}
          onChange={(label, keys) => editor.changePress(p.id, { label, keys })}
        />
      ) : (
        <>
          <SegmentedRow
            columns={3}
            ariaLabel={translate('gallery.videoReview.historyButton')}
            label={translate('gallery.videoReview.historyButton')}
            value={String(p.button)}
            options={[
              { value: '0', label: translate('gallery.videoReview.historyButtonLeft') },
              { value: '2', label: translate('gallery.videoReview.historyButtonRight') },
              { value: '1', label: translate('gallery.videoReview.historyButtonMiddle') },
            ]}
            onChange={(v) =>
              editor.changePress(p.id, { button: v === '2' ? 2 : v === '1' ? 1 : 0 })
            }
          />
          {row('x', 'X')}
          {row('y', 'Y')}
        </>
      )}
    </>
  ) : null;
  return (
    <div
      ref={rootRef}
      className={
        part === 'actions'
          ? 'contents'
          : part === 'fields'
            ? 'sniptale-parameter-stack border-b border-[var(--sniptale-color-border-soft)] pb-2'
            : 'sniptale-parameter-stack'
      }
      data-ui="gallery.videoReview.interactionProperties"
    >
      {part !== 'actions' ? fields : null}
      {part !== 'fields' ? <ReviewInterval start={marker.start} end={marker.end} /> : null}
      {(p || draft) && part !== 'fields' ? (
        <ReviewInspectorSections
          sections={[
            reviewInspectorActions(
              <>
                <ReviewButton
                  selectionAction="duplicate"
                  className={`${reviewTextButtonClassName} !w-full justify-start`}
                  label={translate('gallery.videoReview.createCopy')}
                  disabled={!!draft}
                  onClick={() => {
                    if (!draft) editor.copy(marker);
                  }}
                >
                  <Copy size={14} aria-hidden="true" />
                  {translate('gallery.videoReview.createCopy')}
                </ReviewButton>
                <ReviewButton
                  selectionAction="delete"
                  className={`${reviewDeleteButtonClassName} !w-full justify-start`}
                  label={translate('common.actions.delete')}
                  onClick={(event) => {
                    if (!draft) {
                      editor.remove(marker);
                      return;
                    }
                    const origin = event.currentTarget;
                    const focused = origin.contains(origin.ownerDocument.activeElement);
                    editor.discardKeyboardDraft(draft.id);
                    if (focused) restoreFocusAfterKeyboardDraftCancel(origin);
                  }}
                >
                  <Trash2 size={14} aria-hidden="true" />
                  {translate('common.actions.delete')}
                </ReviewButton>
              </>
            ),
          ]}
        />
      ) : null}
    </div>
  );
}
