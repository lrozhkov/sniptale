import {
  isLibraryFont,
  libraryFontFamily,
  type LibraryFont,
} from '@sniptale/runtime-contracts/validation/text';
import type { ReviewTextAppearance } from '../../review/annotation-effects/text-appearance';
import type { ReviewAnnotationTextClip } from '../../review/annotation-effects/types';

const families = {
  legacy: 'Arial, sans-serif',
  golos: '"Sniptale Text", Arial, sans-serif',
  literata: '"Literata Variable", Georgia, serif',
  'jetbrains-mono': '"JetBrains Mono Variable", "Courier New", monospace',
  oswald: '"Oswald Variable", Arial, sans-serif',
} satisfies Record<Exclude<ReviewTextAppearance['family'], LibraryFont>, string>;
type Family = ReviewTextAppearance['family'];
type ResolvedFont = { ready: Promise<void>; available: boolean };
const loaded = new WeakMap<FontFaceSet, Map<string, ResolvedFont>>();

function fontSet() {
  return typeof document === 'undefined' ? undefined : document.fonts;
}

function fontKey(family: Family, weight: number) {
  return `${family}:${weight}`;
}

/** CSS and Canvas use the same locally registered face. */
export function reviewTextPreferredFont(family: Family) {
  return isLibraryFont(family)
    ? `${libraryFontFamily(family)}, ${families.golos}`
    : families[family];
}

/** Starts any missing faces once per document and settles their fallback before painting. */
export async function prepareReviewAnnotationTextFonts(
  clips: readonly Pick<ReviewAnnotationTextClip, 'enabled' | 'text' | 'appearance'>[] | undefined,
  signal: AbortSignal,
  registered?: (font: LibraryFont) => boolean
) {
  signal.throwIfAborted();
  const fonts = fontSet();
  if (!fonts || !clips?.length) return;
  let entries = loaded.get(fonts);
  if (!entries) {
    entries = new Map();
    loaded.set(fonts, entries);
  }
  const pending = new Set<Promise<void>>();
  for (const clip of clips) {
    const appearance = clip.appearance;
    if (!clip.enabled || !clip.text.trim() || !appearance || appearance.family === 'legacy')
      continue;
    const { family, weight } = appearance;
    const key = fontKey(family, weight);
    if (isLibraryFont(family)) {
      // Registration is owned by the document workflow. Keep fallback and loaded layout keys apart.
      if (registered?.(family)) entries.set(key, { ready: Promise.resolve(), available: true });
      continue;
    }
    let entry = entries.get(key);
    if (!entry) {
      entry = { ready: Promise.resolve(), available: false };
      const resolved = entry;
      resolved.ready = Promise.resolve()
        .then(() => fonts.load(`${weight} 32px ${families[family]}`, 'AaЯя'))
        .then(
          (faces) => {
            resolved.available =
              faces.length > 0 && faces.every((face) => face.status === 'loaded');
          },
          () => undefined
        );
      entries.set(key, entry);
    }
    pending.add(entry.ready);
  }
  if (pending.size) await Promise.all(pending);
  signal.throwIfAborted();
}

/** The resolved stack is also part of layout identity, including a failed face's fallback. */
export function reviewAnnotationTextFont(appearance: ReviewTextAppearance, size: number) {
  const { family, weight } = appearance;
  const fonts = fontSet();
  const available = fonts && loaded.get(fonts)?.get(fontKey(family, weight))?.available;
  const fallback = isLibraryFont(family) ? families.golos : families.legacy;
  return `${weight} ${size}px ${available ? reviewTextPreferredFont(family) : fallback}`;
}
