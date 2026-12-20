// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import type { ReviewSourceStyleInspector } from './source-style-inspector';
import { SequenceControlsContext, type Controls } from './sequence-controls';
import { ReviewSequencePaint } from './use-sequence';
import { SequenceAppearance } from './sequence-appearance';
import { SequenceStyleActions } from './sequence-style-actions';
import { translate } from '../../platform/i18n';

type Editor = ComponentProps<typeof ReviewSourceStyleInspector>;
let editor: Editor;
vi.mock('./source-style-inspector', () => ({
  ReviewSourceStyleInspector: (props: Editor) => {
    editor = props;
    return <div data-style-editor />;
  },
}));

const fixture = sequenceFixture();
const track = { ...fixture.tracks[0]!, styles: [{ id: 'one', start: 2, end: 10, appearance: {} }] };
const clip = track.clips[0]!;
const sequence = { ...fixture, tracks: [track] };
const apply = vi.fn(),
  paint = vi.fn(),
  importLayer = vi.fn(),
  select = vi.fn();
const canvas = {
  background: track.appearance.background,
  time: 3,
  disabled: false,
  pending: false,
} as Editor;
let host: HTMLElement, root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  host.dataset['ui'] = 'gallery.videoReview.dialog';
  document.body.append(host);
  root = createRoot(host);
  vi.clearAllMocks();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function show(overrides: Partial<Controls> | null = {}, actions = false) {
  const controls =
    overrides && ({ sequence, track, focus: {}, time: 4, apply, ...overrides } as Controls);
  act(() =>
    root.render(
      <SequenceControlsContext.Provider value={controls}>
        <ReviewSequencePaint.Provider value={paint}>
          {actions ? (
            <SequenceStyleActions id="one" disabled={false} select={select} />
          ) : (
            <SequenceAppearance {...canvas} importLayer={importLayer} />
          )}
        </ReviewSequencePaint.Provider>
      </SequenceControlsContext.Provider>
    )
  );
}
it('edits the clip under the playhead, clears the preview and falls back to the layer in a gap', () => {
  show(null);
  expect(editor.background).toBe(canvas.background);
  show();
  const tabs = () => [...host.querySelectorAll<HTMLButtonElement>('fieldset button')];
  expect(tabs()).toHaveLength(3);
  act(() => tabs()[2]!.click());
  expect(editor.inheritance?.background).toBe(true);
  const file = new File(['a'], 'photo.png');
  editor.onImportBackgroundImage?.(file, 'origin');
  expect(importLayer).toHaveBeenCalledWith(file, 'origin', { trackId: track.id, clipId: clip.id });
  editor.onBackgroundPreview?.({ enabled: true });
  expect(paint).toHaveBeenCalledWith(expect.objectContaining({ track, clipId: clip.id }));
  editor.onBackgroundPreview?.(null);
  expect(paint).toHaveBeenLastCalledWith(undefined);
  editor.inheritance?.onChange('background', false);
  expect(apply).toHaveBeenLastCalledWith({
    kind: 'appearance',
    trackId: track.id,
    clipId: clip.id,
    value: { background: track.appearance.background },
  });
  editor.onWindowHeaderChange?.(undefined);
  expect(apply.mock.lastCall?.[0].value).toEqual({ windowHeader: null });
  editor.onSourceFiltersChange?.(undefined);
  expect(apply.mock.lastCall?.[0].value).toEqual({ sourceFilters: null });
  show({ time: 14 });
  expect(tabs()).toHaveLength(2);
  expect(editor.inheritance).toBeUndefined();
  editor.onBackgroundChange?.({ enabled: true });
  expect(apply.mock.lastCall?.[0]).toMatchObject({
    kind: 'appearance',
    trackId: track.id,
    value: { background: { enabled: true } },
  });
  expect(apply.mock.lastCall?.[0]).not.toHaveProperty('clipId');
  show({ time: 14, clip });
  expect(editor.inheritance?.sourceFilters).toBe(true);
  show({ clip, blocked: true, failed: true });
  expect(host.querySelector('[role=alert]')).toBeTruthy();
  expect(editor.disabled).toBe(true);
  apply.mockClear();
  editor.onBackgroundChange?.({ enabled: false });
  expect(apply).not.toHaveBeenCalled();
});

it('splits only inside the style and keeps replacement separate from video editing', () => {
  const context = {
    document: { sequence },
    timelineSelection: { kind: 'point' },
    position: { resultTime: 6 },
  };
  const capture = vi.fn().mockReturnValue(context);
  const commands = { capture } as unknown as Controls['commands'];
  const render = (args: Partial<Controls> = {}) => show({ commands, ...args }, true);
  const button = (name: Parameters<typeof translate>[0]) =>
    [...document.querySelectorAll('button')].find((el) => el.textContent === translate(name))!;
  const split = () => button('gallery.videoReview.sequenceSplitStyle');
  const replace = () => button('gallery.videoReview.sequenceReplaceStyle');
  const confirm = () => button('gallery.videoReview.sequenceSeparateStyle');
  show(null, true);
  expect(host.querySelector('button')).toBeNull();
  render({ time: 2 });
  expect(split().disabled).toBe(true);
  expect(replace().disabled).toBe(true);
  render();
  act(() => split().click());
  expect(apply).toHaveBeenCalledWith({
    kind: 'split-style',
    trackId: track.id,
    styleId: 'one',
    time: 6,
  });
  capture.mockReturnValueOnce(null);
  act(() => replace().click());
  expect(document.querySelector('[role=dialog]')).toBeNull();
  act(() => replace().click());
  expect(confirm().disabled).toBe(false);
  render({ sequence: { ...sequence, tracks: [] } });
  expect(confirm().disabled).toBe(true);
  act(() => button('gallery.videoReview.startBack').click());
  expect(apply).toHaveBeenCalledTimes(1);
  const range = { start: 1, end: 7 };
  render({ time: 1, range });
  expect(replace().disabled).toBe(false);
  capture.mockReturnValue({ ...context, playbackRange: { result: range } });
  act(() => replace().click());
  act(() => confirm().click());
  const [command, complete] = apply.mock.lastCall!;
  expect(command).toEqual({
    kind: 'style',
    trackId: track.id,
    style: { id: expect.any(String), start: 2, end: 7, appearance: {} },
    replace: true,
  });
  expect(select).not.toHaveBeenCalled();
  complete();
  expect(select).toHaveBeenCalledWith(command.style.id);
  capture.mockReturnValue({ ...context, timelineSelection: { kind: 'range', start: 0, end: 12 } });
  act(() => replace().click());
  expect(document.querySelector('[role=dialog]')).toBeNull();
});
