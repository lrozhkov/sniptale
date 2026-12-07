import { describe, expect, it } from 'vitest';
import {
  isEffectHostTimingValid,
  isEffectInstanceSourceRangeValid,
  resolveEffectInstanceTime,
} from './timing';

describe('effect-instance timing', () => {
  it('admits exact end-frame holdAt and held-tail playback windows without relaxing overrun rejection', () => {
    const instance = {
      kind: 'standalone' as const,
      startTime: 1,
      duration: 5,
      playbackRate: 1,
      sourceStart: 0,
    };
    expect(isEffectInstanceSourceRangeValid(instance, 5)).toBe(true);
    expect(
      isEffectHostTimingValid(
        { startTime: 1, duration: 6.5, playbackWindow: { offset: 0, extent: 6.5, holdAt: 5 } },
        instance
      )
    ).toBe(true);
    expect(
      isEffectHostTimingValid(
        { startTime: 1, duration: 2, playbackWindow: { offset: 5, extent: 7, holdAt: 5 } },
        instance
      )
    ).toBe(true);
    expect(
      isEffectHostTimingValid(
        {
          startTime: 1,
          duration: 6.5,
          playbackWindow: { offset: 0, extent: 6.5, holdAt: 5.001 },
        },
        instance
      )
    ).toBe(false);
  });

  it('samples intrinsic playback up to exact end-frame holdAt and holds through the host tail', () => {
    const instance = { startTime: 0, duration: 5, playbackRate: 1, sourceStart: 0 };
    const host = { duration: 6.5, playbackWindow: { offset: 0, extent: 6.5, holdAt: 5 } };
    expect(resolveEffectInstanceTime(instance, 5, 1.5, host)).toEqual({
      effectTime: 1.5,
      progress: 0.3,
    });
    expect(resolveEffectInstanceTime(instance, 5, 5, host)).toEqual({
      effectTime: 5,
      progress: 1,
    });
    expect(resolveEffectInstanceTime(instance, 5, 6.4, host)).toEqual({
      effectTime: 5,
      progress: 1,
    });
    expect(resolveEffectInstanceTime(instance, 5, 6.5, host)).toBeNull();

    const tailHost = { duration: 2, playbackWindow: { offset: 5, extent: 7, holdAt: 5 } };
    expect(resolveEffectInstanceTime(instance, 5, 0, tailHost)).toEqual({
      effectTime: 5,
      progress: 1,
    });
    expect(resolveEffectInstanceTime(instance, 5, 1.9, tailHost)).toEqual({
      effectTime: 5,
      progress: 1,
    });
    expect(resolveEffectInstanceTime(instance, 5, 2, tailHost)).toBeNull();
  });
});
