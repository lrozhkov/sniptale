import { expandGraphicGroups } from '../../features/video/review/annotation-effects/graphic-groups';
import type { ReviewAnnotationEffects } from '../../features/video/review/annotation-effects/types';
import type { ReviewAnnotationEditing } from './annotation-effects-overlay';
import { handleGraphicFrame, moveGraphicFrame, type GraphicFrame } from './graphic-frame';
import {
  snapLayout,
  unionBox,
  type Box,
  type Guide,
  type Delta,
  type Locks,
} from './graphic-layout';
import {
  graphicTargets,
  transformGraphics,
  translateGraphics,
  type Body,
} from './graphic-transform';

export type GraphicGrip = Parameters<typeof handleGraphicFrame>[1];

export type Drag = {
  pointer: number;
  start: Delta;
  frame: Box;
  origin: Delta;
  projection: string;
  original: GraphicFrame | null;
  grip: GraphicGrip | null;
  transformed?: GraphicFrame | null;
  prepared?: ReviewAnnotationEffects | null;
  before: ReviewAnnotationEffects;
  time: number;
  all: Map<string, Body>;
  members: Body[];
  peers: Box[];
  initial: string[];
  hit: string | null;
  additive: boolean;
  copies?: Map<string, string>;
  moved: boolean;
  locks: Locks;
  next?: ReviewAnnotationEffects | null;
  delta?: Delta;
  last?: PointerEvent;
};
export type Feedback = {
  boxes: Box[];
  marquee?: Box;
  guides?: Guide[];
  frame?: GraphicFrame | null;
  draft?: ReviewAnnotationEffects;
};
function intersect(a: Box, b: Box) {
  return (
    a.x <= b.x + b.width && a.x + a.width >= b.x && a.y <= b.y + b.height && a.y + a.height >= b.y
  );
}

/** Every accepted sample writes the same pose to the overlay and renderer. A limit keeps the last valid pose. */
export function sampleGraphicDrag(
  current: Drag,
  event: PointerEvent,
  keys: MouseEvent | KeyboardEvent,
  binding: Pick<ReviewAnnotationEditing, 'time' | 'segments' | 'magnetEnabled'>
): Feedback | null | undefined {
  current.last = event;
  const dx = event.clientX - current.start.x,
    dy = event.clientY - current.start.y;
  if (!current.moved && Math.hypot(dx, dy) < 3) return;
  current.moved = true;
  if (!current.hit) {
    const rect = current.origin;
    const marquee = {
      x: Math.min(event.clientX, current.start.x) - rect.x,
      y: Math.min(event.clientY, current.start.y) - rect.y,
      width: Math.abs(dx),
      height: Math.abs(dy),
    };
    const hits = [...current.all.values()]
      .filter(
        (body) =>
          intersect(marquee, body.box) || (current.additive && current.initial.includes(body.id))
      )
      .map((body) => body.id);
    current.members = graphicTargets(
      current.before,
      current.all,
      expandGraphicGroups(current.before, hits)
    );
    return { marquee, boxes: current.members.map((body) => body.box) };
  }
  const { original, grip, before, members, origin } = current;
  if (original && grip !== null) {
    const start = { x: current.start.x - origin.x, y: current.start.y - origin.y };
    const proposed = handleGraphicFrame(
      original,
      grip,
      start,
      { x: start.x + dx, y: start.y + dy },
      {
        shiftKey: keys.shiftKey,
        ctrlKey: keys.ctrlKey || keys.metaKey,
      }
    );
    const next = proposed && transformGraphics(before, members, original, proposed, binding);
    if (!proposed || !next) return null;
    current.next = next;
    current.transformed = proposed;
    return { boxes: [], frame: proposed, draft: next };
  }
  const boxes = current.members.map((m) => m.box);
  const axis = keys.shiftKey ? (Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y') : undefined;
  const { delta, locks, guides } = snapLayout(
    unionBox(boxes),
    { x: dx, y: dy },
    current.peers,
    current.frame,
    current.locks,
    !!binding.magnetEnabled && !keys.ctrlKey && !keys.metaKey,
    axis
  );
  current.locks = locks;
  const next = translateGraphics(
    current.before,
    current.members,
    boxes.map(() => delta),
    binding,
    current.copies,
    current.prepared,
    original
  );
  if (!next) return null;
  current.delta = delta;
  current.next = next;
  return {
    draft: next,
    frame: original && moveGraphicFrame(original, delta),
    boxes: boxes.flatMap((box, index) =>
      original && members[index]?.members
        ? []
        : [{ ...box, x: box.x + delta.x, y: box.y + delta.y }]
    ),
    guides,
  };
}
