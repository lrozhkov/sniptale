import { expect, it } from 'vitest';
import { createQuickEditAdvancedContent } from './advanced/defaults';
import { sequenceFixture } from './montage/test-support';
import {
  reviewAudioOriginal,
  isSequenceVideo,
  parseReviewSource,
  parseSequenceSourceFacts,
  sameSequenceContainer,
} from './source-identity';

const screen = sequenceFixture().sources[0]!;
const microphone = {
  ...screen,
  width: 0,
  height: 0,
  mimeType: 'audio/webm',
  recording: { id: 'mic', groupId: 'g', role: 'microphone' as const },
};

it('accepts a measured WebM microphone without weakening ordinary video admission', () => {
  expect(isSequenceVideo(screen)).toBe(true);
  expect(isSequenceVideo(microphone)).toBe(false);
  expect(parseReviewSource(microphone)).toBeNull();
  expect(parseSequenceSourceFacts(microphone)).toMatchObject({ width: 0, height: 0 });
  for (const patch of [
    { width: 1 },
    { hasAudio: false },
    { recording: undefined },
    { recording: { role: 'camera' } },
    { mimeType: 'audio/wav' },
    { duration: NaN },
    { size: 0 },
    { mimeType: 'audio/webm;\n' },
  ])
    expect(parseSequenceSourceFacts({ ...microphone, ...patch })).toBeNull();
  expect(sameSequenceContainer(microphone, 'video/webm;codecs=opus')).toBe(true);
  expect(sameSequenceContainer(microphone, 'audio/ogg')).toBe(false);
  expect(sameSequenceContainer(screen, 'audio/webm')).toBe(false);
});

it('authorizes original audio only from the addressed Review or active Sequence sources', () => {
  const direct = {
    annotations: [],
    edits: [],
    canvasComments: [],
    advancedContent: createQuickEditAdvancedContent(),
  };
  const workspace = {
    formatVersion: 6,
    aggregateId: 'review',
    sourceAssetId: screen.assetId,
    source: screen,
  };
  const scope = { workspaceId: workspace.aggregateId, assetId: screen.assetId };
  expect(reviewAudioOriginal(workspace, direct, scope)).toEqual({
    mediaId: 'review',
    source: screen,
    ranges: null,
  });
  expect(
    reviewAudioOriginal({ ...workspace, sourceMediaId: 'source' }, direct, scope)?.mediaId
  ).toBe('source');
  expect(reviewAudioOriginal(workspace, direct, { ...scope, assetId: 'other' })).toBeNull();
  expect(reviewAudioOriginal(workspace, direct, { ...scope, workspaceId: 'other' })).toBeNull();
  const sequence = sequenceFixture();
  const document = { ...direct, sequence };
  expect(reviewAudioOriginal(workspace, document, scope)).toBeNull();
  for (const formatVersion of [5, 7]) {
    const montage = { ...workspace, formatVersion };
    expect(reviewAudioOriginal(montage, direct, scope)).toBeNull();
    expect(reviewAudioOriginal(montage, document, scope)).toEqual({
      mediaId: screen.mediaId,
      source: screen,
      ranges: [{ start: 0, end: screen.duration }],
    });
    expect(reviewAudioOriginal(montage, document, { ...scope, assetId: 'other' })).toBeNull();
    const track = sequence.tracks[0]!;
    expect(
      reviewAudioOriginal(
        montage,
        { ...direct, sequence: { ...sequence, tracks: [{ ...track, clips: [] }] } },
        scope
      )
    ).toBeNull();
  }
});
