// Synthetic limited-range I420. Use integer raster operations for reproducible reference pixels.
export const width = 1920,
  height = 1080,
  fps = 30,
  length = 150;
export const yBytes = width * height;
const planes = (yBytes * 3) / 2;
const letters: Readonly<Record<string, readonly number[]>> = {
  A: [14, 17, 17, 31, 17, 17, 17],
  C: [15, 16, 16, 16, 16, 16, 15],
  D: [30, 17, 17, 17, 17, 17, 30],
  E: [31, 16, 16, 30, 16, 16, 31],
  F: [31, 16, 16, 30, 16, 16, 16],
  H: [17, 17, 17, 31, 17, 17, 17],
  I: [14, 4, 4, 4, 4, 4, 14],
  L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17],
  N: [17, 25, 25, 21, 19, 19, 17],
  O: [14, 17, 17, 17, 17, 17, 14],
  P: [30, 17, 17, 30, 16, 16, 16],
  R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30],
  T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14],
  V: [17, 17, 17, 17, 10, 10, 4],
  X: [17, 17, 10, 4, 10, 17, 17],
  0: [14, 17, 19, 21, 25, 17, 14],
  1: [4, 12, 4, 4, 4, 4, 14],
  2: [14, 17, 1, 2, 4, 8, 31],
  3: [30, 1, 1, 14, 1, 1, 30],
  4: [2, 6, 10, 18, 31, 2, 2],
  5: [31, 16, 16, 30, 1, 1, 30],
  6: [14, 16, 16, 30, 17, 17, 14],
  7: [31, 1, 2, 4, 8, 8, 8],
  8: [14, 17, 17, 14, 17, 17, 14],
  9: [14, 17, 17, 15, 1, 1, 14],
  ':': [0, 0, 4, 0, 0, 4, 0],
  '.': [0, 0, 0, 0, 0, 0, 4],
  '/': [1, 1, 2, 4, 8, 16, 16],
};
function paint(
  frame: Uint8Array,
  x: number,
  y: number,
  w: number,
  h: number,
  Y: number,
  U = 128,
  V = 128
) {
  for (let j = y; j < y + h; j++) frame.fill(Y, j * width + x, j * width + x + w);
  for (let j = y >> 1; j < (y + h + 1) >> 1; j++) {
    const start = yBytes + (j * width) / 2 + (x >> 1),
      end = yBytes + (j * width) / 2 + ((x + w + 1) >> 1);
    frame.fill(U, start, end);
    frame.fill(V, start + yBytes / 4, end + yBytes / 4);
  }
}
function label(
  frame: Uint8Array,
  x: number,
  y: number,
  s: number,
  text: string,
  ...color: [number, number?, number?]
) {
  for (const char of text) {
    const bitmap = letters[char];
    if (bitmap)
      for (let j = 0; j < 7; j++)
        for (let i = 0; i < 5; i++) {
          if (bitmap[j]! & (16 >> i)) paint(frame, x + i * s, y + j * s, s, s, ...color);
        }
    x += 7 * s;
  }
}
function base() {
  const frame = new Uint8Array(planes);
  paint(frame, 0, 0, width, height, 225, 129, 126);
  paint(frame, 0, 0, width, 86, 40, 141, 119);
  label(frame, 32, 28, 4, 'EXPORT  /  VIDEO  1920 X 1080', 227);
  label(frame, 1184, 32, 3, 'SAVED  00:00:05   30 FPS', 174, 114, 58);
  paint(frame, 18, 110, 306, 938, 57, 141, 124);
  for (let n = 0; n < 28; n++) {
    if (n === 4) paint(frame, 26, 118 + 32 * n, 286, 30, 85, 186, 138);
    label(
      frame,
      36,
      126 + 32 * n,
      2,
      'CLIP ' + (n + 10) + '  00:' + String(n).padStart(2, '0'),
      219
    );
  }
  paint(frame, 340, 110, 1560, 938, 234);
  label(
    frame,
    356,
    124,
    1,
    'RENDER / SAMPLE  24 30 60   AVC / VP9 / AV1    1920 X 1080  0.125',
    28
  );
  label(frame, 356, 150, 2, 'EDIT  /  SCENE  7    RESOLUTION   SOURCE', 55, 196, 104);
  label(frame, 356, 180, 3, 'STATUS  /  OPEN   00:03.17', 73);
  paint(frame, 360, 219, 1472, 1, 160);
  return frame;
}
function scrollContent() {
  const page = new Uint8Array(planes);
  paint(page, 0, 0, width, height, 234);
  let seed = 127;
  for (let n = 0; n < 29; n++) {
    const y = n * 36;
    if (n % 2) paint(page, 0, y, width, 36, 220, 131, 126);
    label(page, 18, y + 11, 2, String(n + 10) + ' / SCENE ' + (n + 101), 42);
    label(page, 292, y + 14, 1, 'EDIT 10:03.29  VOLUME ' + (100 - n) + '   128000', 51);
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    paint(page, 582, y + 10, 32 + (seed % 348), 14, 95, 177, 106);
    label(
      page,
      976,
      y + 11,
      2,
      n % 4 === 0 ? 'OFF' : 'ON',
      n % 4 === 0 ? 102 : 80,
      96,
      n % 4 === 0 ? 186 : 109
    );
    label(page, 1110, y + 11, 2, '1920 X 1080  30 FPS', 55);
    label(page, 1414, y + 11, 2, 'VP9', 72, 165, 122);
    paint(page, 0, y + 35, width, 1, 196);
  }
  return page;
}
function texture() {
  const frame = new Uint8Array(planes);
  let seed = 491;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const wave = (x * 3 + y * 2) & 511;
      const fine = ((x ^ y) >> 4) & 15;
      frame[y * width + x] = 42 + (Math.abs(255 - wave) >> 1) + fine + (seed >>> 28);
      if (!(x % 2 || y % 2)) {
        const p = yBytes + (y * width) / 4 + x / 2;
        frame[p] = 70 + ((x / 2 + y / 2) % 128);
        frame[p + yBytes / 4] = 184 - ((x / 4 + y / 2) % 110);
      }
    }
  return frame;
}
function overlay(
  out: Uint8Array,
  img: Uint8Array,
  x: number,
  y: number,
  w: number,
  h: number,
  left: number,
  top: number
) {
  for (let c = 0; c < 3; c++) {
    const shift = c ? 1 : 0,
      stride = width >> shift,
      start = c ? yBytes + ((c - 1) * yBytes) / 4 : 0;
    for (let i = 0; i < h >> shift; i++) {
      const row = ((top >> shift) + i) % (height >> shift);
      const offset = start + row * stride + (left >> shift);
      out.set(
        img.subarray(offset, offset + (w >> shift)),
        start + ((y >> shift) + i) * stride + (x >> shift)
      );
    }
  }
}
export const referenceHash = 'b4058b5b520eddd20359769270b89d5d0e92c437c6f50b630c5aeef0aac2d8cc';

/** The first 50 frames show the pointer, then scrolling starts, then a moving inset appears. */
export function createScene() {
  const fixed = base(),
    rows = scrollContent(),
    motion = texture();
  return (i: number) => {
    const frame = fixed.slice();
    const scroll = i < 50 ? 0 : ((i - 50) * 6) % 1044;
    overlay(frame, rows, 358, 236, 1520, 792, 0, scroll);
    if (i >= 100) {
      overlay(frame, motion, 872, 312, 988, 632, (i - 100) * 12, (i - 100) * 8);
      paint(frame, 982 + (i - 100) * 8, 722, 310, 78, 56, 112, 175);
      label(frame, 1004 + (i - 100) * 8, 744, 4, 'VIDEO ' + i, 226);
    }
    const px = 428 + i * 8,
      py = 324 + Math.abs(190 - ((i * 5) % 380));
    for (let k = 0; k < 23; k++) {
      paint(frame, px, py + k, 2 + (k >> 1), 1, 19);
      if (k > 4 && k < 20) paint(frame, px + 1, py + k, k >> 1, 1, 234);
    }
    if (i === 41) paint(frame, 1054, 272, 74, 28, 100, 98, 216);
    return frame;
  };
}
