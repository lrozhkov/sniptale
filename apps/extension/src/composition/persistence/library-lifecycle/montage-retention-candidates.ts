import { createRecordingMediaId } from '../../../features/media-hub/media-id';
import {
  MEDIA_LIBRARY_STORE,
  MEDIA_RECORDING_SOURCE_INDEX,
  PROJECT_ASSETS_STORE,
  SCENARIO_ASSETS_STORE,
  type STORE_NAME,
  VIDEO_PROJECTS_STORE,
  compareIndexedDbKeys,
  type IndexedDbWriteTransaction,
} from '../infrastructure/indexed-db/core';
import { isRecord } from '../infrastructure/indexed-db/read-primitives';
import {
  ROW_REFERENCE_INDEX,
  UNKNOWN_MEDIA_REFERENCES,
  rowReferenceKey,
} from '../infrastructure/indexed-db/row-index-contract';
import type { MediaLibraryEntry } from '../media-library/contracts';
import { parseMediaLibraryEntry } from '../media-library/read-guards';
import { parseProjectAssetEntry } from '../projects/read-guards';
import { parseRecordingEntry } from '../recordings/index.guards';
import { scenarioAssetOriginalId } from '../scenario/library-publication';
import { parseScenarioAssetEntry } from '../scenario/read-guards';

type SourceStore = typeof MEDIA_LIBRARY_STORE | typeof STORE_NAME;

function readTemporarySource(source: SourceStore, raw: unknown) {
  const entry =
    source === MEDIA_LIBRARY_STORE ? parseMediaLibraryEntry(raw) : parseRecordingEntry(raw);
  return entry?.lifecycle?.storageClass === 'temporary' ? entry : null;
}

interface ReferenceCursor {
  readonly primaryKey: IDBValidKey;
  readonly value: unknown;
  continue(): Promise<ReferenceCursor | null>;
  continuePrimaryKey(key: IDBValidKey, primaryKey: IDBValidKey): Promise<ReferenceCursor | null>;
}

interface ReferenceIndex {
  openCursor(key: IDBValidKey): Promise<ReferenceCursor | null>;
}

export interface MontageSourceProgress {
  sourceAfter?: IDBValidKey | undefined;
  opaqueAfter?: IDBValidKey;
  hit?: {
    sourceId: string;
    position: KeyPosition;
    match?: { key: string; after: IDBValidKey };
  };
}

interface MontageSourcePage {
  source: SourceStore;
  rows: unknown[];
  after: IDBValidKey | undefined;
  progress: MontageSourceProgress | undefined;
  includeOpaque: boolean;
  opaqueAfter: IDBValidKey | undefined;
  limit: number;
}

async function cursorAt(index: ReferenceIndex, key: IDBValidKey, start?: IDBValidKey) {
  const cursor = await index.openCursor(key);
  if (cursor && start !== undefined && compareIndexedDbKeys(cursor.primaryKey, start) < 0)
    return cursor.continuePrimaryKey(key, start);
  return cursor;
}

async function firstMatch(index: ReferenceIndex, key: string, after?: IDBValidKey) {
  const cursor = await cursorAt(index, key, after);
  return cursor && after !== undefined && compareIndexedDbKeys(cursor.primaryKey, after) === 0
    ? cursor.continue()
    : cursor;
}

type MediaPosition =
  | { stage: 'media' | 'mirror' }
  | { stage: 'private' | 'scenario'; child: IDBValidKey };

type KeyPosition =
  | { stage: 'recording' }
  | { stage: 'alias'; alias: IDBValidKey; media?: MediaPosition }
  | { stage: 'source'; media: MediaPosition };

interface ReferenceCandidate<Position> {
  position: Position;
  key: string | undefined;
}

async function* mediaCandidates(
  tx: IndexedDbWriteTransaction,
  media: MediaLibraryEntry,
  start?: MediaPosition,
  throughRecording = false
): AsyncGenerator<ReferenceCandidate<MediaPosition>> {
  const mediaKey = rowReferenceKey('media', media.id);
  if (!start || start.stage === 'media') yield { position: { stage: 'media' }, key: mediaKey };
  if (!start || start.stage === 'media' || start.stage === 'mirror') {
    if (media.source.kind === 'project-asset')
      yield {
        position: { stage: 'mirror' },
        key: rowReferenceKey('project-asset', media.source.projectAssetId),
      };
    if (
      !throughRecording &&
      media.source.kind === 'recording' &&
      media.id === createRecordingMediaId(media.source.recordingId)
    )
      yield {
        position: { stage: 'mirror' },
        key: rowReferenceKey('recording', media.source.recordingId),
      };
  }

  if (start?.stage !== 'scenario') {
    const index = tx.objectStore(PROJECT_ASSETS_STORE).index('originMediaId');
    let cursor = await cursorAt(
      index,
      media.id,
      start?.stage === 'private' ? start.child : undefined
    );
    while (cursor) {
      const asset = parseProjectAssetEntry(cursor.value);
      yield {
        position: { stage: 'private', child: cursor.primaryKey },
        key:
          asset?.originMediaId === media.id
            ? rowReferenceKey('project-asset', asset.id)
            : undefined,
      };
      cursor = await cursor.continue();
    }
  }

  const index = tx.objectStore(SCENARIO_ASSETS_STORE).index(ROW_REFERENCE_INDEX);
  let cursor = await cursorAt(
    index,
    mediaKey,
    start?.stage === 'scenario' ? start.child : undefined
  );
  while (cursor) {
    const asset = parseScenarioAssetEntry(cursor.value);
    yield {
      position: { stage: 'scenario', child: cursor.primaryKey },
      key:
        asset && scenarioAssetOriginalId(asset) === media.id
          ? rowReferenceKey('scenario-asset', asset.id)
          : undefined,
    };
    cursor = await cursor.continue();
  }
}

async function* sourceCandidates(
  tx: IndexedDbWriteTransaction,
  entry: NonNullable<ReturnType<typeof readTemporarySource>>,
  start?: KeyPosition
): AsyncGenerator<ReferenceCandidate<KeyPosition>> {
  if ('source' in entry) {
    for await (const candidate of mediaCandidates(
      tx,
      entry,
      start?.stage === 'source' ? start.media : undefined
    ))
      yield { position: { stage: 'source', media: candidate.position }, key: candidate.key };
    return;
  }

  if (start?.stage !== 'alias')
    yield { position: { stage: 'recording' }, key: rowReferenceKey('recording', entry.id) };

  const alias = start?.stage === 'alias' ? start.alias : undefined;
  const index = tx.objectStore(MEDIA_LIBRARY_STORE).index(MEDIA_RECORDING_SOURCE_INDEX);
  let cursor = await cursorAt(index, ['recording', entry.id], alias);
  while (cursor) {
    const media = parseMediaLibraryEntry(cursor.value);
    const currentAlias = cursor.primaryKey;
    if (media?.source.kind === 'recording' && media.source.recordingId === entry.id) {
      const startMedia =
        start?.stage === 'alias' && compareIndexedDbKeys(currentAlias, start.alias) === 0
          ? start.media
          : undefined;
      for await (const candidate of mediaCandidates(tx, media, startMedia, true))
        yield {
          position: { stage: 'alias', alias: currentAlias, media: candidate.position },
          key: candidate.key,
        };
    } else {
      yield { position: { stage: 'alias', alias: currentAlias }, key: undefined };
    }
    cursor = await cursor.continue();
  }
}

/** Bound both matching heads and empty lookups before yielding the native write locks. */
export async function repairMontageSourcePage(
  tx: IndexedDbWriteTransaction,
  page: MontageSourcePage,
  repair: (project: unknown) => Promise<number>
): Promise<{ repaired: number; opaqueComplete: boolean; progress?: MontageSourceProgress }> {
  const { source, rows, progress, includeOpaque } = page;
  const index = tx.objectStore(VIDEO_PROJECTS_STORE).index(ROW_REFERENCE_INDEX);
  const sourceStore = tx.objectStore(source);
  let remaining = page.limit;
  let repaired = 0;
  const visit = async (value: unknown) => {
    remaining--;
    repaired += await repair(value);
  };

  if (includeOpaque) {
    let cursor = await firstMatch(index, UNKNOWN_MEDIA_REFERENCES, page.opaqueAfter);
    while (cursor) {
      await visit(cursor.value);
      if (!remaining)
        return {
          repaired,
          opaqueComplete: false,
          progress: { sourceAfter: page.after, opaqueAfter: cursor.primaryKey },
        };
      cursor = await cursor.continue();
    }
  }

  let sourceAfter = page.after;
  for (const raw of rows) {
    const id = isRecord(raw) ? raw['id'] : undefined;
    if (typeof id !== 'string') continue;
    const current: unknown = await sourceStore.get(id);
    const entry = readTemporarySource(source, current);
    if (entry) {
      const hit = progress?.hit?.sourceId === id ? progress.hit : undefined;
      let match = hit?.match;
      matchKeys: for await (const { position, key } of sourceCandidates(tx, entry, hit?.position)) {
        const resumeAfter = match?.key === key ? match?.after : undefined;
        match = undefined;
        if (!remaining)
          return {
            repaired,
            opaqueComplete: true,
            progress: { sourceAfter, hit: { sourceId: id, position } },
          };
        if (!key) {
          remaining--;
          continue;
        }
        let cursor = await firstMatch(index, key, resumeAfter);
        if (!cursor) remaining--;
        while (cursor) {
          await visit(cursor.value);
          const updated: unknown = await sourceStore.get(id);
          if (!readTemporarySource(source, updated)) break matchKeys;
          if (!remaining)
            return {
              repaired,
              opaqueComplete: true,
              progress: {
                sourceAfter,
                hit: { sourceId: id, position, match: { key, after: cursor.primaryKey } },
              },
            };
          cursor = await cursor.continue();
        }
      }
    }
    sourceAfter = id;
    if (!remaining) return { repaired, opaqueComplete: true, progress: { sourceAfter } };
  }
  return { repaired, opaqueComplete: true };
}
