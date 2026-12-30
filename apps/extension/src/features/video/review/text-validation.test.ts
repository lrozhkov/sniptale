import { expect, it } from 'vitest';
import { createQuickEditAdvancedState, createQuickEditAdvancedContent } from './advanced/defaults';
import {
  loadQuickEditAdvancedState,
  loadQuickEditAdvancedContentState,
} from './advanced/validation';
import { reviewAdvancedContentBaseline, replayReviewHistory } from './document';
import {
  addReviewTextFragment,
  createReviewCaptionSettings,
  createReviewTextDocument,
} from './text-document';
import { parseReviewTextDocument, parseReviewVoiceTextSnapshot } from './text-validation';
import { QUICK_EDIT_ADVANCED_SCHEMA_VERSION } from './advanced/types';
import type { ReviewSource } from './types';

function textDocument() {
  const result = addReviewTextFragment(createReviewTextDocument(), {
    id: 'text',
    start: 2,
    end: 4,
    text: 'Привет',
  });
  if (!result.ok) throw new Error('fixture');
  return result.document;
}

it('parses overlapping text in authored order and rejects duplicate IDs or invalid provenance', () => {
  const fragment = textDocument().fragments[0]!;
  const document = { version: 1, fragments: [fragment, { ...fragment, id: 'two' }] };
  expect(parseReviewTextDocument(document)).toEqual(document);
  expect(parseReviewTextDocument({ ...document, fragments: [fragment, fragment] })).toBeNull();
  expect(
    parseReviewTextDocument({
      version: 1,
      fragments: [{ ...fragment, origin: { kind: 'music', start: 0, end: 2 } }],
    })
  ).toBeNull();
  expect(
    parseReviewTextDocument({
      version: 1,
      fragments: [{ ...fragment, origin: { kind: 'voiceover', start: 0, end: 2 } }],
    })
  ).toBeNull();
  expect(
    parseReviewTextDocument({
      version: 1,
      fragments: Array.from({ length: 2_001 }, (_, i) => ({ ...fragment, id: String(i) })),
    })
  ).toBeNull();
});

it('preserves text and scene captions through advanced parsing, baseline and undo/redo', () => {
  const state = {
    ...createQuickEditAdvancedState(),
    text: textDocument(),
    captions: createReviewCaptionSettings(),
  };
  const parsed = loadQuickEditAdvancedState(JSON.parse(JSON.stringify(state)));
  expect(parsed).toEqual(state);
  const before = createQuickEditAdvancedContent();
  const after = reviewAdvancedContentBaseline(state);
  expect(loadQuickEditAdvancedContentState(after)).toEqual(after);
  expect(loadQuickEditAdvancedContentState(loadQuickEditAdvancedContentState(after))).toEqual(
    after
  );
  const source: ReviewSource = {
    duration: 10,
    width: 1920,
    height: 1080,
    mimeType: 'video/webm',
    size: 100,
  };
  const history = [{ id: 'change', at: 1, target: 'advancedContent' as const, before, after }];
  expect(replayReviewHistory(history, 1, source).advancedContent.text).toEqual(state.text);
  expect(replayReviewHistory(history, 0, source).advancedContent.text).toBeUndefined();
  expect(loadQuickEditAdvancedState(createQuickEditAdvancedState())).toEqual(
    createQuickEditAdvancedState()
  );
  expect(
    loadQuickEditAdvancedContentState({
      ...after,
      text: { version: 1, fragments: [{ ...state.text.fragments[0], end: 0 }] },
    })
  ).toBeNull();
});

it('preserves independent caption fonts and upgrades older projects without adding a choice', () => {
  const base = {
    ...createQuickEditAdvancedState(),
    text: textDocument(),
    captions: createReviewCaptionSettings(),
  };
  expect(loadQuickEditAdvancedState({ ...base, schemaVersion: 63 })).toEqual(base);
  const withFonts = structuredClone(base);
  withFonts.captions.style.font = 'face-literata';
  withFonts.text.fragments[0]!.style = { ...base.captions.style, font: 'face-jetbrains' };
  expect(loadQuickEditAdvancedState(withFonts)).toEqual(withFonts);
  expect(loadQuickEditAdvancedState({ ...withFonts, schemaVersion: 63 })).toBeNull();
  expect(
    loadQuickEditAdvancedState({ ...base, schemaVersion: 63, text: withFonts.text })
  ).toBeNull();
  const style = { ...base.captions.style, font: 'url(file:///font)' };
  expect(loadQuickEditAdvancedState({ ...base, captions: { ...base.captions, style } })).toBeNull();
  expect(
    parseReviewTextDocument({
      ...base.text,
      fragments: [{ ...base.text.fragments[0], style }],
    })
  ).toBeNull();
});

it('retains explicit caption margins only on schema 69 and leaves older styles unchanged', () => {
  const scene = createReviewCaptionSettings();
  const state = { ...createQuickEditAdvancedState(), text: textDocument(), captions: scene };
  expect(loadQuickEditAdvancedState({ ...state, schemaVersion: 68 })).toEqual(state);
  const local = { ...scene.style, margin: 0 };
  state.text.fragments[0]!.style = local;
  expect(loadQuickEditAdvancedState({ ...state, schemaVersion: 68 })).toBeNull();
  scene.style.margin = 0.5;
  expect(loadQuickEditAdvancedState(state)).toEqual(state);
  const content = reviewAdvancedContentBaseline(state);
  expect(loadQuickEditAdvancedContentState(content)).toEqual(content);
  expect(
    loadQuickEditAdvancedState({ ...state, schemaVersion: 68, text: textDocument() })
  ).toBeNull();
  for (const margin of [-0.01, 0.501, NaN, Infinity, '0', null]) {
    const style = { ...scene.style, margin };
    expect(loadQuickEditAdvancedState({ ...state, captions: { ...scene, style } })).toBeNull();
    expect(
      parseReviewTextDocument({
        version: 1,
        fragments: [{ ...state.text.fragments[0], style }],
      })
    ).toBeNull();
  }
});

it('keeps immutable voice snapshots without requiring a surviving fragment and validates AI profile', () => {
  const value = {
    kind: 'microphone',
    textId: 'deleted-text',
    revision: 2,
    timingRevision: 1,
    text: 'Old text',
    start: 1,
    end: 4,
    timeDomain: 'result',
  };
  expect(parseReviewVoiceTextSnapshot(value)).toEqual(value);
  expect(parseReviewVoiceTextSnapshot({ ...value, kind: 'ai' })).toBeNull();
  const profile = { modelId: 'voice-model', voiceId: 'alloy', responseFormat: 'mp3' };
  expect(parseReviewVoiceTextSnapshot({ ...value, kind: 'ai', profile })).toMatchObject({
    profile,
  });
  const state = createQuickEditAdvancedState();
  state.audio.voiceover = [
    {
      id: 'voice',
      assetId: 'project-asset:voice',
      timelineStart: 1,
      sourceOffset: 0,
      duration: 2,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
      textSnapshot: {
        kind: 'microphone',
        textId: 'deleted-text',
        revision: 2,
        timingRevision: 1,
        text: 'Old text',
        start: 1,
        end: 4,
        timeDomain: 'result',
      },
    },
  ];
  expect(loadQuickEditAdvancedState(state)?.audio.voiceover[0]?.textSnapshot).toEqual(value);
  expect(
    loadQuickEditAdvancedState({
      ...state,
      audio: {
        ...state.audio,
        voiceover: [
          { ...state.audio.voiceover[0], textSnapshot: { ...value, text: 'x'.repeat(16_001) } },
        ],
      },
    })
  ).toBeNull();
});

it('opens the previous alpha project without inventing authored text', () => {
  const previous = { ...createQuickEditAdvancedState(), schemaVersion: 11 };
  const loaded = loadQuickEditAdvancedState(previous);
  expect(loaded?.schemaVersion).toBe(QUICK_EDIT_ADVANCED_SCHEMA_VERSION);
  expect(loaded?.text).toBeUndefined();
  expect(loaded?.captions).toBeUndefined();
  expect(loaded?.audio).toEqual(previous.audio);
  expect(
    loadQuickEditAdvancedState({
      ...previous,
      schemaVersion: QUICK_EDIT_ADVANCED_SCHEMA_VERSION + 1,
    })
  ).toBeNull();
});
