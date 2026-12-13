import { expect, it } from 'vitest';
import { createVideoProjectFromRecording } from '../../../features/video/project/factories/creation';
import { getLinkedClipIds } from '../../../features/video/project/timeline';
import { moveProjectClip } from '../state/clip-timeline/move';
import { splitProjectClipsAtTimeWithResult } from '../state/clip-timeline/split';
import { resolveClipLinkEdit } from './clip-links';

function fixture() {
  const project = createVideoProjectFromRecording({
    recordingId: 'original',
    filename: 'original.webm',
    mimeType: 'video/webm',
    duration: 5,
    width: 640,
    height: 360,
    hasAudio: true,
    size: 100,
  });
  const [video, audio] = project.clips;
  const pair = {
    kind: 'clip-group' as const,
    anchorClipId: video!.id,
    clipIds: [video!.id, audio!.id],
  };
  return { project, pair, video: video!, audio: audio! };
}

it('relinks independent video and audio without changing the offset on move or split', () => {
  const { project, pair, video, audio } = fixture();
  const detach = resolveClipLinkEdit(project, { kind: 'clip', clipId: audio.id })!;
  expect(detach).toMatchObject({ enabled: true, detach: true, count: 2 });
  const detached = detach.apply(project);
  const shifted = moveProjectClip(detached, audio.id, 0.5);
  expect(shifted.clips.map((clip) => clip.startTime)).toEqual([0, 0.5]);
  const edit = resolveClipLinkEdit(shifted, pair)!;
  expect(edit).toMatchObject({ enabled: true, detach: false, count: 2 });
  const linked = edit.apply(shifted);
  expect(getLinkedClipIds(linked, video.id)).toEqual(pair.clipIds);
  const moved = moveProjectClip(linked, video.id, 1);
  expect(moved.clips.map((clip) => clip.startTime)).toEqual([1, 1.5]);
  const split = splitProjectClipsAtTimeWithResult(moved, video.id, 3)!;
  expect(getLinkedClipIds(split.project, split.trailingClipId)).toHaveLength(2);
  expect(
    split.project.clips.filter((clip) => clip.startTime < 3).map((clip) => clip.duration)
  ).toEqual([2, 1.5]);
});

it('refuses locked, stale and missing members and leaves an isolated clip alone', () => {
  const { project, pair, video } = fixture();
  const edit = resolveClipLinkEdit(project, pair)!;
  const changed = { ...project };
  expect(edit.apply(changed)).toBe(changed);
  const detached = edit.apply(project);
  expect(resolveClipLinkEdit(detached, { kind: 'clip', clipId: video.id })).toBeNull();
  expect(resolveClipLinkEdit(detached, { ...pair, clipIds: [video.id, 'missing'] })).toBeNull();
  detached.tracks[1]!.locked = true;
  const unavailable = resolveClipLinkEdit(detached, pair)!;
  expect(unavailable.enabled).toBe(false);
  expect(unavailable.apply(detached)).toBe(detached);
});
