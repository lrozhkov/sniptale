// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import {
  createProject,
  createVideoClip,
} from '../../../features/video/project/timeline/project-meta.test.helpers';
import type { VideoProjectCompositionJoinPlan } from '../../../features/video/project/scene/joins-types';
import { resolveMaterializedOutputTree } from './materializer-join-plan';
import { prepareSourceJoin } from './source-join';

const plan: VideoProjectCompositionJoinPlan = {
  boundary: {
    id: 'inside',
    clipId: 'video',
    sampling: 'cut',
    edge: 'start',
    point: { clock: 'source', time: 1 },
    transition: { type: 'dissolve', before: 0.4, after: 0.4 },
  },
  seam: 1,
  before: 0.4,
  after: 0.4,
  outgoingStart: 0,
  incomingEnd: 2,
};

it.each([0.85, 1.15])('samples both decorated scenes on the moving clock at %s', (time) => {
  const root = resolveMaterializedOutputTree([plan], 30, time);
  if (root.kind !== 'join') throw new Error('Expected scene join');
  expect(root.inputs.map(({ node }) => node.time)).toEqual([time, time]);
  const fixed = root.inputs.find((input) => input.fixed)!.node;
  if (fixed.kind !== 'scene') throw new Error('Expected retained scene');
  expect(fixed.sourceJoin!.peerTime).toBeCloseTo(1, 12);
  expect(fixed.sourceJoin!.peerTime! < 1).toBe(time > 1);
});

function frames() {
  const source = { sourceWidth: 8, sourceHeight: 4, draw: vi.fn() };
  const nominal = new Map([['video', source]]);
  return { nominal, media: () => nominal, bindings: new Map(), release: vi.fn() };
}

it('borrows only the selected source and releases both leases on success or abort', async () => {
  const project = createProject([createVideoClip({ id: 'video', duration: 2 })]);
  const join = { plan, time: 0.85, peerTime: 1 };
  const signal = new AbortController().signal;
  const current = frames(),
    peer = frames();
  const result = await prepareSourceJoin(project, join, current, peer, document, signal);
  expect(result.nominal.get('video')).toBe(peer.nominal.get('video'));
  expect(result.media({ visualLayers: [] }, 0.85).get('video')).toBe(peer.nominal.get('video'));
  expect(current.release).not.toHaveBeenCalled();
  result.release();
  expect(peer.release).toHaveBeenCalledOnce();
  expect(current.release).toHaveBeenCalledOnce();
  const stale = frames(),
    other = frames();
  await expect(
    prepareSourceJoin(project, join, stale, other, document, AbortSignal.abort())
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(stale.release).toHaveBeenCalledOnce();
  expect(other.release).toHaveBeenCalledOnce();
});
