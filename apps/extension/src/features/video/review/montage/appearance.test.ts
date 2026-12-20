import { expect, it } from 'vitest';
import { createSourceImageFilter } from '../../../image-filters/contract';
import { createGlTransitionSelection } from '../../project/transition/gl-catalog';
import type { QuickEditBackgroundSettings, QuickEditWindowHeader } from '../advanced/types';
import {
  createTrackJoinSampler,
  resolveAppearance,
  retainValidJoins,
  setJoin,
  setStyle,
  splitStyle,
} from './appearance';
import { cutMaterial, divideClip, restoreMaterial } from './clips';
import type { SequenceStyle, SequenceTrack } from './model';
import { sequenceFixture } from './test-support';

function sampleJoin(value: SequenceTrack, time: number) {
  return createTrackJoinSampler(value)(time);
}

const track = sequenceFixture(20).tracks[0]!;
const clip = track.clips[0]!;
const joined = divideClip(
  divideClip(track, 'a1', 5, () => 'middle'),
  'middle',
  15,
  () => 'last'
);
const dissolve = { type: 'dissolve' as const, before: 0.4, after: 0.4 };
const header: QuickEditWindowHeader = {
  kind: 'application',
  style: 'macos',
  theme: 'dark',
  title: 'Demo',
  url: '',
  faviconEnabled: false,
};
const filters = { version: 1 as const, filters: [createSourceImageFilter('blur', 'blur')] };
const fill: QuickEditBackgroundSettings = {
  enabled: true,
  type: 'solid',
  color: '#334455',
  layout: { padding: 32, cornerRadius: 16 },
};
const style: SequenceStyle = {
  id: 'style',
  start: 4,
  end: 11,
  appearance: { background: fill, windowHeader: header },
  enter: { type: 'dissolve', duration: 5 },
  exit: { type: 'fade-black', duration: 5 },
};

function styledTrack() {
  const first = setStyle(
    joined,
    { id: 'first', start: 0, end: 3, appearance: { sourceFilters: null } },
    () => 'a'
  );
  const second = setStyle(first, style, () => 'b');
  return setStyle(
    second,
    { id: 'last', start: 12, end: 18, appearance: { background: fill } },
    () => 'c'
  );
}

it('splits a style through a join without changing any clip, transition or effect phase', () => {
  const source = setJoin(styledTrack(), 'a1', 'middle', dissolve);
  const split = splitStyle(source, 'style', 8, () => 'tail');
  expect(split.styles.map(({ id, start, end }) => [id, start, end])).toEqual([
    ['first', 0, 3],
    ['style', 4, 8],
    ['tail', 8, 11],
    ['last', 12, 18],
  ]);
  expect(split.joins).toBe(source.joins);
  expect(split.clips).toBe(source.clips);
  const cut = divideClip(split, 'middle', 9, () => 'clip');
  expect(cut.styles).toBe(split.styles);
  for (const time of [4, 4.9, 5, 6, 7.5, 7.99999, 8, 9.5, 10.999, 11]) {
    const current = time < 5 ? joined.clips[0]! : joined.clips[1]!;
    expect(resolveAppearance(split, current, time).transition).toEqual(
      resolveAppearance(source, current, time).transition
    );
  }
  expect(resolveAppearance(split, clip, 4).transition?.progress).toBe(0);
  expect(resolveAppearance(split, clip, 8).style?.id).toBe('tail');
  expect(resolveAppearance(split, clip, 8).transition?.progress).toBeCloseTo(1 / 7, 9);
  expect(resolveAppearance(split, clip, 11).style).toBeUndefined();
  const stretched = setStyle(split, { ...split.styles[2]!, end: 12 }, () => 'unused');
  expect(stretched.styles[2]?.end).toBe(12);
  expect(split.styles[2]?.end).toBe(11);
});

it('requires explicit replacement and retains both flanks, inheritance, and animation clock', () => {
  const base = styledTrack();
  const patch = {
    id: 'patch',
    start: 6,
    end: 9,
    appearance: { background: { enabled: false as const } },
  };
  expect(() => setStyle(base, patch, () => 'suffix')).toThrow('style-occupied');
  const changed = setStyle(base, patch, () => 'suffix', true);
  expect(changed.styles.slice(1, 4).map(({ id, start, end }) => [id, start, end])).toEqual([
    ['style', 4, 6],
    ['patch', 6, 9],
    ['suffix', 9, 11],
  ]);
  expect(changed.styles[2]).toMatchObject({ phaseIn: 2, phaseOut: 2 });
  const current = { ...base.clips[1]!, appearance: { sourceFilters: filters } };
  for (const time of [5, 6, 7, 8, 9, 10]) {
    const resolved = resolveAppearance(changed, current, time);
    expect(resolved.transition?.progress).toBe(
      resolveAppearance(base, current, time).transition?.progress
    );
    expect(resolved.appearance).toEqual({
      windowHeader: header,
      sourceFilters: filters,
      background: { enabled: false },
    });
  }
  expect(base.styles).toHaveLength(3);
  expect(changed.styles[2]?.appearance).not.toHaveProperty('sourceFilters');
});

it('resolves inherited and disabled families separately across gaps and two existing styles', () => {
  const source = {
    ...styledTrack(),
    appearance: { background: fill, windowHeader: header, sourceFilters: filters },
  };
  const current = { ...clip, appearance: { windowHeader: null } };
  let id = 0;
  const changed = setStyle(
    source,
    {
      id: 'patch',
      start: 1,
      end: 7,
      appearance: { background: { enabled: false } },
    },
    () => 'part-' + ++id,
    true
  );
  expect(changed.styles.map((item) => [item.start, item.end])).toEqual([
    [0, 1],
    [1, 3],
    [3, 4],
    [4, 7],
    [7, 11],
    [12, 18],
  ]);
  expect(resolveAppearance(changed, current, 1).appearance).toEqual({
    background: { enabled: false },
  });
  expect(resolveAppearance(changed, current, 3).appearance).toEqual({
    background: { enabled: false },
    sourceFilters: filters,
  });
  expect(resolveAppearance(changed, current, 4).appearance.windowHeader).toBe(header);
  expect(resolveAppearance(changed, current, 11).appearance).toEqual({
    background: { enabled: false },
    sourceFilters: filters,
  });
});

it('retains the original neighbours when a split occurs during an edge animation', () => {
  const source = styledTrack();
  const previous = { ...source.styles[0]!, end: 4, appearance: { background: fill } };
  const following = { ...source.styles[2]!, start: 11, appearance: { sourceFilters: filters } };
  const adjacent = setStyle(
    setStyle(source, previous, () => 'a'),
    following,
    () => 'b'
  );
  const split = splitStyle(
    splitStyle(adjacent, 'style', 5, () => 'b'),
    'b',
    10,
    () => 'c'
  );
  const middle = joined.clips[1]!;
  expect(resolveAppearance(split, middle, 5.1).transition?.from).toEqual({
    background: { enabled: false },
  });
  expect(resolveAppearance(split, middle, 9.9).transition?.to).toEqual({
    background: { enabled: false },
    sourceFilters: filters,
  });
  expect(() => setStyle(source, { ...style, end: 13 }, () => 'unused')).toThrow('style-occupied');
});

it('refuses locked, invalid or ambiguous style operations without modifying the track', () => {
  const source = styledTrack();
  const locked = { ...source, locked: true };
  expect(() => splitStyle(locked, 'style', 5, () => 'tail')).toThrow('track-locked');
  expect(() => setStyle(locked, style, () => 'unused')).toThrow('track-locked');
  expect(() => splitStyle(source, 'missing', 5, () => 'tail')).toThrow('missing-style');
  expect(() => splitStyle(source, 'style', 4, () => 'tail')).toThrow('style-split');
  expect(() => splitStyle(source, 'style', 7, () => 'first')).toThrow('style-id');
  expect(() => splitStyle(source, 'style', 7, () => '  ')).toThrow('style-id');
  expect(() => setStyle(source, { ...style, end: NaN }, () => 'unused')).toThrow('style-range');
  expect(() =>
    setStyle(source, { ...style, enter: { type: 'dissolve', duration: 0 } }, () => 'unused')
  ).toThrow('style-transition');
  expect(source.styles).toHaveLength(3);
});

it('allows a join over a collapsed cut, but drops it on restoration or a gap', () => {
  const [left, , last] = joined.clips;
  const range = { start: 5, end: 15 };
  const trackWithCut = cutMaterial(joined, range, 'ripple', () => 'cut');
  const result = setJoin(trackWithCut, 'a1', 'last', dissolve);
  expect(sampleJoin(result, 5)?.right.address).toEqual({ clipId: 'last', sourceTime: 15 });
  expect(retainValidJoins(result)).toBe(result);
  expect(retainValidJoins(restoreMaterial(result, 'cut')).joins).toEqual([]);
  const gap = { ...result, clips: [left!, { ...last!, start: 5.01 }] };
  expect(retainValidJoins(gap).joins).toEqual([]);
  expect(sampleJoin(gap, 5)).toBeNull();
  expect(() => setJoin(gap, 'a1', 'last', dissolve)).toThrow('join-unavailable');
  expect(() => setJoin(joined, 'a1', 'last', dissolve)).toThrow('join-unavailable');
  expect(() => setJoin(joined, 'middle', 'a1', dissolve)).toThrow('join-unavailable');
  const background = cutMaterial(joined, range, 'background', () => 'bg');
  expect(() => setJoin(background, 'a1', 'middle', dissolve)).toThrow('join-unavailable');
});

it('keeps a trimmed outgoing frame inside the physical source even after rounding', () => {
  const left = { ...clip, sourceStart: 100, sourceEnd: 105 };
  const right = { ...clip, id: 'b', start: 5 };
  const result = setJoin({ ...track, clips: [left, right] }, 'a1', 'b', dissolve);
  expect(sampleJoin(result, 5)!.left.address.sourceTime).toBeLessThan(105);
});

it.each([0.1, 1.3])('keeps a decimal split adjacent after a trim at %s', (sourceStart) => {
  const trimmed = { ...track, clips: [{ ...clip, sourceStart }] };
  const split = divideClip(trimmed, 'a1', 0.2, () => 'b');
  const result = setJoin(split, 'a1', 'b', { ...dissolve, before: 0.1 });
  const at = sampleJoin(result, 0.2)!;
  expect(at.blend.beforeSeam).toBe(false);
  expect(at.left.address.clipId).toBe('a1');
  expect(at.right.address.clipId).toBe('b');
  expect(at.left.address.sourceTime).toBeLessThan(sourceStart + 0.2);
  expect(at.right.address.sourceTime).toBe(sourceStart + 0.2);
});

it('evaluates a half-open seam on two different physical clocks without rewriting either clip', () => {
  const left = { ...clip, sourceEnd: 10, rate: 2 as const };
  const right = {
    ...clip,
    sourceId: 'B',
    id: 'b',
    occurrenceId: 'second',
    start: 5,
    sourceStart: 10,
    rate: 0.5 as const,
  };
  const source = { ...track, clips: [left, right] };
  expect(sampleJoin(source, 5)).toBeNull();
  const result = setJoin(source, 'a1', 'b', dissolve);
  expect(sampleJoin(result, 4.6 - 1e-10)).toBeNull();
  expect(sampleJoin(result, 4.6)?.blend.incoming).toBe(0);
  const before = sampleJoin(result, 4.75)!;
  expect(before.left.address.sourceTime).toBe(9.5);
  expect(before.right.address.sourceTime).toBe(10);
  expect(before.join.settings.scope).toBeUndefined();
  const at = sampleJoin(result, 5)!;
  expect(at.blend.beforeSeam).toBe(false);
  expect(at.blend.incoming).toBeCloseTo(0.5, 9);
  expect(at.left.address.sourceTime).toBeLessThan(10);
  expect(at.right.clip.sourceId).toBe('B');
  expect(sampleJoin(result, 5.25)?.right.address.sourceTime).toBe(10.125);
  expect(sampleJoin(result, 5.4)).toBeNull();
  const changed = setJoin(result, 'a1', 'b', { ...dissolve, before: 0, scope: 'video' });
  expect(changed.joins).toHaveLength(1);
  expect(sampleJoin(changed, 4.99)).toBeNull();
  expect(sampleJoin(changed, 5)?.join.settings.scope).toBe('video');
  expect(sampleJoin(changed, 5)?.blend.incoming).toBe(0);
  expect(setJoin(changed, 'a1', 'b', null)).toEqual(source);
  expect(result.clips).toBe(source.clips);
});

it('samples the same held frame on both sides of a lossless split and respects GL easing', () => {
  const hold = {
    id: 'hold',
    at: 5,
    frameTime: 4.96,
    frameDuration: 0.04,
    duration: 2,
    shiftAudio: true,
    shiftCamera: false,
  };
  const cut = divideClip({ ...track, clips: [{ ...clip, holds: [hold] }] }, 'a1', 6, () => 'part');
  const result = setJoin(cut, 'a1', 'part', {
    type: 'gl',
    selection: createGlTransitionSelection('Accordion')!,
    easing: 'EASE_IN_OUT',
    scope: 'video',
    before: 1,
    after: 1,
  });
  const sample = sampleJoin(result, 5.5)!;
  expect(sample.left.address).toMatchObject({
    sourceTime: 4.96,
    hold: { id: 'hold', offset: 0.5 },
  });
  expect(sample.right.address).toMatchObject({ sourceTime: 4.96, hold: { offset: 0 } });
  expect(sample.blend.incoming).toBe(0.0625);
  expect(sampleJoin(result, 6.5)?.right.address.hold?.offset).toBe(0.5);
});

it('refuses a short side, conflicting windows, invalid settings and locked targets', () => {
  const adjacent = setJoin(joined, 'a1', 'middle', { ...dissolve, after: 7 });
  const setLast = (value: SequenceTrack, before: number) =>
    setJoin(value, 'middle', 'last', { ...dissolve, before });
  expect(setLast(adjacent, 3).joins).toHaveLength(2);
  expect(() => setLast(adjacent, 3.1)).toThrow('join-unavailable');
  expect(() => setLast(joined, 11)).toThrow('join-unavailable');
  expect(() => setLast(joined, NaN)).toThrow('join-settings');
  expect(() => setJoin(joined, 'a1', 'middle', { ...dissolve, before: 0, after: 0 })).toThrow(
    'join-settings'
  );
  expect(() => setLast({ ...joined, locked: true }, 2)).toThrow('track-locked');
  expect(() => setJoin(joined, 'a1', 'middle', null)).toThrow('missing-join');
  const trimmed = { ...joined.clips[1]!, sourceEnd: 6 };
  expect(retainValidJoins({ ...adjacent, clips: [joined.clips[0]!, trimmed] }).joins).toEqual([]);
});

it('bypasses track, clip and interval styling together without losing the authored transition', () => {
  const value = {
    ...styledTrack(),
    appearance: { background: { enabled: false as const }, windowHeader: header },
  };
  const current = { ...clip, appearance: { sourceFilters: filters } };
  const hidden = { ...value, styleHidden: true as const };
  expect(resolveAppearance(hidden, current, 5)).toEqual({
    style: undefined,
    appearance: { background: { enabled: false } },
    transition: null,
  });
  expect(resolveAppearance(value, current, 5).transition).toBeTruthy();
});
