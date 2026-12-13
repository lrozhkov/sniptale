import { expect, it } from 'vitest';
import { createSourceImageFilter } from '../../../image-filters/contract';
import { createVideoProjectFromRecording } from '../factories/creation';
import { applyVideoProjectMutationPatch } from '../mutation';
import {
  isHydratableVideoProject,
  isExportReadyVideoProject,
  parseHydratableVideoProject,
} from '../validation/root';
import { getProjectAssetUses } from '../media-usage';
import type { VideoSourceStyle } from './source-styles';

function fixture(styles: VideoSourceStyle[]) {
  const project = createVideoProjectFromRecording({
    recordingId: 'source',
    filename: 'movie.webm',
    width: 640,
    height: 360,
    duration: 8,
    size: 400,
    mimeType: 'video/webm',
  });
  return applyVideoProjectMutationPatch(project, {
    clips: project.clips.map((clip) =>
      clip.type === 'VIDEO' ? { ...clip, sourceStyles: styles } : clip
    ),
  });
}

it('persists independent filter and header inheritance, explicit off, and authored values', () => {
  const styles: VideoSourceStyle[] = [
    { id: 'base', start: 0, end: 1, enter: { type: 'dissolve', duration: 0.25 } },
    { id: 'off', start: 1, end: 3, sourceFilters: null, windowHeader: null },
    {
      id: 'custom',
      start: 3,
      end: 4,
      sourceFilters: { version: 1, filters: [createSourceImageFilter('color', 'a')] },
      disabled: true,
    },
  ];
  const project = fixture(styles);
  expect(project.version).toBe(61);
  expect(isExportReadyVideoProject(project)).toBe(true);
  expect(isHydratableVideoProject({ ...project, version: 60 })).toBe(false);
  const reopened = parseHydratableVideoProject(JSON.parse(JSON.stringify(project)))!;
  expect(reopened.clips.find((clip) => clip.type === 'VIDEO')!.sourceStyles).toEqual(styles);
  for (const patch of [
    { id: '' },
    { start: 0.8 },
    { end: 1 },
    { disabled: false },
    { unknown: true },
    { windowHeader: {} },
    { sourceFilters: { version: 2, filters: [] } },
    { exit: { type: 'gl', duration: 0.5 } },
    { background: { fill: { kind: 'image', assetId: 'image' } } },
  ]) {
    expect(
      isHydratableVideoProject(
        fixture([styles[0]!, { ...styles[1]!, ...patch } as VideoSourceStyle])
      )
    ).toBe(false);
  }
});

it('accounts for visible and dormant background images and refuses export if either is missing', () => {
  const project = fixture([
    {
      id: 'images',
      start: 0,
      end: 4,
      disabled: true,
      background: {
        fill: {
          kind: 'image',
          assetId: 'wall',
          remembered: { image: { kind: 'image', assetId: 'saved' } },
        },
        layout: { padding: 8, windowCornerRadius: 4 },
      },
    },
  ]);
  expect(isHydratableVideoProject(project)).toBe(true);
  expect(isExportReadyVideoProject(project)).toBe(false);
  const used = getProjectAssetUses(project).map((use) => use.assetId);
  expect(used).toEqual(expect.arrayContaining(['wall', 'saved']));
});
