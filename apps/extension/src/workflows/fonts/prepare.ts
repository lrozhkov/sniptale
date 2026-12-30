import {
  isLibraryFont,
  isPortableLibraryFont,
  libraryFontFamily,
  type LibraryFont,
} from '@sniptale/runtime-contracts/validation/text';
import { bundledSources } from '../../features/fonts/bundled';
import { readSystemFont, systemFontName } from '../../features/fonts/system';
import { weightRange, type FontStyle } from '../../features/fonts/types';
import { characterCoverage, unicodeRangeContains } from '../../features/fonts/coverage';
import { readFontTables } from '../../features/fonts/tables';

export class LibraryFontUnavailable extends Error {
  constructor() {
    super('Font unavailable.');
    this.name = 'LibraryFontUnavailable';
  }
}

interface FontSource {
  metadata: FontStyle;
  sources: { bytes: ArrayBuffer; unicodeRange: string }[];
  license?: string;
}

export async function fontSource(id: LibraryFont, portable: boolean): Promise<FontSource> {
  if (!isLibraryFont(id) || (portable && !isPortableLibraryFont(id)))
    throw new LibraryFontUnavailable();
  if (id.startsWith('face-file-')) {
    const { readFontAsset } = await import('../../composition/persistence/font-library/store');
    const { row, bytes } = await readFontAsset(id);
    if (portable && (!row.metadata.embedding || !row.license.trim()))
      throw new LibraryFontUnavailable();
    return {
      metadata: row.metadata,
      license: row.license,
      sources: [{ bytes, unicodeRange: 'U+0-10FFFF' }],
    };
  }
  if (id.startsWith('face-system-')) {
    const face = await readSystemFont(systemFontName(id));
    if (face.id !== id) throw new LibraryFontUnavailable();
    return {
      metadata: face.metadata,
      sources: [{ bytes: face.bytes, unicodeRange: 'U+0-10FFFF' }],
    };
  }
  return bundledSources(id);
}

interface Registry {
  installed: Map<LibraryFont, FontStyle>;
  loading: Map<LibraryFont, Promise<void>>;
}

class FontReadiness {
  readonly #registries = new WeakMap<FontFaceSet, Registry>();
  readonly #listeners = new Set<(id: LibraryFont) => void>();

  registry(set: FontFaceSet): Registry {
    let registry = this.#registries.get(set);
    if (!registry) {
      registry = {
        installed: new Map<LibraryFont, FontStyle>(),
        loading: new Map<LibraryFont, Promise<void>>(),
      };
      this.#registries.set(set, registry);
    }
    return registry;
  }

  prepared(set: FontFaceSet, id: LibraryFont) {
    return this.#registries.get(set)?.installed.get(id);
  }

  publish(state: Registry, id: LibraryFont, metadata: FontStyle) {
    state.installed.set(id, metadata);
    for (const listener of this.#listeners) listener(id);
  }

  subscribe(listener: (id: LibraryFont) => void) {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }
}

const readiness = new FontReadiness();

export function subscribeFontReady(listener: (id: LibraryFont) => void): () => void {
  return readiness.subscribe(listener);
}

export async function fontCoverage(id: LibraryFont, portable: boolean) {
  const { sources } = await fontSource(id, portable);
  const checks = await Promise.all(
    sources.map(async ({ bytes, unicodeRange }) => {
      const table = (await readFontTables(bytes)).tables.get('cmap');
      if (!table) throw new LibraryFontUnavailable();
      const permitted = unicodeRangeContains(unicodeRange);
      // Keep just the character map while editing, even for large compressed files.
      const copy = table.buffer.slice(table.byteOffset, table.byteOffset + table.byteLength);
      const has = characterCoverage(new DataView(copy));
      return (code: number) => permitted(code) && has(code);
    })
  );
  return (code: number) => checks.some((check) => check(code));
}

export function firstMissingGlyph(text: string, supports: (code: number) => boolean) {
  for (const character of text) {
    if (!/[\p{Cc}\p{Cf}]/u.test(character) && !supports(character.codePointAt(0)!))
      return character;
  }
  return '';
}

function fontSet(): FontFaceSet | undefined {
  return typeof document === 'undefined'
    ? (globalThis as { fonts?: FontFaceSet }).fonts
    : document.fonts;
}

export function getPreparedFont(id: LibraryFont): FontStyle | undefined {
  const set = fontSet();
  return set && readiness.prepared(set, id);
}

async function install(set: FontFaceSet, state: Registry, id: LibraryFont, data?: FontSource) {
  const { metadata, sources } = data ?? (await fontSource(id, false));
  const family = libraryFontFamily(id).slice(1, -1);
  const faces = await Promise.all(
    sources.map(({ bytes, unicodeRange }) =>
      new FontFace(family, bytes, {
        weight: weightRange(metadata),
        style: metadata.italic ? 'italic' : 'normal',
        unicodeRange,
      }).load()
    )
  );
  await set.load?.('400 16px "Sniptale Text"', 'AaБб');
  for (const face of faces) set.add(face);
  readiness.publish(state, id, metadata);
}

type PrepareOptions = {
  strict?: boolean | undefined;
  portable?: boolean | undefined;
  signal?: AbortSignal | undefined;
};

async function prepare(id: LibraryFont, options: PrepareOptions) {
  const set = fontSet();
  if (!set) throw new LibraryFontUnavailable();
  const state = readiness.registry(set);
  // A prior raster preview never grants portable use or proves that a local file still exists.
  const verify = options.portable || options.strict;
  if (options.portable && !isPortableLibraryFont(id)) throw new LibraryFontUnavailable();
  const data =
    verify && (id.startsWith('face-file-') || id.startsWith('face-system-'))
      ? await fontSource(id, !!options.portable)
      : undefined;
  options.signal?.throwIfAborted();
  if (state.installed.has(id)) return;
  let load = state.loading.get(id);
  if (!load) {
    load = install(set, state, id, data).finally(() => state.loading.delete(id));
    state.loading.set(id, load);
  }
  await load;
}

export async function prepareLibraryFonts(
  ids: readonly unknown[],
  options: PrepareOptions = {}
): Promise<void> {
  options.signal?.throwIfAborted();
  const required = [...new Set(ids.filter(isLibraryFont))];
  for (const id of required) {
    try {
      await prepare(id, options);
    } catch {
      options.signal?.throwIfAborted();
      if (options.strict || options.portable) throw new LibraryFontUnavailable();
    }
    options.signal?.throwIfAborted();
  }
}
