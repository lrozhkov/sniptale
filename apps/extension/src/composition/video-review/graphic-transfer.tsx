import { useContext, useState, useSyncExternalStore } from 'react';
import {
  multiplyQuickEditProjections as multiply,
  projectQuickEditPoint,
  type QuickEditHomography,
} from '../../features/video/composition/motion/spatial-geometry';
import { sampleRectangle } from '../../features/video/project/motion/rectangle';
import { graphicGroupFor } from '../../features/video/review/annotation-effects/graphic-groups';
import { transformReviewAnnotationEffectAttachment } from '../../features/video/review/annotation-effects/layout';
import {
  graphicAttachment,
  type ReviewAnnotationEffects,
  type ReviewShapeClip,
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
import { changeGraphicShape, rotateTextMotion, scaledStyle } from './graphic-pose';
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

/** A single positive similarity can carry every member, key and pivot without flattening. */
function similarity(plane: ReviewAnnotationGeometry) {
  const [a, b, x, d, e, y, g, h, w] = plane.contentToViewport;
  const length = Math.hypot(a, d);
  // Multiplication with a camera inverse leaves small residuals in otherwise affine matrices.
  if (
    !plane.contentToViewport.every(Number.isFinite) ||
    w <= 0 ||
    length === 0 ||
    Math.abs(g) * plane.content.width + Math.abs(h) * plane.content.height > 1e-10 * w ||
    Math.hypot(a - e, b + d) > 1e-10 * length
  )
    return null;
  return {
    x: x / w / plane.viewport.width,
    y: y / w / plane.viewport.height,
    aspect: plane.viewport.width / plane.viewport.height,
    rotation: (Math.atan2(d, a) * 180) / Math.PI,
    scale: length / w,
  };
}

function moveShape(item: ReviewShapeClip, plane: ReviewAnnotationGeometry, time: number) {
  const { start, end } = clock(item);
  const next = structuredClone(item);
  next.start = start;
  next.end = end;
  delete next.visualAnchor;
  const outer = similarity(plane);
  if (outer && !item.fullFrame) {
    // Change units first so an animated clip keeps independent clock and easing per channel.
    const sx = plane.content.width / plane.viewport.width;
    const sy = plane.content.height / plane.viewport.height;
    for (const axis of ['x', 'y', 'width', 'height'] as const) {
      const factor = axis === 'x' || axis === 'width' ? sx : sy;
      next[axis] *= factor;
      for (const key of next.keys?.[axis] ?? []) key.value *= factor;
    }
    if (next.outer) {
      next.outer.x *= sx;
      next.outer.y *= sy;
      next.outer.aspect = (next.outer.aspect * sy) / sx;
    }
    return changeGraphicShape(
      next,
      { outer, persistent: true, plane: plane.viewport },
      { time, segments: [] }
    );
  }
  if (item.outer) return;
  const frame = sampleRectangle(item, item, Math.max(0, time - start));
  const mapped = transformReviewAnnotationEffectAttachment(
    { ...frame, rotation: (frame.rotation * Math.PI) / 180 },
    plane.content,
    plane.viewport,
    plane.contentToViewport
  );
  if (!mapped) return;
  const pose = { ...mapped, rotation: (mapped.rotation * 180) / Math.PI };
  const sx = pose.width / frame.width;
  const sy = pose.height / frame.height;
  for (const field of ['x', 'y', 'width', 'height', 'rotation'] as const) {
    const scale = field === 'rotation' ? 1 : field === 'x' || field === 'width' ? sx : sy;
    const map = (value: number) => pose[field] + (value - frame[field]) * scale;
    next[field] = item.fullFrame ? pose[field] : map(item[field]);
    for (const key of next.keys?.[field] ?? []) key.value = map(key.value);
  }
  next.fullFrame = false;
  return next;
}

function exactInterval(item: Pick<ReviewShapeClip, 'start' | 'end' | 'visualAnchor'>) {
  const spans = item.visualAnchor;
  if (!spans) return true;
  const span = spans[0];
  return (
    spans.length === 1 &&
    !!span &&
    !span.freezeId &&
    span.offset === 0 &&
    span.rate === 1 &&
    Math.abs(span.end - span.start - (item.end - item.start)) <= 1e-7
  );
}

export function transferGraphic(
  lane: ReviewAnnotationEffects,
  id: string,
  track: string | null,
  from: ReviewAnnotationGeometry,
  to: ReviewAnnotationGeometry,
  time: number
): ReviewAnnotationEffects | undefined {
  const result = { ...lane };
  const root = lane.textClips?.find((item) => item.id === id)?.parent?.id ?? id;
  const group = graphicGroupFor(lane, root);
  const selected = new Set(group?.members ?? [root]);
  for (const title of lane.textClips ?? [])
    if (title.parent && selected.has(title.parent.id)) selected.add(title.id);
  const privacy = lane.shapeClips?.some((shape) => selected.has(shape.id) && shape.privacy);
  if (privacy && track === null) return;
  const graphics = [...lane.instances, ...(lane.textClips ?? []), ...(lane.shapeClips ?? [])];
  const primary = graphics.find((item) => item.id === root);
  if (
    !primary ||
    ((track === null || primary.graphicTrack === null) && lane.canvasGraphics?.locked)
  )
    return;
  // A group containing a region must remain attached to the destination video in its entirety.
  const attachment = privacy ? 'content' : 'viewport';
  const destination = to[attachment];
  const layers = multiply(to.layer?.inverse ?? identity, from.layer?.matrix ?? identity);
  const matrix = privacy ? multiply(to.viewportToContent, layers) : layers;
  const plane = (content: boolean): ReviewAnnotationGeometry => ({
    ...to,
    viewport: destination,
    content: content ? from.content : from.viewport,
    contentToViewport: content ? multiply(matrix, from.contentToViewport) : matrix,
  });
  // An approximation could uncover the edge of a field or change its protected interval.
  if (privacy && (!exactInterval(primary) || !similarity(plane(true)))) return;
  if (track === null) result.canvasGraphics = { enabled: true, visible: true, locked: false };
  const binding = track === null ? 'timeline' : 'recording';
  if (group) {
    for (const item of graphics) {
      if (selected.has(item.id) && (!exactInterval(item) || ('kind' in item && item.fullFrame)))
        return;
      const link = item.layerStyle?.combine ?? item.layerStyle?.mask;
      if (link && selected.has(item.id) !== selected.has(link.sourceId)) return;
    }
    const mapping = plane(graphicAttachment(primary) === 'content');
    const outer = similarity(mapping);
    if (!outer) return;
    const source = mapping.content;
    const center = projectQuickEditPoint(mapping.contentToViewport, {
      x: group.x * source.width,
      y: group.y * source.height,
    });
    if (!center) return;
    const moved = {
      ...group,
      x: center.x / destination.width,
      y: center.y / destination.height,
      width: (group.width * source.width * outer.scale) / destination.width,
      height: (group.height * source.height * outer.scale) / destination.height,
      rotation: (group.rotation + outer.rotation) % 360,
    };
    result.graphicGroups = lane.graphicGroups!.map((entry) => (entry === group ? moved : entry));
  }
  const shapes = lane.shapeClips?.slice();
  for (const [index, shape] of shapes?.entries() ?? []) {
    if (!selected.has(shape.id)) continue;
    const moved = moveShape(shape, plane(graphicAttachment(shape) === 'content'), time);
    if (!moved) return;
    shapes![index] = { ...moved, graphicTrack: track, binding };
  }
  if (shapes) result.shapeClips = shapes;
  const titles = lane.textClips?.slice();
  for (const [index, title] of titles?.entries() ?? []) {
    if (!selected.has(title.id)) continue;
    const mapping = plane(title.attachment === 'content');
    const outer = similarity(mapping);
    const mapped = convertReviewAnnotationTextAttachment(
      { ...title, attachment: 'content' },
      'viewport',
      mapping
    );
    if (!mapped) return;
    const moved = scaledStyle(rotateTextMotion(mapped, outer?.rotation ?? 0), outer?.scale ?? 1);
    if (!moved) return;
    if (title.parent) {
      const source = title.parent.pose;
      const pose = transformReviewAnnotationEffectAttachment(
        { ...source, rotation: (source.rotation * Math.PI) / 180 },
        from.viewport,
        to.viewport,
        matrix
      );
      if (!pose) return;
      moved.parent = {
        ...title.parent,
        pose: { ...pose, rotation: (pose.rotation * 180) / Math.PI },
      };
    }
    delete moved.visualAnchor;
    titles![index] = { ...moved, ...clock(title), attachment, binding, graphicTrack: track };
  }
  if (titles) result.textClips = titles;
  const instances = lane.instances.slice();
  for (const [index, effect] of instances.entries()) {
    if (!selected.has(effect.id)) continue;
    const mapping = plane(effect.attachment === 'content');
    const mapped = convertReviewAnnotationAttachment(
      { ...effect, attachment: 'content' },
      'viewport',
      mapping
    );
    if (!mapped) return;
    const moved = scaledStyle(mapped, similarity(mapping)?.scale ?? 1);
    if (!moved) return;
    delete moved.visualAnchor;
    instances[index] = {
      ...moved,
      ...clock(effect),
      attachment,
      timeDomain: 'result',
      binding,
      graphicTrack: track,
    };
  }
  result.instances = instances;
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
  const group = graphicGroupFor(lane, id);
  const privacy = lane.shapeClips?.some(
    (clip) => clip.privacy && (clip.id === id || group?.members.includes(clip.id))
  );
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
  ].filter((target) => !privacy || target.id !== null);
  const current = targets.findIndex((entry) => entry.id === owner);
  const visible = (
    group
      ? [...lane.instances, ...(lane.shapeClips ?? []), ...(lane.textClips ?? [])].filter((clip) =>
          group.members.includes(clip.id)
        )
      : [item]
  ).some((clip) => {
    const interval = clock(clip);
    return clip.enabled && time >= interval.start && time < interval.end;
  });
  const disabled =
    busy ||
    editor.pending ||
    !!editor.gestureId ||
    !!targets[current]?.locked ||
    !!targets[current]?.hidden ||
    monitor?.view?.trackId != null ||
    !output ||
    !visible;
  const source =
    !disabled && output && owner !== undefined
      ? graphicPlane(execution, time, output, owner)
      : undefined;
  const lockedReason = translate('gallery.videoReview.trackEditBlocked');
  const hiddenReason = translate('gallery.videoReview.graphicWithoutVideo');
  const blockedReason =
    busy || editor.pending || !!editor.gestureId
      ? undefined
      : targets[current]?.locked
        ? lockedReason
        : targets[current]?.hidden || (!disabled && output && owner !== undefined && !source)
          ? hiddenReason
          : undefined;
  const options = targets.map((target, index) => {
    const destination =
      source && output && !target.locked && !target.hidden && index !== current
        ? graphicPlane(execution, time, output, target.id)
        : undefined;
    const blocked = index !== current && !destination;
    return {
      value: String(index),
      label: target.name,
      disabled: blocked,
      ...(source && blocked && { description: target.locked ? lockedReason : hiddenReason }),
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
