import { checkFont, sliceView } from './formats';

type Supports = (code: number) => boolean;

function groupLookup(
  count: number,
  last: (index: number) => number,
  hit: (index: number, code: number) => boolean
): Supports {
  return (code) => {
    let lo = 0;
    let hi = count;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (last(mid) < code) lo = mid + 1;
      else hi = mid;
    }
    return lo < count && hit(lo, code);
  };
}

function bmpCoverage(view: DataView) {
  const count = view.getUint16(6) / 2;
  checkFont(Number.isInteger(count) && count > 0 && 16 + 8 * count <= view.byteLength);
  return groupLookup(
    count,
    (index) => view.getUint16(14 + index * 2),
    (index, code) => {
      const startOffset = 16 + 2 * (count + index);
      const start = view.getUint16(startOffset);
      if (start > code) return false;
      const delta = view.getInt16(startOffset + 2 * count);
      const offset = startOffset + 4 * count;
      const range = view.getUint16(offset);
      if (!range) return ((code + delta) & 0xffff) !== 0;
      const glyph = view.getUint16(offset + range + (code - start) * 2);
      return glyph !== 0 && ((glyph + delta) & 0xffff) !== 0;
    }
  );
}

function fullCoverage(view: DataView, constant: boolean) {
  const count = view.getUint32(12);
  checkFont(16 + count * 12 <= view.byteLength);
  return groupLookup(
    count,
    (index) => view.getUint32(20 + index * 12),
    (index, code) => {
      const start = view.getUint32(16 + index * 12);
      const glyph = view.getUint32(24 + index * 12);
      return start <= code && (glyph !== 0 || (!constant && code > start));
    }
  );
}

/** Prefer a Unicode repertoire over a legacy BMP map. Glyph zero is .notdef. */
export function characterCoverage(cmap: DataView): Supports {
  const count = cmap.getUint16(2);
  checkFont(count <= 256);
  let fallback: Supports | undefined;
  for (let i = 0; i < count; i++) {
    const offset = 4 + 8 * i;
    const platform = cmap.getUint16(offset);
    const encoding = cmap.getUint16(offset + 2);
    if (platform !== 0 && !(platform === 3 && (encoding === 1 || encoding === 10))) continue;
    const start = cmap.getUint32(offset + 4);
    const format = cmap.getUint16(start);
    if (format === 4) fallback = bmpCoverage(sliceView(cmap, start, cmap.getUint16(start + 2)));
    if (format === 12 || format === 13) {
      return fullCoverage(sliceView(cmap, start, cmap.getUint32(start + 4)), format === 13);
    }
  }
  return fallback ?? (() => false);
}

export function unicodeRangeContains(range: string): Supports {
  const intervals = range.split(',').map((value) =>
    value
      .slice(2)
      .split('-')
      .map((hex) => parseInt(hex, 16))
  );
  return (code) =>
    intervals.some(
      ([first, last]) => first !== undefined && first <= code && code <= (last ?? first)
    );
}
