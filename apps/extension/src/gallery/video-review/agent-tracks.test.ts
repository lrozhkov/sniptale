import { expect, it, vi } from 'vitest';
import { createTextTakeBatchFixture } from '../../workflows/video-review/text-take-batch.test-support';
import { inspectTracks } from './agent-tracks';

it('reads a stable text address and returns detached values', async () => {
  const { session } = createTextTakeBatchFixture();
  try {
    const state = session.getSnapshot();
    const catalog = await inspectTracks(state, {
      type: 'tracks.read',
      catalog: { kind: 'audio-effects' },
    });
    expect(catalog.value).toMatchObject({
      maxEffects: 8,
      effects: expect.arrayContaining([
        expect.objectContaining({
          kind: 'eq',
          parameters: expect.arrayContaining([
            expect.objectContaining({ key: 'gain', min: -24, max: 24 }),
          ]),
        }),
      ]),
    });
    expect(JSON.stringify(catalog.value)).not.toContain('sha256');
    const read = (id: string) =>
      inspectTracks(state, { type: 'tracks.read', catalog: { kind: 'objects', id } });
    const id = 'text/fragments/@text-0';
    const { value } = await read(id);
    expect(value).toMatchObject({ id, value: { text: 'Narration 0' } });
    expect(value).toMatchObject({
      properties: expect.arrayContaining([
        expect.objectContaining({ path: ['text'], animation: 'none' }),
      ]),
    });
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
it('refuses arbitrary references, outside-trim and unretained audio before decoding beats', async () => {
  const { session } = createTextTakeBatchFixture();
  try {
    const state = session.getSnapshot();
    const clip = {
      id: 'song',
      assetId: 'project-asset:music',
      sourceOffset: 3,
      duration: 5,
      timelineStart: 0,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    };
    state.document.advancedContent.audio.music = [clip];
    state.snapshot.workspace.advanced.ui.tracks.music = true;
    const retained = vi.fn(async () => false);
    const read = (id: string, start: number) =>
      inspectTracks(
        state,
        { type: 'tracks.read', catalog: { kind: 'beats', id, start } },
        { signal: new AbortController().signal, retained }
      );
    const id = 'audio/music/@song';
    await expect(read('project-asset:music', 4)).rejects.toThrow('missing-item');
    await expect(read(id, 2)).rejects.toThrow('invalid-range');
    await expect(read(id, 8)).rejects.toThrow('invalid-range');
    expect(retained).not.toHaveBeenCalled();
    await expect(read(id, 3)).rejects.toThrow('missing-item');
    expect(retained).toHaveBeenCalledWith(clip.assetId);
  } finally {
    await session.dispose();
  }
});
