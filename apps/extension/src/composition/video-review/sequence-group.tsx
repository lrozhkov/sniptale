import { createPortal } from 'react-dom';
import { clipEnd, endsAt } from '../../features/video/review/montage/clock';
import type { ReviewSequence } from '../../features/video/review/montage/model';
import type { Controls } from './use-sequence-controls';

import { materials, type Group } from './use-sequence-selection';
export { resolveGroup, type ClipGroup } from './use-sequence-selection';

export function clipSelection(
  sequence: ReviewSequence,
  ids: readonly string[],
  anchor: string,
  primary: string
) {
  const first = ids.includes(primary) ? primary : ids.at(-1);
  const member = first && materials(sequence).find(({ clip }) => clip.id === first);
  if (!member) return;
  return {
    trackId: member.track.id,
    clipId: member.clip.id,
    ...(ids.length > 1 ? { group: { ids, anchor } } : {}),
  };
}

export function extendClipSelection(
  controls: Controls,
  clicked: string,
  range: boolean,
  add: boolean
) {
  const { sequence, focus, clip } = controls;
  const order = materials(sequence).map((item) => item.clip.id);
  const current = !focus.leftId && clip && !clip.cut ? clip.id : undefined;
  const selected = focus.group?.ids ?? (current ? [current] : []);
  const anchor = range ? (focus.group?.anchor ?? current ?? clicked) : clicked;
  const from = order.indexOf(anchor),
    to = order.indexOf(clicked);
  const interval =
    range && from >= 0 ? order.slice(Math.min(from, to), Math.max(from, to) + 1) : [clicked];
  const next = range
    ? add
      ? [...new Set([...selected, ...interval])]
      : interval
    : selected.includes(clicked)
      ? selected.filter((id) => id !== clicked)
      : [...selected, clicked];
  return clipSelection(sequence, next, anchor, clicked);
}

/** Match copies by new occurrence, not by source. An opened insertion may split a neighbour. */
export function selectCopies(controls: Controls, original: Group) {
  const next = controls.resource.session.getSnapshot().document.sequence;
  if (!next) return;
  const known = new Set(materials(controls.sequence).map((item) => item.clip.occurrenceId));
  const copies = materials(next).filter((item) => !known.has(item.clip.occurrenceId));
  if (copies.length !== original.members.length) return;
  const ids = copies.map(({ clip }) => clip.id);
  const index = original.members.findIndex(({ clip }) => clip.id === controls.clip?.id);
  const primary = copies[index] ?? copies[0]!;
  controls.selectTrack();
  controls.focus.select(primary.track.id, primary.clip.id, undefined, undefined, {
    ids,
    anchor: primary.clip.id,
  });
}

export function groupMoveConflict(group: Group, shift: number) {
  return group.members.some(({ clip, track }) => {
    const moved = { ...clip, start: clip.start + shift };
    return (
      moved.start < 0 ||
      track.clips.some(
        (item) =>
          !group.selected.has(item.id) &&
          item.start < clipEnd(moved) &&
          clipEnd(item) > moved.start &&
          !endsAt(moved, item.start) &&
          !endsAt(item, moved.start)
      )
    );
  });
}

type Point = { clientX: number; clientY: number };

export function clipBox(node: HTMLElement, a: Point, b: Point) {
  const root = node.closest<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]');
  if (!root) return;
  const host = root.getBoundingClientRect();
  const x = Math.min(a.clientX, b.clientX),
    y = Math.min(a.clientY, b.clientY);
  const width = Math.abs(a.clientX - b.clientX),
    height = Math.abs(a.clientY - b.clientY);
  const ids = [...root.querySelectorAll<HTMLElement>('[data-review-video-clip]')].flatMap(
    (element) => {
      const rect = element.getBoundingClientRect();
      const id = element.dataset['reviewVideoClip'];
      return id &&
        rect.width > 0 &&
        rect.left < x + width &&
        rect.right > x &&
        rect.top < y + height &&
        rect.bottom > y
        ? [id]
        : [];
    }
  );
  return { root, ids, left: x - host.left, top: y - host.top, width, height };
}

export function GroupBox({ frame }: { frame: NonNullable<ReturnType<typeof clipBox>> }) {
  const { root, top, left, width, height } = frame;
  return createPortal(
    <div
      aria-hidden
      data-review-video-selection
      className="pointer-events-none absolute z-50 border border-[var(--sniptale-color-accent)]"
      style={{
        left,
        top,
        width,
        height,
        background: 'color-mix(in srgb,var(--sniptale-color-accent) 15%,transparent)',
      }}
    />,
    root
  );
}
