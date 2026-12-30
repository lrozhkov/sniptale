import { expect, it } from 'vitest';
import { createQuickEditAdvancedState } from './advanced/defaults';
import { loadQuickEditAdvancedState } from './advanced/validation';
import { AUDIO_DSP_ASSETS, createAudioEffectInstance } from '../audio/effects/catalog';
import {
  parseSpeechEnhancements,
  speechProcessing,
  withSpeechEnhancement,
  type ReviewSpeechEnhancement,
} from './speech-enhancement';

const phrase = { start: 1, end: 2, gain: 1.4, clarity: true };
const voice: ReviewSpeechEnhancement = {
  kind: 'voiceover',
  id: 'take',
  denoise: true,
  phrases: [phrase],
};

it('round trips one versioned correction and removes it without changing manual audio settings', () => {
  const state = createQuickEditAdvancedState();
  const audio = withSpeechEnhancement(state.audio, [voice]);
  expect(loadQuickEditAdvancedState({ ...state, audio })?.audio).toEqual(audio);
  for (const schemaVersion of [63, 64])
    expect(loadQuickEditAdvancedState({ ...state, schemaVersion, audio })).toBeNull();
  expect(withSpeechEnhancement(audio, [])).toEqual(state.audio);
});

it('refuses invalid, overlapping or excessive automation and duplicate identities at admission', () => {
  for (const invalid of [
    [],
    [voice, voice],
    [{ ...voice, kind: 'music' }],
    [{ ...voice, kind: 'occurrence' }],
    [{ ...voice, id: '' }],
    [{ ...voice, assetId: 'external' }],
    [{ ...voice, phrases: [phrase, phrase] }],
    [{ ...voice, phrases: [{ ...phrase, start: -1 }] }],
    [{ ...voice, phrases: [{ ...phrase, gain: 2.01 }] }],
    [{ ...voice, phrases: [{ ...phrase, end: NaN }] }],
    [{ ...voice, phrases: Array(8193).fill(phrase) }],
    Array.from({ length: 513 }, (_, i) => ({ ...voice, id: String(i) })),
  ])
    expect(parseSpeechEnhancements(invalid)).toBeNull();
});

it('skips duplicate EQ and noise suppression in either active chain and keeps the accepted effect identities', () => {
  const eq = createAudioEffectInstance('eq', 'ba954931-898c-4707-be69-f67ac9995fa4');
  const manual = {
    version: 1 as const,
    bypassed: false,
    effects: [],
    afterClip: {
      version: 1 as const,
      bypassed: false,
      effects: [eq],
      denoise: { enabled: true, processor: AUDIO_DSP_ASSETS.denoise.processor },
    },
  };
  const effective = speechProcessing(manual, [voice], 'voiceover', 'take');
  expect(speechProcessing(manual, [voice], 'voiceover', 'take')?.speechLevels).toBe(
    effective?.speechLevels
  );
  expect(speechProcessing(manual, [voice], 'voiceover', 'take', { start: 2, end: 4 })).toBe(manual);
  expect(effective).toEqual({ ...manual, speechLevels: [{ ...phrase, clarity: false }] });
  expect(effective?.afterClip).toBe(manual.afterClip);
  expect(speechProcessing(manual, [voice], 'voiceover', 'other')).toBe(manual);
  expect(speechProcessing(undefined, [voice], 'voiceover', 'take')).toMatchObject({
    denoise: { enabled: true },
    speechLevels: [phrase],
  });
});
