import { createTourPlayer } from './controller.js';

const data = globalThis.document.getElementById('tour-data');
const root = globalThis.document.getElementById('tour-player');
if (!data || !root) throw new Error('Missing tour player document');
const input = JSON.parse(data.textContent);

/** Pagination and caption positioning read glyph metrics during the first render. */
async function start() {
  try {
    const fonts = root.ownerDocument.fonts;
    if (fonts?.size) await Promise.all(Array.from(fonts, (face) => face.load()));
  } catch {
    root.setAttribute('role', 'alert');
    root.textContent = input.labels.mediaError;
    return;
  }
  createTourPlayer(root, input);
}
void start();
