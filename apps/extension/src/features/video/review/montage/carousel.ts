import type { CameraSpatialFrame } from '../../project/motion/spatial';
import type { Carousel, CompositionPoint, SequenceComposition } from './model';

export function defaultCarousel(ids: readonly string[], centerId: string): Carousel {
  return {
    ids,
    centerId,
    mode: 'fan',
    direction: 'auto',
    vertical: false,
    loop: true,
    size: 65,
    spacing: 24,
    depth: 50,
    angle: 35,
    scale: 70,
    dim: 25,
    blur: 0,
    tilt: 0,
  };
}

export function carouselSequence(
  value: SequenceComposition,
  index: number,
  duration: number,
  interval: number,
  cycles: number,
  transition: number,
  reverse = false
) {
  const selected = value.points[index];
  const base = selected ?? value.initial;
  const c = base.carousel;
  const start = selected?.time ?? 0;
  const end = Math.min(duration - 0.001, (value.points[index + 1]?.time ?? Infinity) - 0.1);
  const keys: Omit<CompositionPoint, 'id'>[] = [];
  if (!c || c.ids.length < 2 || !Number.isFinite(interval) || interval < 0.1) return keys;
  const { id: _id, ...template } = selected ?? { id: '', items: [] };
  const step = reverse ? -1 : 1;
  const count = c.ids.length;
  const first = c.ids.indexOf(c.centerId);
  for (let i = 1; i <= count * Math.min(20, Math.floor(cycles)); i++) {
    const time = Math.round((start + i * interval) * 1000) / 1000;
    const pos = first + step * i;
    if (time > end + 1e-9 || (!c.loop && (pos < 0 || pos >= count))) break;
    const centerId = c.ids[((pos % count) + count) % count]!;
    keys.push({
      ...template,
      soloId: null,
      time,
      carousel: { ...c, centerId, direction: step === 1 ? 'forward' : 'backward' },
      transition: {
        type: transition === 0 ? 'none' : 'ease-in-out',
        duration: Math.min(interval, transition),
      },
    });
  }
  return keys;
}

// Keep track identities stable across the seam, including a backwards seek during a turn.
export function carouselTravel(from: Carousel, to: Carousel) {
  if (
    from.loop !== to.loop ||
    from.ids.length !== to.ids.length ||
    from.ids.some((id, i) => to.ids[i] !== id)
  )
    return;
  const n = from.ids.length;
  const delta = from.ids.indexOf(to.centerId) - from.ids.indexOf(from.centerId);
  if (!to.loop || !delta) return delta;
  const forward = (delta + n) % n;
  if (to.direction === 'forward') return forward;
  if (to.direction === 'backward') return forward - n;
  return forward <= n / 2 ? forward : forward - n;
}

function ease(value: number) {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
}

/** Rotate the selected card to the front before expanding it. Reverse the path on return. */
export function carouselMotion(
  from: Carousel | undefined,
  to: Carousel | undefined,
  currentSolo: string | null | undefined,
  nextSolo: string | null | undefined,
  progress: number
) {
  const blend = ease(progress);
  // If both centres remain, the authored rotation already provides this movement.
  const forward = from && !to?.ids.includes(from.centerId);
  const reverse = to && !from?.ids.includes(to.centerId);
  const group = forward ? from : reverse ? to : undefined;
  const lead = forward ? (to?.centerId ?? nextSolo) : (from?.centerId ?? currentSolo);
  if (group && lead && lead !== group.centerId && group.ids.includes(lead)) {
    const turn = carouselTravel(group, { ...group, centerId: lead, direction: 'auto' })!;
    const t = forward ? progress : 1 - progress;
    const travel = turn * ease(t / 0.6);
    const phase = Math.max(0, (t - 0.6) / 0.4);
    const expand = ease(phase);
    return {
      start: forward ? travel : 0,
      end: forward ? 0 : travel,
      blend: forward ? expand : 1 - expand,
      phase: forward ? phase : 1 - phase,
    };
  }
  const travel = from && to ? (carouselTravel(from, to) ?? 0) : 0;
  return { start: travel * blend, end: travel * (blend - 1), blend, phase: progress };
}

interface CardEffect {
  x: number;
  y: number;
  dim: number;
  blur: number;
  rank: number;
  opacity: number;
}

const flat: CardEffect = { x: 0, y: 0, dim: 0, blur: 0, rank: 0, opacity: 1 };
export function mixCard(a: CardEffect = flat, b: CardEffect = flat, t: number): CardEffect {
  const mix = (key: keyof CardEffect) => a[key] + (b[key] - a[key]) * t;
  return {
    x: mix('x'),
    y: mix('y'),
    dim: mix('dim'),
    blur: mix('blur'),
    rank: mix('rank'),
    opacity: mix('opacity'),
  };
}

export function cardSpatial(effect?: CardEffect): CameraSpatialFrame | undefined {
  if (!effect || Math.abs(effect.x) + Math.abs(effect.y) < 1e-8) return;
  const x = (effect.x * Math.PI) / 360;
  const y = (effect.y * Math.PI) / 360;
  return {
    rotation: [
      Math.sin(x) * Math.cos(y),
      Math.cos(x) * Math.sin(y),
      -Math.sin(x) * Math.sin(y),
      Math.cos(x) * Math.cos(y),
    ],
    perspective: 0.55,
    windowMotion: 0,
    lockBackground: true,
    fitWindow: true,
    focus: [],
  };
}

// Round the ends of the depth ramp without moving the authored rear slots.
// The last visible slot of a seven-card layout is at 80% of the ramp.
function rearDepth(t: number) {
  const edge = Math.min(t, 1 - t);
  if (edge >= 0.2) return t;
  const u = edge / 0.2;
  const rounded = edge * u * (2 - u);
  return t < 0.5 ? rounded : 1 - rounded;
}

export function carouselCard(
  c: Carousel,
  id: string,
  canvas: { width: number; height: number },
  travel = 0
) {
  const index = c.ids.indexOf(id);
  if (index < 0) return;
  const n = c.ids.length;
  if (n === 1) return { box: { x: 0, y: 0, width: 1, height: 1 }, effect: flat };
  const axis = c.vertical ? canvas.height : canvas.width;
  const gap = c.spacing / axis;
  let offset = index - c.ids.indexOf(c.centerId) - travel;
  if (c.loop) offset -= n * Math.floor(offset / n + 0.5);
  const a = Math.abs(offset);
  const visible = n < 5 ? n : Math.min(n >= 7 ? 7 : 5, c.visible ?? 5);
  const radius = Math.floor(visible / 2);
  const depth = c.depth / 100;
  const strip = c.mode === 'strip';
  const orbit = c.mode === 'orbit';
  const size = c.size / 100;
  const effect = { ...flat, rank: -a };
  let across = 0;
  let along = offset * (size + gap);
  let scale = 1;
  if (strip) {
    // At the seam the card must be transparent before it wraps to the opposite edge.
    if (c.loop) effect.opacity = Math.min(1, Math.max(0, (n / 2 - a) * 3));
    if (visible >= 5) {
      // Fit smaller neighbours into the space left by the two exchanging lead cards.
      const spacing = Math.min(gap, (1 - size) / (4 * radius));
      const small = Math.max(0.001, (1 - size) / (2 * radius) - spacing);
      const lead = Math.min(a, 1);
      scale = 1 - lead * (1 - small / size);
      along = Math.sign(offset) * ((lead * (size - small)) / 2 + a * (small + spacing));
    }
    if (n === 2 && c.loop) {
      along = Math.abs(along);
      effect.opacity = 1;
      const crossing = Math.sin(Math.PI * a);
      across = 0.24 * Math.sin(Math.PI * offset);
      scale = 1 - 0.32 * crossing * crossing;
    }
  } else {
    const pair = n === 2;
    const u = Math.min(1, a);
    const back = pair ? 0 : Math.min(1, Math.max(0, (a - 1) / (visible / 2 - 1)));
    const fan = !orbit && visible >= 5;
    // carouselMotion eases the clock once. Keep the path tangent through each
    // slot so a longer turn can pass intermediate videos without stopping.
    const direction = Math.sign(offset);
    const angle = Math.PI * u;
    const arc = Math.sin(angle);
    const distance = ease(u);
    const spread = (fan ? 0.23 : 0.3) + gap + 0.06 * depth;
    const rear = Math.cos((back * Math.PI) / 2);
    if (pair) {
      // The two videos exchange places on opposite halves of one ellipse.
      along = (spread * (1 - Math.cos(angle))) / 2;
      across = direction * arc * (orbit ? 0.28 : 0.24);
    } else {
      if (fan) {
        const step = 0.19 / (radius - 1);
        // Match the straight outer fan's slope at the first side slot.
        const front = spread * (1 - (1 - u) ** 3) + step * u ** 4 * (u - 1);
        along = direction * (front + step * Math.max(0, a - 1));
      } else {
        along = direction * spread * Math.sin(angle / 2) * rear;
      }
      if (orbit) {
        const phase = Math.PI * Math.min(1, a / (visible / 2));
        across = (-(0.16 + 0.25 * depth) * (1 - Math.cos(phase))) / 2;
      }
      // Separate the front faces while they exchange paint order.
      across += direction * arc ** 2 * (orbit ? 0.09 : 0.04) * depth;
    }
    const sideScale = Math.max(0.3, Math.min(1, c.scale / 100 + (0.5 - depth) * 0.3));
    const recession = 1 - (1 - u * u) ** 4;
    scale = 1 - (1 - sideScale) * recession - rearDepth(back) * 0.18;
    scale -= arc ** 2 * (pair ? 0.12 : 0.09);
    const turn =
      (pair ? distance : direction * Math.sin(angle / 2) * (fan ? 1 : rear)) *
      Math.min(75, c.angle * (0.5 + depth));
    effect.x = Math.max(-75, Math.min(75, c.tilt + (c.vertical ? turn : 0)));
    effect.y = c.vertical ? 0 : -turn;
    effect.dim = distance * c.dim;
    effect.blur = distance * c.blur;
    effect.opacity = orbit || fan ? 1 : 1 - back * back * (3 - 2 * back);
    if (fan) effect.opacity *= Math.min(1, Math.max(0, (radius + 0.5 - a) * 2));
    if (!c.loop && a > n / 2) effect.opacity *= Math.max(0, 1 - (a - n / 2) * 2);
  }
  if (n > visible) {
    const fade = Math.min(1, Math.max(0, a - radius));
    effect.opacity *= 1 - fade * fade * (3 - 2 * fade);
  }
  const width = size * scale;
  const height = size * scale;
  return {
    box: {
      x: (1 - width) / 2 + (c.vertical ? across : along),
      y: (1 - height) / 2 + (c.vertical ? along : across),
      width,
      height,
    },
    effect,
  };
}
