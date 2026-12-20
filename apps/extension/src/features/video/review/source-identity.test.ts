import { expect, it } from 'vitest';
import { sequenceFixture } from './montage/test-support';
import {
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
