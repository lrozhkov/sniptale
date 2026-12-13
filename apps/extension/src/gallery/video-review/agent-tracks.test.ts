import { expect, it } from 'vitest';
import { createTextTakeBatchFixture } from '../../workflows/video-review/text-take-batch.test-support';
import { inspectTracks } from './agent-tracks';

it('reads a stable text address and returns detached values', async () => {
  const { session } = createTextTakeBatchFixture();
  try {
    const state = session.getSnapshot();
    const read = (id: string) =>
      inspectTracks(state, { type: 'tracks.read', catalog: { kind: 'objects', id } });
    const id = 'text/fragments/@text-0';
    const { value } = await read(id);
    expect(value).toMatchObject({ id, value: { text: 'Narration 0' } });
    if (
      value &&
      typeof value === 'object' &&
      'value' in value &&
      value.value &&
      typeof value.value === 'object'
    )
      Reflect.set(value.value, 'text', 'changed');
    expect(await read(id)).toMatchObject({ value: { value: { text: 'Narration 0' } } });
    await expect(read('text/fragments/0')).rejects.toThrow('missing-item');
  } finally {
    await session.dispose();
  }
});
