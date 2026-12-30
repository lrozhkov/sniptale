import { expect, it } from 'vitest';
import { createQuickEditAdvancedState } from './defaults';
import { lockedReviewChange } from './track-controls';
import { createReviewRectangle } from '../annotation-effects/shape';

it.each([true, false])(
  'protects group membership on the correct graphic plane (canvas=%s)',
  (canvas) => {
    const before = createQuickEditAdvancedState();
    const shapeClips = [createReviewRectangle(0, 3, 0), createReviewRectangle(2, 5, 1)];
    if (canvas) for (const shape of shapeClips) shape.graphicTrack = null;
    before.annotationEffects = {
      enabled: true,
      instances: [],
      shapeClips,
      canvasGraphics: { enabled: true, visible: true, locked: canvas },
    };
    const group = {
      id: 'pair',
      name: 'Pair',
      members: shapeClips.map((clip) => clip.id),
      x: 0.5,
      y: 0.5,
      width: 0.5,
      height: 0.25,
      rotation: 0,
      scale: 1,
    };
    const after = {
      ...before,
      annotationEffects: { ...before.annotationEffects, graphicGroups: [group] },
    };
    const ui = { ...before.ui, lockedTracks: { annotationEffects: !canvas } };
    expect(lockedReviewChange(ui, before, after)).toBe('annotationEffects');
    expect(lockedReviewChange(ui, after, before)).toBe('annotationEffects');
    expect(lockedReviewChange(ui, before, before)).toBeUndefined();
    before.annotationEffects.canvasGraphics!.locked = false;
    expect(
      lockedReviewChange({ ...ui, lockedTracks: { annotationEffects: canvas } }, before, after)
    ).toBeUndefined();
  }
);

it.each(['occurrence', 'original', 'voiceover', 'sound'] as const)(
  'protects a %s correction with its owning audio track lock',
  (kind) => {
    const before = createQuickEditAdvancedState();
    const after = structuredClone(before);
    after.audio.speechEnhancement = [
      {
        kind,
        id: 'original',
        denoise: false,
        phrases: [{ start: 0, end: 2, gain: 1.2, clarity: false }],
      },
    ];
    const original = kind === 'occurrence' || kind === 'original';
    const track = original ? 'originalAudio' : 'voiceover';
    expect(
      lockedReviewChange({ ...before.ui, lockedTracks: { [track]: true } }, before, after)
    ).toBe(track);
    expect(
      lockedReviewChange({ ...before.ui, lockedTracks: { music: true } }, before, after)
    ).toBeUndefined();
  }
);
