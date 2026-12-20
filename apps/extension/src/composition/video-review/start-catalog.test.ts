import { expect, it } from 'vitest';
import { requireStartVideo, startVideos } from './start-catalog';

const display = {
  id: 'recording:screen',
  filename: 'screen.webm',
  source: { kind: 'recording', recordingId: 'screen' } as const,
  width: 1280,
  height: 720,
  createdAt: 1,
  updatedAt: 2,
  originalSaveId: 'generation',
  size: 73,
  duration: 5,
  mimeType: 'video/webm',
  recordingGroup: { groupId: 'group', role: 'display' as const, order: 0, sourceLabel: 'Screen' },
};

it('marks only the incomplete group and never offers its camera or microphone as a screen', () => {
  const group = display.recordingGroup;
  const videos = startVideos([
    display,
    { ...display, id: 'hidden', savedIndependently: false },
    { ...display, id: 'camera', recordingGroup: { ...group, role: 'webcam' } },
    { ...display, id: 'mic', recordingGroup: { ...group, role: 'microphone' } },
    { ...display, id: 'other', recordingGroup: { ...group, groupId: 'elsewhere' } },
  ]);
  expect(videos.map((v) => [v.id, v.incompleteGroup])).toEqual([
    [display.id, true],
    ['other', false],
  ]);
});

it('rejects a changed or missing display but accepts a thumbnail cache update', () => {
  const [picked] = startVideos([display]);
  expect(picked?.duration).toBe(5);
  const cached = { ...display, hasThumbnail: true };
  expect(requireStartVideo(startVideos([cached]), display.id, picked)).toEqual(picked);
  for (const replacement of [
    { ...display, originalSaveId: 'new' },
    { ...display, recordingGroup: { ...display.recordingGroup, startedAt: 0 } },
    { ...display, recordingGroup: { ...display.recordingGroup, groupId: 'new' } },
    { ...display, mimeType: 'audio/webm' },
    { ...display, savedIndependently: false },
  ])
    expect(() => requireStartVideo(startVideos([replacement]), display.id, picked)).toThrow(
      'project-unavailable'
    );
  expect(() => requireStartVideo([], display.id, picked)).toThrow('project-unavailable');
});
