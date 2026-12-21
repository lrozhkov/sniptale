// @vitest-environment jsdom
import { act } from 'react';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import { createQuickEditZoomRegion, spatialFocus } from '../../features/video/review/advanced/zoom';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { prepareSequenceExecution } from '../../workflows/video-review/sequence-frames';
import { PreviewMonitorControls } from './preview-monitor-controls';
import {
  PreviewMonitorContext,
  monitorExecution,
  originalView,
  resultView,
  usePreviewMonitor,
} from './preview-monitor';

const original = sequenceFixture();
const screen = original.tracks[0]!;
const clip = screen.clips[0]!;
const camera = {
  ...screen,
  id: 'camera',
  visible: false,
  clips: [{ ...clip, id: 'second', occurrenceId: 'other', start: 2 }],
};
const sequence = { ...original, tracks: [screen, camera] };
const canvas = { width: 1920, height: 1080 };
const media = {
  read: async () => {
    throw new Error('unexpected decode');
  },
};
const execution = prepareSequenceExecution(sequence, canvas, media);

it('isolates a hidden track on its own clock and leaves gaps and the project intact', () => {
  const view = monitorExecution(execution, originalView(camera.id));
  expect(view.media).toBe(media);
  expect(view.projection.duration).toBe(execution.projection.duration);
  expect(view.projection.frameAt(1).layers).toEqual([]);
  expect(view.projection.frameAt(3).layers).toMatchObject([
    { trackId: camera.id, address: { sourceTime: 1 } },
  ]);
  expect(execution.projection.frameAt(3).layers.map((layer) => layer.trackId)).toEqual([screen.id]);
  expect(camera.visible).toBe(false);
});

it('bypasses spatial focus independently of ordinary zoom without changing authored motion', () => {
  const content = createQuickEditAdvancedContent();
  const zoom = createQuickEditZoomRegion({ id: 'zoom', at: 0 });
  const spatial = spatialFocus(createQuickEditZoomRegion({ id: 'camera', at: 4 }));
  content.zoom = { enabled: true, regions: [zoom, spatial] };
  const full = prepareSequenceExecution(sequence, canvas, media, content);
  const filtered = monitorExecution(full, { ...resultView, spatial: false });
  const regions = filtered.layerContext!.content!.zoom.regions;
  expect(regions[0]).toBe(zoom);
  expect(regions[1]?.dormant).toBe(true);
  expect(spatial.dormant).toBeFalsy();
  const withoutZoom = monitorExecution(full, { ...resultView, framing: false });
  const retained = withoutZoom.layerContext!.content!.zoom.regions;
  expect(retained[0]?.dormant).toBe(true);
  expect(retained[1]).toBe(spatial);
  expect(zoom.dormant).toBeFalsy();
});

it('bypasses track appearance in the mix and can restore it on an isolated source', () => {
  const styled = {
    ...screen,
    appearance: { ...screen.appearance, windowHeader: DEFAULT_WINDOW_HEADER },
  };
  const full = prepareSequenceExecution({ ...sequence, tracks: [styled, camera] }, canvas, media);
  const raw = originalView(screen.id);
  const header = (picture: typeof full) =>
    picture.projection.frameAt(1).layers[0]?.appearance.windowHeader;
  expect(header(monitorExecution(full, { ...resultView, style: false }))).toBeUndefined();
  expect(header(monitorExecution(full, raw))).toBeUndefined();
  expect(header(monitorExecution(full, { ...raw, style: true }))).toEqual(DEFAULT_WINDOW_HEADER);
  expect(header(full)).toEqual(DEFAULT_WINDOW_HEADER);
});

it('restores the last monitor options and returns to the output if its track disappears', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  let current!: ReturnType<typeof usePreviewMonitor>;
  function Probe({ picture }: { picture: typeof execution }) {
    current = usePreviewMonitor(picture, camera.id, true, undefined);
    return null;
  }
  try {
    await act(async () => root.render(<Probe picture={execution} />));
    expect(current.controls?.target.trackId).toBe(camera.id);
    const custom = { ...current.controls!.target, graphics: true };
    act(() => current.controls!.select(custom));
    act(() => current.controls!.select(resultView));
    expect(current.picture).toBe(execution);
    act(() => current.controls!.select(current.controls!.target));
    expect(current.controls?.view).toEqual(custom);
    const remaining = prepareSequenceExecution(original, canvas, media);
    await act(async () => root.render(<Probe picture={remaining} />));
    expect(current.picture).toBe(remaining);
    expect(current.controls?.view).toBeNull();
    expect(current.controls?.target.trackId).toBe(screen.id);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('keeps monitor options open on empty menu space and dismisses on outside press', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  function Probe() {
    const { controls } = usePreviewMonitor(execution, camera.id, true, undefined);
    return (
      <PreviewMonitorContext.Provider value={controls}>
        <PreviewMonitorControls inset={false} disabled={false} fullscreen={false} />
      </PreviewMonitorContext.Provider>
    );
  }
  try {
    await act(async () => root.render(<Probe />));
    const trigger = host.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')!;
    await act(async () => trigger.click());
    const menu = document.querySelector('[role="dialog"]')!;
    const options = () => menu.querySelectorAll<HTMLButtonElement>('button[aria-pressed]');
    expect(options()[0]!.getAttribute('aria-pressed')).toBe('true');
    const key = (key: string) => {
      act(() => {
        document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      });
    };
    key('ArrowDown');
    expect(document.activeElement).toBe(options()[1]);
    key('ArrowUp');
    expect(document.activeElement).toBe(options()[0]);
    act(() => options()[1]!.click());
    expect(options()[1]!.getAttribute('aria-pressed')).toBe('true');
    act(() => options()[2]!.click());
    expect(options()[2]!.getAttribute('aria-pressed')).toBe('true');
    act(() => options()[3]!.click());
    expect(options()[3]!.getAttribute('aria-pressed')).toBe('true');
    act(() => menu.querySelector<HTMLButtonElement>('button:not([aria-pressed])')!.click());
    expect(options()[3]!.getAttribute('aria-pressed')).toBe('false');
    act(() => options()[0]!.click());
    expect(options()[0]!.getAttribute('aria-pressed')).toBe('true');
    const press = (node: Element) =>
      node.dispatchEvent(
        new MouseEvent('pointerdown', {
          bubbles: true,
          cancelable: true,
          button: 0,
        })
      );
    act(() => {
      expect(press(menu)).toBe(false);
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    act(() => {
      press(document.body);
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    act(() => trigger.click());
    key('Escape');
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    const toggle = host.querySelector<HTMLButtonElement>('button[aria-pressed]')!;
    act(() => toggle.click());
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    act(() => toggle.click());
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
