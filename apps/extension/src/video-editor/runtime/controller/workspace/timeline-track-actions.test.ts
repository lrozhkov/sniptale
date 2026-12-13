import { expect, it, vi } from 'vitest';
import {
  createEmptyVideoProject,
  createVideoProjectTrack,
} from '../../../../features/video/project/factories/creation';
import { createTextClip } from '../../../../features/video/project/factories/overlay-clip';
import { VideoClipLinkMode, VideoTrackKind } from '../../../../features/video/project/types';
import { requestTrackDeletion } from './timeline-track-actions';

vi.mock('../../../../platform/i18n', () => ({
  translate: (key: string) => (key.endsWith('WithClipsConfirm') ? '{clips}/{links}' : key),
}));

it('counts distinct linked groups and only deletes after explicit confirmation', async () => {
  const project = createEmptyVideoProject('Tracks');
  const track = createVideoProjectTrack('Titles', -1, VideoTrackKind.PRIMARY);
  project.tracks.push(track);
  for (const time of [0, 5]) {
    const clip = createTextClip(track.id, project.width, project.height, time);
    project.clips.push({ ...clip, linkMode: VideoClipLinkMode.LINKED, groupId: 'pair' });
  }
  project.clips.push(createTextClip(track.id, project.width, project.height, 10));
  const request = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const confirm = { request, dialog: null, onCancel: vi.fn(), onConfirm: vi.fn() };
  const deleteTrack = vi.fn();
  const store = { project, deleteTrack };
  requestTrackDeletion(store, { confirm }, project.tracks[0]!.id);
  expect(request).not.toHaveBeenCalled();
  requestTrackDeletion(store, { confirm }, track.id);
  expect(request).toHaveBeenCalledWith(expect.objectContaining({ message: '3/1' }));
  await Promise.resolve();
  expect(deleteTrack).not.toHaveBeenCalled();
  requestTrackDeletion(store, { confirm }, track.id);
  await Promise.resolve();
  expect(deleteTrack).toHaveBeenCalledWith(track.id);
});
