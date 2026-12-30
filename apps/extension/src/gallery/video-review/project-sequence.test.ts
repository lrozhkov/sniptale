import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import type { SequenceSource } from '../../features/video/review/montage/model';
import { planSequenceEdit } from '../../features/video/review/montage/history';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { VideoReviewLoadError } from '../../workflows/video-review/source';
import { createReviewSequenceMedia } from '../../workflows/video-review/sequence-media';
import type { ReviewMediaIndex } from '../../workflows/video-review/original-source';
import { projectResources } from './project-resources';
import { connectedReview, projectView } from './connected-session';
import { projectEvents } from './project-events';

beforeEach(() => {
  vi.stubGlobal('location', { origin: 'http://127.0.0.1' });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function open(wait: (id: string) => Promise<void> = async () => {}) {
  const initial = sequenceFixture(4);
  const a = initial.sources[0]!;
  const b = { ...a, id: 'B', mediaId: 'media-B', assetId: 'asset-B', duration: 6 };
  const command = {
    kind: 'insert',
    newTrack: true,
    trackId: 'other',
    source: b,
    time: 1,
    ripple: false,
  } as const;
  const sequence = planSequenceEdit(initial, command, () => crypto.randomUUID())!.after;
  const advanced = createQuickEditAdvancedState();
  const session = createVideoReviewSession({
    draft: null,
    workspace: {
      aggregateId: 'recording:quick-project:montage',
      formatVersion: 5,
      generation: 'g',
      sourceAssetId: a.assetId,
      sourceMediaId: a.mediaId!,
      source: a,
      project: {
        name: 'Montage',
        lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
      },
      baseline: {
        sequence,
        advancedContent: reviewAdvancedContentBaseline(advanced),
        edits: [],
        annotations: [],
        canvasComments: [],
      },
      advanced,
      cursor: 0,
      history: [],
      createdAt: 1,
      updatedAt: 1,
      revision: 1,
    },
  });
  session.setAutosaveEnabled(false);
  const controller = new AbortController();
  const resolve = vi.fn(async (source: SequenceSource) => {
    await wait(source.id);
    return {
      source,
      url: 'blob:private-' + source.id,
      file: new File([new Uint8Array(source.size)], source.id + '.webm', { type: source.mimeType }),
      index: {
        duration: source.duration,
        width: source.width,
        height: source.height,
        boundaries: [0, source.duration],
        audioCodec: 'opus',
        videoCodec: 'vp9',
        container: 'webm',
        rotation: 0,
        frameRate: 30,
        processedVideoCodec: null,
        processedAudioCodec: null,
        supportedVideoCodecs: [],
        outputCodecs: { mp4: [], webm: ['av1'] },
        outputAudioCodecs: { mp4: null, webm: null },
      } satisfies ReviewMediaIndex,
    };
  });
  const sequenceMedia = createReviewSequenceMedia({ signal: controller.signal, resolve });
  const resources = projectResources(session, undefined, undefined, undefined, sequenceMedia);
  const close = async () => {
    resources.dispose();
    await sequenceMedia.dispose();
    await session.dispose();
  };
  return { session, sequenceMedia, resources, resolve, sequence, close };
}

it('reports missing bytes only for a still admitted material and ignores revoked requests', async () => {
  const pending = Promise.withResolvers<void>();
  const { session, resources, close } = open(async (id) => {
    if (id === 'B') await pending.promise;
    throw new VideoReviewLoadError('source', 'unavailable');
  });
  try {
    const read = (id: string) => resources.read({ kind: 'sequence-original', id });
    expect(await read('A')).toEqual({ value: { missing: true } });
    const obsolete = read('B');
    await session.commitSequence({ kind: 'delete-track', trackId: 'other' });
    pending.resolve();
    expect(await obsolete).toBeNull();
    expect(await read('B')).toBeNull();
  } finally {
    await close();
  }
});

it('limits bytes to active members and refuses displaced reads', async () => {
  const wait = Promise.withResolvers<void>();
  const { session, resources, resolve, close } = open(async () => wait.promise);
  try {
    expect(await resources.read({ kind: 'sequence-original', id: 'media-B' })).toBeNull();
    expect(resolve).not.toHaveBeenCalled();
    const delayed = resources.read({ kind: 'sequence-original', id: 'B' });
    await session.commitSequence({ kind: 'delete-track', trackId: 'other' });
    await session.history('undo');
    wait.resolve();
    expect(await delayed).toBeNull();
    const get = () => resources.read({ kind: 'sequence-original', id: 'B' });
    const [first, second] = await Promise.all([get(), get()]);
    expect(first).toEqual(second);
    if (!first || !('material' in first) || !first.attachment) throw Error('Missing material');
    const { reference } = first.attachment;
    expect(resources.originals()).toEqual([first.attachment]);
    expect(resources.owns(reference)).toBe(true);
    expect(await resources.asset(reference)).toHaveProperty('name', 'B.webm');
    expect(await resources.read({ kind: 'asset', reference })).toBeNull();
    expect(resolve).toHaveBeenCalledTimes(2);
    await session.commitSequence({ kind: 'delete-track', trackId: 'other' });
    expect(resources.owns(reference)).toBe(false);
    expect(resources.originals()).toEqual([]);
    expect(await resources.asset(reference)).toBeNull();
    await session.history('undo');
    expect(await resources.asset(reference)).toBeNull();
    const next = await get();
    if (!next || !('material' in next) || !next.attachment) throw Error('Missing new material');
    expect(next.attachment.reference).not.toBe(reference);
    resources.dispose();
    expect(resources.owns(next.attachment.reference)).toBe(false);
  } finally {
    await close();
  }
});

it('attaches new clips after an empty opening without local Gallery reads or a fabricated URL', async () => {
  const { session, resources, sequenceMedia, close } = open();
  await session.commitSequence({ kind: 'delete-track', trackId: 'screen' });
  await session.commitSequence({ kind: 'delete-track', trackId: 'other' });
  const events = projectEvents(session, vi.fn());
  const view = projectView(
    {
      resource: {
        session,
        sequenceMedia,
        filename: 'Montage',
        snapshot: session.getSnapshot().snapshot,
      },
    },
    events.capture()
  )!;
  expect(view.workspaceOnly).toBe(true);
  const read = vi.fn(
    async (_generation: string, _version: string, query: unknown): Promise<unknown> => {
      const response = await resources.read(query);
      if (!response || !('material' in response) || !response.attachment)
        throw Error('Missing material');
      return {
        media: {
          url: '/original/' + 'a'.repeat(64),
          type: response.attachment.type,
          size: response.attachment.size,
        },
        material: response.material,
      };
    }
  );
  const client = connectedReview(
    {
      media: null,
      view,
      generation: 'generation',
      projectId: view.state.snapshot.workspace.aggregateId,
    },
    vi.fn(),
    vi.fn(),
    read
  );
  try {
    expect(client.resource).not.toHaveProperty('file');
    expect(client.resource.session.getSnapshot().document.sequence?.sources).toEqual([]);
    await session.history('undo');
    client.receive(events.update(view.sequence)!);
    const sequence = client.resource.session.getSnapshot().document.sequence!;
    const lease = client.resource.sequenceMedia!.bind(sequence, new AbortController().signal);
    const signal = new AbortController().signal;
    read.mockResolvedValueOnce({ media: { url: 'https://remote.invalid' }, material: {} });
    await expect(lease.read('B', signal)).rejects.toThrow();
    const material = await lease.read('B', signal);
    expect(material.url).toBe('http://127.0.0.1/original/' + 'a'.repeat(64));
    expect((await material.index(signal)).duration).toBe(6);
    expect((await material.index(signal)).outputCodecs?.webm).toEqual(['av1']);
    expect(read).toHaveBeenLastCalledWith('generation', client.version(), {
      kind: 'sequence-original',
      id: 'B',
    });
    lease.release();
    await expect(lease.read('B', signal)).rejects.toThrow();
  } finally {
    await client.resource.session.dispose();
    events.unsubscribe();
    await close();
  }
});
