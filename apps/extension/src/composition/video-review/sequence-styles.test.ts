import { compositionTracks } from '../../features/video/review/montage/composition';
import { it, expect } from 'vitest';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { editSequence } from '../../features/video/review/montage/commands';
import { applySequenceChange, planSequenceEdit } from '../../features/video/review/montage/history';
import { updateQuickEditBackground } from '../../features/video/review/advanced/background';
import { parseSequenceOperation } from '../../features/video/review/montage/parser';
import { resolveAppearance } from '../../features/video/review/montage/appearance';
import { layerImageOperation } from './project-images';
import {
  inheritedAppearance,
  previewSequencePaint,
  styleCommand,
  styleItems,
} from './sequence-styles';

const id = () => crypto.randomUUID();
const trackId = 'screen';
const base = editSequence(sequenceFixture(), { kind: 'split', trackId, clipId: 'a1', time: 4 }, id);
const style = {
  id: 's',
  start: 2,
  end: 6,
  appearance: { background: { enabled: false as const }, windowHeader: null },
};
const one = editSequence(base, { kind: 'style', trackId, style, replace: false }, id);

it('edits the existing inspector interval across two clips, preserving inherit, off and split phase', () => {
  const split = editSequence(one, { kind: 'split-style', styleId: 's', time: 3, trackId }, id);
  const track = split.tracks[0]!;
  const items = styleItems(track);
  expect(items[1]).toMatchObject({
    inherit: { sourceFilters: true },
    start: 3,
    end: 6,
    visualAnchor: [{ start: 3, end: 6 }],
  });
  expect(styleCommand(track, items)).toBeNull();
  const next = items.map((item, index) => (index ? { ...item, end: 7 } : item));
  const moved = editSequence(split, styleCommand(track, next)!, id);
  expect(moved.tracks[0]!.styles[1]).toMatchObject({
    appearance: style.appearance,
    phaseIn: 1,
    end: 7,
  });
  expect(moved.tracks[0]!.clips).toEqual(base.tracks[0]!.clips);
  const removal = styleCommand(track, items.slice(1))!;
  const result = planSequenceEdit(split, removal, id)!;
  expect(result.after.tracks[0]!.styles).toHaveLength(1);
  expect(applySequenceChange(result.after, result.change, 'undo')).toEqual(split);
});

it('refuses private backgrounds and ignores legacy fills even before the first composition edit', () => {
  const background = updateQuickEditBackground({ enabled: false }, { enabled: true });
  const track = one.tracks[0]!;
  const clip = track.clips[0]!;
  for (const target of [{}, { clipId: clip.id }])
    expect(() =>
      editSequence(one, { kind: 'appearance', trackId, ...target, value: { background } }, id)
    ).toThrow('composition-background');
  expect(() =>
    editSequence(
      one,
      { kind: 'style', trackId, replace: false, style: { ...style, appearance: { background } } },
      id
    )
  ).toThrow('composition-background');
  const legacy = { ...track, appearance: { background } };
  expect(inheritedAppearance(legacy, 1).background.enabled).toBe(false);
  expect(
    resolveAppearance(legacy, { ...clip, appearance: { background } }, 1).appearance.background
      .enabled
  ).toBe(false);
  expect(legacy.appearance.background).toBe(background);
});

it('attaches an image to a composition point without changing the videos', () => {
  const point = {
    id: 'key',
    time: 3,
    transition: { type: 'none' as const, duration: 0 },
    items: [],
    background: { enabled: false as const },
  };
  const sequence = { ...one, composition: { initial: { items: [] }, points: [point] } };
  const target = { compositionId: point.id };
  const operation = layerImageOperation(sequence, target, 'project-image');
  expect(parseSequenceOperation(JSON.parse(JSON.stringify(operation)))).toBeTruthy();
  const result = applySequenceChange(sequence, operation.change, 'redo');
  expect(result.composition?.points[0]?.background).toMatchObject({ assetId: 'project-image' });
  expect(result.tracks).toEqual(sequence.tracks);
  expect(applySequenceChange(result, operation.change, 'undo')).toEqual(sequence);
  expect(() => layerImageOperation(one, target, 'late')).toThrow('stale');
});

it('previews just the requested window until its owner changes, never mutating a saved placement', () => {
  const original = base.tracks[0]!;
  const pose = { ...original.position, layout: { kind: 'window' as const } };
  const key = { ...pose, id: 'key', time: 4, transition: { type: 'none' as const, duration: 0 } };
  const track = { ...original, position: pose, positions: [key] };
  const sequence = { ...base, tracks: [track] };
  const placement = { x: 0.4, y: 0.3, width: 0.25, height: 0.25 };
  const preview = previewSequencePaint(sequence, { track, placement });
  expect(preview.tracks[0]!.position.placement).toEqual(placement);
  expect(preview.tracks[0]!.positions[0]).toBe(key);
  const point = previewSequencePaint(sequence, { track, placement, keyId: key.id });
  expect(point.tracks[0]!.position).toBe(pose);
  expect(point.tracks[0]!.positions[0]!.placement).toEqual(placement);
  expect(previewSequencePaint(point, { track, placement })).toBe(point);
  expect(track.positions[0]).toBe(key);
});

it('applies track defaults across clips and preserves existing clip overrides', () => {
  const header = {
    kind: 'application',
    style: 'macos',
    theme: 'dark',
    title: 'Demo',
    url: '',
    faviconEnabled: false,
  } as const;
  const configured = editSequence(
    base,
    {
      kind: 'appearance',
      trackId,
      value: { background: { enabled: false }, windowHeader: header },
    },
    id
  );
  const track = configured.tracks[0]!;
  expect(inheritedAppearance(track, 1).windowHeader).toEqual(header);
  expect(inheritedAppearance(track, 5).windowHeader).toEqual(header);
  const legacy = {
    ...track,
    clips: track.clips.map((clip, index) =>
      index ? { ...clip, appearance: { windowHeader: null } } : clip
    ),
  };
  expect(inheritedAppearance(legacy, 1).windowHeader).toEqual(header);
  expect(inheritedAppearance(legacy, 5).windowHeader).toBeUndefined();
});

it('previews virtual window geometry only on the captured scene and preserves real tracks', () => {
  const original = base.tracks[0]!;
  const placement = { x: 0.1, y: 0.25, width: 0.3, height: 0.4 };
  const position = { ...original.position, layout: { kind: 'window' as const } };
  const items = [{ id: 'slot', position }];
  const points = [
    { id: 'key', time: 1, items, transition: { type: 'none' as const, duration: 0 } },
  ];
  const sequence = { ...base, composition: { slots: ['slot'], initial: { items }, points } };
  const track = compositionTracks(sequence).at(-1)!;
  const gesture = { basis: sequence, track, placement };
  const moved = previewSequencePaint(sequence, gesture);
  expect(moved.tracks).toBe(sequence.tracks);
  expect(moved.composition?.initial.items[0]?.position?.placement).toEqual(placement);
  const keyed = previewSequencePaint(sequence, { ...gesture, keyId: 'key' });
  expect(keyed.composition?.points[0]?.items[0]?.position?.placement).toEqual(placement);
  expect(previewSequencePaint(moved, gesture)).toBe(moved);
  expect(previewSequencePaint(sequence, { ...gesture, keyId: 'missing' })).toBe(sequence);
  expect(previewSequencePaint(sequence, { track: original, placement })).toBe(sequence);
  expect(previewSequencePaint(sequence, { track: original, placement, keyId: 'missing' })).toBe(
    sequence
  );
  expect(previewSequencePaint(sequence, undefined)).toBe(sequence);
});
