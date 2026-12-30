import { Rect } from 'fabric';
import { describe, expect, it, vi } from 'vitest';

import { createSelectionNudge, hasMatchingNudgeSignature, nudgeEditHandle } from './nudge';

describe('editor selection nudge helpers', () => {
  it('blocks stale edits and updates the current handle before commit', () => {
    const handle = new Rect({ left: 10, top: 20, width: 4, height: 6 });
    const delta = { deltaX: -2, deltaY: 3 };
    const setCoords = vi.spyOn(handle, 'setCoords');
    const finish = vi.fn(() => {
      expect(handle).toMatchObject({ left: 8, top: 23 });
      expect(setCoords).toHaveBeenCalledOnce();
      return false;
    });
    expect(nudgeEditHandle(undefined, delta)).toBeNull();
    expect(nudgeEditHandle({ handle, current: () => false, finish }, delta)).toBe(false);
    expect(handle).toMatchObject({ left: 10, top: 20 });
    expect(setCoords).not.toHaveBeenCalled();
    expect(finish).not.toHaveBeenCalled();
    expect(nudgeEditHandle({ handle, current: () => true, finish }, delta)).toBe(false);
    expect(finish).toHaveBeenCalledOnce();
  });

  it('resolves arrow-key nudges with canonical steps', () => {
    expect(createSelectionNudge('ArrowLeft', false)).toEqual({
      code: 'ArrowLeft',
      deltaX: -1,
      deltaY: 0,
      step: 1,
    });
    expect(createSelectionNudge('ArrowUp', true)).toEqual({
      code: 'ArrowUp',
      deltaX: 0,
      deltaY: -5,
      step: 5,
    });
    expect(createSelectionNudge('KeyA', false)).toBeNull();
  });

  it('matches grouped-history signatures by arrow code and step only', () => {
    expect(
      hasMatchingNudgeSignature({ code: 'ArrowDown', step: 5 }, { code: 'ArrowDown', step: 5 })
    ).toBe(true);
    expect(
      hasMatchingNudgeSignature({ code: 'ArrowDown', step: 5 }, { code: 'ArrowDown', step: 1 })
    ).toBe(false);
    expect(hasMatchingNudgeSignature(null, { code: 'ArrowDown', step: 1 })).toBe(false);
  });
});
