import type { FontEntry } from './types';
import type { LibraryFont } from '@sniptale/runtime-contracts/validation/text';

type Bundled = Extract<FontEntry, { source: 'bundled' }> & { asset: string };

function bundled(
  id: LibraryFont,
  family: string,
  asset: string,
  minWeight: number,
  maxWeight: number
): Bundled {
  return {
    id,
    family,
    source: 'bundled',
    fullName: family,
    style: '',
    minWeight,
    maxWeight,
    italic: false,
    asset,
  };
}

export const bundledFonts = [
  bundled('face-golos', 'Golos Text', '', 400, 900),
  bundled('face-literata', 'Literata', 'literata', 200, 900),
  bundled('face-jetbrains', 'JetBrains Mono', 'jetbrains-mono', 100, 800),
  bundled('face-marck', 'Marck Script', 'marck-script', 400, 400),
  bundled('face-oswald', 'Oswald', 'oswald', 200, 700),
];

const ranges = {
  cyrillic: 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116',
  latin:
    'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,' +
    'U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
};

export async function bundledSources(id: LibraryFont) {
  const entry = bundledFonts.find((item) => item.id === id);
  if (!entry) throw new Error('Unknown bundled font.');
  if (entry.id === 'face-golos') {
    const { default: url } = await import('@sniptale/ui/styles/document-font?inline');
    const bytes = Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (ch) =>
      ch.charCodeAt(0)
    ).buffer;
    return { metadata: entry, sources: [{ bytes, unicodeRange: 'U+0-10FFFF' }] };
  }
  const sources = await Promise.all(
    Object.entries(ranges).map(async ([script, unicodeRange]) => {
      const path =
        entry.id === 'face-marck'
          ? `/fonts/marck-script-${script}-400-normal.woff2`
          : `/gallery-fonts/${entry.asset}-${script}-wght-normal.woff2`;
      const response = await fetch(path);
      if (!response.ok) throw new Error('Bundled font unavailable.');
      return { bytes: await response.arrayBuffer(), unicodeRange };
    })
  );
  return { metadata: entry, sources };
}
