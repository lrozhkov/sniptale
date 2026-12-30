import { isImageDataUrl } from '@sniptale/runtime-contracts/validation/data-url';
import { isPlainRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { isEditorDocument, type EditorDocument } from '../../../features/editor/document/public';
import {
  EDITOR_IMAGE_HISTORY_DECODE_BOUNDS,
  EDITOR_IMAGE_HISTORY_PNG_METADATA_WITNESS,
  parseEditorImageHistoryCheckpoint,
  type EditorImageHistoryCheckpoint,
  type EditorImageHistoryValue,
} from '../../../features/editor-history/image-checkpoint';
import {
  decodeEditorImageHistorySnapshot,
  IMAGE_HISTORY_VALUE_INLINE_LIMIT,
  IMAGE_HISTORY_VALUE_TOKEN_PREFIX,
} from '../../../features/editor-history/image-snapshot';
import {
  IMAGE_EDITOR_HISTORY_LIMITS,
  IMAGE_HISTORY_MAX_JSON_BYTES,
  type ImageEditorHistoryLimits,
} from '../../../features/editor-history/policy';
import { blobToDataUrl, dataUrlToBlob } from '../../../platform/media-utils/data-url';
import {
  collectPreparedAssetCleanupFailures,
  parseAssetRef,
  readAssetFile,
  writeBlobToAsset,
  type AssetRef,
  type PreparedAssetObject,
} from '../assets';
import { throwAssetPreparationError } from '../assets/opfs-store';
import {
  parsePersistedImageHistory,
  imageHistoryDocumentVersion,
  encodeImageHistoryMetadata,
  parseImageHistoryMetadata,
  imageHistoryAssetBindings,
  type PersistedImageHistory,
} from './history-contracts';

interface PreparedImageHistory {
  history: PersistedImageHistory;
  objects: PreparedAssetObject[];
  refs: AssetRef[];
  assetsByValue: ReadonlyMap<string, AssetRef>;
}

/** Keep version hints with this graph's disposable index, never with a cursor or an asset ID. */
class HistoryAssetIndex extends Map<string, AssetRef> {
  readonly #maskVersions = new Map<string, 6 | 7 | 8 | false>();

  indexSnapshots(snapshots: readonly string[], previous?: ReadonlyMap<string, AssetRef>) {
    // Only this codec can supply hints. A copied index or a changed string needs admission.
    const known = previous && #maskVersions in previous ? previous.#maskVersions : undefined;
    let required: 6 | 7 | 8 | undefined;
    for (const text of snapshots) {
      const version = known?.get(text) ?? imageHistoryDocumentVersion([text]) ?? false;
      this.#maskVersions.set(text, version);
      if (version && (!required || version > required)) required = version;
    }
    return required;
  }
}

function imageRepresentation(value: string) {
  const comma = value.indexOf(',');
  const header = value.slice(0, comma + 1);
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  const lastCharacter = value.at(-padding - 1);
  if (
    comma < 0 ||
    !isImageDataUrl(`${header}QUJDRA==`) ||
    !lastCharacter ||
    !/^[A-Za-z0-9+/]$/.test(lastCharacter)
  )
    throw new Error('Image history bitmap representation is invalid.');
  return {
    header,
    lastCharacter,
    padding,
  };
}

function imageMime(header: string): string {
  return header.slice(5).split(';', 1)[0]!.trim().toLowerCase();
}

/**
 * Stages an owner-captured graph. Exact immutable strings reuse byte refs; this index grants no
 * native revision authority. External/recovered graphs require complete hydration admission.
 */
export async function preparePersistedImageHistory(
  checkpoint: EditorImageHistoryCheckpoint,
  options: {
    formatVersion?: 1 | 2;
    reusableAssetsByValue?: ReadonlyMap<string, AssetRef>;
    reusableImagesByRuntimeUrl?: ReadonlyMap<string, AssetRef>;
  } = {}
): Promise<PreparedImageHistory> {
  const formatVersion = options.formatVersion ?? 2;
  const objects: PreparedAssetObject[] = [];
  const refs = new Map<string, AssetRef>();
  const assetsByValue = new HistoryAssetIndex();
  const stage = async (value: string, kind: 'image' | 'json' | 'snapshot'): Promise<AssetRef> => {
    const previous =
      assetsByValue.get(value) ??
      options.reusableAssetsByValue?.get(value) ??
      (kind === 'image' ? options.reusableImagesByRuntimeUrl?.get(value) : undefined);
    const mime =
      kind === 'image' ? imageMime(imageRepresentation(value).header) : 'application/json';
    let ref: AssetRef;
    if (previous) {
      const parsed = parseAssetRef(previous);
      if (!parsed || parsed.mimeType.split(';', 1)[0]!.toLowerCase() !== mime)
        throw new Error('Reusable image history asset metadata is inconsistent.');
      ref = parsed;
    } else {
      if (kind === 'image' && !isImageDataUrl(value))
        throw new Error('Image history bitmap is invalid.');
      if (kind === 'json' && !isPlainRecord(JSON.parse(value) as unknown))
        throw new Error('Image history metadata must be an object.');
      const prepared = await writeBlobToAsset(
        kind === 'image' ? await dataUrlToBlob(value) : new Blob([value], { type: mime })
      );
      objects.push(prepared);
      ref = prepared.ref;
    }
    assetsByValue.set(value, ref);
    refs.set(ref.assetId, ref);
    return ref;
  };
  try {
    const required = assetsByValue.indexSnapshots(
      checkpoint.snapshots,
      options.reusableAssetsByValue
    );
    const jsonValues = checkpoint.values.filter(
      (unit): unit is EditorImageHistoryValue & { kind: 'json' } => unit.kind === 'json'
    );
    const packed =
      formatVersion === 2 ? encodeImageHistoryMetadata(checkpoint.snapshots, jsonValues) : null;
    if (packed && !options.reusableAssetsByValue?.has(packed))
      for (const { value: text } of jsonValues)
        if (!isPlainRecord(JSON.parse(text) as unknown))
          throw new Error('Image history metadata must be an object.');
    const bundle = packed ? await stage(packed, 'json') : null;
    const values: PersistedImageHistory['values'][number][] = [];
    for (const unit of checkpoint.values) {
      const ref = unit.kind === 'json' && bundle ? bundle : await stage(unit.value, unit.kind);
      values.push(
        unit.kind === 'image'
          ? {
              id: unit.id,
              assetId: ref.assetId,
              kind: 'image',
              dataUrl: imageRepresentation(unit.value),
            }
          : { id: unit.id, assetId: ref.assetId, kind: 'json' }
      );
    }
    const snapshots: { assetId: string }[] = [];
    for (const snapshot of checkpoint.snapshots)
      snapshots.push({ assetId: (bundle ?? (await stage(snapshot, 'snapshot'))).assetId });
    const history = parsePersistedImageHistory({
      version: formatVersion,
      ...(required ? { requiresDocumentVersion: required } : {}),
      epoch: checkpoint.epoch,
      cursor: checkpoint.cursor,
      snapshots,
      values,
      actions: checkpoint.actions,
    });
    if (!history) throw new Error('Image history reference envelope is invalid.');
    return { history, objects, refs: [...refs.values()], assetsByValue };
  } catch (error) {
    const failures = await collectPreparedAssetCleanupFailures(
      objects.map(({ ref }) => ref.assetId)
    );
    throwAssetPreparationError(error, failures, 'Image history preparation cleanup failed.');
  }
}

async function readHistoryMetadata(
  history: PersistedImageHistory,
  rawRefs: readonly unknown[],
  signal?: AbortSignal
) {
  const refs = new Map<string, AssetRef>();
  for (const raw of rawRefs) {
    const ref = parseAssetRef(raw);
    if (!ref || refs.has(ref.assetId))
      throw new Error('Stored image history asset refs are invalid.');
    refs.set(ref.assetId, ref);
  }
  let metadataBytes = 0;
  for (const id of new Set(imageHistoryAssetBindings(history).map(({ assetId }) => assetId))) {
    const ref = refs.get(id);
    if (ref?.mimeType.split(';', 1)[0]!.toLowerCase() !== 'application/json') continue;
    metadataBytes += ref.size;
    if (metadataBytes > IMAGE_HISTORY_MAX_JSON_BYTES)
      throw new Error('Stored image history exceeds its metadata budget.');
  }
  const files = new Map<string, File>();
  const texts = new Map<string, string>();
  const assetsByValue = new HistoryAssetIndex();
  const read = async (id: string, mime: string) => {
    signal?.throwIfAborted();
    const ref = refs.get(id);
    if (!ref || ref.mimeType.split(';', 1)[0]!.toLowerCase() !== mime)
      throw new Error('Stored image history resource is missing or has the wrong MIME type.');
    if (
      mime === 'application/json' &&
      ref.size > (history.version === 2 ? IMAGE_HISTORY_MAX_JSON_BYTES : 64 * 1024 * 1024)
    )
      throw new Error('Stored image history JSON exceeds its metadata bound.');
    let file = files.get(id);
    if (!file) {
      file = await readAssetFile(ref, `history-${id}`);
      if (file.size !== ref.size || file.type.split(';', 1)[0]!.toLowerCase() !== mime)
        throw new Error('Stored image history bytes do not match their reference.');
      files.set(id, file);
    }
    return { file, ref };
  };
  const readJson = async (id: string) => {
    const { file, ref } = await read(id, 'application/json');
    let value = texts.get(id);
    if (value === undefined) {
      value = await file.text();
      texts.set(id, value);
    }
    assetsByValue.set(value, ref);
    return value;
  };
  const jsonValues = new Map<string, string>();
  const snapshots: string[] = [];
  if (history.version === 2) {
    const packed = parseImageHistoryMetadata(
      JSON.parse(await readJson(history.snapshots[0]!.assetId)) as unknown,
      history
    );
    for (const entry of packed.values) jsonValues.set(entry.id, entry.value);
    snapshots.push(...packed.snapshots);
  } else {
    for (const unit of history.values)
      if (unit.kind === 'json') jsonValues.set(unit.id, await readJson(unit.assetId));
    for (const { assetId } of history.snapshots) snapshots.push(await readJson(assetId));
  }
  if (assetsByValue.indexSnapshots(snapshots) !== history.requiresDocumentVersion)
    throw new Error('Stored image history document version mismatch.');
  return { read, assetsByValue, snapshots, jsonValues };
}

/** Visit all retained drawing metadata without opening, decoding or publishing bitmap bytes. */
export async function visitImageHistoryDocuments(
  history: PersistedImageHistory,
  refs: readonly AssetRef[],
  visit: (document: Pick<EditorDocument, 'canvasJson' | 'richShapes'>) => void,
  signal?: AbortSignal
): Promise<void> {
  const { snapshots, jsonValues } = await readHistoryMetadata(history, refs, signal);
  const units = new Map(history.values.map((unit) => [unit.id, unit]));
  const used = new Set<string>();
  for (const snapshot of snapshots) {
    signal?.throwIfAborted();
    const document = decodeEditorImageHistorySnapshot(
      snapshot,
      (token, kind) => {
        if (!token.startsWith(IMAGE_HISTORY_VALUE_TOKEN_PREFIX)) {
          if (
            token.length >= IMAGE_HISTORY_VALUE_INLINE_LIMIT ||
            (kind === 'image' && !isImageDataUrl(token))
          )
            throw new Error('Invalid inline image history resource.');
          return undefined;
        }
        const unit = units.get(token);
        if (!unit || unit.kind !== kind) throw new Error('Invalid image history reference.');
        used.add(token);
        if (unit.kind === 'json') return jsonValues.get(token);
        return unit.dataUrl.header === 'data:image/png;base64,'
          ? EDITOR_IMAGE_HISTORY_PNG_METADATA_WITNESS
          : `${unit.dataUrl.header}QUJDRA==`;
      },
      { bounds: EDITOR_IMAGE_HISTORY_DECODE_BOUNDS, requirePooledObjects: true }
    );
    if (!isEditorDocument(document)) throw new Error('Invalid image history document.');
    visit({
      canvasJson: document.canvasJson,
      ...(document.richShapes === undefined ? {} : { richShapes: document.richShapes }),
    });
  }
  if (used.size !== units.size) throw new Error('Unreachable image history resource.');
}

/** Reads immutable bytes once per asset and admits the complete retained graph before adoption. */
export async function hydratePersistedImageHistory(args: {
  history: unknown;
  refs: readonly unknown[];
  limits?: ImageEditorHistoryLimits;
}): Promise<{
  checkpoint: EditorImageHistoryCheckpoint;
  assetsByValue: ReadonlyMap<string, AssetRef>;
}> {
  const limits = args.limits ?? IMAGE_EDITOR_HISTORY_LIMITS;
  const history = parsePersistedImageHistory(args.history, limits);
  if (!history) throw new Error('Stored image history reference envelope is invalid.');
  const { read, assetsByValue, snapshots, jsonValues } = await readHistoryMetadata(
    history,
    args.refs
  );
  const images = new Map<string, string>();
  const values: EditorImageHistoryValue[] = [];
  for (const unit of history.values) {
    if (unit.kind === 'json') {
      values.push({ id: unit.id, kind: 'json', value: jsonValues.get(unit.id)! });
      continue;
    }
    const { file, ref } = await read(unit.assetId, imageMime(unit.dataUrl.header));
    let payload = images.get(unit.assetId);
    if (payload === undefined) {
      const dataUrl = await blobToDataUrl(file);
      payload = dataUrl.slice(dataUrl.indexOf(',') + 1).replace(/=+$/, '');
      images.set(unit.assetId, payload);
    }
    // Preserve spelling aliases only in unused base64 bits; metadata cannot alter immutable bytes.
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const remainder = payload.length % 4;
    const unusedBits = remainder === 2 ? 4 : remainder === 3 ? 2 : 0;
    if (
      !payload.length ||
      remainder === 1 ||
      (unit.dataUrl.padding !== 0 && unit.dataUrl.padding !== (4 - remainder) % 4) ||
      alphabet.indexOf(payload.at(-1)!) >> unusedBits !==
        alphabet.indexOf(unit.dataUrl.lastCharacter) >> unusedBits
    )
      throw new Error('Stored image history representation changes its immutable bytes.');
    const value =
      unit.dataUrl.header +
      payload.slice(0, -1) +
      unit.dataUrl.lastCharacter +
      '='.repeat(unit.dataUrl.padding);
    if (!isImageDataUrl(value)) throw new Error('Stored image history bitmap is invalid.');
    assetsByValue.set(value, ref);
    values.push({ id: unit.id, kind: 'image', value });
  }
  const admitted = parseEditorImageHistoryCheckpoint(
    {
      version: 1,
      epoch: history.epoch,
      cursor: history.cursor,
      actions: history.actions,
      snapshots,
      values,
    },
    limits
  );
  if (!admitted) throw new Error('Stored image history graph is invalid.');
  return { checkpoint: admitted.checkpoint, assetsByValue };
}
