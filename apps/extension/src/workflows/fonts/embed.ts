import {
  isLibraryFont,
  libraryFontFamily,
  type LibraryFont,
} from '@sniptale/runtime-contracts/validation/text';
import golos from '@sniptale/ui/styles/document-font-license?raw';
import jetbrains from '../../../../../LICENSES/fonts/jetbrains-mono.txt?raw';
import literata from '../../../../../LICENSES/fonts/literata.txt?raw';
import oswald from '../../../../../LICENSES/fonts/oswald.txt?raw';
import marck from '../../../../../LICENSES/dependencies/@fontsource__marck-script-5.3.1.txt?raw';
import { weightRange } from '../../features/fonts/types';
import { firstMissingGlyph, fontCoverage, fontSource, LibraryFontUnavailable } from './prepare';

const notices: Readonly<Partial<Record<LibraryFont, string>>> = Object.freeze({
  'face-golos': golos,
  'face-jetbrains': jetbrains,
  'face-literata': literata,
  'face-oswald': oswald,
  'face-marck': marck,
});

function encode(bytes: ArrayBuffer) {
  const data = new Uint8Array(bytes);
  const chunks: string[] = [];
  for (let offset = 0; offset < data.length; offset += 12288) {
    chunks.push(btoa(String.fromCharCode(...data.subarray(offset, offset + 12288))));
  }
  return chunks.join('');
}

export class LibraryGlyphUnavailable extends LibraryFontUnavailable {
  constructor(readonly character: string) {
    super();
    this.name = 'LibraryGlyphUnavailable';
  }
}

export class FontBudgetExceeded extends Error {}

async function serializeFonts(ids: readonly unknown[], portable: boolean, limit = Infinity) {
  const approvals = new Map<LibraryFont, string>();
  let remaining = limit;
  const licenses = new Set<string>();
  const rules: string[] = [];
  for (const id of new Set(ids.filter(isLibraryFont))) {
    const { metadata, sources, license } = await fontSource(id, portable);
    if (portable) {
      const notice = (Object.hasOwn(notices, id) ? notices[id] : undefined) ?? license;
      if (!notice?.trim()) throw new LibraryFontUnavailable();
      if (id.startsWith('face-file-')) approvals.set(id, notice);
      if (!licenses.has(notice)) {
        remaining -= new TextEncoder().encode(notice).byteLength + (licenses.size ? 2 : 0);
        licenses.add(notice);
      }
    }
    for (const { bytes, unicodeRange } of sources) {
      const prefix =
        `@font-face{font-family:${libraryFontFamily(id)};font-weight:${weightRange(metadata)};` +
        `font-style:${metadata.italic ? 'italic' : 'normal'};unicode-range:${unicodeRange};` +
        'src:url("data:application/octet-stream;base64,';
      const suffix = '")}';
      remaining -= prefix.length + suffix.length + Math.ceil(bytes.byteLength / 3) * 4;
      if (remaining < 0) throw new FontBudgetExceeded();
      rules.push(prefix + encode(bytes) + suffix);
    }
  }
  return { css: rules.join(''), licenses: [...licenses].join('\n\n'), approvals };
}

export function embedLibraryFonts(ids: readonly unknown[], maxBytes?: number) {
  return serializeFonts(ids, true, maxBytes);
}

export async function verifyFontApprovals(approvals: ReadonlyMap<LibraryFont, string>) {
  for (const [id, notice] of approvals) {
    const { license } = await fontSource(id, true);
    if (license !== notice) throw new LibraryFontUnavailable();
  }
}

export async function rasterLibraryFontCss(ids: readonly unknown[]) {
  return (await serializeFonts(ids, false)).css;
}

/** Both standalone formats already include Golos Text as their document fallback. */
export async function assertPortableText(usage: ReadonlyMap<LibraryFont, string>): Promise<void> {
  let fallback: ((code: number) => boolean) | undefined;
  for (const [id, text] of usage) {
    if (!text.trim()) continue;
    const has = await fontCoverage(id, true);
    if (!firstMissingGlyph(text, has)) continue;
    fallback ??= id === 'face-golos' ? has : await fontCoverage('face-golos', true);
    const missing = firstMissingGlyph(text, (code) => has(code) || !!fallback?.(code));
    if (missing) throw new LibraryGlyphUnavailable(missing);
  }
}
