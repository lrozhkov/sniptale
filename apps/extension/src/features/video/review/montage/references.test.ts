import { differenceOfSequence } from './change';
import { expect, it } from 'vitest';
import type { QuickEditBackgroundSettings } from '../advanced/types';
import { sequenceDuration } from './clock';
import { createSequence } from './clips';
import type { SequenceCommand } from './commands';
import { applySequenceChange, planSequenceEdit, type SequenceChange } from './history';
import type { ReviewSequence, SequenceSource } from './model';
import { collectSequenceReferences, remapSequenceReferences } from './references';
import { sequenceFixture } from './test-support';

const trackId = 'screen';

function author(initial: ReviewSequence) {
  const history: SequenceChange[] = [];
  let serial = 0;
  let current = initial;
  function edit(command: SequenceCommand) {
    const next = planSequenceEdit(current, command, () => 'new-' + ++serial)!;
    history.push(next.change);
    current = next.after;
    return current;
  }
  return { edit, history };
}

function copy(kind: string, id: string) {
  return `${kind}-copy-${id}`;
}

const original: SequenceSource = {
  ...sequenceFixture().sources[0]!,
  id: 'A',
  assetId: 'A',
  mediaId: 'A',
  recording: { id: 'A', groupId: 'screen', role: 'display', sharedAudioId: 'A' },
};
const baseline = createSequence(original, { trackId, clipId: 'a1', occurrenceId: 'first' });
const second: SequenceSource = {
  ...sequenceFixture(4).sources[0]!,
  id: 'B',
  assetId: 'bytes-B',
  mediaId: 'B',
};

it('separates Gallery counts from baseline, undo and redo retention through A B A to B', () => {
  const { edit, history } = author(baseline);
  const insert = { kind: 'insert', trackId, ripple: true, newTrack: false } as const;
  const ab = edit({ ...insert, source: second, time: 12 });
  const aba = edit({ ...insert, source: original, time: 16 });
  const last = aba.tracks[0]!.clips[2]!;
  const shortened = edit({ kind: 'remove', trackId, clipId: last.id, ripple: true });
  const onlyB = edit({ kind: 'remove', trackId, clipId: 'a1', ripple: true });
  const states = [baseline, ab, aba, shortened, onlyB];
  expect(states.map((state) => sequenceDuration(state))).toEqual([12, 16, 28, 16, 4]);
  expect(aba.sources).toHaveLength(2);
  expect(last.occurrenceId).not.toBe('first');
  expect(collectSequenceReferences(aba).active).toEqual(
    new Map([
      ['A', { clips: 2, sounds: 0 }],
      ['B', { clips: 1, sounds: 0 }],
    ])
  );
  const undone = collectSequenceReferences(baseline, baseline, history);
  expect(undone.active.has('B')).toBe(false);
  expect(undone.retained.asset.get('bytes-B')).toEqual(new Set(['after:0']));
  const retained = collectSequenceReferences(onlyB, baseline, history);
  expect(retained.active).toEqual(new Map([['B', { clips: 1, sounds: 0 }]]));
  expect(retained.retained.media.get('A')).toEqual(new Set(['baseline', 'before:3']));
  expect(retained.retained.asset.size).toBe(2);
  expect(retained.retained.recording.has('A')).toBe(true);
  expect(retained.retained.group.has('screen')).toBe(true);
  expect(collectSequenceReferences(onlyB, onlyB).retained.asset.has('A')).toBe(false);

  const transferred = structuredClone(history.map((step) => remapSequenceReferences(step, copy)));
  let current = remapSequenceReferences(onlyB, copy);
  for (let index = transferred.length - 1; index >= 0; index--) {
    current = applySequenceChange(current, transferred[index]!, 'undo');
    expect(current).toEqual(remapSequenceReferences(states[index]!, copy));
  }
  expect(current.sources[0]).toMatchObject({
    id: 'A',
    assetId: 'asset-copy-A',
    mediaId: 'media-copy-A',
    recording: { id: 'recording-copy-A', groupId: 'group-copy-screen', sharedAudioId: 'A' },
  });
  for (const [index, step] of transferred.entries()) {
    current = applySequenceChange(current, step, 'redo');
    expect(current).toEqual(remapSequenceReferences(states[index + 1]!, copy));
    expect(current.tracks[0]!.clips).toEqual(states[index + 1]!.tracks[0]!.clips);
  }
  expect(current.sources[0]?.assetId).toBe('asset-copy-bytes-B');
  expect(history[3]!.sources?.before[0]).toEqual(original);
});

it.each(['music', 'voiceover'] as const)(
  'retains the independent %s after its only video was removed',
  (lane) => {
    const { edit, history } = author(baseline);
    const detached = edit({ kind: 'detach', trackId, clipId: 'a1', lane });
    expect(collectSequenceReferences(detached).active.get('A')).toEqual({ clips: 1, sounds: 1 });
    const onlySound = edit({ kind: 'delete-track', trackId });
    expect(onlySound.tracks).toEqual([]);
    const refs = collectSequenceReferences(onlySound);
    expect(refs.active.get('A')).toEqual({ clips: 0, sounds: 1 });
    expect([...refs.retained.asset.keys()]).toEqual(['A']);
    const restored = history.reduce(
      (state, change) => applySequenceChange(state, remapSequenceReferences(change, copy), 'redo'),
      remapSequenceReferences(baseline, copy)
    );
    expect(restored.sounds[0]).toMatchObject({ sourceId: 'A', lane });
    expect(restored.sources[0]?.assetId).toBe('asset-copy-A');
  }
);

function image(assetId: string): QuickEditBackgroundSettings {
  return {
    enabled: true,
    type: 'image',
    assetId,
    imageFit: 'cover',
    layout: { padding: 8, cornerRadius: 2 },
  };
}

it('maps active and remembered images including a style only reachable through a collapsed cut', () => {
  const track = baseline.tracks[0]!;
  const decorated: ReviewSequence = {
    ...baseline,
    tracks: [
      {
        ...track,
        appearance: { background: image('layer') },
        clips: [
          {
            ...track.clips[0]!,
            appearance: {
              background: {
                enabled: false,
                rememberedImage: { assetId: 'remembered', imageFit: 'cover' },
              },
            },
          },
        ],
      },
    ],
  };
  // Legacy projects can still contain private images in history.
  const styled: ReviewSequence = {
    ...decorated,
    tracks: [
      {
        ...decorated.tracks[0]!,
        styles: [{ id: 'poster', start: 3, end: 4, appearance: { background: image('poster') } }],
      },
    ],
  };
  const { edit, history } = author(styled);
  history.push(differenceOfSequence(decorated, styled));
  const cut = edit({ kind: 'cut', trackId, range: { start: 2, end: 5 }, mode: 'ripple' });
  expect(cut.tracks[0]!.styles).toEqual([]);
  const refs = collectSequenceReferences(cut, decorated, history);
  expect(refs.active.get('A')?.clips).toBe(2);
  expect(refs.retained.projectAsset.get('poster')).toEqual(
    new Set(['current', 'after:0', 'before:1', 'after:1'])
  );
  const copyCut = remapSequenceReferences(cut, copy);
  expect(collectSequenceReferences(copyCut).retained.projectAsset).toEqual(
    new Map(
      ['layer', 'remembered', 'poster'].map((key) => [
        copy('projectAsset', key),
        new Set(['current']),
      ])
    )
  );
  expect([...collectSequenceReferences(copyCut).retained.asset.keys()]).toEqual(['asset-copy-A']);
  const step = remapSequenceReferences(history[1]!, copy);
  const undo = applySequenceChange(copyCut, step, 'undo');
  expect(undo).toEqual(remapSequenceReferences(styled, copy));
  expect(applySequenceChange(undo, step, 'redo')).toEqual(copyCut);
  const hidden = edit({ kind: 'visibility', trackId, visible: false });
  const removed = edit({ kind: 'delete-track', trackId });
  const retained = collectSequenceReferences(removed, decorated, history);
  expect(retained.retained.projectAsset.get('layer')).toEqual(
    new Set(['baseline', 'before:2', 'after:2', 'before:3'])
  );
  const returnTrack = applySequenceChange(
    remapSequenceReferences(removed, copy),
    remapSequenceReferences(history[3]!, copy),
    'undo'
  );
  expect(returnTrack).toEqual(remapSequenceReferences(hidden, copy));
  const previous = applySequenceChange(
    returnTrack,
    remapSequenceReferences(history[2]!, copy),
    'undo'
  );
  expect(previous).toEqual(copyCut);
  expect(() =>
    remapSequenceReferences(history[3]!, (kind, id) =>
      id === 'poster' ? undefined : copy(kind, id)
    )
  ).toThrow('missing-projectAsset-mapping');
  expect(collectSequenceReferences(cut).retained.projectAsset.has('poster')).toBe(true);
});

it('distinguishes file bytes from a background reference with an identical literal ID', () => {
  const assetId = 'project-asset:poster';
  const input = {
    ...baseline,
    sources: [{ ...original, assetId }],
    tracks: [{ ...baseline.tracks[0]!, appearance: { background: image(assetId) } }],
  };
  const refs = collectSequenceReferences(input);
  expect(refs.retained.asset.has(assetId)).toBe(true);
  expect(refs.retained.projectAsset.has(assetId)).toBe(true);
  const output = remapSequenceReferences(input, (kind, id) => {
    if (kind === 'asset') return 'file-44';
    if (kind === 'projectAsset') return 'project-asset:cover';
    return id;
  });
  expect(output.sources[0]?.assetId).toBe('file-44');
  expect(output.tracks[0]?.appearance.background).toEqual(image('project-asset:cover'));
});

it('keeps hidden material available without publishing additional Gallery clips', () => {
  const { edit } = author(baseline);
  const muted = edit({ kind: 'visibility', trackId, visible: false });
  expect(collectSequenceReferences(muted).active.get('A')?.clips).toBe(1);
  const hidden = edit({ kind: 'cut', trackId, range: { start: 0, end: 12 }, mode: 'background' });
  const refs = collectSequenceReferences(hidden);
  expect(refs.active.size).toBe(0);
  expect(refs.retained.asset.has('A')).toBe(true);
});

it('retains an uncatalogued file without fabricating a media ID', () => {
  const { mediaId: _mediaId, ...source } = original;
  const sequence = { ...baseline, sources: [source] };
  expect(collectSequenceReferences(sequence).active.size).toBe(0);
  const transferred = remapSequenceReferences(sequence, copy);
  expect(transferred.sources[0]).not.toHaveProperty('mediaId');
  expect(transferred.sources[0]?.assetId).toBe('asset-copy-A');
  expect(() => collectSequenceReferences({ ...baseline, sources: [] })).toThrow('missing-source');
});

it.each(['asset', 'media', 'recording', 'group'])(
  'refuses incomplete %s mapping without changing input',
  (missing) => {
    const before = structuredClone(baseline);
    expect(() =>
      remapSequenceReferences(baseline, (kind, id) =>
        kind === missing ? undefined : copy(kind, id)
      )
    ).toThrow(`missing-${missing}-mapping`);
    expect(baseline).toEqual(before);
  }
);
