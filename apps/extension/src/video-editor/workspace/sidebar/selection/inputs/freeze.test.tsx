// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createVideoProjectFromRecording } from '../../../../../features/video/project/factories/creation';
import { FreezeControls } from './freeze';

const mocks = vi.hoisted(() => ({
  insert: vi.fn(),
  current: vi.fn(),
  project: vi.fn(),
  selected: vi.fn(),
  read: vi.fn(),
}));

vi.mock('../../../../runtime/controller/store', () => ({
  getCurrentVideoEditorCurrentTime: mocks.current,
  getCurrentVideoEditorProjectSnapshot: mocks.project,
  getCurrentVideoEditorSelectedClipId: mocks.selected,
  useVideoEditorPlaybackPort: () => false,
  useVideoEditorTimelineEditingPort: () => mocks.insert,
}));
vi.mock('../../../../runtime/session/asset-urls', () => ({
  loadVideoEditorAssetBlob: async () => new Blob(),
}));
vi.mock('../../../../../workflows/video-review/freeze-frame', () => ({
  readReviewFreezeFrame: mocks.read,
}));

it.each(['seek', 'selection', 'revision', 'unmount', 'decode'])(
  'discards a pending freeze on %s',
  async (change) => {
    const project = createVideoProjectFromRecording({
      recordingId: 'rec',
      filename: 'rec.webm',
      width: 1280,
      height: 720,
      duration: 5,
      mimeType: 'video/webm',
      size: 1024,
    });
    const clip = project.clips.find((item) => item.type === 'VIDEO')!;
    mocks.project.mockReturnValue(project);
    mocks.current.mockReturnValue(2);
    mocks.selected.mockReturnValue(clip.id);
    const frame = Promise.withResolvers<{ frameTime: number; frameDuration: number }>();
    mocks.read.mockReturnValue(frame.promise);
    const node = document.createElement('div');
    document.body.append(node);
    const root = createRoot(node);
    try {
      await act(async () =>
        root.render(<FreezeControls clip={clip} project={project} locked={false} />)
      );
      await act(async () => {
        node.querySelectorAll('button')[node.querySelectorAll('button').length - 1]!.click();
      });
      const signal: AbortSignal = mocks.read.mock.lastCall![3];
      expect(signal.aborted).toBe(false);
      if (change === 'seek') mocks.current.mockReturnValue(3);
      if (change === 'selection') mocks.selected.mockReturnValue(null);
      if (change === 'revision') mocks.project.mockReturnValue({ ...project });
      if (change === 'unmount') act(() => root.unmount());
      await act(async () => {
        if (change === 'decode') frame.reject(new Error('Cannot read frame'));
        else frame.resolve({ frameTime: 2, frameDuration: 0.1 });
      });
      if (change === 'unmount') expect(signal.aborted).toBe(true);
      else expect(node.querySelector('[role="alert"]')).not.toBeNull();
      expect(mocks.insert).not.toHaveBeenCalled();
    } finally {
      if (change !== 'unmount') act(() => root.unmount());
      node.remove();
      vi.clearAllMocks();
    }
  }
);
