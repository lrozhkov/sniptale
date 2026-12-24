import { useContext, useState, useSyncExternalStore } from 'react';
import {
  multiplyQuickEditProjections as multiply,
  type QuickEditHomography,
} from '../../features/video/composition/motion/spatial-geometry';
import { sampleRectangle } from '../../features/video/project/motion/rectangle';
import { transformReviewAnnotationEffectAttachment } from '../../features/video/review/annotation-effects/layout';
import type {
  ReviewAnnotationEffects,
  ReviewShapeClip,
} from '../../features/video/review/annotation-effects/types';
import { parseReviewAnnotationEffects } from '../../features/video/review/annotation-effects/validation';
import { videoItemOwner } from '../../features/video/review/montage/links';
import { translate } from '../../platform/i18n';
import { SelectField } from '../../ui/compact-inspector-controls';
import type { useReviewAnnotationEffects } from './annotation-effects-editor';
import {
  convertReviewAnnotationAttachment,
  convertReviewAnnotationTextAttachment,
  type ReviewAnnotationGeometry,
} from './annotation-effects-geometry';
import { reviewSelectFieldClassName } from './controls';
import { PreviewMonitorContext } from './preview-monitor';
import { SequenceControlsContext } from './sequence-controls';
import { graphicPlane } from './sequence-overlay';
import { trackName } from './sequence-position';
import { useSequenceExecution } from './use-sequence';

const identity: QuickEditHomography = [1, 0, 0, 0, 1, 0, 0, 0, 1];

function clock(item: Pick<ReviewShapeClip, 'start' | 'end' | 'visualAnchor'>) {
  return {
    start: item.visualAnchor?.[0]?.start ?? item.start,
    end: item.visualAnchor?.at(-1)?.end ?? item.end,
  };
}

function moveShape(item: ReviewShapeClip, plane: ReviewAnnotationGeometry, time: number) {
  const { start, end } = clock(item);
  const frame = sampleRectangle(item, item, Math.max(0, time - start));
  const pose = transformReviewAnnotationEffectAttachment(
    frame,
    plane.content,
    plane.viewport,
    plane.contentToViewport
  );
  if (!pose) return;
  const next = structuredClone(item);
  const sx = pose.width / frame.width;
  const sy = pose.height / frame.height;
  // Transform the existing curves about the sampled pose without changing their easing.
  for (const field of ['x', 'y', 'width', 'height', 'rotation'] as const) {
    const scale = field === 'rotation' ? 1 : field === 'x' || field === 'width' ? sx : sy;
    const map = (value: number) => pose[field] + (value - frame[field]) * scale;
    next[field] = item.fullFrame ? pose[field] : map(item[field]);
    for (const key of next.keys?.[field] ?? []) key.value = map(key.value);
  }
  next.fullFrame = false;
  next.start = start;
  next.end = end;
  delete next.visualAnchor;
  return next;
}

export function transferGraphic(
  lane: ReviewAnnotationEffects,
  id: string,
  track: string | null,
  from: ReviewAnnotationGeometry,
  to: ReviewAnnotationGeometry,
  time: number
): ReviewAnnotationEffects | undefined {
  const matrix = multiply(to.layer?.inverse ?? identity, from.layer?.matrix ?? identity);
  const plane = (content: boolean): ReviewAnnotationGeometry => ({
    ...to,
    content: content ? from.content : from.viewport,
    contentToViewport: content ? multiply(matrix, from.contentToViewport) : matrix,
  });
  const result = { ...lane };
  if (track === null) result.canvasGraphics = { enabled: true, visible: true, locked: false };
  const binding = track === null ? 'timeline' : 'recording';
  const root = lane.textClips?.find((item) => item.id === id)?.parent?.id ?? id;
  const shape = lane.shapeClips?.find((item) => item.id === root);
  if (shape) {
    const moved = moveShape(shape, plane(false), time);
    if (!moved) return;
    moved.graphicTrack = track;
    moved.binding = binding;
    result.shapeClips = lane.shapeClips!.map((item) => (item === shape ? moved : item));
  }
  for (const title of lane.textClips ?? []) {
    if (title.id !== root && title.parent?.id !== root) continue;
    const mapping = plane(title.attachment === 'content');
    const moved = convertReviewAnnotationTextAttachment(
      { ...title, attachment: 'content' },
      'viewport',
      mapping
    );
    if (!moved) return;
    if (title.parent) {
      const pose = transformReviewAnnotationEffectAttachment(
        title.parent.pose,
        from.viewport,
        to.viewport,
        matrix
      );
      if (!pose) return;
      moved.parent = { ...title.parent, pose };
    }
    delete moved.visualAnchor;
    Object.assign(moved, clock(title), { binding, graphicTrack: track });
    result.textClips = result.textClips!.map((item) => (item === title ? moved : item));
  }
  const effect = lane.instances.find((item) => item.id === id);
  if (effect) {
    const moved = convertReviewAnnotationAttachment(
      { ...effect, attachment: 'content' },
      'viewport',
      plane(effect.attachment === 'content')
    );
    if (!moved) return;
    delete moved.visualAnchor;
    Object.assign(moved, clock(effect), { timeDomain: 'result', binding, graphicTrack: track });
    result.instances = lane.instances.map((item) => (item === effect ? moved : item));
  }
  return parseReviewAnnotationEffects(result) ? result : undefined;
}

export function GraphicTransfer({
  editor,
  id,
  time,
  busy,
}: {
  editor: ReturnType<typeof useReviewAnnotationEffects>;
  id: string;
  time: number;
  busy: boolean;
}) {
  const [failed, setFailed] = useState<string>();
  const controls = useContext(SequenceControlsContext);
  const execution = useSequenceExecution();
  const monitor = useContext(PreviewMonitorContext);
  const geometry = useSyncExternalStore(editor.geometry.subscribe, editor.geometry.read);
  const lane = editor.lane;
  if (!controls || !execution || !lane) return null;
  const shape = lane.shapeClips?.find((item) => item.id === id);
  const title = lane.textClips?.find((item) => item.id === id);
  const item = shape ?? title ?? lane.instances.find((entry) => entry.id === id);
  if (!item) return null;
  const sequence = controls.sequence;
  const owner =
    item.graphicTrack === null
      ? null
      : videoItemOwner(sequence, shape ? 'shape' : title ? 'label' : 'effect', id);
  const output = geometry?.layer?.outer ?? geometry;
  const targets = [
    {
      id: null,
      name: translate('gallery.videoReview.sequenceCanvas'),
      locked: !!lane.canvasGraphics?.locked,
      hidden: false,
    },
    ...sequence.tracks.map((track) => ({
      id: track.id,
      name: trackName(controls, track.id),
      locked: track.locked,
      hidden: !track.visible,
    })),
  ];
  const current = targets.findIndex((entry) => entry.id === owner);
  const interval = clock(item);
  const disabled =
    busy ||
    editor.pending ||
    !!editor.gestureId ||
    !!targets[current]?.locked ||
    !!targets[current]?.hidden ||
    monitor?.view?.trackId != null ||
    !output ||
    !item.enabled ||
    time < interval.start ||
    time >= interval.end;
  const source =
    !disabled && output && owner !== undefined
      ? graphicPlane(execution, time, output, owner)
      : undefined;
  const blockedReason =
    busy || editor.pending || !!editor.gestureId
      ? undefined
      : targets[current]?.locked
        ? translate('gallery.videoReview.trackEditBlocked')
        : targets[current]?.hidden || (!disabled && output && owner !== undefined && !source)
          ? translate('gallery.videoReview.graphicWithoutVideo')
          : undefined;
  const options = targets.map((target, index) => {
    const destination =
      source && output && !target.locked && !target.hidden && index !== current
        ? graphicPlane(execution, time, output, target.id)
        : undefined;
    return {
      value: String(index),
      label: target.name,
      disabled: index !== current && !destination,
      destination,
    };
  });
  return (
    <>
      <SelectField
        className={reviewSelectFieldClassName}
        label={translate('gallery.videoReview.graphicTarget')}
        value={String(current)}
        options={options}
        disabled={!source}
        onChange={(value) => {
          const destination = options[Number(value)]?.destination;
          const target = targets[Number(value)];
          if (!source || !target || !destination) return;
          const next = transferGraphic(lane, id, target.id, source, destination, time);
          if (!next) {
            setFailed(id);
            return;
          }
          setFailed(undefined);
          void editor.transfer(lane, next, target.id === null).then((accepted) => {
            if (accepted && target.id !== null) controls.focus.select(target.id);
          });
        }}
      />
      {(failed === id || blockedReason) && (
        <div className="review-inspector-notice" role="status">
          {failed === id
            ? translate('gallery.videoReview.annotationAttachmentUnavailable')
            : blockedReason}
        </div>
      )}
    </>
  );
}
