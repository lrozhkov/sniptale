import { DEFAULT_COLOR_CANVAS_MAGNET } from '@sniptale/ui/default-colors/constants';
import { useReviewToast } from './feedback';
import { prepareGraphicCopies } from '../../features/video/review/annotation-effects/shape';
import { graphicOverlay } from './graphic-gesture';
import { ReviewTimelineMultiSelectionContext } from './selection-actions';
import { useContext, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { translate } from '../../platform/i18n';
import {
  removeReviewGraphics,
  type ReviewAnnotationEffects,
} from '../../features/video/review/annotation-effects/types';
import {
  expandGraphicGroups,
  graphicGroupFor,
  ungroupGraphics,
} from '../../features/video/review/annotation-effects/graphic-groups';
import {
  graphicSelection,
  pickGraphic,
  graphicOrientationKey,
  graphicGroupingCommand,
} from './graphic-selection';
import { graphicCommand, graphicPeers, createGraphicGroup } from './graphic-commands';
import { GraphicHandles, graphicGrip } from './graphic-handles';
import { sampleGraphicDrag, type Drag, type Feedback } from './graphic-drag';
import { editGraphicFrame, type GraphicFrame, type GraphicOrientation } from './graphic-frame';
import { ReviewSequenceOverlay } from './sequence-overlay';
import { runReviewBeforeAction } from './note-transitions';
import {
  graphicId,
  graphicTargets,
  graphicTargetIds,
  transformGraphics,
  graphicSelector,
  graphicStack,
  measureBodies,
  orderGraphics,
  translateGraphics,
  type Body,
} from './graphic-transform';
import { unionBox, layoutOffsets, type Box, type Delta } from './graphic-layout';
import { selectionColor } from './preview-selection';

type Props = ComponentProps<typeof ReviewSequenceOverlay> & { activeHand: boolean };
type Selection = NonNullable<ReturnType<Props['binding']['editor']['layout']['read']>>;
const empty: Feedback = { boxes: [] };
function bounds(box: Box) {
  return {
    left: box.x,
    top: box.y,
    width: Math.max(1, box.width),
    height: Math.max(1, box.height),
  };
}
function copyIds(ids: readonly string[]) {
  return new Map(ids.map((id) => [id, crypto.randomUUID()]));
}
function stop(event: Event) {
  event.preventDefault();
  event.stopPropagation();
}
function point(event: MouseEvent) {
  return { x: event.clientX, y: event.clientY };
}
function selectionFeedback(members: Body[], frame: GraphicFrame | null): Feedback {
  if (!frame && members.length <= 1) return empty;
  return { boxes: members.flatMap((body) => (body.members ? [] : [body.box])), frame };
}
function sameIds(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((id, i) => b[i] === id);
}
function outline(box: Box, thin = false) {
  return (
    <div
      className="absolute"
      style={{ ...bounds(box), outline: '1px solid ' + selectionColor, opacity: thin ? 0.65 : 1 }}
    />
  );
}

export function PreviewGraphics({ activeHand, ...props }: Props) {
  const { binding, geometry, size } = props;
  const { editor, selectedId } = binding;
  const { lane, layout } = editor;
  const timeline = useContext(ReviewTimelineMultiSelectionContext);
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const handlers = useRef<{
    down(event: PointerEvent): void;
    move(event: PointerEvent): void;
    up(event: PointerEvent): void;
    cancel(): void;
    context(event: MouseEvent): void;
    double(event: MouseEvent): void;
    key(event: KeyboardEvent): void;
  } | null>(null);
  const repeat = useRef<{ ids: string[]; offset: Delta } | null>(null);
  const [selection, setSelection] = useState<string[]>([]);
  const [entered, enter] = useState<string | null>(null);
  const [orientations, orient] = useState(() => new Map<string, GraphicOrientation>());
  const { ids, inside, group } = useMemo(
    () => graphicSelection(lane, selectedId, selection, entered),
    [selectedId, selection, lane, entered]
  );
  const orientation = useMemo(
    () => orientations.get(graphicOrientationKey(lane, ids)),
    [lane, ids, orientations]
  );
  const field = useRef<ReturnType<typeof graphicCommand> | null>(null);
  const toast = useReviewToast();
  const limited = useRef(false);
  const limit = () => toast('warning', translate('gallery.videoReview.graphicTransformLimit'));
  const [feedback, setFeedback] = useState<Feedback>(empty);
  const [hover, setHover] = useState<Box | null>(null);
  const [editing, setEditing] = useState<{
    id: string;
    box: Box;
    text: string;
    before: ReviewAnnotationEffects;
  } | null>(null);
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    items: { id: string; name: string }[];
  } | null>(null);
  const blocked = binding.busy || editor.pending || !!binding.liveView?.source;
  const viewport = geometry.viewport;
  const projection = useMemo(
    () =>
      JSON.stringify([
        geometry.content,
        geometry.viewport,
        geometry.contentToViewport,
        geometry.layer?.matrix,
        geometry.clip,
        props.splitScreen,
      ]),
    [geometry, props.splitScreen]
  );
  const pixels = { x: viewport.width / size.width, y: viewport.height / size.height };
  const frame = { x: 0, y: 0, width: size.width, height: size.height };
  const select = (next: string[]) => {
    if (timeline?.keys.length) timeline.clear();
    limited.current = false;
    if (!sameIds(next, ids)) orient(new Map());
    setSelection(next);
    if (next[0] !== selectedId) editor.selectGraphic(next[0]);
  };
  const focus = () => root.current?.focus({ preventScroll: true });
  const [reset, refresh] = useState(0);
  const commit = (
    before: ReviewAnnotationEffects,
    next: ReviewAnnotationEffects,
    done: () => void
  ) => {
    editor.applyBatch(before, next, done, undefined, () => {
      if (!drag.current && !field.current) {
        setFeedback(empty);
        refresh((count) => count + 1);
      }
    });
  };
  const applyCopy = (
    before: ReviewAnnotationEffects,
    next: ReviewAnnotationEffects,
    copies: Map<string, string>,
    delta: Delta
  ) => {
    const nextIds = [...copies.values()];
    commit(before, next, () => {
      if (!root.current) return;
      select(nextIds);
      repeat.current = { ids: nextIds, offset: { x: delta.x * pixels.x, y: delta.y * pixels.y } };
    });
  };
  const enterMember = (id: string) => {
    const owner = graphicGroupFor(lane, id);
    enter(owner?.id ?? null);
    select([id]);
    focus();
  };
  const publishPose = (
    before: ReviewAnnotationEffects,
    next: ReviewAnnotationEffects,
    transformed: GraphicFrame
  ) => {
    commit(before, next, () => {
      if (!group)
        orient((previous) => {
          const updated = new Map(previous);
          updated.set(graphicOrientationKey(next, ids), {
            rotation: transformed.pose.rotation,
            scale: transformed.pose.scale,
          });
          if (updated.size > 128) updated.delete(updated.keys().next().value!);
          return updated;
        });
    });
  };
  const change: Selection['change'] = (value, phase) => {
    const stage = root.current?.closest<HTMLElement>('[data-ui="gallery.videoReview.stage"]');
    if (!stage || !lane || blocked || drag.current || editing) return;
    const command =
      field.current ?? graphicCommand(lane, measureBodies(stage, lane), ids, orientation);
    const { frame, members } = command;
    if (!frame) return;
    field.current = phase === 'preview' ? command : null;
    limited.current = false;
    const transformed = phase !== 'cancel' && editGraphicFrame(frame, value);
    const next = transformed && transformGraphics(lane, members, frame, transformed, binding);
    if (!next || !transformed) {
      editor.previewBatch();
      setFeedback(selectionFeedback(members, frame));
      if (phase !== 'cancel') limit();
      return;
    }
    if (
      phase === 'commit' &&
      transformed.pose.scale === frame.pose.scale &&
      transformed.pose.rotation === frame.pose.rotation
    ) {
      editor.previewBatch();
      setFeedback(selectionFeedback(members, frame));
      return;
    }
    editor.previewBatch(lane, next);
    setFeedback({ boxes: [], frame: transformed, draft: next });
    if (phase === 'commit') publishPose(lane, next, transformed);
  };
  const run: Selection['run'] = (action, inFrame = false) => {
    const stage = root.current?.closest<HTMLElement>('[data-ui="gallery.videoReview.stage"]');
    if (!stage || !lane || blocked || !ids.length || drag.current || editing) return;
    const all = measureBodies(stage, lane);
    const command = graphicCommand(lane, all, ids, orientation);
    const { members, complete } = command;
    limited.current = false;
    if (action === 'exit' && inside) {
      enter(null);
      select(expandGraphicGroups(lane, [ids[0]!]));
      focus();
      return;
    }
    if (!complete && !(group && ['ungroup', 'delete', 'front', 'back'].includes(action))) return;
    if (action === 'enter' || action === 'exit') {
      const first = ids.find((id) => all.has(id));
      if (group && first) enterMember(first);
    } else if (action === 'group') {
      const next = createGraphicGroup(lane, command);
      if (next) editor.applyBatch(lane, next, () => select(command.family));
      else if (!group)
        toast(
          'warning',
          translate(
            command.frame
              ? 'gallery.videoReview.graphicGroupDependency'
              : 'gallery.videoReview.graphicSeparatePlanes'
          )
        );
    } else if (action === 'ungroup') {
      const next = group && ungroupGraphics(lane, group.id);
      if (next)
        editor.applyBatch(lane, next, () => {
          orient(new Map());
          const visible = ids.filter((id) => all.has(id));
          select(visible.length ? visible : ids.slice(0, 1));
        });
    } else if (action === 'delete') {
      editor.applyBatch(
        lane,
        removeReviewGraphics(lane, new Set(ids), {
          time: binding.time,
          segments: binding.segments,
          viewport,
        }),
        () => select([]),
        ids
      );
    } else if (action === 'front' || action === 'back') {
      editor.applyBatch(lane, orderGraphics(lane, ids, action === 'front'), () => {});
    } else if (action === 'duplicate') {
      const copies = copyIds(ids);
      const last = repeat.current;
      const offset = last && sameIds(last.ids, ids) ? last.offset : { x: 16, y: 16 };
      const delta = { x: offset.x / pixels.x, y: offset.y / pixels.y };
      const next = translateGraphics(
        lane,
        members,
        members.map(() => delta),
        binding,
        copies,
        undefined,
        command.frame ?? undefined
      );
      if (next) applyCopy(lane, next, copies, delta);
      else limit();
    } else {
      const offsets = layoutOffsets(
        members.map((body) => body.box),
        action,
        inFrame || members.length === 1 ? frame : undefined
      );
      const next = translateGraphics(lane, members, offsets, binding);
      if (next) editor.applyBatch(lane, next, () => {});
      else limit();
    }
  };
  const latest = useRef({ run, change, editor, select });
  latest.current = { run, change, editor, select };
  useLayoutEffect(() => {
    const stage = root.current?.closest<HTMLElement>('[data-ui="gallery.videoReview.stage"]');
    if (field.current) {
      field.current = null;
      latest.current.editor.previewBatch();
      // Measure the accepted contours only after React removes the interrupted draft.
      setFeedback(empty);
      refresh((count) => count + 1);
      return;
    }
    if (!stage || !lane || !layout || blocked || !ids.length || editing) {
      if (!drag.current) setFeedback(empty);
      return;
    }
    const all = measureBodies(stage, lane);
    const { members, frame, complete, selected, canGroup } = graphicCommand(
      lane,
      all,
      ids,
      orientation
    );
    if (!drag.current) {
      setFeedback(selectionFeedback(members, frame));
      if (!complete && !group && ids.length > 1) latest.current.select(selected);
    }
    if (!complete && !group) return;
    return layout.show({
      ids,
      units: group ? 1 : members.length,
      visible: ids.filter((id) => all.has(id)).length,
      group,
      inside,
      canGroup,
      pose: frame?.pose,
      canOrder: graphicStack(lane, ids).length > ids.length,
      run: (...args) => latest.current.run(...args),
      change: (...args) => latest.current.change(...args),
    });
  }, [
    layout,
    lane,
    ids,
    group,
    inside,
    orientation,
    blocked,
    binding.time,
    projection,
    size.width,
    size.height,
    editing,
    reset,
  ]);
  useLayoutEffect(() => {
    if (!inside) enter(null);
    if (!selectedId)
      orient((current) => (current.size ? new Map<string, GraphicOrientation>() : current));
    setSelection((previous) => (previous[0] && previous[0] !== selectedId ? [] : previous));
    setEditing((previous) => (previous?.id === selectedId ? previous : null));
  }, [selectedId, inside]);
  useLayoutEffect(
    () => () => {
      if (drag.current || field.current) latest.current.editor.previewBatch();
    },
    []
  );

  useLayoutEffect(() => {
    const node = root.current;
    const stage = node?.closest<HTMLElement>('[data-ui="gallery.videoReview.stage"]');
    if (!node || !stage || !layout) return;
    const restore = (committing = false) => {
      const current = drag.current;
      drag.current = null;
      if (!current) return;
      if (node.hasPointerCapture(current.pointer)) node.releasePointerCapture(current.pointer);
      if (committing) return;
      if (current.next) editor.previewBatch();
      const baseline = graphicCommand(current.before, current.all, current.initial, orientation);
      setFeedback(
        lane === current.before ? selectionFeedback(baseline.members, baseline.frame) : empty
      );
    };
    const cancel = () => {
      restore();
      limited.current = false;
      setHover(null);
      setMenu(null);
    };
    const edit = (id: string) => {
      const clip = lane?.textClips?.find((c) => c.id === id);
      const body = lane && measureBodies(stage, lane).get(id);
      if (!body || !clip || !lane || blocked) return;
      enterMember(id);
      setEditing({ id, text: clip.text, box: body.box, before: lane });
    };
    const down = (event: PointerEvent) => {
      if (
        !(event.target instanceof Element) ||
        (node.contains(event.target) && graphicGrip(event.target) === null) ||
        event.button !== 0 ||
        !lane ||
        blocked ||
        activeHand ||
        drag.current
      )
        return;
      if (editing) {
        node.querySelector('textarea')?.blur();
        stop(event);
        return;
      }
      const grip = graphicGrip(event.target);
      const target = event.target.closest(graphicSelector);
      if (
        grip === null &&
        !target &&
        event.target !== stage &&
        !event.target.matches('canvas,video,img,div')
      )
        return;
      if (
        grip === null &&
        !target &&
        event.target.closest(
          'button,[role="button"],[data-focus-frame],' +
            '[data-ui="gallery.videoReview.focusPick"],[data-ui="gallery.videoReview.zoomTarget"]'
        )
      )
        return;
      const hit = grip !== null ? (ids[0] ?? null) : target && graphicId(target);
      const all = measureBodies(stage, lane);
      if (!all.size || (grip === null && hit && !all.has(hit))) return;
      const moving = hit
        ? ids.includes(hit)
          ? ids
          : pickGraphic(lane, ids, hit, false, inside)
        : [];
      const command = graphicCommand(
        lane,
        all,
        moving,
        sameIds(moving, ids) ? orientation : undefined
      );
      if (!command.complete || (grip !== null && !command.frame)) return;
      stop(event);
      if (timeline?.keys.length) timeline.clear();
      limited.current = false;
      setHover(null);
      setMenu(null);
      focus();
      const { members } = command;
      const { x, y } = stage.getBoundingClientRect();
      const current: Drag = {
        projection,
        origin: { x, y },
        original: command.frame,
        grip,
        peers: hit && grip === null ? graphicPeers(lane, all, moving, !!inside) : [],
        pointer: event.pointerId,
        start: point(event),
        frame,
        before: lane,
        time: binding.time,
        all,
        members,
        hit,
        initial: ids,
        additive: event.shiftKey,
        moved: false,
        locks: {},
      };
      if (grip === null && hit && event.altKey) {
        current.copies = copyIds(moving);
        current.prepared = prepareGraphicCopies(lane, current.copies);
      }
      drag.current = current;
      node.setPointerCapture(event.pointerId);
    };
    const move = (event: PointerEvent, keys: MouseEvent | KeyboardEvent = event) => {
      const current = drag.current;
      if (!current) {
        if (
          !blocked &&
          !activeHand &&
          !editing &&
          !menu &&
          event.target instanceof Element &&
          !event.buttons
        ) {
          const body = event.target.closest(graphicSelector);
          const id = body && graphicId(body);
          if (!id || ids.includes(id) || body?.getAttribute('aria-disabled') === 'true') {
            setHover(null);
            return;
          }
          if (lane && graphicGroupFor(lane, id) && !inside) {
            const all = measureBodies(stage, lane);
            setHover(graphicTargets(lane, all, expandGraphicGroups(lane, [id]))[0]?.box ?? null);
            return;
          }
          const rect = body!.getBoundingClientRect(),
            surface = stage.getBoundingClientRect();
          const x = rect.x - surface.x,
            y = rect.y - surface.y;
          setHover((previous) =>
            previous &&
            previous.x === x &&
            previous.y === y &&
            previous.width === rect.width &&
            previous.height === rect.height
              ? previous
              : { x, y, width: rect.width, height: rect.height }
          );
        }
        return;
      }
      if (event.pointerId !== current.pointer) return;
      const sample = sampleGraphicDrag(current, event, keys, binding);
      if (sample === null) {
        if (!limited.current) limit();
        limited.current = true;
      } else if (sample) {
        limited.current = false;
        if (sample.draft) editor.previewBatch(current.before, sample.draft);
        setFeedback(sample);
      }
    };
    const up = (event: PointerEvent) => {
      const current = drag.current;
      if (!current || event.pointerId !== current.pointer) return;
      stop(event);
      if (
        !current.last ||
        current.last.clientX !== event.clientX ||
        current.last.clientY !== event.clientY
      )
        move(event);
      const { hit, moved, initial, additive, next, copies, delta, before, grip, transformed } =
        current;
      if (hit && moved && !copies && delta?.x === 0 && delta.y === 0) {
        restore();
        return;
      }
      restore(!!(hit && moved && next));
      const result = graphicTargetIds(current.members);
      if (hit && moved) {
        if (!next) return;
        if (transformed) publishPose(before, next, transformed);
        else if (copies && delta) applyCopy(before, next, copies, delta);
        else commit(before, next, () => select(result));
      } else if (grip === null) {
        const chosen = hit
          ? pickGraphic(before, initial, hit, additive, inside)
          : moved
            ? result
            : additive
              ? initial
              : [];
        runReviewBeforeAction(binding.beforeAction, () => {
          if (!node.isConnected) return;
          if (!hit && moved) enter(null);
          select(chosen);
        });
      }
    };
    const key = (event: KeyboardEvent) => {
      if (editing || blocked || !lane || event.defaultPrevented || event.isComposing) return;
      if (drag.current) {
        if (event.key === 'Escape') {
          stop(event);
          cancel();
        } else if (drag.current.last && ['Control', 'Meta', 'Shift'].includes(event.key))
          move(drag.current.last, event);
        return;
      }
      if (event.type === 'keyup') return;
      if (menu) {
        if (event.key === 'Escape') {
          stop(event);
          setMenu(null);
          focus();
        }
        return;
      }
      const grip = event.target instanceof Element ? graphicGrip(event.target) : null;
      if (grip !== null && feedback.frame && event.key.startsWith('Arrow') && !event.altKey) {
        stop(event);
        const step =
          (event.shiftKey ? 10 : 1) * (['ArrowLeft', 'ArrowDown'].includes(event.key) ? -1 : 1);
        const { scale, rotation } = feedback.frame.pose;
        change(
          grip === 'rotate' ? { rotation: rotation + step } : { scale: scale + step / 100 },
          'commit'
        );
        return;
      }
      if (
        grip === null &&
        event.target !== node &&
        !(event.target instanceof Element && event.target.closest(graphicSelector))
      )
        return;
      const id = event.target instanceof Element && graphicId(event.target);
      const active = id && !ids.includes(id) ? pickGraphic(lane, ids, id, false, inside) : ids;
      const primary = event.metaKey || event.ctrlKey;
      const grouping = graphicGroupingCommand(event);
      if (id && !ids.includes(id) && (event.key === ' ' || event.key === 'Enter')) {
        stop(event);
        select([id]);
        focus();
        return;
      }
      if (
        id &&
        !ids.includes(id) &&
        (event.key === 'Delete' || event.key === 'Backspace' || (primary && event.code === 'KeyD'))
      ) {
        stop(event);
        select([id]);
        focus();
        return;
      }
      if (primary && event.code === 'KeyA') {
        stop(event);
        enter(null);
        select(expandGraphicGroups(lane, [...measureBodies(stage, lane).keys()]));
      } else if (event.key === 'Escape') {
        stop(event);
        if (inside) run('exit');
        else select([]);
      } else if (active.length) {
        if (event.key === 'Enter') {
          stop(event);
          if (group) run('enter');
          else if (active.length === 1) edit(active[0]!);
        } else if (grouping && (group || active.length > 1)) {
          stop(event);
          if (!event.repeat) run(grouping);
        } else if (primary && event.code === 'KeyD') {
          stop(event);
          run('duplicate');
        } else if (event.key === 'Delete' || event.key === 'Backspace') {
          stop(event);
          run('delete');
        } else if (
          !primary &&
          !event.altKey &&
          ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(event.key)
        ) {
          stop(event);
          const step =
            (event.shiftKey ? 10 : 1) * (['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1);
          const delta =
            event.key === 'ArrowLeft' || event.key === 'ArrowRight'
              ? { x: step / pixels.x, y: 0 }
              : { x: 0, y: step / pixels.y };
          const command = graphicCommand(lane, measureBodies(stage, lane), active, orientation);
          if (!command.complete) return;
          const next = translateGraphics(
            lane,
            command.members,
            command.members.map(() => delta),
            binding,
            undefined,
            undefined,
            command.frame
          );
          if (next) editor.applyBatch(lane, next, () => select(active));
          else limit();
        }
      }
    };
    const context = (event: MouseEvent) => {
      if (!lane || activeHand || blocked || editing || node.contains(event.target as Node)) return;
      const bodies = measureBodies(stage, lane);
      const seen = new Set<string>();
      const items = document.elementsFromPoint(event.clientX, event.clientY).flatMap((el) => {
        const target = el.closest(graphicSelector);
        const id = target && graphicId(target);
        if (!target || !id || !bodies.has(id) || seen.has(id)) return [];
        seen.add(id);
        const text = lane.textClips?.find((c) => c.id === id)?.text;
        return [{ id, name: text || target.getAttribute('aria-label') || id }];
      });
      if (!items.length) return;
      stop(event);
      if (!ids.includes(items[0]!.id)) select([items[0]!.id]);
      const rect = stage.getBoundingClientRect();
      setMenu({ x: event.clientX - rect.x, y: event.clientY - rect.y, items });
    };
    const double = (event: MouseEvent) => {
      if (!lane || activeHand || blocked || editing) return;
      const hit = document
        .elementsFromPoint(event.clientX, event.clientY)
        .find((el) => el.closest(graphicSelector))
        ?.closest(graphicSelector);
      const id = hit && graphicId(hit);
      if (!hit || !id) return;
      if (hit.hasAttribute('data-graphic-text')) {
        stop(event);
        edit(id);
      } else if (graphicGroupFor(lane, id)) {
        stop(event);
        enterMember(id);
      }
    };
    handlers.current = { down, move, up, cancel, context, double, key };
  });

  useLayoutEffect(() => {
    if (!layout) return;
    if (
      drag.current &&
      (blocked ||
        lane !== drag.current.before ||
        drag.current.time !== binding.time ||
        drag.current.projection !== projection ||
        drag.current.frame.width !== size.width ||
        drag.current.frame.height !== size.height ||
        !sameIds(drag.current.initial, ids))
    ) {
      handlers.current?.cancel();
      refresh((value) => value + 1);
    }
  }, [layout, blocked, lane, binding.time, projection, size.width, size.height, ids]);

  // Keep the stage listeners stable while the preview renders each pointer sample.
  useLayoutEffect(() => {
    const node = root.current;
    const stage = node?.closest<HTMLElement>('[data-ui="gallery.videoReview.stage"]');
    if (!node || !stage || !layout) return;
    const leave = () => setHover(null);
    const down = (event: PointerEvent) => handlers.current?.down(event);
    const handleMove = (event: PointerEvent) => handlers.current?.move(event);
    const up = (event: PointerEvent) => handlers.current?.up(event);
    const cancel = () => handlers.current?.cancel();
    const context = (event: MouseEvent) => handlers.current?.context(event);
    const double = (event: MouseEvent) => handlers.current?.double(event);
    const key = (event: KeyboardEvent) => handlers.current?.key(event);
    stage.addEventListener('pointerdown', down, true);
    stage.addEventListener('pointermove', handleMove, true);
    stage.addEventListener('pointerleave', leave);
    stage.addEventListener('pointerup', up, true);
    node.addEventListener('pointercancel', cancel);
    node.addEventListener('lostpointercapture', cancel);
    stage.addEventListener('contextmenu', context, true);
    stage.addEventListener('dblclick', double, true);
    stage.addEventListener('keydown', key, true);
    stage.addEventListener('keyup', key, true);
    window.addEventListener('blur', cancel);
    return () => {
      stage.removeEventListener('pointerdown', down, true);
      stage.removeEventListener('pointermove', handleMove, true);
      stage.removeEventListener('pointerleave', leave);
      stage.removeEventListener('pointerup', up, true);
      node.removeEventListener('pointercancel', cancel);
      node.removeEventListener('lostpointercapture', cancel);
      stage.removeEventListener('contextmenu', context, true);
      stage.removeEventListener('dblclick', double, true);
      stage.removeEventListener('keydown', key, true);
      stage.removeEventListener('keyup', key, true);
      window.removeEventListener('blur', cancel);
      handlers.current = null;
    };
  }, [layout]);

  const finishText = (value: string) => {
    if (editing && value !== editing.text) {
      const before = editing.before;
      editor.applyBatch(
        before,
        {
          ...before,
          textClips: (before.textClips ?? []).map((c) =>
            c.id === editing.id ? { ...c, text: value } : c
          ),
        },
        () => {}
      );
    }
    setEditing(null);
  };
  const dragging = drag.current;
  const overlay = graphicOverlay(lane, editor.previewLane, feedback.draft);
  const editWidth = editing ? Math.min(size.width, Math.max(200, editing.box.width)) : 0;
  const editHeight = editing ? Math.min(size.height, Math.max(76, editing.box.height)) : 0;
  return (
    <>
      <ReviewSequenceOverlay
        {...props}
        binding={{
          ...binding,
          ...(overlay !== editor.previewLane
            ? { editor: { ...editor, previewLane: overlay } }
            : {}),
          selectedId: ids.length > 1 || editing || dragging?.moved ? null : selectedId,
        }}
      />
      <div
        ref={root}
        role="group"
        tabIndex={0}
        data-ui="gallery.videoReview.graphicSelection"
        aria-label={translate('gallery.videoReview.keyboardPreview')}
        className={
          'pointer-events-none absolute inset-0 z-30 outline-none ' +
          'focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[var(--sniptale-color-media-ink)]'
        }
        style={
          activeHand
            ? { pointerEvents: 'auto', cursor: 'grab' }
            : dragging?.moved
              ? { cursor: dragging.copies ? 'copy' : dragging.hit ? 'grabbing' : 'crosshair' }
              : undefined
        }
      >
        {hover && outline(hover, true)}
        {feedback.boxes.map((box, i) => (
          <div key={i}>{outline(box, true)}</div>
        ))}
        {feedback.frame && !activeHand && !blocked && (
          <GraphicHandles frame={feedback.frame} size={size} active={dragging?.grip ?? null} />
        )}
        {!feedback.frame &&
          feedback.boxes.length > 1 &&
          !feedback.marquee &&
          outline(unionBox(feedback.boxes))}
        {inside && !editing && !activeHand && (
          <button
            type="button"
            className={
              'pointer-events-auto absolute left-2 top-2 max-w-[75%] truncate rounded ' +
              'bg-[var(--sniptale-color-media-button-hover)] px-2 py-1 text-xs ' +
              'text-[var(--sniptale-color-media-ink)] hover:bg-[var(--sniptale-color-media-base)]'
            }
            onClick={() => run('exit')}
          >
            ‹ {inside.name} · {translate('gallery.videoReview.graphicExit')}
          </button>
        )}
        {feedback.marquee && (
          <div
            className="absolute"
            style={{
              ...bounds(feedback.marquee),
              border: '1px solid ' + selectionColor,
              background: 'color-mix(in srgb, ' + selectionColor + ' 12%, transparent)',
            }}
          />
        )}
        {feedback.guides?.map(({ axis, position, from, to, distance }, i) => {
          const vertical = axis === 'x';
          return (
            <div
              key={i}
              className="absolute flex items-center justify-center"
              style={{
                background: `var(--sniptale-color-canvas-magnet, ${DEFAULT_COLOR_CANVAS_MAGNET})`,
                left: vertical ? position : from,
                top: vertical ? from : position,
                width: vertical ? 1 : to - from,
                height: vertical ? to - from : 1,
              }}
            >
              {distance !== undefined && (
                <span
                  className="rounded bg-[var(--sniptale-color-media-menu)] px-1 text-xs
                    text-[var(--sniptale-color-media-ink)]"
                >
                  {Math.round(distance * (vertical ? pixels.y : pixels.x))}
                </span>
              )}
            </div>
          );
        })}
        {menu && (
          <div
            className={
              'pointer-events-auto absolute flex flex-col overflow-auto ' +
              'rounded bg-[var(--sniptale-color-media-menu)] p-1 text-sm text-[var(--sniptale-color-media-ink)] ' +
              'shadow-[var(--sniptale-shadow-sm)]'
            }
            style={{
              left: Math.max(0, Math.min(menu.x, size.width - 200)),
              top: Math.max(0, Math.min(menu.y, size.height - 160)),
              width: 200,
              maxHeight: 160,
            }}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) setMenu(null);
            }}
          >
            {(group || (ids.length > 1 && layout.read()?.canGroup)) && (
              <button
                type="button"
                className="rounded px-2 py-1 text-left hover:bg-[var(--sniptale-color-media-menu-hover)]
                  focus:bg-[var(--sniptale-color-media-menu-hover)]"
                onClick={() => {
                  run(group ? 'ungroup' : 'group');
                  setMenu(null);
                  focus();
                }}
              >
                {translate(
                  group ? 'gallery.videoReview.graphicUngroup' : 'gallery.videoReview.graphicGroup'
                )}
              </button>
            )}
            <div className="px-2 py-1 text-xs">
              {translate('gallery.videoReview.graphicLayersAtPoint')}
            </div>
            {menu.items.map(({ id, name }, i) => (
              <button
                type="button"
                key={id}
                autoFocus={!i}
                className="truncate rounded px-2 py-1 text-left hover:bg-[var(--sniptale-color-media-menu-hover)]
                  focus:bg-[var(--sniptale-color-media-menu-hover)]"
                onClick={() => {
                  select([id]);
                  setMenu(null);
                  focus();
                }}
              >
                {i + 1}. {name}
              </button>
            ))}
          </div>
        )}
        {editing && (
          <textarea
            autoFocus
            aria-label={translate('gallery.videoReview.graphicEditText')}
            defaultValue={editing.text}
            className="pointer-events-auto absolute resize-none rounded bg-[var(--sniptale-color-media-menu)]
              p-1 text-sm text-[var(--sniptale-color-media-ink)]"
            style={{
              left: Math.max(0, Math.min(editing.box.x, size.width - editWidth)),
              top: Math.max(0, Math.min(editing.box.y, size.height - editHeight)),
              width: editWidth,
              height: editHeight,
              outline: '2px solid ' + selectionColor,
            }}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={(e) => finishText(e.currentTarget.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Escape') {
                e.preventDefault();
                setEditing(null);
                requestAnimationFrame(focus);
              }
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                e.currentTarget.blur();
                focus();
              }
            }}
          />
        )}
      </div>
    </>
  );
}
