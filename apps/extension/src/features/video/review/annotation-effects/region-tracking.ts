import type { MediaSourceCrop } from '../../project/media-crop';

type Plane = { width: number; height: number; data: Uint8Array };
type Offset = { x: number; y: number };
type Point = Offset & { at: number };

// Keep a sparse template of edges. Sample throughout the box so changing digits
// cannot move a whole row. Never replace the reference with a possibly drifting match.
export function regionMatcher(first: Plane, area: MediaSourceCrop) {
  const { width: w, height: h, data } = first;
  const left = Math.ceil(area.x * w),
    top = Math.ceil(area.y * h);
  const right = Math.floor((area.x + area.width) * w),
    bottom = Math.floor((area.y + area.height) * h);
  const edges: number[] = [];
  const stride = Math.max(1, Math.floor(Math.sqrt(((right - left) * (bottom - top)) / 3000)));
  for (let y = top + 1; y < bottom - 1; y += stride) {
    for (let x = left + 1; x < right - 1; x += stride) {
      const i = y * w + x;
      if (Math.abs(data[i + 1]! - data[i - 1]!) + Math.abs(data[i + w]! - data[i - w]!) >= 40)
        edges.push(i);
    }
  }
  if (edges.length < 16) return null;
  const points = edges.filter((_, i) => i % Math.ceil(edges.length / 192) === 0);
  let last = { x: 0, y: 0 };
  return (pixels: Uint8Array): Offset | null => {
    if (pixels.length !== w * h) return null;
    const candidates = [];
    for (let y = last.y - 12; y <= last.y + 12; y++) {
      if (area.y + y / h < 0 || area.y + y / h + area.height > 1) continue;
      for (let x = last.x - 12; x <= last.x + 12; x++) {
        if (area.x + x / w < 0 || area.x + x / w + area.width > 1) continue;
        const shift = y * w + x;
        let error = 0;
        for (const i of points) error += Math.min(96, Math.abs(data[i]! - pixels[i + shift]!));
        candidates.push({ x, y, error: error / points.length });
      }
    }
    const distance = (p: Offset) => Math.abs(p.x - last.x) + Math.abs(p.y - last.y);
    candidates.sort((a, b) => a.error - b.error || distance(a) - distance(b));
    const best = candidates[0];
    if (!best || best.error > 24) return null;
    // Adjacent subpixel alignments can tie. A distinct second match must be worse.
    const other = candidates.find(
      (p) => Math.max(Math.abs(p.x - best.x), Math.abs(p.y - best.y)) > 2
    );
    if (other && other.error - best.error < 7) return null;
    last = best;
    return { x: best.x, y: best.y };
  };
}

// Bound interpolation error to one analysis pixel without storing one key per sample.
export function sparseRegionPath(points: Point[]): Point[] {
  if (points.length < 3) return points;
  const first = points[0]!,
    last = points.at(-1)!;
  let worst = 1,
    pivot = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i]!,
      t = (p.at - first.at) / (last.at - first.at);
    const error = Math.max(
      Math.abs(p.x - first.x - t * (last.x - first.x)),
      Math.abs(p.y - first.y - t * (last.y - first.y))
    );
    if (error > worst) {
      pivot = i;
      worst = error;
    }
  }
  if (!pivot) return [first, last];
  return [
    ...sparseRegionPath(points.slice(0, pivot + 1)).slice(0, -1),
    ...sparseRegionPath(points.slice(pivot)),
  ];
}
