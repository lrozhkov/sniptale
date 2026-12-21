import { useRef, useSyncExternalStore } from 'react';
import { reviewTimelineHint } from './timeline-hints';
import { MessageSquare } from 'lucide-react';
import { translate } from '../../platform/i18n';
import type { ReviewAnnotation, ReviewEdit } from '../../features/video/review/types';
import { reviewTimeLabel } from './controls';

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
  const previous = useRef<string | null>(null);
  const annotation = props.group[0]!;
  const anchor = annotation.anchor;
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
  return (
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
      onClick={() => {
        const currentId = selected ? props.selectedAnnotationId : previous.current;
        const index = props.group.findIndex((item) => item.id === currentId);
        const item = props.group[(index + 1) % props.group.length]!;
        previous.current = item.id;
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
        <MessageSquare size={range ? 10 : 11} className="shrink-0" />
        {props.group.length > 1 ? (
          <span className="review-task-marker-count">{props.group.length}</span>
        ) : null}
      </span>
    </button>
  );
}
