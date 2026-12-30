import {
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  createContext,
  useContext,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReviewSelection } from '../../features/video/review/types';
import { translate } from '../../platform/i18n';
import './selection-actions.css';
import { ProjectClipboard, ClipboardContext, type ClipboardOwner } from './project-clipboard';
import { ClipboardCopy, ClipboardPaste, Copy, MonitorPlay, RotateCcw, Trash2 } from 'lucide-react';
import { Icon } from '@iconify/react';
import containerIcon from '@iconify-icons/tabler/container';
import { ReviewButton } from './controls';
import {
  hasOpenReviewDrawer,
  isReviewDeleteShortcut,
  reviewKeyboardTarget,
  reviewOwnsKeys,
  reviewPrimaryModifierAriaKey,
} from './keyboard-context';
import {
  type ReviewSelectionCommand,
  type ReviewSelectionCommandSlots,
} from './selection-command-slots';
import {
  advanceReviewTimelineDragIntent,
  createReviewTimelineDragIntent,
  type ReviewTimelineDragIntent,
} from './timeline-drag';

type Anchor = { key: string };
type Target = Anchor & {
  disabled: boolean;
  commandHost: HTMLFieldSetElement | null;
  commandSlots: ReviewSelectionCommandSlots;
  dismiss(): void;
};
export const ReviewSelectionActionsContext = createContext<Target | null>(null);

type MultiSelection = {
  keys: readonly string[];
  clear(): void;
  captureModified(event: ReactPointerEvent): boolean;
  deleteAction: { current: (() => void) | null };
};
export const ReviewTimelineMultiSelectionContext = createContext<MultiSelection | null>(null);

/** DOM keys identify authored items; lane owners still validate selection and mutation. */
function reviewTimelineElementKey(element: HTMLElement): string | undefined {
  return (
    element.dataset['reviewRemovalKey'] ??
    element.dataset['reviewActionKey'] ??
    (element.dataset['cursorFocusKey']
      ? `cursor-focus:${element.dataset['cursorFocusKey']}`
      : undefined)
  );
}

function reviewTimelineSelectionKey(selection: ReviewSelection): string | null {
  switch (selection.kind) {
    case 'edit':
      return `edit:${selection.id}`;
    case 'source-style':
      return `source-style:${selection.id}`;
    case 'zoom':
      return `focus:${selection.id}`;
    case 'annotation-effect':
      return `annotation:${selection.id}`;
    case 'text':
      return `text:${selection.id}`;
    case 'audio':
      return `audio:${selection.id}`;
    case 'original-audio':
      return `original-audio:${selection.id}`;
    case 'telemetry':
      return `telemetry:${selection.ref.kind}:${selection.ref.id}`;
    case 'cursor-motion':
      return `cursor-motion:${selection.id}`;
    case 'cursor-focus':
      return `cursor-focus:${selection.id}`;
    case 'zoom-link':
      return `zoom-link:${selection.id}`;
    case 'webcam-position':
      return `webcam-position:${selection.id}`;
    case 'webcam-hidden':
      return `webcam-hidden:${selection.id}`;
    case 'annotation':
    case 'none':
    case 'webcam':
      return null;
  }
}

/** Retains only a transient click anchor; selected-object authority stays in the editor session. */
export function useReviewSelectionActions(
  selection: ReviewSelection,
  visible: boolean,
  disabled: boolean,
  onSelectKey?: ((key: string | null) => void) | undefined
) {
  const selectedKey = reviewTimelineSelectionKey(selection);
  const [interaction, setInteraction] = useState<{
    selectionKey: string | null;
    visible: boolean;
    multi: boolean;
    key: string | null | undefined;
  }>({ selectionKey: selectedKey, visible, multi: false, key: undefined });
  const [commandHost, setHost] = useState<HTMLFieldSetElement | null>(null);
  const [commandSlots, setSlots] = useState<ReviewSelectionCommandSlots>({});
  const setSlot = useCallback((action: ReviewSelectionCommand, host: HTMLSpanElement | null) => {
    setSlots((current) => (current[action] === host ? current : { ...current, [action]: host }));
  }, []);
  const [keys, setKeys] = useState<readonly string[]>([]);
  const previous = useRef<string | null>(null);
  const deleteAction = useRef<(() => void) | null>(null);
  const multi = keys.length > 1;
  useLayoutEffect(() => {
    if (!multi) return;
    const nodes = document.querySelectorAll<HTMLElement>('[data-review-multi-selected]');
    for (const node of nodes) delete node.dataset['reviewMultiSelected'];
    for (const node of document.querySelectorAll<HTMLElement>(
      '[data-review-removal-key],[data-review-action-key],[data-cursor-focus-key]'
    ))
      if (keys.includes(reviewTimelineElementKey(node) ?? ''))
        node.dataset['reviewMultiSelected'] = 'true';
    return () => {
      for (const node of document.querySelectorAll<HTMLElement>('[data-review-multi-selected]'))
        delete node.dataset['reviewMultiSelected'];
    };
  }, [keys, multi, selection]);
  const anchoredKey = interaction.key === undefined ? selectedKey : interaction.key;
  // Selection/visibility changes expire only transient dismissal or click overrides.
  // Reset before commit so consumers never lose the new canonical action identity.
  if (
    interaction.key !== undefined &&
    (interaction.selectionKey !== selectedKey ||
      interaction.visible !== visible ||
      interaction.multi !== multi)
  )
    setInteraction({
      selectionKey: selectedKey,
      visible,
      multi,
      key:
        !visible || (multi && selectedKey === null) ? anchoredKey : multi ? selectedKey : undefined,
    });
  const setAnchor = useCallback(
    (key: string | null) => {
      setInteraction((current) => {
        const currentKey = current.key === undefined ? selectedKey : current.key;
        return currentKey === key &&
          (current.key === undefined ||
            (current.selectionKey === selectedKey &&
              current.visible === visible &&
              current.multi === multi))
          ? current
          : { selectionKey: selectedKey, visible, multi, key };
      });
    },
    [selectedKey, visible, multi]
  );
  const clear = useCallback(() => setKeys((current) => (current.length ? [] : current)), []);
  const captureModified = (event: ReactPointerEvent): boolean => {
    if (
      disabled ||
      event.button !== 0 ||
      !(event.ctrlKey || event.metaKey || event.shiftKey) ||
      !(event.target instanceof Element) ||
      event.target.closest('[data-focus-key],[data-motion-point]')
    )
      return false;
    const element = event.target.closest<HTMLElement>(
      '[data-review-removal-key],[data-review-action-key],[data-cursor-focus-key]'
    );
    const timeline = element?.closest('[data-ui="gallery.videoReview.timeline"]');
    const key = element && reviewTimelineElementKey(element);
    if (!element || !timeline || !key) return false;
    const items = [
      ...timeline.querySelectorAll<HTMLElement>(
        '[data-review-removal-key],[data-review-action-key],[data-cursor-focus-key]'
      ),
    ].filter((item) => item.getClientRects().length > 0);
    const lanes = [...timeline.querySelectorAll<HTMLElement>('[data-review-track]')];
    items.sort((a, b) => {
      const laneA = a.closest<HTMLElement>('[data-review-track]');
      const laneB = b.closest<HTMLElement>('[data-review-track]');
      return (
        (laneA && laneB ? lanes.indexOf(laneA) - lanes.indexOf(laneB) : 0) ||
        a.getBoundingClientRect().left - b.getBoundingClientRect().left
      );
    });
    const ordered = [
      ...new Set(items.map(reviewTimelineElementKey).filter((value): value is string => !!value)),
    ];
    const initial = keys.length
      ? keys.filter((key) => ordered.includes(key))
      : [reviewTimelineSelectionKey(selection)].filter(
          (value): value is string => !!value && ordered.includes(value)
        );
    const from = previous.current ? ordered.indexOf(previous.current) : -1;
    const to = ordered.indexOf(key);
    const range =
      event.shiftKey && from >= 0 && to >= 0
        ? ordered.slice(Math.min(from, to), Math.max(from, to) + 1)
        : [key];
    const next = event.shiftKey
      ? event.ctrlKey || event.metaKey
        ? [...new Set([...initial, ...range])]
        : range
      : initial.includes(key)
        ? initial.filter((item) => item !== key)
        : [...initial, key];
    setKeys(next);
    if (!event.shiftKey) previous.current = key;
    const activeKey = next.includes(key) ? key : (next.at(-1) ?? null);
    const activeElement = items.find((item) => reviewTimelineElementKey(item) === activeKey);
    // Modified gestures own an explicit group anchor, including a canonical-key match.
    setInteraction({
      selectionKey: selectedKey,
      visible,
      multi,
      key: activeElement && activeKey ? activeKey : null,
    });
    onSelectKey?.(activeKey);
    event.preventDefault();
    event.stopPropagation();
    return true;
  };

  const capture = (event: { target: EventTarget; clientX?: number; button?: number }) => {
    if (event.button !== undefined && event.button !== 0) return;
    if (
      !(event.target instanceof Element) ||
      event.target.closest('[data-playback-range-edge]') ||
      !event.target.closest('[data-ui="gallery.videoReview.timeline"]') ||
      event.target.closest('[data-ui="gallery.videoReview.toolbar"]')
    )
      return;
    const element = event.target.closest<HTMLElement>(
      '[data-review-removal-key],[data-review-action-key],[data-cursor-focus-key]'
    );
    const key =
      element?.dataset['reviewRemovalKey'] ??
      element?.dataset['reviewActionKey'] ??
      (element?.dataset['cursorFocusKey']
        ? `cursor-focus:${element.dataset['cursorFocusKey']}`
        : undefined);
    if (!element || !key) {
      setAnchor(null);
      clear();
      previous.current = null;
      return;
    }
    // Modified gestures are admitted after the lane owner updates track focus.
    if (!(
      'ctrlKey' in event &&
      (event.ctrlKey ||
        ('metaKey' in event && event.metaKey) ||
        ('shiftKey' in event && event.shiftKey))
    )) {
      clear();
      previous.current = key;
    }
    setAnchor(key);
  };
  const captureModifiedRef = useRef(captureModified);
  captureModifiedRef.current = captureModified;
  const captureMulti = useCallback(
    (event: ReactPointerEvent) => captureModifiedRef.current(event),
    []
  );
  const dismiss = useCallback(() => setAnchor(null), [setAnchor]);
  const target = useMemo(
    () =>
      visible && anchoredKey && (multi || anchoredKey === selectedKey)
        ? { key: anchoredKey, disabled, commandHost, commandSlots, dismiss }
        : null,
    [visible, anchoredKey, multi, selectedKey, disabled, commandHost, commandSlots, dismiss]
  );
  const multiSelection = useMemo(
    () => ({ keys, clear, captureModified: captureMulti, deleteAction }),
    [keys, clear, captureMulti]
  );
  return {
    capture,
    multiSelection,
    selectPasted(items: readonly ReviewSelection[]) {
      const next = items
        .map(reviewTimelineSelectionKey)
        .filter((key): key is string => key !== null);
      previous.current = next[0] ?? null;
      setKeys(next.length > 1 ? next : []);
    },
    setHost,
    setSlot,
    target,
  };
}

const ReviewSelectionActionsHostContext = createContext<{
  setHost(host: HTMLFieldSetElement | null): void;
  setSlot(action: ReviewSelectionCommand, host: HTMLSpanElement | null): void;
  selectInterval?: (() => void) | undefined;
  fragment?: ReactNode;
  disabled: boolean;
} | null>(null);

function ReviewSelectionActionSlot({
  action,
  setSlot,
  video,
}: {
  action: ReviewSelectionCommand;
  setSlot(action: ReviewSelectionCommand, host: HTMLSpanElement | null): void;
  video?: VideoSelection | undefined;
}) {
  const ref = useCallback(
    (host: HTMLSpanElement | null) => setSlot(action, host),
    [action, setSlot]
  );
  const Glyph = action === 'duplicate' ? Copy : action === 'reset' ? RotateCcw : Trash2;
  const label = translate(
    action === 'duplicate'
      ? 'gallery.videoReview.selectionDuplicate'
      : action === 'reset'
        ? 'gallery.videoReview.selectionReset'
        : 'gallery.videoReview.deleteSelected'
  );
  const command =
    action === 'duplicate' ? video?.duplicate : action === 'delete' ? video?.remove : undefined;
  return (
    <span ref={ref} className="review-selection-action-slot" data-selection-slot={action}>
      {command ? (
        <ReviewButton
          label={
            action === 'delete' && video ? video.removeLabel : (video?.duplicateLabel ?? label)
          }
          selectionAction={action}
          {...video?.preview?.(action === 'duplicate' ? 'duplicate' : 'remove')}
          onClick={command}
        >
          {video?.cut ? <RotateCcw size={16} aria-hidden /> : <Glyph size={16} aria-hidden />}
        </ReviewButton>
      ) : (
        <ReviewButton label={label} disabled className="review-selection-action-fallback">
          <Glyph size={16} aria-hidden="true" />
        </ReviewButton>
      )}
    </span>
  );
}

type VideoSelection = {
  preview?: (action: 'remove' | 'duplicate') => {
    onFocus: (e: { currentTarget: HTMLElement }) => void;
    onPointerEnter: (e: { currentTarget: HTMLElement }) => void;
  };
  cut: boolean;
  clipActions?: ReactNode;
  ripple?: ReactNode;
  removeLabel: string;
  interval?: (() => void) | undefined;
  duplicateLabel?: string;
  duplicate?: (() => void) | undefined;
  remove?: (() => void) | undefined;
  clear(): void;
};

/** The main toolbar hosts the selected object's existing commands. */
export function ReviewSelectionActionsToolbar({
  video,
  rangeActions,
  videoLane,
}: {
  video?: VideoSelection | undefined;
  rangeActions?: ReactNode;
  videoLane?: boolean;
}) {
  const target = useContext(ReviewSelectionActionsContext);
  const host = useContext(ReviewSelectionActionsHostContext);
  const clipboard = useContext(ClipboardContext);
  if (!host) return null;
  const contextual = !target && (videoLane || !!video);
  const interval = target ? host.selectInterval : video?.interval;
  const intervalDisabled = !interval || !!target?.disabled;
  return (
    <fieldset
      role="toolbar"
      aria-label={translate('gallery.videoReview.actionActions')}
      data-ui="gallery.videoReview.selectionActions"
      className="review-timeline-selection-actions"
      data-video-context={contextual ? '' : undefined}
      disabled={host.disabled}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          if (target) target.dismiss();
          else video?.clear();
        }
      }}
    >
      {!contextual && <fieldset ref={host.setHost} className="review-selection-specific-actions" />}
      {contextual && (rangeActions ?? video?.clipActions)}
      {(!contextual || !!interval) && (
        <span className="review-selection-action-slot" data-selection-slot="interval">
          <ReviewButton
            label={translate('gallery.videoReview.selectionInterval')}
            aria-keyshortcuts={intervalDisabled ? undefined : reviewPrimaryModifierAriaKey('I')}
            disabled={intervalDisabled}
            onClick={interval}
          >
            <Icon icon={containerIcon} width={16} height={16} aria-hidden="true" />
          </ReviewButton>
        </span>
      )}
      {(!contextual || (!!rangeActions && host.fragment)) && (
        <span className="review-selection-action-slot" data-selection-slot="fragment">
          {host.fragment ?? (
            <ReviewButton label={translate('gallery.videoReview.quickPreviewSelection')} disabled>
              <MonitorPlay size={16} aria-hidden="true" />
            </ReviewButton>
          )}
        </span>
      )}
      {clipboard?.canCopy && (
        <ReviewButton
          data-ui="gallery.videoReview.clipboardCopy"
          label={translate('gallery.videoReview.clipboardCopy')}
          aria-keyshortcuts={reviewPrimaryModifierAriaKey('C')}
          onClick={() => clipboard.copy()}
        >
          <ClipboardCopy size={15} aria-hidden />
        </ReviewButton>
      )}
      {clipboard?.canPaste && (
        <ReviewButton
          data-ui="gallery.videoReview.clipboardPaste"
          label={translate('gallery.videoReview.clipboardPaste')}
          aria-keyshortcuts={reviewPrimaryModifierAriaKey('V')}
          onClick={() => clipboard.paste()}
        >
          <ClipboardPaste size={15} aria-hidden />
        </ReviewButton>
      )}
      {(['duplicate', 'reset', 'delete'] as const).map((action) =>
        contextual &&
        !(action === 'duplicate'
          ? video?.duplicate
          : action === 'delete'
            ? video?.remove
            : false) ? null : (
          <ReviewSelectionActionSlot
            key={action}
            action={action}
            setSlot={host.setSlot}
            video={target ? undefined : video}
          />
        )
      )}
      {contextual && video?.ripple}
    </fieldset>
  );
}

/** Keeps click anchoring and the modal command host in one transient interaction owner. */
export function ReviewSelectionActionsSurface(props: {
  clipboard?: ClipboardOwner | undefined;
  selection: ReviewSelection;
  visible: boolean;
  disabled: boolean;
  onSelectKey?: ((key: string | null) => void) | undefined;
  canSelectInterval?: ((keys: readonly string[]) => boolean) | undefined;
  onSelectInterval?: ((keys: readonly string[]) => void) | undefined;
  fragmentAction?: ((keys: readonly string[]) => ReactNode) | undefined;
  children: ReactNode;
}) {
  const actions = useReviewSelectionActions(
    props.selection,
    props.visible,
    props.disabled,
    props.onSelectKey
  );
  const { canSelectInterval, onSelectInterval, fragmentAction, disabled } = props;
  const hasIntervalAction = !!onSelectInterval;
  const targetActive = !!actions.target && !actions.target.disabled;
  const intervalAvailable = useMemo(
    () =>
      targetActive && hasIntervalAction
        ? canSelectInterval
          ? canSelectInterval(actions.multiSelection.keys)
          : true
        : false,
    [targetActive, hasIntervalAction, canSelectInterval, actions.multiSelection.keys]
  );
  const hosts = useMemo(
    () => ({
      setHost: actions.setHost,
      setSlot: actions.setSlot,
      fragment: fragmentAction?.(actions.multiSelection.keys),
      disabled,
      selectInterval:
        intervalAvailable && onSelectInterval
          ? () => onSelectInterval(actions.multiSelection.keys)
          : undefined,
    }),
    [
      actions.setHost,
      actions.setSlot,
      actions.multiSelection.keys,
      intervalAvailable,
      onSelectInterval,
      fragmentAction,
      disabled,
    ]
  );
  const pointer = useRef<{
    pointerId: number;
    intent: ReviewTimelineDragIntent;
  } | null>(null);
  const pointerSelection = useRef(false);
  const markedFocus = useRef<Element | null>(null);
  function syncPointerSelectionFocus(
    workspace: HTMLDivElement,
    target = workspace.ownerDocument.activeElement
  ) {
    const next =
      pointerSelection.current &&
      workspace.contains(target) &&
      target?.closest('[data-ui="gallery.videoReview.timeline"]')
        ? target
        : null;
    if (markedFocus.current === next) return;
    markedFocus.current?.removeAttribute('data-review-pointer-selection');
    next?.setAttribute('data-review-pointer-selection', 'true');
    markedFocus.current = next;
  }
  return (
    <ProjectClipboard
      owner={props.clipboard}
      selection={props.selection}
      keys={actions.multiSelection.keys}
      disabled={disabled}
      clear={actions.multiSelection.clear}
      selectPasted={actions.selectPasted}
    >
      <ReviewTimelineMultiSelectionContext value={actions.multiSelection}>
        <ReviewSelectionActionsContext value={actions.target}>
          <ReviewSelectionActionsHostContext value={hosts}>
            <div
              data-ui="gallery.videoReview.workspaceScroll"
              onDragOver={(event) => {
                if (event.dataTransfer.types.includes('Files')) {
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'none';
                }
              }}
              onDrop={(event) => {
                if (event.dataTransfer.types.includes('Files')) {
                  event.preventDefault();
                  event.stopPropagation();
                }
              }}
              className="h-full min-h-0 overflow-x-auto overflow-y-hidden"
              onPointerDownCapture={(event) => {
                pointerSelection.current = true;
                syncPointerSelectionFocus(event.currentTarget);
                const target = event.target instanceof Element ? event.target : null;
                pointer.current =
                  event.button === 0 &&
                  target &&
                  !target.closest('[data-ui="gallery.videoReview.toolbar"]') &&
                  target.closest(
                    '[data-review-removal-key],[data-review-action-key],[data-cursor-focus-key]'
                  )
                    ? {
                        pointerId: event.pointerId,
                        intent: createReviewTimelineDragIntent(
                          event.clientX,
                          target.closest(
                            [
                              '[data-edge]',
                              '[data-zoom-edge]',
                              '[data-audio-edge]',
                              '[data-text-edge]',
                              '[data-motion-edge]',
                              '[data-press-edge]',
                              '[data-annotation-effect-edge]',
                              '[data-original-edge]',
                            ].join(',')
                          )
                            ? 'resize'
                            : target.closest(
                                  [
                                    '[data-focus-key]',
                                    '[data-motion-point]',
                                    '[data-property-key]',
                                    '[data-ui="gallery.videoReview.webcamPosition"]',
                                  ].join(',')
                                )
                              ? 'key'
                              : 'move'
                        ),
                      }
                    : null;
              }}
              onPointerMoveCapture={(event) => {
                const current = pointer.current;
                if (current && current.pointerId === event.pointerId && event.buttons)
                  advanceReviewTimelineDragIntent(current.intent, event.clientX);
              }}
              onPointerCancelCapture={(event) => {
                if (pointer.current?.pointerId === event.pointerId) pointer.current = null;
              }}
              onFocusCapture={(event) => {
                syncPointerSelectionFocus(event.currentTarget, event.target);
              }}
              onBlurCapture={(event) => {
                syncPointerSelectionFocus(event.currentTarget, event.relatedTarget);
              }}
              onClickCapture={(event) => {
                const moved = event.detail > 0 && pointer.current?.intent.active;
                pointer.current = null;
                if (moved) {
                  event.preventDefault();
                  event.stopPropagation();
                  return;
                }
                actions.capture(event);
                if (
                  (event.ctrlKey || event.metaKey || event.shiftKey) &&
                  event.target instanceof Element &&
                  !event.target.closest('[data-focus-key],[data-motion-point]') &&
                  event.target.closest(
                    '[data-review-removal-key],[data-review-action-key],[data-cursor-focus-key]'
                  )
                ) {
                  event.preventDefault();
                  event.stopPropagation();
                }
              }}
              onKeyDownCapture={(event) => {
                if (
                  [
                    'Tab',
                    'ArrowLeft',
                    'ArrowRight',
                    'ArrowUp',
                    'ArrowDown',
                    'Home',
                    'End',
                  ].includes(event.key)
                ) {
                  pointerSelection.current = false;
                  syncPointerSelectionFocus(event.currentTarget);
                }
                if (
                  actions.multiSelection.keys.length > 1 &&
                  isReviewDeleteShortcut(event.nativeEvent)
                ) {
                  const target = reviewKeyboardTarget(event.nativeEvent);
                  if (target && !reviewOwnsKeys(target)) {
                    const modified = event.ctrlKey || event.metaKey;
                    const editor = target.closest('[data-ui="gallery.videoReview.dialog"]');
                    const canDelete =
                      !props.disabled &&
                      !!actions.multiSelection.deleteAction.current &&
                      (!modified || !hasOpenReviewDrawer(editor));
                    if (canDelete || !modified) {
                      event.preventDefault();
                      event.stopPropagation();
                      if (canDelete && !event.repeat)
                        actions.multiSelection.deleteAction.current?.();
                      return;
                    }
                  }
                }
                if (
                  event.key === 'Escape' &&
                  !event.nativeEvent.isComposing &&
                  !event.altKey &&
                  !event.ctrlKey &&
                  !event.metaKey &&
                  actions.multiSelection.keys.length > 1
                ) {
                  event.preventDefault();
                  event.stopPropagation();
                  actions.multiSelection.clear();
                  return;
                }
                if (event.key === 'Enter' || event.key === ' ') actions.capture(event);
              }}
            >
              {props.children}
            </div>
          </ReviewSelectionActionsHostContext>
        </ReviewSelectionActionsContext>
      </ReviewTimelineMultiSelectionContext>
    </ProjectClipboard>
  );
}
