// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createTimelineTestProps } from '../test-support';
import { reconcileProjectMutation } from '../../../project/state/helpers';
import { createVideoProjectFromRecording } from '../../../../features/video/project/factories/creation';
import { splitProjectClipsAtTimeWithResult } from '../../../project/state/clip-timeline/split';
import { TrimCommands } from './trim-commands';
import { useTimelineClipMenu } from './menu';

it('keeps the selection on context press and disables unavailable operations', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const props = createTimelineTestProps();
  props.selection = { kind: 'clip-group', anchorClipId: 'clip', clipIds: ['clip', 'other'] };
  props.project.tracks[0]!.locked = true;
  props.canDeleteSelectedClip = false;
  props.canDuplicateSelection = false;
  props.onSelectClip = vi.fn();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  function Harness() {
    const menu = useTimelineClipMenu(props);
    return (
      <div onContextMenu={menu.open}>
        <button data-project-timeline-clip="clip">Clip</button>
        {menu.content}
      </div>
    );
  }
  try {
    act(() => root.render(<Harness />));
    const button = host.querySelector('button')!;
    const open = () =>
      act(() => {
        button.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
      });
    open();
    expect(props.onSelectClip).not.toHaveBeenCalled();
    const items = document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
    expect(items).toHaveLength(4);
    props.project = { ...props.project };
    act(() => root.render(<Harness />));
    expect(document.querySelectorAll('[role="menuitem"]')).toHaveLength(4);
    expect([...items].every((item) => item.disabled)).toBe(true);
    act(() => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    props.canSplitSelectedClip = true;
    props.onSplitSelectedClip = vi.fn();
    act(() => root.render(<Harness />));
    open();
    act(() => document.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click());
    expect(props.onSplitSelectedClip).toHaveBeenCalledOnce();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    props.selection = { kind: 'scene' };
    act(() => root.render(<Harness />));
    open();
    expect(props.onSelectClip).toHaveBeenCalledWith('clip');
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('retains the interval confirmation after save acknowledgement but rejects a new edit', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const props = createTimelineTestProps();
  props.selection = { kind: 'clip', clipId: 'clip' };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  function Harness() {
    const menu = useTimelineClipMenu(props);
    return (
      <div onContextMenu={menu.open}>
        <button data-project-timeline-clip="clip">Clip</button>
        {menu.content}
      </div>
    );
  }
  const last = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].at(-1)!;
  try {
    act(() => root.render(<Harness />));
    act(() => {
      host.querySelector('button')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    });
    act(() => last().click());
    expect(document.querySelectorAll('[role="menuitem"]')).toHaveLength(2);
    expect(last().disabled).toBe(false);
    props.project = { ...props.project, updatedAt: props.project.updatedAt + 1 };
    act(() => root.render(<Harness />));
    expect(last().disabled).toBe(false);
    props.project = { ...props.project, clips: [] };
    act(() => root.render(<Harness />));
    expect(last().disabled).toBe(true);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('shows both cached edge frames and commits roll and ripple from either side', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const original = createVideoProjectFromRecording({
    recordingId: 'id',
    filename: 'clip.webm',
    width: 320,
    height: 180,
    duration: 6,
    mimeType: 'video/webm',
    size: 10,
  });
  const { project } = splitProjectClipsAtTimeWithResult(original, original.clips[0]!.id, 3)!;
  const [left, right] = project.clips.filter((item) => item.type === 'VIDEO');
  const host = document.createElement('div');
  const root = createRoot(host);
  const commit = vi.fn((next: typeof project) => reconcileProjectMutation(project, next));
  try {
    for (const clip of [left!, right!]) {
      const time = clip === left ? 2 : 4;
      act(() =>
        root.render(
          <TrimCommands
            project={project}
            time={time}
            clipId={clip.id}
            commit={commit}
            previews={{
              [left!.id]: { kind: 'image', url: 'left.png' },
              [right!.id]: { kind: 'image', url: 'right.png' },
            }}
          />
        )
      );
      const commands = host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
      expect(commands).toHaveLength(3);
      expect([...host.querySelectorAll('img')].map((img) => img.getAttribute('src'))).toEqual([
        'left.png',
        'right.png',
      ]);
      for (const command of commands) act(() => command.click());
      expect(commit.mock.results.map((result) => result.value.duration).sort()).toEqual([4, 5, 6]);
      commit.mockClear();
    }
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
