// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createTimelineTestProps } from '../test-support';
import { ClipEffectRows, ClipEffectsToggle, TimelineEffects } from './clip-effects';

it('keeps only the active clip and pinned FX rows without changing the saved project', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const props = createTimelineTestProps();
  const project = props.project;
  const clip = project.clips[0]!;
  if (clip.type !== 'VIDEO') throw new Error('Missing media fixture');
  clip.sourceStart = 0;
  clip.sourceStyles = [{ id: 'style', start: 0, end: 1 }];
  const other = { ...clip, id: 'second', startTime: clip.startTime + 1 };
  project.clips.push(other);
  const initial = JSON.stringify(project);
  const node = document.createElement('div');
  const root = createRoot(node);
  const render = (id: string) =>
    act(() =>
      root.render(
        <TimelineEffects project={project} selectedClipId={id}>
          {project.clips.map((item) => (
            <ClipEffectsToggle key={item.id} clip={item} width={110} />
          ))}
        </TimelineEffects>
      )
    );
  const toggle = (id: string) =>
    node.querySelector<HTMLButtonElement>(`[data-clip-effects="${id}"]`)!;
  try {
    render(clip.id);
    act(() => toggle(clip.id).click());
    expect(toggle(clip.id).getAttribute('aria-expanded')).toBe('true');
    act(() => toggle(other.id).click());
    expect(toggle(other.id).getAttribute('aria-expanded')).toBe('true');
    act(() => toggle(clip.id).click());
    render(other.id);
    expect(toggle(clip.id).getAttribute('aria-expanded')).toBe('false');
    act(() => toggle(other.id).click());
    act(() => node.querySelector<HTMLButtonElement>('[aria-pressed=false]')!.click());
    render(clip.id);
    act(() => toggle(clip.id).click());
    expect(node.querySelectorAll('[aria-expanded=true]')).toHaveLength(2);
    act(() => toggle(clip.id).click());
    expect(toggle(other.id).getAttribute('aria-expanded')).toBe('true');
    expect(JSON.stringify(project)).toBe(initial);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

import { createVideoProjectFromRecording } from '../../../../features/video/project/factories/creation';
import { createVideoProjectMotionRegion } from '../../../../features/video/project/motion';
import { bindMotionRegionToClip } from '../../../../features/video/project/motion/source-binding';
import { editMotionKeys } from '../../../project/operations/motion-keys';

const snapshot = vi.fn();
const port = {
  selectMotionRegion: vi.fn(),
  selectClip: vi.fn(),
  setPlaying: vi.fn(),
  setCurrentTime: vi.fn(),
  updateMotionRegion: vi.fn(),
  isPlaying: false,
};
vi.mock('../../../runtime/controller/store', () => {
  const read = (select: (state: typeof port) => unknown) => select(port);
  return {
    getCurrentVideoEditorProjectSnapshot: () => snapshot(),
    useVideoEditorClipSelectionPort: read,
    useVideoEditorEffectEditingPort: read,
    useVideoEditorTimelineEditingPort: read,
    useVideoEditorPlaybackPort: read,
  };
});

it('seeks to an FX interval, adds a key and commits its move only against the original project', () => {
  const project = createVideoProjectFromRecording({
    recordingId: 'id',
    filename: 'clip.webm',
    width: 320,
    height: 180,
    duration: 6,
    mimeType: 'video/webm',
    size: 10,
  });
  const clip = project.clips.find((c) => c.type === 'VIDEO')!;
  clip.sourceStyles = [{ id: 'style', start: 1, end: 3 }];
  const region = bindMotionRegionToClip(
    {
      ...createVideoProjectMotionRegion(project, 0),
      duration: 4,
      effect: '3d',
      perspective: { enabled: true, rotateX: 10, rotateY: -20, rotateZ: 0, strength: 0.4 },
    },
    clip
  );
  project.motionRegions = [region];
  project.motionRegions = editMotionKeys(project, region, { kind: 'add', id: 'mid', time: 2 })!;
  const reveal = vi.fn();
  const node = document.createElement('div');
  const root = createRoot(node);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  try {
    act(() =>
      root.render(
        <TimelineEffects selectedClipId={clip.id} project={project} onRevealEffect={reveal}>
          <ClipEffectsToggle clip={clip} width={600} />
          <ClipEffectRows
            trackId={clip.trackId}
            project={project}
            top={0}
            collapsed={false}
            pixelsPerSecond={100}
          />
        </TimelineEffects>
      )
    );
    act(() => node.querySelector<HTMLButtonElement>('[data-clip-effects]')!.click());
    const style = node.querySelector<HTMLButtonElement>('[data-clip-fx="style"] button')!;
    act(() => style.click());
    expect(port.selectClip).toHaveBeenCalledWith(clip.id);
    expect(port.setCurrentTime).toHaveBeenCalledWith(1);
    const button = node.querySelector<HTMLButtonElement>('[data-fx-kind="motion"] button')!;
    act(() => {
      button.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: 100 }));
    });
    expect(port.updateMotionRegion).toHaveBeenCalledWith(region.id, {
      keyEdit: { kind: 'add', id: expect.any(String), time: 1 },
    });
    const key = node.querySelector<HTMLButtonElement>('[data-fx-key="mid"]')!;
    key.setPointerCapture = vi.fn();
    key.hasPointerCapture = () => true;
    const fire = (type: string) =>
      act(() => {
        key.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: 250 }));
      });
    act(() => key.click());
    expect(reveal).toHaveBeenCalledWith('zoom', 'mid');
    snapshot.mockReturnValue(project);
    port.updateMotionRegion.mockClear();
    fire('pointerdown');
    fire('pointermove');
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(key.style.left).toBe('200px');
    fire('pointerup');
    expect(port.updateMotionRegion).not.toHaveBeenCalled();
    for (const current of [{ ...project }, project]) {
      snapshot.mockReturnValue(current);
      port.updateMotionRegion.mockClear();
      fire('pointerdown');
      fire('pointermove');
      expect(key.style.left).toBe('250px');
      fire('pointerup');
      if (current !== project) expect(port.updateMotionRegion).not.toHaveBeenCalled();
      else
        expect(port.updateMotionRegion).toHaveBeenCalledWith(region.id, {
          keyEdit: { kind: 'move', id: 'mid', time: 2.5 },
        });
    }
    expect(port.setCurrentTime).toHaveBeenLastCalledWith(2.5);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
