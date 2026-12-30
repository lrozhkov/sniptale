import { expect, it } from 'vitest';
import {
  DEFAULT_INTERACTION_PREFERENCES,
  parseInteractionPatch,
  parseInteractionPreferences,
} from './interaction';

it('distinguishes partial editor changes and reset commands from stored values', () => {
  const defaults = DEFAULT_INTERACTION_PREFERENCES;
  expect(parseInteractionPatch({ video: null })).toEqual({ video: null });
  expect(parseInteractionPreferences({ ...defaults, video: null })).toBeNull();
  expect(parseInteractionPreferences({ ...defaults, image: { keys: false } })).toEqual({
    ...defaults,
    image: { keys: false },
  });
  expect(parseInteractionPatch({ scenario: { details: true } })).toEqual({
    scenario: { details: true },
  });
  for (const invalid of [
    null,
    [],
    {},
    { hand: 1 },
    { unknown: true },
    { video: {} },
    { image: { hand: true } },
    { scenario: { keys: 'yes' } },
  ]) {
    expect(parseInteractionPatch(invalid)).toBeNull();
  }
  expect(parseInteractionPreferences({ hand: true, details: true })).toBeNull();
});
