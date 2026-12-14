// @vitest-environment jsdom
import { createLiveTool } from './live-region-edit';
import * as tracking from '../../workflows/video-review/track-region';
import {
  createQuickEditAdvancedState,
  createQuickEditAdvancedContent,
} from '../../features/video/review/advanced/defaults';
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ReviewShapeInspector } from './annotation-shape-inspector';
import {
  createReviewRectangle,
  editRectangleKeys,
} from '../../features/video/review/annotation-effects/shape';
import { translate } from '../../platform/i18n';
import { InspectorLayout } from '../../ui/compact-inspector-controls/layout';

it('edits the selected curve, distinguishes a sampled point and removes keys independently', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let clip = createReviewRectangle(1, 4, 0);
  type Editor = ComponentProps<typeof ReviewShapeInspector>['editor'];
  const changeShape: Editor['changeShape'] = (_id, change) => {
    clip = change(clip);
  };
  const hide = vi.fn();
  const show = vi.fn((_curve: Parameters<Editor['curveSelection']['show']>[0]) => hide);
  const splitShape = vi.fn();
  const editor = {
    splitShape,
    changeShape,
    curveSelection: { show },
  } as unknown as Editor;
  const seek = vi.fn();
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks.audio = true;
  advanced.audio.music = [
    {
      id: 'm',
      assetId: 'music',
      timelineStart: 0,
      sourceOffset: 0,
      duration: 4,
      muted: false,
      volume: 1,
      fadeIn: 0,
      fadeOut: 0,
      beatMarkers: [1.2],
    },
  ];
  function render(time: number) {
    act(() =>
      root.render(
        <InspectorLayout>
          <ReviewShapeInspector
            clip={clip}
            advanced={advanced}
            editor={editor}
            busy={false}
            segments={[]}
            time={time}
            seek={seek}
          />
        </InspectorLayout>
      )
    );
  }
  function click(name: string) {
    const button = [...host.querySelectorAll('button')].find(
      (item) => item.getAttribute('aria-label') === name
    );
    if (!button) throw new Error(name + ' ' + host.textContent);
    if (name === translate('gallery.videoReview.shapeSplit'))
      expect(button.textContent).toContain(name);
    act(() => button.click());
  }
  try {
    render(1);
    click(translate('gallery.videoReview.shapeSplit'));
    expect(splitShape).not.toHaveBeenCalled();
    click(translate('gallery.videoReview.shapeFade'));
    expect(clip.keys?.opacity?.map((k) => k.value)).toEqual([0, 1, 1, 0]);
    const original = clip;
    render(1);
    click(translate('gallery.videoReview.shapeArrow'));
    expect(clip).toEqual({ ...original, kind: 'arrow', strokeWidth: 4 });
    render(1);
    click(translate('gallery.videoReview.shapeName'));
    expect(clip).toEqual(original);
    render(1.15);
    click(translate('gallery.videoReview.focusKeyNext'));
    expect(seek).toHaveBeenLastCalledWith(1.3);
    const opacity = ' · ' + translate('gallery.videoReview.shapeOpacity');
    render(1.150000785);
    click(translate('gallery.videoReview.focusAddKey') + opacity);
    expect(clip.keys!.opacity![1]!.value).toBeCloseTo(0.5);
    render(1.15);
    const hold = [...host.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === translate('gallery.videoReview.focusKeyHold')
    );
    expect(hold).toBeDefined();
    expect(show).toHaveBeenLastCalledWith(
      expect.objectContaining({ selectedId: clip.keys!.opacity![1]!.id })
    );
    click(translate('gallery.videoReview.keySpeedGraph'));
    const graph = show.mock.calls.at(-1)![0].speed!;
    expect(graph.speed).toEqual({ start: 1, end: 1 });
    act(() => graph.commit({ start: 0, end: 2 }));
    expect(clip.keys?.opacity?.[1]?.easeWeights).toEqual([0, 1, 0]);
    act(() => graph.commit({ start: 2, end: 0 }));
    expect(clip.keys?.opacity?.[1]?.easeWeights).toEqual([0, 1, 0]);
    render(1.15);
    click(translate('gallery.videoReview.focusKeyNext'));
    expect(seek).toHaveBeenLastCalledWith(1.3);
    act(() => hold!.click());
    expect(clip.keys?.opacity?.[1]?.transition).toBe('hold');
    render(1.15);
    const points = show.mock.calls.at(-1)![0].points;
    expect(points[0]!.project).toBeUndefined();
    expect(points.at(-1)!.project).toBeUndefined();
    const before = clip.keys!.opacity![1]!;
    const project = points[1]!.project!;
    expect(project(1.3)).toBeNull();
    expect(project(0.9)).toBeNull();
    const snapshot = clip;
    project(1.2)!.commit();
    expect(clip.keys?.opacity?.[1]).toEqual({ ...before, at: 1.2 - 1 });
    clip = snapshot;
    click(translate('gallery.videoReview.snapBeat'));
    expect(clip.keys?.opacity?.[1]).toEqual({ ...before, at: 1.2 - 1 });
    project(1.1)!.commit();
    expect(clip.keys?.opacity?.[1]?.at).toBeCloseTo(0.2);
    render(1.2);
    click(translate('gallery.videoReview.focusDeleteKey') + opacity);
    expect(clip.keys!.opacity).toHaveLength(4);
    render(1.15);
    click(translate('gallery.videoReview.shapeClear'));
    expect(clip.opacity).toBeCloseTo(0.5);
    expect(clip.keys).toBeUndefined();
    render(1.15);
    expect(hide).toHaveBeenCalled();
    click(translate('gallery.videoReview.shapeSplit'));
    expect(splitShape).toHaveBeenCalledWith(clip.id, 1.15);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('seeks to an uncertain sample and cancels outstanding tracking when playback starts', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const show = vi.fn();
  const clip = editRectangleKeys(createReviewRectangle(1, 4, 0, true), [
    { at: 0, property: 'sourceY', value: 0.2 },
  ]);
  const seek = vi.fn(),
    changeShape = vi.fn();
  const content = {
    ...createQuickEditAdvancedContent(),
    zoom: { enabled: true, regions: [] },
    annotationEffects: { enabled: true, instances: [], shapeClips: [clip] },
  };
  const snapshot = {
    document: { advancedContent: content },
    snapshot: {
      workspace: { source: { width: 1280, height: 720 }, advanced: { ui: { tracks: {} } } },
    },
  };
  type Props = ComponentProps<typeof ReviewShapeInspector>;
  const resource = {
    session: { getSnapshot: () => snapshot },
    file: new Blob(),
  } as unknown as NonNullable<Props['resource']>;
  const editor = { changeShape, curveSelection: { show } } as unknown as Props['editor'];
  const spy = vi
    .spyOn(tracking, 'trackRegion')
    .mockResolvedValueOnce({ clip, content, report: { keys: 0, through: 1.2, manualAt: 1.3 } })
    .mockImplementation(
      ({ signal }) =>
        new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    );
  const render = (busy: boolean) =>
    act(() =>
      root.render(
        <InspectorLayout>
          <ReviewShapeInspector
            {...{ clip, resource, editor, seek, busy }}
            time={1}
            segments={[
              {
                kind: 'speed',
                rate: 0.5,
                sourceStart: 0,
                sourceEnd: 4,
                resultStart: 0,
                resultEnd: 8,
              },
            ]}
          />
        </InspectorLayout>
      )
    );
  const click = async (label: string) =>
    act(async () => {
      [...host.querySelectorAll('button')]
        .find((b) => b.getAttribute('aria-label')?.startsWith(label))!
        .click();
    });
  try {
    content.canvas = {
      width: 1280,
      height: 720,
      crop: { x: 0.4, y: 0.4, width: 0.2, height: 0.2 },
    };
    render(false);
    const button = () =>
      [...host.querySelectorAll('button')].find(
        (b) => b.getAttribute('aria-label') === translate('gallery.videoReview.followRegion')
      )!;
    expect(button().disabled).toBe(true);
    expect(host.textContent).toContain(translate('gallery.videoReview.liveCrop'));
    expect(spy).not.toHaveBeenCalled();
    content.canvas = {
      width: 1280,
      height: 720,
      crop: { x: 0.05, y: 0.05, width: 0.9, height: 0.9 },
    };
    render(false);
    expect(button().disabled).toBe(false);
    expect(show).toHaveBeenCalledWith(
      expect.objectContaining({ selectedId: clip.keys!.sourceY![0]!.id })
    );
    const sourceLabel = translate('gallery.videoReview.sourceWidth');
    expect(
      host.querySelector('[aria-label$="· ' + sourceLabel + '"]')?.closest('details')?.open
    ).toBe(false);
    expect(host.querySelector('[role=switch]')).toBeNull();
    await click(translate('gallery.videoReview.followRegion'));
    expect(host.textContent).toContain('0:00.7');
    const keyed = editRectangleKeys(clip, [{ property: 'sourceY', value: 0.21, at: 0.1 }]);
    content.annotationEffects.shapeClips = [keyed];
    render(false);
    expect(button().disabled).toBe(true);
    expect(host.textContent).toContain(translate('gallery.videoReview.followKey'));
    expect(host.textContent).toContain('0:00.7');
    content.annotationEffects.shapeClips = [clip];
    render(false);
    await click(translate('gallery.videoReview.followManual'));
    expect(seek).toHaveBeenCalledWith(1.3);
    await click(translate('gallery.videoReview.followRegion'));
    render(true);
    expect(spy.mock.calls[1]![0].signal.aborted).toBe(true);
    expect(changeShape).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    spy.mockRestore();
    vi.unstubAllGlobals();
  }
});

it.each(['fit', 'reset'])('keeps focus in the editor for Undo when %s disappears', (action) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const liveTool = createLiveTool();
  let clip = createReviewRectangle(0, 4, 0, true);
  liveTool.update(clip.id, { place: action === 'reset', free: true });
  const editor = { liveTool, changeShape: vi.fn() } as unknown as ComponentProps<
    typeof ReviewShapeInspector
  >['editor'];
  const layout = { aspect: 1, limits: { top: 0, bottom: 1, left: 0.4, right: 1 } };
  const render = () =>
    root.render(
      <InspectorLayout>
        <ReviewShapeInspector
          {...{ clip, editor, layout }}
          time={1}
          segments={[]}
          busy={false}
          seek={vi.fn()}
        />
      </InspectorLayout>
    );
  try {
    act(render);
    const reset = host.querySelector<HTMLButtonElement>(
      '[aria-label="' +
        translate(
          action === 'fit' ? 'gallery.videoReview.liveFit' : 'gallery.videoReview.liveReset'
        ) +
        '"]'
    )!;
    act(() => {
      reset.focus();
      reset.click();
      clip = vi.mocked(editor.changeShape).mock.calls[0]![1](clip);
      render();
    });
    expect(reset.isConnected).toBe(false);
    expect(host.contains(document.activeElement)).toBe(true);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
