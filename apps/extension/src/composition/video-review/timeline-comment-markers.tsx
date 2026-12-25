import { useVisibleClipEdges } from './timeline-magnets';
import { taskExits, taskKeys } from './use-review-shortcuts';
import type { ReviewCommandPort } from './command-context';
import { useReviewResizeBoundary } from './timeline-resize-guide';
import { sameReviewValue } from '../../features/video/review/history-value';
import { ClipLink, Tool } from './structure-panel';
import { RailPopover, RailDragOrigin, snapStructureTime } from './structure-strip';
import { story, stamp, StructureOpen, useStructure } from './project-structure';
import {
  createContext,
  useState,
  useContext,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from 'react';
import { reviewTimelineHint } from './timeline-hints';
import { Check, X, CircleCheck, Trash2 } from 'lucide-react';
import { translate } from '../../platform/i18n';
import type { ReviewAnchor, ReviewAnnotation, ReviewEdit } from '../../features/video/review/types';
import { reviewTimeLabel } from './controls';

export type TaskChange =
  | { text: string }
  | { clipId: string | null }
  | { remove: true }
  | { create: true; explicit: boolean };
export type EditTask = (note: ReviewAnnotation, change: TaskChange) => Promise<boolean>;

export const TaskRailContext = createContext<{
  annotations: readonly ReviewAnnotation[] | undefined;
  sourceNotes?: readonly ReviewAnnotation[] | undefined;
  commands?: ReviewCommandPort;
  fixedCommentIds: ReadonlySet<string>;
  lockedTaskIds: ReadonlySet<string>;
  editTask: EditTask;
} | null>(null);
const percent = (time: number, duration: number) => `${(time / duration) * 100}%`;
const noopSubscribe = () => () => {};
const noopRead = () => null;

export type ReviewHoveredAnnotationSource = {
  read(): ReviewAnnotation | null;
  subscribe(listener: () => void): () => void;
};

type CommentMarkerProps = {
  group: readonly ReviewAnnotation[];
  duration: number;
  cuts: readonly ReviewEdit[];
  selectedAnnotationId?: string | null | undefined;
  hoveredAnnotationId?: string | null | undefined;
  onComment(annotation: ReviewAnnotation): void;
  fixedCommentIds?: ReadonlySet<string> | undefined;
  onMoveComment?: ((note: ReviewAnnotation, anchor: ReviewAnchor) => Promise<boolean>) | undefined;
};

/** Co-located point comments share one marker; each authored record stays selectable. */
export function ReviewCommentMarkers(props: {
  annotations: readonly ReviewAnnotation[];
  duration: number;
  edits?: readonly ReviewEdit[] | undefined;
  selectedAnnotationId?: string | null | undefined;
  hoveredAnnotation?: ReviewHoveredAnnotationSource | null | undefined;
  hoveredAnnotationId?: string | null | undefined;
  onComment(annotation: ReviewAnnotation): void;
  fixedCommentIds?: ReadonlySet<string> | undefined;
  onMoveComment?: ((note: ReviewAnnotation, anchor: ReviewAnchor) => Promise<boolean>) | undefined;
}) {
  const hoveredFromStore = useSyncExternalStore(
    props.hoveredAnnotation?.subscribe ?? noopSubscribe,
    props.hoveredAnnotation?.read ?? noopRead,
    props.hoveredAnnotation?.read ?? noopRead
  );
  const hoveredAnnotationId = props.hoveredAnnotationId ?? hoveredFromStore?.id ?? null;
  const groups = new Map<string, ReviewAnnotation[]>();
  for (const annotation of props.annotations) {
    const anchor = annotation.anchor;
    if (anchor.kind === 'element' || anchor.kind === 'project') continue;
    const key =
      anchor.kind === 'point' ? `point:${anchor.time}` : `range:${anchor.start}:${anchor.end}`;
    const group = groups.get(key) ?? [];
    group.push(annotation);
    groups.set(key, group);
  }
  const cuts = props.edits?.filter((edit) => edit.kind === 'cut') ?? [];
  return [...groups.values()].map((group) => (
    <ReviewCommentMarker
      key={group[0]!.id}
      group={group}
      duration={props.duration}
      cuts={cuts}
      selectedAnnotationId={props.selectedAnnotationId}
      hoveredAnnotationId={hoveredAnnotationId}
      fixedCommentIds={props.fixedCommentIds}
      onMoveComment={props.onMoveComment}
      onComment={props.onComment}
    />
  ));
}

function formatMarkerHintBody(group: readonly ReviewAnnotation[]): string {
  if (group.length === 1) return group[0]!.text.trim();
  return group
    .map((item, index) => `${index + 1}. ${item.text.trim()}`)
    .filter(Boolean)
    .join('\n');
}

function ReviewCommentMarker(props: CommentMarkerProps) {
  const feed = useContext(TaskRailContext);
  const [editing, edit] = useState<{
    button: HTMLButtonElement;
    note: ReviewAnnotation;
    display: ReviewAnnotation['anchor'];
  }>();
  const dismissStructure = useContext(StructureOpen);
  const previous = useRef<string | null>(null);
  const model = useStructure();
  const visibleClipEdges = useVisibleClipEdges();
  const suppress = useRef(false);
  const drag = useRef<{
    pointer: number;
    x: number;
    step: number;
    note: ReviewAnnotation;
    edge: string | undefined;
    time: number;
    min: number;
    max: number;
    span: number;
    clipEdges: number[];
    snap?: number;
    trailing?: boolean;
    next?: ReviewAnchor;
  } | null>(null);
  const [preview, setPreview] = useState<ReviewAnchor>();
  const [pending, setPending] = useState<{ note: ReviewAnnotation; target: ReviewAnchor }>();
  const guide =
    preview?.kind === 'range'
      ? drag.current?.edge === 'end' || (drag.current?.snap !== undefined && drag.current.trailing)
        ? preview.end
        : preview.start
      : preview?.kind === 'point'
        ? preview.time
        : null;
  const commitBoundary = useReviewResizeBoundary(drag.current, guide);
  function finish(commit: boolean) {
    const g = drag.current;
    if (!g) return;
    drag.current = null;
    setPreview(undefined);
    if (commit && g.next && !sameReviewValue(g.next, g.note.anchor)) {
      const result = props.onMoveComment?.(g.note, g.next);
      commitBoundary(g);
      if (!result) return;
      const drop = { note: g.note, target: g.next };
      setPending(drop);
      const rollback = () => setPending((current) => (current === drop ? undefined : current));
      void result.then((accepted) => {
        if (!accepted) rollback();
      }, rollback);
    }
  }
  const annotation =
    props.group.find((item) => item.id === props.selectedAnnotationId) ?? props.group[0]!;
  // Keep the drop visible until the document publishes, including the capture-loss event.
  const waiting =
    pending &&
    pending.note.id === annotation.id &&
    sameReviewValue(pending.note.anchor, annotation.anchor);
  if (pending && !waiting) setPending(undefined);
  const movable = !waiting && !!props.onMoveComment && !props.fixedCommentIds?.has(annotation.id);
  const anchor = preview ?? (waiting ? pending.target : annotation.anchor);
  if (anchor.kind === 'element' || anchor.kind === 'project') return null;
  const time = anchor.kind === 'point' ? anchor.time : anchor.start;
  const covered = props.cuts.filter((cut) =>
    anchor.kind === 'point'
      ? time >= cut.start && time < cut.end
      : cut.start < anchor.end && cut.end > anchor.start
  );
  const cutHint = covered.length ? translate('gallery.videoReview.cutOverlapHint') : '';
  const caption = props.group
    .map((item) => item.text.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' · ');
  const hintBody = formatMarkerHintBody(props.group);
  const range = anchor.kind === 'range';
  const selected =
    props.selectedAnnotationId != null &&
    props.group.some((item) => item.id === props.selectedAnnotationId);
  const hovered =
    props.hoveredAnnotationId != null &&
    props.group.some((item) => item.id === props.hoveredAnnotationId);
  const source = drag.current?.note.anchor;
  return (
    <>
      {preview && source && (source.kind === 'point' || source.kind === 'range') && (
        <RailDragOrigin
          origin={
            source.kind === 'point'
              ? { left: `clamp(9px, ${percent(source.time, props.duration)}, calc(100% - 9px))` }
              : {
                  left: percent(source.start, props.duration),
                  width: percent(source.end - source.start, props.duration),
                }
          }
        />
      )}
      <button
        type="button"
        title={`${caption}${cutHint ? ` · ${cutHint}` : ''}`}
        data-review-hint={reviewTimelineHint(
          '',
          time,
          anchor.kind === 'range' ? anchor.end : undefined,
          [hintBody, cutHint].filter(Boolean).join('\n')
        )}
        data-marker-kind={range ? 'range' : 'point'}
        data-selected={selected ? 'true' : 'false'}
        data-hovered={hovered ? 'true' : 'false'}
        data-cut-suppressed={covered.length ? 'true' : 'false'}
        aria-pressed={selected}
        aria-label={[
          translate('gallery.videoReview.commentText'),
          reviewTimeLabel(time),
          caption,
          ...(cutHint ? [cutHint] : []),
        ].join(' · ')}
        data-review-markers={JSON.stringify(props.group.map((item) => item.id))}
        data-movable={movable}
        data-moving={!!preview}
        onPointerDown={(e) => {
          e.stopPropagation();
          if (e.button !== 0 || e.isPrimary === false) return;
          suppress.current = false;
          if (!movable) return;
          const width = e.currentTarget
            .closest('[data-review-task-rail]')
            ?.getBoundingClientRect().width;
          if (!width) return;
          const edge = (e.target as HTMLElement).dataset['taskEdge'];
          const span = range && !edge ? anchor.end - anchor.start : 0;
          const minLength = range ? Math.min(anchor.end - anchor.start, model?.frame ?? 1 / 30) : 0;
          drag.current = {
            clipEdges: visibleClipEdges(),
            pointer: e.pointerId,
            x: e.clientX,
            step: props.duration / width,
            note: annotation,
            edge,
            span,
            time: range && edge === 'end' ? anchor.end : time,
            min: range && edge === 'end' ? anchor.start + minLength : 0,
            max: range && edge === 'start' ? anchor.end - minLength : props.duration - span,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const g = drag.current;
          if (!g || e.pointerId !== g.pointer) return;
          e.stopPropagation();
          if (!suppress.current && Math.abs(e.clientX - g.x) < 3) return;
          suppress.current = true;
          const raw = g.time + (e.clientX - g.x) * g.step;
          const t = model
            ? snapStructureTime(model, g, raw, g.step, e.altKey, g.span)
            : Math.max(g.min, Math.min(g.max, raw));
          const source = g.note.anchor;
          if (source.kind === 'range')
            g.next = {
              kind: 'range',
              start: g.edge === 'end' ? source.start : t,
              end: g.edge === 'start' ? source.end : Math.min(props.duration, t + g.span),
            };
          else g.next = { kind: 'point', time: t };
          setPreview(g.next);
        }}
        onPointerUp={(e) => {
          if (drag.current?.pointer === e.pointerId) {
            e.stopPropagation();
            finish(true);
          }
        }}
        onPointerCancel={() => finish(false)}
        onLostPointerCapture={() => finish(false)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && drag.current) {
            e.preventDefault();
            e.stopPropagation();
            finish(false);
          }
        }}
        onClick={(event) => {
          event.stopPropagation();
          if (suppress.current && event.detail) return;
          const currentId = selected ? props.selectedAnnotationId : previous.current;
          const index = props.group.findIndex((item) => item.id === currentId);
          const item = props.group[(index + 1) % props.group.length]!;
          previous.current = item.id;
          dismissStructure?.(null);
          if (feed && !feed.lockedTaskIds.has(item.id) && !waiting)
            edit({
              button: event.currentTarget,
              note: feed.sourceNotes?.find((note) => note.id === item.id) ?? item,
              display: item.anchor,
            });
          props.onComment(item);
        }}
        style={{
          left: range
            ? percent(time, props.duration)
            : `clamp(9px, ${percent(time, props.duration)}, calc(100% - 9px))`,
          ...(range
            ? {
                width: percent(anchor.end - anchor.start, props.duration),
                top: -20,
              }
            : { top: -22 }),
        }}
        className="review-task-marker"
      >
        <span aria-hidden="true" className="review-task-marker-hit" />
        {range && movable && (
          <>
            <span aria-hidden="true" data-task-edge="start" />
            <span aria-hidden="true" data-task-edge="end" />
          </>
        )}
        {anchor.kind === 'range' && covered.length ? (
          <span aria-hidden="true" className="review-task-marker-cut-layer">
            {covered.map((cut) => (
              <span
                key={cut.id}
                className="review-task-marker-cut-mask"
                style={{
                  left: percent(
                    Math.max(cut.start, anchor.start) - anchor.start,
                    anchor.end - anchor.start
                  ),
                  width: percent(
                    Math.min(cut.end, anchor.end) - Math.max(cut.start, anchor.start),
                    anchor.end - anchor.start
                  ),
                }}
              />
            ))}
          </span>
        ) : null}
        <span aria-hidden="true" className="review-task-marker-content">
          <CircleCheck size={14} strokeWidth={2.25} className="shrink-0" />
          {props.group.length > 1 ? (
            <span className="review-task-marker-count">{props.group.length}</span>
          ) : null}
        </span>
      </button>
      {feed && editing && !feed.lockedTaskIds.has(editing.note.id) && (
        <TaskPopup
          key={editing.note.id}
          anchor={editing.button}
          note={editing.note}
          display={editing.display}
          save={feed.editTask}
          close={() => edit(undefined)}
        />
      )}
    </>
  );
}

export function useTaskDraft(
  duration: number,
  toDisplay?: (value: number, edge?: 'end') => number
) {
  const feed = useContext(TaskRailContext);
  const commands = feed?.commands;
  const [draft, setDraft] = useState<ReviewAnnotation & { anchor: ReviewAnchor }>();
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (!commands) return;
    taskKeys.set(commands, (anchor) => {
      const id = crypto.randomUUID();
      setDraft((old) => old ?? { id, anchor, text: '' });
    });
    return () => {
      taskKeys.delete(commands);
    };
  }, [commands]);
  if (!draft || !feed || !duration) return null;
  const at = draft.anchor;
  const display: ReviewAnchor = !toDisplay
    ? at
    : at.kind === 'point'
      ? { kind: 'point', time: toDisplay(at.time) }
      : { kind: 'range', start: toDisplay(at.start), end: toDisplay(at.end, 'end') };
  const time = display.kind === 'point' ? display.time : display.start;
  const close = () => {
    setDraft(undefined);
    button?.closest<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')?.focus({
      preventScroll: true,
    });
  };
  return (
    <>
      <button
        type="button"
        ref={setButton}
        className="review-task-marker"
        data-marker-kind={display.kind}
        aria-label={translate('gallery.videoReview.addComment')}
        style={{
          zIndex: 31,
          ...(display.kind === 'point'
            ? { top: -22, left: `clamp(9px, ${percent(time, duration)}, calc(100% - 9px))` }
            : {
                top: -20,
                left: percent(time, duration),
                width: percent(display.end - time, duration),
              }),
        }}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <CircleCheck size={14} />
      </button>
      {button && (
        <TaskPopup
          creating
          anchor={button}
          note={draft}
          display={display}
          save={feed.editTask}
          close={close}
        />
      )}
    </>
  );
}

function TaskPopup({
  creating = false,
  anchor,
  note,
  display,
  save,
  close,
}: {
  creating?: boolean;
  anchor: HTMLButtonElement;
  note: ReviewAnnotation;
  display: ReviewAnnotation['anchor'];
  save: EditTask;
  close: () => void;
}) {
  const model = useStructure();
  const [text, setText] = useState(note.text);
  const [clipId, setClipId] = useState(note.clipId);
  const saved = useRef(note);
  const desired = useRef(note.clipId);
  const pending = useRef<Promise<void> | null>(null);
  const commands = useContext(TaskRailContext)?.commands;
  const publish = useRef<(() => Promise<boolean>) | undefined>(undefined);
  const [created, setCreated] = useState(false);
  const draft = creating && !created;
  const saving = useRef<Promise<boolean> | null>(null);
  const [busy, setBusy] = useState(false);
  const cancel = () => {
    if (!saving.current) close();
  };
  function attach(id?: string) {
    desired.current = id;
    setClipId(id);
    if (draft || pending.current || id === saved.current.clipId) return;
    // Keep the latest intent while the previous revision is being published.
    pending.current = (async () => {
      try {
        while (desired.current !== saved.current.clipId) {
          const target = desired.current;
          const before = saved.current;
          const accepted = await save(before, { clipId: target ?? null }).catch(() => false);
          if (!accepted) break;
          const next = { ...before };
          if (target) next.clipId = target;
          else delete next.clipId;
          saved.current = next;
        }
      } finally {
        pending.current = null;
        desired.current = saved.current.clipId;
        setClipId(desired.current);
      }
    })();
  }
  const commit = async (explicit: boolean, remove: boolean) => {
    if (!remove && (!text.trim() || (!draft && text === saved.current.text))) {
      if (pending.current) await pending.current;
      if (!draft && publish.current && !(await publish.current())) return false;
      close();
    } else {
      setBusy(true);
      try {
        if (pending.current) await pending.current;
        const next = draft
          ? { ...note, text, ...(clipId && { clipId }) }
          : { ...saved.current, text };
        const accepted = draft
          ? await save(next, { create: true, explicit })
          : await save(saved.current, remove ? { remove: true } : { text });
        if (!accepted) return false;
        // A failed exit keeps the field attached to the locally admitted task for retry.
        saved.current = next;
        if (draft) setCreated(true);
        if (publish.current && !(await publish.current())) return false;
        close();
      } finally {
        setBusy(false);
      }
    }
    if (explicit && !creating) anchor.focus({ preventScroll: true });
    return true;
  };
  function submit(explicit: boolean, remove = false) {
    // Outside pointerdown and the header click can belong to the same exit.
    saving.current ??= commit(explicit, remove).finally(() => {
      saving.current = null;
    });
    return saving.current;
  }
  useLayoutEffect(() => {
    if (!commands) return;
    const flush = (write: () => Promise<boolean>) => {
      publish.current = write;
      return submit(false).finally(() => {
        publish.current = undefined;
      });
    };
    taskExits.set(commands, flush);
    return () => {
      if (taskExits.get(commands) === flush) taskExits.delete(commands);
    };
  });
  const label = translate('gallery.videoReview.commentText');
  const at = display;
  return (
    <RailPopover
      anchor={anchor}
      dataUi="gallery.videoReview.taskEditor"
      label={label}
      dismiss={() => void submit(false)}
      cancel={cancel}
    >
      <div className="story-form story-editor">
        <div className="story-line story-meta">
          <CircleCheck size={13} />
          <time>
            {at.kind === 'point'
              ? stamp(at.time)
              : at.kind === 'range'
                ? stamp(at.start) + ' – ' + stamp(at.end)
                : ''}
          </time>
        </div>
        <textarea
          aria-label={label}
          placeholder={label}
          maxLength={100000}
          rows={3}
          value={text}
          readOnly={busy}
          onChange={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') return;
            e.stopPropagation();
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (text.trim()) void submit(true);
            }
          }}
        />
        <div className="story-line story-note-tools">
          {model && (at.kind === 'point' || at.kind === 'range') && (
            <ClipLink
              model={model}
              time={at.kind === 'point' ? at.time : at.start}
              clipId={clipId}
              disabled={busy}
              attach={attach}
            />
          )}
          {!draft && (
            <Tool
              label={translate('gallery.videoReview.deleteComment')}
              disabled={busy}
              onClick={() => void submit(false, true)}
            >
              <Trash2 size={15} />
            </Tool>
          )}
          <span className="story-push" />
          <Tool
            label={story('cancel')}
            disabled={busy}
            onClick={() => {
              cancel();
              if (!creating) anchor.focus({ preventScroll: true });
            }}
          >
            <X size={15} />
          </Tool>
          <Tool
            label={translate('gallery.videoReview.save')}
            disabled={busy || !text.trim()}
            onClick={() => void submit(true)}
          >
            <Check size={15} />
          </Tool>
        </div>
      </div>
    </RailPopover>
  );
}
