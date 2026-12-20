import { it, expect } from 'vitest';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { editSequence } from '../../features/video/review/montage/commands';
import { applySequenceChange, planSequenceEdit } from '../../features/video/review/montage/history';
import { updateQuickEditBackground } from '../../features/video/review/advanced/background';
import { parseSequenceOperation } from '../../features/video/review/montage/parser';
import { resolveAppearance } from '../../features/video/review/montage/appearance';
import { layerImageOperation, sequenceBackgroundOperation } from './project-images';
import {
  clipFamily,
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

it('attaches a background only to the same style, refuses removal and restores external intervals', () => {
  const operation = sequenceBackgroundOperation(one, 's', 'project-image');
  const changed = applySequenceChange(one, operation.change, 'redo');
  const replaced = editSequence(
    changed,
    {
      kind: 'style',
      trackId,
      style: { id: 'section', start: 3, end: 5, appearance: {} },
      replace: true,
    },
    id
  );
  expect(replaced.tracks[0]!.styles.map((item) => [item.start, item.end])).toEqual([
    [2, 3],
    [3, 5],
    [5, 6],
  ]);
  for (const item of replaced.tracks[0]!.styles)
    expect(item.appearance.background).toMatchObject({ assetId: 'project-image' });
  expect(() => sequenceBackgroundOperation(base, 's', 'late')).toThrow('stale');
  expect(() => applySequenceChange(base, operation.change, 'redo')).toThrow();
});

it('inherits a layer independently of the project, restores its clip override and confines the preview', () => {
  const background = updateQuickEditBackground(
    { enabled: false },
    { enabled: true, type: 'solid', color: '#bc3472' }
  );
  const updated = editSequence(one, { kind: 'appearance', trackId, value: { background } }, id);
  const track = updated.tracks[0]!;
  const clip = track.clips[0]!;
  expect(inheritedAppearance(track, 1).background).toEqual(background);
  expect(resolveAppearance(track, clip, 3).appearance.background).toEqual({ enabled: false });
  const local = editSequence(
    updated,
    {
      kind: 'appearance',
      trackId,
      clipId: clip.id,
      value: { background: { enabled: false }, sourceFilters: null },
    },
    id
  );
  const owner = local.tracks[0]!;
  expect(inheritedAppearance(owner, 1).background.enabled).toBe(false);
  expect(inheritedAppearance(owner, 5).background).toEqual(background);
  const preview = previewSequencePaint(local, { track: owner, clipId: clip.id, background });
  expect(preview.tracks[0]!.clips[0]!.appearance?.background).toEqual(background);
  expect(local.tracks[0]!.clips[0]!.appearance?.background).toEqual({ enabled: false });
  expect(previewSequencePaint(updated, { track: owner, clipId: clip.id, background })).toBe(
    updated
  );
  const value = clipFamily(owner, owner.clips[0]!, 'background', true);
  expect(value).toEqual({ sourceFilters: null });
  const plan = planSequenceEdit(
    local,
    { kind: 'appearance', trackId, clipId: clip.id, value },
    id
  )!;
  expect(inheritedAppearance(plan.after.tracks[0]!, 1).background).toEqual(background);
  expect(applySequenceChange(plan.after, plan.change, 'undo')).toEqual(local);
});

it('attaches an image only to its addressed layer, with stored validation and lock admission', () => {
  const operation = layerImageOperation(one, { trackId }, 'project-image');
  const parsed = parseSequenceOperation(JSON.parse(JSON.stringify(operation)));
  expect(parsed).toBeTruthy();
  const result = applySequenceChange(one, operation.change, 'redo');
  expect(result.tracks[0]?.appearance.background).toMatchObject({ assetId: 'project-image' });
  expect(result.tracks[0]?.clips).toEqual(one.tracks[0]!.clips);
  expect(result.tracks[0]?.styles).toEqual(one.tracks[0]!.styles);
  expect(() => layerImageOperation(one, { trackId, clipId: 'missing' }, 'image')).toThrow('stale');
  const locked = editSequence(one, { kind: 'lock', trackId, locked: true }, id);
  expect(() => layerImageOperation(locked, { trackId }, 'image')).toThrow('track-locked');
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

it('previews the clip, the track and the style without changing one another', () => {
  const track = one.tracks[0]!,
    clip = track.clips[0]!;
  const background = updateQuickEditBackground(track.appearance.background, { enabled: true });
  for (const family of ['sourceFilters', 'windowHeader'] as const) {
    const own = clipFamily(track, clip, family, false);
    expect(own[family]).toEqual(track.appearance[family] ?? null);
    expect(clipFamily(track, { ...clip, appearance: own }, family, true)).toEqual({});
  }
  const layer = previewSequencePaint(one, { track, background }).tracks[0]!;
  expect(layer.appearance.background).toEqual(background);
  expect(layer.clips).toBe(track.clips);
  const changed = previewSequencePaint(one, { track, clipId: clip.id, background }).tracks[0]!;
  expect(changed.clips[0]?.appearance?.background).toEqual(background);
  expect(changed.clips[1]).toBe(track.clips[1]);
  const styled = previewSequencePaint(one, { track, styleId: 's', background }).tracks[0]!;
  expect(styled.styles[0]?.appearance.background).toEqual(background);
  expect(styled.appearance).toBe(track.appearance);
});
