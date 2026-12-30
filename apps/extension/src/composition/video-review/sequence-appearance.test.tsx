// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import type { ReviewSourceAppearance } from './source-style-inspector';
import { SequenceControlsContext, type Controls } from './sequence-controls';
import { ReviewSequencePaint } from './use-sequence';
import { SequenceAppearance } from './sequence-appearance';
import { SequenceStyleActions } from './sequence-style-actions';
import { translate } from '../../platform/i18n';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (await import('../../platform/i18n/catalog-fixture.test-support'))
    .translateCatalogFixture,
}));

type Editor = ComponentProps<typeof ReviewSourceAppearance>;
let editor: Editor;
vi.mock('./source-style-inspector', () => ({
  ReviewSourceAppearance: (props: Editor) => {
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
  select = vi.fn();
const canvas = {
  windowHeader: undefined,
  sourceFilters: undefined,
  headerIdentity: 'canvas',
  disabled: false,
  pending: false,
};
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

function show(
  overrides: Partial<Controls> | null = {},
  actions = false,
  section: Editor['section'] = 'header'
) {
  const controls =
    overrides && ({ sequence, track, focus: {}, time: 4, apply, ...overrides } as Controls);
  act(() =>
    root.render(
      <SequenceControlsContext.Provider value={controls}>
        <ReviewSequencePaint.Provider value={paint}>
          {actions ? (
            <SequenceStyleActions id="one" disabled={false} select={select} />
          ) : (
            <SequenceAppearance {...canvas} section={section} />
          )}
        </ReviewSequencePaint.Provider>
      </SequenceControlsContext.Provider>
    )
  );
}
it('opens the selected video header without writing to the canvas', () => {
  show();
  expect(editor.section).toBe('header');
  expect(editor.headerIdentity).toBe(JSON.stringify([canvas.headerIdentity, track.id]));
  editor.onWindowHeaderChange?.(undefined);
  expect(apply).toHaveBeenCalledWith(
    expect.objectContaining({
      kind: 'appearance',
      trackId: track.id,
      value: expect.objectContaining({ windowHeader: null }),
    })
  );
});

it('always edits the video track even over a selected clip or a gap', () => {
  show(null);
  expect(editor.headerIdentity).toBe(canvas.headerIdentity);
  for (const context of [{ time: 4 }, { time: 14 }, { time: 4, clip }]) {
    show(context);
    expect(host.querySelector('fieldset button')).toBeNull();
    expect(editor.section).toBe('header');
    expect(editor.inheritance).toBeUndefined();
    editor.onWindowHeaderChange?.(undefined);
    expect(apply.mock.lastCall?.[0]).toEqual({
      kind: 'appearance',
      trackId: track.id,
      value: { ...track.appearance, windowHeader: null },
    });
    show(context, false, 'filter');
    expect(editor.section).toBe('filter');
    editor.onSourceFiltersChange?.(undefined);
    expect(apply.mock.lastCall?.[0]).toEqual({
      kind: 'appearance',
      trackId: track.id,
      value: { ...track.appearance, sourceFilters: null },
    });
  }
  show({ clip, blocked: true, failed: true }, false, 'filter');
  expect(host.querySelector('[role=alert]')).toBeTruthy();
  expect(editor.disabled).toBe(true);
  apply.mockClear();
  editor.onSourceFiltersChange?.(undefined);
  expect(apply).not.toHaveBeenCalled();
});

it('explains a locked track while keeping both style tabs available for inspection', () => {
  show({ track: { ...track, locked: true } });
  expect(host.querySelector('[role=status]')?.textContent).toBe(
    translate('gallery.videoReview.trackEditBlocked')
  );
  expect(host.querySelector('[data-style-editor]')).toBeTruthy();
  expect(editor.disabled).toBe(true);
  editor.onWindowHeaderChange?.(undefined);
  editor.onSourceFiltersChange?.(undefined);
  expect(apply).not.toHaveBeenCalled();

  show({ blocked: true });
  expect(host.querySelector('[role=status]')).toBeNull();
  expect(editor.disabled).toBe(true);
  show({ blocked: false });
  expect(editor.disabled).toBe(false);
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

it('handles blocked, missing, range fallback and focus restoration on style dialog close', async () => {
  const context = {
    document: { sequence },
    timelineSelection: { kind: 'point' },
    position: { resultTime: 6 },
  };
  const capture = vi.fn().mockReturnValue(context);
  const commands = { capture } as unknown as Controls['commands'];
  const render = (args: Partial<Controls> = {}, disabled = false, id = 'one') => {
    const controls = { sequence, track, focus: {}, time: 4, apply, commands, ...args } as Controls;
    act(() =>
      root.render(
        <SequenceControlsContext.Provider value={controls}>
          <ReviewSequencePaint.Provider value={paint}>
            <div data-ui="gallery.videoReview.timePlane" tabIndex={-1} />
            <SequenceStyleActions id={id} disabled={disabled} select={select} />
          </ReviewSequencePaint.Provider>
        </SequenceControlsContext.Provider>
      )
    );
  };
  const button = (name: Parameters<typeof translate>[0]) =>
    [...document.querySelectorAll('button')].find((el) => el.textContent === translate(name))!;
  const split = () => button('gallery.videoReview.sequenceSplitStyle');
  const replace = () => button('gallery.videoReview.sequenceReplaceStyle');
  const back = () => button('gallery.videoReview.startBack');
  const confirm = () => button('gallery.videoReview.sequenceSeparateStyle');
  const flushFrame = () =>
    act(async () => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    });

  render({}, false, 'missing');
  expect(host.querySelector('button')).toBeNull();

  render({ blocked: true });
  expect(split().disabled).toBe(true);
  expect(replace().disabled).toBe(true);
  render({ track: { ...track, locked: true } });
  expect(split().disabled).toBe(true);
  expect(replace().disabled).toBe(true);
  render({}, true);
  expect(split().disabled).toBe(true);
  expect(replace().disabled).toBe(true);

  render({ time: 10 });
  expect(split().disabled).toBe(true);
  expect(replace().disabled).toBe(true);

  render();
  capture.mockReturnValueOnce(null);
  act(() => split().click());
  capture.mockReturnValueOnce({ ...context, position: { resultTime: 10 } });
  act(() => split().click());
  expect(apply).not.toHaveBeenCalled();

  capture.mockReturnValueOnce({ ...context, position: {} });
  act(() => replace().click());
  expect(document.querySelector('[role=dialog]')).toBeNull();
  capture.mockReturnValueOnce({ ...context, playbackRange: { start: 12, end: 15 } });
  act(() => replace().click());
  expect(document.querySelector('[role=dialog]')).toBeNull();

  capture.mockReturnValueOnce({ ...context, playbackRange: { start: 3, end: 8 } });
  act(() => replace().click());
  expect(document.querySelector('[role=dialog]')?.textContent).toContain('0:03.000–0:08.000');
  render({ blocked: true });
  expect(confirm().disabled).toBe(true);
  render();
  act(() => back().click());
  (document.activeElement as HTMLElement)?.blur();
  await flushFrame();
  expect(document.activeElement).toBe(replace());

  capture.mockReturnValueOnce({
    ...context,
    timelineSelection: { kind: 'range', start: 4, end: 9 },
  });
  act(() => replace().click());
  expect(document.querySelector('[role=dialog]')?.textContent).toContain('0:04.000–0:09.000');
  render({ blocked: true });
  act(() => back().click());
  host.tabIndex = -1;
  host.focus();
  await flushFrame();
  expect(document.activeElement).toBe(
    host.querySelector('[data-ui="gallery.videoReview.timePlane"]')
  );

  render();
  capture.mockReturnValueOnce({ ...context, playbackRange: { start: 3, end: 8 } });
  act(() => replace().click());
  act(() => back().click());
  split().focus();
  await flushFrame();
  expect(document.activeElement).toBe(split());
});
