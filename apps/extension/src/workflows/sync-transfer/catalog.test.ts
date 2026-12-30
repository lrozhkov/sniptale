import { readSpeedRamps } from '../../features/video/review/speed-ramp-storage';
import { mixedReviewCatalog, unsupportedImageRecord } from './review-format.test-support';
import { syncCatalogRootKey } from './catalog-graph';
import { expect, it } from 'vitest';
import { scanSyncCatalog, SyncCatalogError } from './catalog';
import { createSyncAttempt, hashSyncText } from './wire-record';
import { SyncRemoteError, type SyncRemoteStore } from './remote-store';

const id = (number: number) => `00000000-0000-0000-0000-${String(number).padStart(12, '0')}`;
async function fixture(
  operationId = 'operation',
  parents: string[] = [],
  attempt = 1,
  spaceId = 'space'
) {
  const text = JSON.stringify({
    format: 'sniptale-sync-operation',
    version: 1,
    spaceId,
    operationId,
    rootKind: 'media',
    rootId: 'root',
    kind: 'delete',
    parents,
    dependencies: [],
    envelope: null,
    objects: [],
  });
  return createSyncAttempt(text, id(attempt));
}
function memory(pages: { key: string; size: number }[][], data: Map<string, Blob>) {
  const reads: string[] = [];
  const prefixes: string[] = [];
  const remote: SyncRemoteStore = {
    stat: async () => {
      throw new Error('This read workflow must not stat originals.');
    },
    list: async (prefix, options) => {
      prefixes.push(prefix);
      const index = options.cursor ? Number(options.cursor) : 0;
      return {
        objects: pages[index] ?? [],
        prefixes: [],
        nextCursor: index + 1 < pages.length ? String(index + 1) : null,
      };
    },
    read: async (key) => {
      reads.push(key);
      const body = data.get(key);
      if (!body) throw new SyncRemoteError('missing');
      return body.stream();
    },
    write: async () => {
      throw new Error('Discovery must not write.');
    },
  };
  return { remote, reads, prefixes };
}
it('scans shuffled pages and identical attempts without reading any original object prefix', async () => {
  const first = await fixture();
  const duplicate = await fixture('operation', [], 2);
  const child = await fixture('child', ['operation'], 3);
  const data = new Map(
    [first, duplicate, child].map((item) => [item.recordKey, new Blob([item.recordText])])
  );
  const descriptor = (item: typeof first) => ({
    key: item.recordKey,
    size: data.get(item.recordKey)!.size,
  });
  const io = memory(
    [
      [descriptor(child), descriptor(duplicate)],
      [descriptor(first), descriptor(child)],
    ],
    data
  );
  const catalog = await scanSyncCatalog(io.remote, 'space', new AbortController().signal);
  expect(catalog.operations.size).toBe(2);
  expect(catalog.operations.get('operation')?.attempts).toHaveLength(2);
  expect(catalog.pending).toEqual([]);
  expect(catalog.invalid).toEqual([]);
  expect(io.reads).toHaveLength(3);
  expect(io.prefixes).toEqual(Array(2).fill(`.sniptale/${hashSyncText('space')}/records/`));
  expect(io.reads.every((key) => key.startsWith(io.prefixes[0]!))).toBe(true);
});
it('does not GET an out-of-prefix key or an oversized declared manifest', async () => {
  const first = await fixture();
  const io = memory(
    [
      [
        { key: 'Files/private.png', size: 1 },
        { key: first.recordKey, size: 4 * 1024 * 1024 + 1 },
      ],
    ],
    new Map()
  );
  const result = await scanSyncCatalog(io.remote, 'space', new AbortController().signal);
  expect(result.invalid).toHaveLength(2);
  expect(io.reads).toEqual([]);
});
it('rejects corrupt bytes, non-UTF8 data and a manifest moved from another space', async () => {
  const first = await fixture();
  const foreign = await fixture('foreign', [], 2, 'other-space');
  const secondKey = foreign.recordKey.replace(hashSyncText('other-space'), hashSyncText('space'));
  const bodies = new Map([
    [first.recordKey, new Blob([new Uint8Array([0xff])])],
    [secondKey, new Blob([foreign.recordText])],
  ]);
  const io = memory([[...bodies].map(([key, blob]) => ({ key, size: blob.size }))], bodies);
  const result = await scanSyncCatalog(io.remote, 'space', new AbortController().signal);
  expect(result.invalid).toHaveLength(2);
  expect(result.operations.size).toBe(0);
});
it('checks exact physical digest and advertised size before projection', async () => {
  const first = await fixture();
  for (const [body, size] of [
    [first.recordText + ' ', new Blob([first.recordText + ' ']).size],
    [first.recordText, 1],
  ] as const) {
    const io = memory(
      [[{ key: first.recordKey, size }]],
      new Map([[first.recordKey, new Blob([body])]])
    );
    expect(
      (await scanSyncCatalog(io.remote, 'space', new AbortController().signal)).invalid
    ).toHaveLength(1);
  }
});
it('refuses a repeated cursor instead of exposing a partial graph', async () => {
  const io = memory([], new Map());
  io.remote.list = async () => ({ objects: [], prefixes: [], nextCursor: 'same' });
  await expect(
    scanSyncCatalog(io.remote, 'space', new AbortController().signal)
  ).rejects.toMatchObject({ code: 'pagination-cycle' });
});
it('propagates temporary metadata refusal and cancellation rather than treating them as an empty catalog', async () => {
  const first = await fixture();
  const io = memory([[{ key: first.recordKey, size: 1 }]], new Map());
  io.remote.read = async () => {
    throw new SyncRemoteError('temporary', 503);
  };
  await expect(
    scanSyncCatalog(io.remote, 'space', new AbortController().signal)
  ).rejects.toMatchObject({ code: 'temporary' });
  const controller = new AbortController();
  controller.abort();
  await expect(scanSyncCatalog(io.remote, 'space', controller.signal)).rejects.toThrow();
});
it('admits a missing initial metadata namespace as an empty catalog but preserves later read failures', async () => {
  const io = memory([], new Map());
  io.remote.list = async () => {
    throw new SyncRemoteError('missing');
  };
  expect(
    (await scanSyncCatalog(io.remote, 'space', new AbortController().signal)).operations.size
  ).toBe(0);
  const first = await fixture();
  const missing = memory([[{ key: first.recordKey, size: 1 }]], new Map());
  await expect(
    scanSyncCatalog(missing.remote, 'space', new AbortController().signal)
  ).rejects.toMatchObject({ code: 'missing' });
});
it('refuses the manifest count budget before returning partial state', async () => {
  const io = memory(
    [Array.from({ length: 10001 }, (_, index) => ({ key: `bad-${index}`, size: 0 }))],
    new Map()
  );
  const failure = scanSyncCatalog(io.remote, 'space', new AbortController().signal);
  await expect(failure).rejects.toBeInstanceOf(SyncCatalogError);
  await expect(failure).rejects.toMatchObject({ code: 'metadata-limit' });
  expect(io.reads).toEqual([]);
});

it('reuses checked raw manifests after a fresh listing without unchanged GETs', async () => {
  const first = await fixture();
  const body = new Blob([first.recordText]);
  const io = memory(
    [[{ key: first.recordKey, size: body.size }]],
    new Map([[first.recordKey, body]])
  );
  const cold = await scanSyncCatalog(io.remote, 'space', new AbortController().signal);
  io.reads.length = 0;
  const warm = await Reflect.apply(scanSyncCatalog, undefined, [
    io.remote,
    'space',
    new AbortController().signal,
    {
      cachedManifests: [{ manifestKey: first.recordKey, size: body.size, text: first.recordText }],
    },
  ]);
  expect(io.reads).toEqual([]);
  expect(io.prefixes).toHaveLength(2);
  expect(warm).toEqual(cold);
});

it('detaches caller cache bytes before awaiting the fresh listing', async () => {
  const first = await fixture();
  const body = new Blob([first.recordText]);
  const io = memory(
    [[{ key: first.recordKey, size: body.size }]],
    new Map([[first.recordKey, body]])
  );
  const cached = { manifestKey: first.recordKey, size: body.size, text: first.recordText };
  let releaseListing: () => void = () => {};
  const listing = new Promise<void>((resolve) => {
    releaseListing = resolve;
  });
  const list = io.remote.list;
  io.remote.list = async (prefix, options) => {
    await listing;
    return list(prefix, options);
  };
  const pending = scanSyncCatalog(io.remote, 'space', new AbortController().signal, {
    cachedManifests: [cached],
  });
  cached.manifestKey = 'changed-key';
  cached.size = 1;
  cached.text = 'changed text';
  releaseListing();
  const result = await pending;
  expect(result.operations.get('operation')?.attempts[0]?.recordKey).toBe(first.recordKey);
  expect(result.invalid).toEqual([]);
  expect(io.reads).toEqual([]);
});

it('admits complete v5 projects and refuses a downgrade that could hide a part from older readers', async () => {
  const { attempt, mediaEnvelope, projectWithExportsAttempt } =
    await import('./incoming.test-support');
  const media = await attempt(mediaEnvelope().envelope, 'media-op');
  const project = await projectWithExportsAttempt();
  const legacy = await projectWithExportsAttempt(32, 'legacy', 3);
  expect(legacy.operation.version).toBeLessThan(5);
  expect(project.operation.version).toBe(5);
  const records = await Promise.all(
    [media, project].map((row) => createSyncAttempt(row.operationText, row.attemptId, row.objects))
  );
  const data = new Map(records.map((row) => [row.recordKey, new Blob([row.recordText])]));
  const io = memory([[...data].map(([key, blob]) => ({ key, size: blob.size }))], data);
  const result = await scanSyncCatalog(io.remote, 'space', new AbortController().signal);
  expect(result.invalid).toEqual([]);
  expect(result.operations.get('project-op')?.operation.objects).toHaveLength(34);
  expect(result.roots.size).toBe(2);
  await expect(
    createSyncAttempt(JSON.stringify({ ...project.operation, version: 1 }), id(4))
  ).rejects.toThrow();
});

function catalogMemory(rows: readonly { recordKey: string; recordText: string }[]) {
  const data = new Map(rows.map((row) => [row.recordKey, new Blob([row.recordText])]));
  return memory([[...data].map(([key, body]) => ({ key, size: body.size }))], data);
}

it('keeps checked unsupported roots out of the invalid manifest path in a mixed catalog', async () => {
  const { operation, review, records } = await mixedReviewCatalog();
  const signal = new AbortController().signal;
  const { remote } = catalogMemory(records);
  const catalog = await scanSyncCatalog(remote, 'space', signal);
  expect(catalog.invalid).toEqual([]);
  expect(catalog.operations.size).toBe(records.length);
  expect(catalog.operations.get(operation.operationId)?.operationText).toBe(review.operationText);
  expect(catalog.roots.get(syncCatalogRootKey('video-review', operation.rootId))).toMatchObject({
    heads: [operation.operationId],
    blocked: false,
    unavailableDependencies: [],
  });
  const image = unsupportedImageRecord();
  const unsupported = catalogMemory([...records, image]);
  await expect(scanSyncCatalog(unsupported.remote, 'space', signal)).rejects.toMatchObject({
    code: 'unsupported-format',
  });
  const mismatched = catalogMemory([...records, { ...image, recordText: image.recordText + ' ' }]);
  const damaged = await scanSyncCatalog(mismatched.remote, 'space', signal, {
    reader: readSpeedRamps,
  });
  expect(damaged.invalid).toEqual([{ code: 'invalid-manifest', key: image.recordKey }]);
  expect(damaged.operations.size).toBe(records.length);
});

it('rechecks the stored key before accepting a ramp catalog entry from cache', async () => {
  const { operation, review, records } = await mixedReviewCatalog();
  const signal = new AbortController().signal;
  const { remote, reads } = catalogMemory(records);
  const cached = {
    manifestKey: review.recordKey,
    text: review.recordText,
    size: new Blob([review.recordText]).size,
  };
  const options = { reader: readSpeedRamps, cachedManifests: [cached] } as const;
  const hit = await scanSyncCatalog(remote, 'space', signal, options);
  expect(hit.operations.get(operation.operationId)?.operationText).toBe(review.operationText);
  expect(reads).not.toContain(review.recordKey);
  const text = cached.text.replace('review-7', 'review-6');
  expect(text).not.toBe(cached.text);
  const miss = await scanSyncCatalog(remote, 'space', signal, {
    ...options,
    cachedManifests: [{ ...cached, text }],
  });
  expect(miss.operations.get(operation.operationId)?.operationText).toBe(review.operationText);
  expect(reads.filter((key) => key === review.recordKey)).toHaveLength(1);
  const current = await scanSyncCatalog(remote, 'space', signal, { cachedManifests: [cached] });
  expect(current.operations.get(operation.operationId)?.operationText).toBe(review.operationText);
  expect(reads.filter((key) => key === review.recordKey)).toHaveLength(1);
});
