import { createRecordingMediaId } from '../../../features/media-hub/media-id';
import {
  IMAGE_WORKSPACES_STORE,
  MEDIA_LIBRARY_STORE,
  MEDIA_RECORDING_SOURCE_INDEX,
  PROJECT_ASSETS_STORE,
  SCENARIO_ASSETS_STORE,
  SCENARIO_PROJECTS_STORE,
  type STORE_NAME,
  VIDEO_PROJECTS_STORE,
  VIDEO_WORKSPACES_STORE,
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
  readonly value?: unknown;
  continue(): Promise<ReferenceCursor | null>;
  continuePrimaryKey(key: IDBValidKey, primaryKey: IDBValidKey): Promise<ReferenceCursor | null>;
}

interface ReferenceIndex {
  openCursor(key: IDBValidKey): Promise<ReferenceCursor | null>;
}

export interface ProjectSourceProgress {
  sourceAfter?: IDBValidKey | undefined;
  opaqueAfter?: IDBValidKey;
  hit?: {
    sourceId: string;
    position: KeyPosition;
    match?: { key: string; after: IDBValidKey };
  };
}

export type RetentionConsumer =
  | typeof IMAGE_WORKSPACES_STORE
  | typeof SCENARIO_PROJECTS_STORE
  | typeof VIDEO_PROJECTS_STORE
  | typeof VIDEO_WORKSPACES_STORE;

interface ProjectSourcePage {
  consumer: RetentionConsumer;
  source: SourceStore;
  rows: unknown[];
  after: IDBValidKey | undefined;
  progress: ProjectSourceProgress | undefined;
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

async function firstMatch(index: ReferenceIndex, key: IDBValidKey, after?: IDBValidKey) {
  const cursor = await cursorAt(index, key, after);
  return cursor && after !== undefined && compareIndexedDbKeys(cursor.primaryKey, after) === 0
    ? cursor.continue()
    : cursor;
}

/** Continue a duplicate-key bucket without reading payloads or repeating earlier primary keys. */
export async function readReferencePrimaryKeys(
  index: { openKeyCursor(key: IDBValidKey): Promise<ReferenceCursor | null> },
  key: IDBValidKey,
  after: IDBValidKey | undefined,
  limit: number
): Promise<IDBValidKey[]> {
  const keys: IDBValidKey[] = [];
  const reader = { openCursor: (query: IDBValidKey) => index.openKeyCursor(query) };
  for (
    let cursor = await firstMatch(reader, key, after);
    cursor;
    cursor = await cursor.continue()
  ) {
    keys.push(cursor.primaryKey);
    if (keys.length === limit) break;
  }
  return keys;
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
  start: MediaPosition | undefined,
  consumer: RetentionConsumer,
  throughRecording = false
): AsyncGenerator<ReferenceCandidate<MediaPosition>> {
  const mediaKey = rowReferenceKey('media', media.id);
  if (consumer === IMAGE_WORKSPACES_STORE) {
    yield { position: { stage: 'media' }, key: media.id };
    return;
  }

  if (consumer === VIDEO_PROJECTS_STORE || consumer === VIDEO_WORKSPACES_STORE) {
    yield* videoMediaCandidates(tx, media, mediaKey, start, {
      montage: consumer === VIDEO_PROJECTS_STORE,
      throughRecording,
    });
    if (consumer === VIDEO_WORKSPACES_STORE) return;
  }

  const index = tx.objectStore(SCENARIO_ASSETS_STORE).index(ROW_REFERENCE_INDEX);
  let cursor = await cursorAt(
    index,
    mediaKey,
    start?.stage === 'scenario' ? start.child : undefined
  );
  while (cursor) {
    const asset = parseScenarioAssetEntry(cursor.value);
    let key: string | undefined;
    if (asset && scenarioAssetOriginalId(asset) === media.id)
      key =
        consumer === SCENARIO_PROJECTS_STORE
          ? asset.projectId
          : rowReferenceKey('scenario-asset', asset.id);
    yield { position: { stage: 'scenario', child: cursor.primaryKey }, key };
    cursor = await cursor.continue();
  }
}

async function* videoMediaCandidates(
  tx: IndexedDbWriteTransaction,
  media: MediaLibraryEntry,
  mediaKey: string,
  start: MediaPosition | undefined,
  options: { montage: boolean; throughRecording: boolean }
): AsyncGenerator<ReferenceCandidate<MediaPosition>> {
  if (!start || start.stage === 'media') yield { position: { stage: 'media' }, key: mediaKey };
  if (!start || start.stage === 'media' || start.stage === 'mirror') {
    if (
      media.source.kind === 'project-asset' &&
      (options.montage || media.id === `project-asset:${media.source.projectAssetId}`)
    )
      yield {
        position: { stage: 'mirror' },
        key: rowReferenceKey('project-asset', media.source.projectAssetId),
      };
    if (
      options.montage &&
      !options.throughRecording &&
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
}

async function* sourceCandidates(
  tx: IndexedDbWriteTransaction,
  entry: NonNullable<ReturnType<typeof readTemporarySource>>,
  consumer: RetentionConsumer,
  start?: KeyPosition
): AsyncGenerator<ReferenceCandidate<KeyPosition>> {
  if ('source' in entry) {
    for await (const candidate of mediaCandidates(
      tx,
      entry,
      start?.stage === 'source' ? start.media : undefined,
      consumer
    ))
      yield { position: { stage: 'source', media: candidate.position }, key: candidate.key };
    return;
  }

  if (consumer === VIDEO_PROJECTS_STORE && start?.stage !== 'alias')
    yield { position: { stage: 'recording' }, key: rowReferenceKey('recording', entry.id) };

  const alias = start?.stage === 'alias' ? start.alias : undefined;
  const index = tx.objectStore(MEDIA_LIBRARY_STORE).index(MEDIA_RECORDING_SOURCE_INDEX);
  let cursor = await cursorAt(index, ['recording', entry.id], alias);
  while (cursor) {
    const media = parseMediaLibraryEntry(cursor.value);
    const currentAlias = cursor.primaryKey;
    let hadCandidate = false;
    if (media?.source.kind === 'recording' && media.source.recordingId === entry.id) {
      const startMedia =
        start?.stage === 'alias' && compareIndexedDbKeys(currentAlias, start.alias) === 0
          ? start.media
          : undefined;
      for await (const candidate of mediaCandidates(tx, media, startMedia, consumer, true)) {
        hadCandidate = true;
        yield {
          position: { stage: 'alias', alias: currentAlias, media: candidate.position },
          key: candidate.key,
        };
      }
    }
    if (!hadCandidate) yield { position: { stage: 'alias', alias: currentAlias }, key: undefined };
    cursor = await cursor.continue();
  }
}

interface ParentMatch {
  primaryKey: IDBValidKey;
  value?: unknown;
}

async function* parentMatches(
  tx: IndexedDbWriteTransaction,
  consumer: RetentionConsumer,
  key: string,
  after: IDBValidKey | undefined
): AsyncGenerator<ParentMatch> {
  const store = tx.objectStore(consumer);
  if (consumer === SCENARIO_PROJECTS_STORE) {
    if (after !== undefined) return;
    const value: unknown = await store.get(key);
    if (value !== undefined) yield { primaryKey: key, value };
    return;
  }
  const index = store.index(ROW_REFERENCE_INDEX);
  if (consumer === VIDEO_PROJECTS_STORE) {
    for (let cursor = await firstMatch(index, key, after); cursor; cursor = await cursor.continue())
      yield cursor;
    return;
  }

  if (consumer === VIDEO_WORKSPACES_STORE) {
    const reader = { openCursor: (query: IDBValidKey) => index.openKeyCursor(query) };
    for (
      let cursor = await firstMatch(reader, key, after);
      cursor;
      cursor = await cursor.continue()
    )
      yield { primaryKey: cursor.primaryKey, value: undefined };
    return;
  }

  // An implicit Image workspace and explicit references share the original primary key order.
  const direct: unknown =
    after === undefined || compareIndexedDbKeys(key, after) > 0 ? await store.get(key) : undefined;
  let implicit = isRecord(direct) && direct['sourceMediaId'] === undefined ? direct : undefined;
  for (
    let cursor = await firstMatch(index, rowReferenceKey('media', key), after);
    cursor;
    cursor = await cursor.continue()
  ) {
    if (implicit && compareIndexedDbKeys(key, cursor.primaryKey) <= 0) {
      if (compareIndexedDbKeys(key, cursor.primaryKey) < 0)
        yield { primaryKey: key, value: implicit };
      implicit = undefined;
    }
    yield cursor;
  }
  if (implicit) yield { primaryKey: key, value: implicit };
}

/** Bound both matching heads and empty lookups before yielding the native write locks. */
export async function repairProjectSourcePage(
  tx: IndexedDbWriteTransaction,
  page: ProjectSourcePage,
  repair: (project: unknown, primaryKey: IDBValidKey) => Promise<number>
): Promise<{ repaired: number; opaqueComplete: boolean; progress?: ProjectSourceProgress }> {
  const { consumer, source, rows, progress, includeOpaque } = page;
  const sourceStore = tx.objectStore(source);
  let remaining = page.limit;
  let repaired = 0;
  const visit = async (value: unknown, primaryKey: IDBValidKey) => {
    remaining--;
    repaired += await repair(value, primaryKey);
  };

  if (consumer === VIDEO_PROJECTS_STORE && includeOpaque) {
    const index = tx.objectStore(consumer).index(ROW_REFERENCE_INDEX);
    let cursor = await firstMatch(index, UNKNOWN_MEDIA_REFERENCES, page.opaqueAfter);
    while (cursor) {
      await visit(cursor.value, cursor.primaryKey);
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
      const scenarioParents = new Set<string>();
      matchKeys: for await (const { position, key } of sourceCandidates(
        tx,
        entry,
        consumer,
        hit?.position
      )) {
        const resumeAfter = match?.key === key ? match?.after : undefined;
        match = undefined;
        if (!remaining)
          return {
            repaired,
            opaqueComplete: true,
            progress: { sourceAfter, hit: { sourceId: id, position } },
          };
        if (!key || scenarioParents.has(key)) {
          remaining--;
          continue;
        }
        if (consumer === SCENARIO_PROJECTS_STORE) scenarioParents.add(key);
        let matched = false;
        for await (const parent of parentMatches(tx, consumer, key, resumeAfter)) {
          matched = true;
          await visit(parent.value, parent.primaryKey);
          if (consumer !== VIDEO_WORKSPACES_STORE) {
            const updated: unknown = await sourceStore.get(id);
            if (!readTemporarySource(source, updated)) break matchKeys;
          }
          if (!remaining)
            return {
              repaired,
              opaqueComplete: true,
              progress: {
                sourceAfter,
                hit: {
                  sourceId: id,
                  position,
                  match: { key, after: parent.primaryKey },
                },
              },
            };
        }
        if (!matched) remaining--;
      }
    }
    sourceAfter = id;
    if (!remaining) return { repaired, opaqueComplete: true, progress: { sourceAfter } };
  }
  return { repaired, opaqueComplete: true };
}
