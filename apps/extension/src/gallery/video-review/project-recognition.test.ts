import { expect, it, vi } from 'vitest';
import { projectRecognition } from './project-recognition';
import { createTextTakeBatchFixture } from '../../workflows/video-review/text-take-batch.test-support';

const remote = vi.hoisted(() =>
  vi.fn(async () => ({ type: 'transcript', result: { text: 'Sentence.' } }))
);
vi.mock('../../workflows/audio-jobs/client', () => ({ runReviewSpeechJob: remote }));
vi.mock('../../workflows/video-review/speech-audio', () => ({
  planReviewSpeechChunks: async (_source: Blob, intervals: unknown[]) => intervals,
}));

it('applies only the retained proposal and rejects a different identity', async () => {
  const { session, commit } = createTextTakeBatchFixture(1);
  const signal = new AbortController().signal;
  const owner = projectRecognition(session, () => new File(['original'], 'source.webm'));
  const approved = {
    modelId: 'model',
    approvedProviderId: 'provider',
    approvedModelCode: 'whisper',
    approvedDestination: 'sha256:' + 'a'.repeat(64),
  };
  await owner.run(
    { type: 'start', target: { kind: 'original' }, grouping: 'sentences', approved },
    signal,
    () => {}
  );
  const view = owner.view()!;
  await expect(
    owner.run({ type: 'apply', document: {}, mode: 'add', id: view.job.id }, signal, vi.fn())
  ).rejects.toThrow('invalid');
  expect(view.job).not.toHaveProperty('source');
  expect(view.document.fragments[0]?.text).toBe('Sentence.');
  const apply = { type: 'apply', document: view.document, mode: 'add', id: view.job.id };
  await expect(owner.run({ ...apply, id: crypto.randomUUID() }, signal, () => {})).rejects.toThrow(
    'stale'
  );
  expect(commit).not.toHaveBeenCalled();
  await owner.run(apply, signal, () => {});
  await owner.run(apply, signal, () => {});
  expect(owner.view()?.accepted).toBe(true);
  expect(commit).toHaveBeenCalledOnce();
  expect(remote).toHaveBeenCalledOnce();
  await owner.run({ type: 'discard', id: view.job.id }, signal, vi.fn());
  expect(owner.view()).toBeFalsy();
  await expect(
    owner.run(
      { type: 'start', target: { kind: 'original' }, grouping: 'sentences', approved: {} },
      signal,
      vi.fn()
    )
  ).rejects.toThrow();
  await session.dispose();
});
