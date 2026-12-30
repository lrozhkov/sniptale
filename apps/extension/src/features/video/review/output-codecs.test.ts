import { expect, it } from 'vitest';
import { getVideoExportQuantizer } from '../project/export/encoding-quality';
import { isReviewOutputCodec, reviewContainerCodecs, reviewExportQuantizer } from './output-codecs';

it('keeps the previous defaults and permits new AV1 streams only in WebM', () => {
  expect(reviewContainerCodecs.mp4).toEqual(['avc', 'hevc', 'vp9']);
  expect(reviewContainerCodecs.webm).toEqual(['vp9', 'vp8', 'av1']);
  expect(isReviewOutputCodec('webm', 'av1')).toBe(true);
  for (const candidate of ['AV1', 'av1', null, 'vp8', {}])
    expect(isReviewOutputCodec('mp4', candidate)).toBe(false);
  expect(isReviewOutputCodec('webm', 'avc')).toBe(false);
});
it('keeps the Gallery compression ladder independent of other encoders and range preview', () => {
  const grades = ['LOW', 'MEDIUM', 'HIGH', 'ULTRA'] as const;
  expect(grades.map((grade) => reviewExportQuantizer('av1', grade))).toEqual([52, 40, 32, 24]);
  expect(grades.map((grade) => reviewExportQuantizer('vp9', grade))).toEqual([64, 40, 24, 20]);
  expect(grades.map((grade) => getVideoExportQuantizer('vp9', grade))).toEqual([40, 32, 24, 20]);
  for (const codec of ['avc', 'hevc', 'vp8'])
    for (const grade of grades)
      expect(reviewExportQuantizer(codec, grade)).toBe(getVideoExportQuantizer(codec, grade));
});
