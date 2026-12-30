// @vitest-environment jsdom
import { ReviewInspectorPresentation } from './inspector-sections';
import { createLiveTool } from './live-region-edit';
import { createReviewCommandFixture } from './editor-fixture.test-support';
import { useReviewEditorShortcuts } from './use-review-shortcuts';
import * as tracking from '../../workflows/video-review/track-region';
import {
  createQuickEditAdvancedState,
  createQuickEditAdvancedContent,
} from '../../features/video/review/advanced/defaults';
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { addReviewShapeKeyAtResultTime, ReviewShapeInspector } from './annotation-shape-inspector';
import type { ReviewKeyDragDraft } from './timeline-resize-guide';
import {
  createReviewPrivacy,
  createReviewRectangle,
  editRectangleKeys,
} from '../../features/video/review/annotation-effects/shape';
import { translate } from '../../platform/i18n';
import { InspectorLayout } from '../../ui/compact-inspector-controls/layout';
import { FollowRegion } from './live-region-follow';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import { shapeParent } from '../../features/video/project/motion/shape-parent';

function expectActionIcon(button: HTMLButtonElement, icon: string) {
  expect(button.textContent).toContain(button.getAttribute('aria-label'));
  expect(button.querySelectorAll('svg')).toHaveLength(1);
  expect(button.querySelector(`svg.lucide-${icon}[aria-hidden="true"]`)).not.toBeNull();
}

it('discards a delayed placement proposal after another edit and accepts a fresh retry', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const clip = createReviewRectangle(1, 4, 0, true);
  const content = {
    ...createQuickEditAdvancedContent(),
    annotationEffects: { enabled: true, instances: [], shapeClips: [clip] },
  };
  const sequence = sequenceFixture();
  let snapshot = {
    document: { advancedContent: content, sequence },
    snapshot: { workspace: { source: sequence.sources[0], advanced: { ui: { tracks: {} } } } },
  };
  const resolved = new File(['real'], 'A.webm');
  const release = vi.fn();
  const resource = {
    session: { getSnapshot: () => snapshot },
    file: new File(['ignored'], 'first.webm'),
    sequenceMedia: { bind: () => ({ read: async () => ({ file: resolved }), release }) },
  } as unknown as ComponentProps<typeof FollowRegion>['resource'];
  const changeShape = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
  const updated = editRectangleKeys(clip, [{ at: 0, property: 'sourceX', value: 0.2 }]);
  const spy = vi.spyOn(tracking, 'trackRegion').mockImplementation(async (plan) => {
    expect(plan.file).toBe(resolved);
    if (spy.mock.calls.length === 1) snapshot = { ...snapshot, document: { ...snapshot.document } };
    return { clip: updated, content, report: { keys: 1, through: 1.5 } };
  });
  try {
    await act(async () =>
      root.render(
        <FollowRegion
          editor={{ changeShape }}
          resource={resource}
          clip={clip}
          busy={false}
          time={1}
          segments={buildReviewTimeMap(12, [])}
          seek={vi.fn()}
        />
      )
    );
    const follow = () => act(async () => host.querySelector('button')!.click());
    await follow();
    expect(changeShape).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledOnce();
    await follow();
    expect(changeShape).toHaveBeenCalledOnce();
    expect(host.textContent).toContain(translate('gallery.videoReview.followFailed'));
    expect(host.textContent).not.toContain(translate('gallery.videoReview.followThrough'));
    await follow();
    expect(changeShape.mock.calls[1]![1](clip)).toEqual(updated);
    expect(host.textContent).toContain(translate('gallery.videoReview.followThrough'));
    expect(release).toHaveBeenCalledTimes(3);
  } finally {
    act(() => root.unmount());
    spy.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('inserts and clears local curve values after the shape has received an outer group pose', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  let clip = editRectangleKeys(createReviewRectangle(1, 4, 0), [
    { at: 0, property: 'x', value: 0.1 },
    { at: 2, property: 'x', value: 0.5 },
  ]);
  const outer = { x: 0.7, y: -0.5, aspect: 2, scale: 1.5, rotation: 90 };
  clip.outer = outer;
  type Editor = ComponentProps<typeof ReviewShapeInspector>['editor'];
  const changeShape: Editor['changeShape'] = (_id, change) => {
    clip = change(clip);
    return Promise.resolve(true);
  };
  const curveSelection = { show: vi.fn(() => vi.fn()) };
  const editor = { changeShape, curveSelection } as unknown as Editor;
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const render = () =>
    act(() =>
      root.render(
        <InspectorLayout>
          <ReviewInspectorPresentation value="all">
            <ReviewShapeInspector
              clip={clip}
              advanced={advanced}
              editor={editor}
              busy={false}
              time={2}
              segments={[]}
              seek={vi.fn()}
            />
          </ReviewInspectorPresentation>
        </InspectorLayout>
      )
    );
  try {
    render();
    act(() => addReviewShapeKeyAtResultTime(curveSelection, clip.id, 2));
    expect(clip.keys!.x![1]!.at).toBe(1);
    expect(clip.keys!.x![1]!.value).toBeCloseTo(0.3, 10);
    render();
    const clear = [...host.querySelectorAll('button')].find(
      (item) => item.getAttribute('aria-label') === translate('gallery.videoReview.shapeClear')
    )!;
    act(() => clear.click());
    expect(clip.keys).toBeUndefined();
    expect(clip.x).toBeCloseTo(0.3, 10);
    expect(clip.outer).toEqual(outer);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('edits the selected curve, distinguishes a sampled point and removes keys independently', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let clip = createReviewRectangle(1, 4, 0);
  type Editor = ComponentProps<typeof ReviewShapeInspector>['editor'];
  const staged: { current: (() => void) | undefined } = { current: undefined };
  const notifyStaged = () => {
    staged.current?.();
  };
  const changeShape: Editor['changeShape'] = (_id, change, onStaged) => {
    clip = change(clip);
    staged.current = onStaged;
    return Promise.resolve(true);
  };
  const hide = vi.fn();
  const show = vi.fn((_curve: Parameters<Editor['curveSelection']['show']>[0]) => hide);
  const splitShape = vi.fn();
  const commitGesture = vi.fn();
  const editor = {
    splitShape,
    changeShape,
    beginGesture: () => true,
    previewGesture: (patch: Partial<typeof clip>) => {
      clip = { ...clip, ...patch };
    },
    commitGesture,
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
          <ReviewInspectorPresentation value="all">
            <ReviewShapeInspector
              clip={clip}
              advanced={advanced}
              editor={editor}
              busy={false}
              segments={[]}
              time={time}
              seek={seek}
            />
          </ReviewInspectorPresentation>
        </InspectorLayout>
      )
    );
  }
  function click(name: string, icon?: string) {
    const button = [...host.querySelectorAll('button')].find(
      (item) => item.getAttribute('aria-label') === name
    );
    if (!button) throw new Error(name + ' ' + host.textContent);
    if (icon) expectActionIcon(button, icon);
    act(() => button.click());
  }
  try {
    render(1);
    click(translate('gallery.videoReview.shapeSplit'), 'scissors');
    expect(splitShape).not.toHaveBeenCalled();
    click(translate('gallery.videoReview.shapeFade'), 'blend');
    expect(clip.keys?.opacity?.map((k) => k.value)).toEqual([0, 1, 1, 0]);
    const original = clip;
    render(1);
    click(translate('gallery.videoReview.shapeArrow'));
    expect(clip).toEqual({ ...original, kind: 'arrow', strokeWidth: 4 });
    render(1);
    expect(host.querySelector('[data-shape-field="opacity"]')).not.toBeNull();
    expect(host.querySelector('[data-shape-field="fill"] [data-alpha]')).toBeNull();
    const stroke = () =>
      host.querySelector<HTMLInputElement>(
        `input[aria-label="${translate('videoEditor.sidebar.strokeWidthLabel')}"]`
      );
    const dial = stroke()!.closest('[data-ui="shared.ui.compact-inspector.numeric-dial"]')!;
    const slider = dial.querySelector<HTMLInputElement>('input[type=range]')!;
    expect([slider.min, slider.max, slider.value]).toEqual(['1', '32', '4']);
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(slider, '9');
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(commitGesture).toHaveBeenCalledOnce();
    expect(clip).toEqual({ ...original, kind: 'arrow', strokeWidth: 9 });
    render(1);
    click(translate('gallery.videoReview.shapeLine'));
    render(1);
    expect(stroke()?.value).toBe('9');
    expect(clip).toEqual({ ...original, kind: 'line', strokeWidth: 9 });
    click(translate('gallery.videoReview.shapeName'));
    expect(clip).toEqual(original);
    render(1.15);
    expect(stroke()).toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.keyframePanel"]')).not.toBeNull();
    expect(host.querySelector('[data-shape-field] button[aria-label*="keyframe" i]')).toBeNull();
    const toolbarButtons = [
      ...host.querySelectorAll<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.keyframeToolbar"] button'
      ),
    ];
    expect(
      toolbarButtons.map((b) => b.dataset['keyframeNav'] ?? b.dataset['keyframeAction'])
    ).toEqual(['prev', 'primary', 'next']);
    click(translate('gallery.videoReview.focusKeyNext'));
    expect(seek).toHaveBeenLastCalledWith(1.3);
    render(1.150000785);
    click(translate('gallery.videoReview.focusAddKey'));
    expect(clip.keys!.opacity![1]!.value).toBeCloseTo(0.5);
    render(1.15);
    const hold = [...host.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === translate('gallery.videoReview.focusKeyHold')
    );
    expect(hold).toBeDefined();
    expect(show).toHaveBeenLastCalledWith(
      expect.objectContaining({ selectedId: clip.keys!.opacity![1]!.id })
    );
    const graph = host.querySelector('[data-ui="key-speed-graph"]')!;
    const startSpeed = graph.querySelector<HTMLButtonElement>('[role="slider"]')!;
    expect(startSpeed.getAttribute('aria-valuenow')).toBe('100');
    const edit = (key: string) =>
      act(() => {
        startSpeed.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      });
    edit('Home');
    expect(clip.keys?.opacity?.[1]?.easeWeights).toEqual([0, 1 / 3, 1]);
    edit('ArrowDown');
    expect(clip.keys?.opacity?.[1]?.easeWeights).toEqual([0, 1 / 3, 1]);
    render(1.15);
    click(translate('gallery.videoReview.focusKeyNext'));
    expect(seek).toHaveBeenLastCalledWith(1.3);
    act(() => hold!.click());
    expect(clip.keys?.opacity?.[1]?.transition).toBe('hold');
    render(1.15);
    expect(host.querySelector('[data-ui="key-speed-graph"]')).toBeNull();
    const points = show.mock.calls.at(-1)![0].points;
    expect(points[0]!.project).toBeUndefined();
    expect(points.at(-1)!.project).toBeUndefined();
    const before = clip.keys!.opacity![1]!;
    const project = points[1]!.project!;
    expect(project(1.3)).toBeNull();
    expect(project(0.9)).toBeNull();
    expect(project(1.15)).toBeNull();
    const snapshot = clip;
    const projected: { at: number; commit(): void; draft?: ReviewKeyDragDraft } | null =
      project(1.2);
    expect(projected?.at).toBeCloseTo(0.2);
    expect(projected?.draft).toEqual(expect.any(Function));
    const authored = {
      ...advanced,
      annotationEffects: { enabled: true, instances: [], shapeClips: [clip] },
    };
    seek.mockClear();
    const drafted = projected!.draft!(authored);
    expect(drafted).not.toBe(authored);
    expect(drafted.annotationEffects).not.toBe(authored.annotationEffects);
    expect(drafted.annotationEffects?.shapeClips?.[0]?.keys?.opacity?.[1]).toEqual({
      ...before,
      at: 1.2 - 1,
    });
    expect(authored.annotationEffects.shapeClips[0]!.keys?.opacity?.[1]).toEqual(before);
    expect(clip.keys?.opacity?.[1]).toEqual(before);
    expect(seek).not.toHaveBeenCalled();
    expect(projected!.draft!(advanced)).toBe(advanced);
    const staleAuthored = {
      ...advanced,
      annotationEffects: {
        enabled: true,
        instances: [],
        shapeClips: [{ ...clip, opacity: 0.75 }],
      },
    };
    expect(projected!.draft!(staleAuthored)).toBe(staleAuthored);
    staged.current = undefined;
    projected!.commit();
    expect(clip).toEqual(drafted.annotationEffects?.shapeClips?.[0]);
    expect(seek).not.toHaveBeenCalled();
    notifyStaged();
    expect(seek).toHaveBeenCalledExactlyOnceWith(1.2);
    clip = snapshot;
    click(translate('gallery.videoReview.snapBeat'), 'magnet');
    expect(clip.keys?.opacity?.[1]).toEqual({ ...before, at: 1.2 - 1 });
    project(1.1)!.commit();
    expect(clip.keys?.opacity?.[1]?.at).toBeCloseTo(0.2);
    render(1.2);
    click(translate('gallery.videoReview.focusDeleteKey'));
    expect(clip.keys!.opacity).toHaveLength(4);
    render(1.15);
    click(translate('gallery.videoReview.shapeClear'), 'eraser');
    expect(clip.opacity).toBeCloseTo(0.5);
    expect(clip.keys).toBeUndefined();
    render(1.15);
    expect(hide).toHaveBeenCalled();
    click(translate('gallery.videoReview.shapeSplit'), 'scissors');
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
          <ReviewInspectorPresentation value="all">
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
          </ReviewInspectorPresentation>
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
    const crop = translate('gallery.videoReview.liveCrop');
    expect(button().getAttribute('aria-description')).toBe(crop);
    expect(host.textContent).toContain(crop);
    expect(spy).not.toHaveBeenCalled();
    content.canvas = {
      width: 1280,
      height: 720,
      crop: { x: 0.05, y: 0.05, width: 0.9, height: 0.9 },
    };
    render(false);
    expect(button().disabled).toBe(false);
    expect(button().hasAttribute('aria-description')).toBe(false);
    expect(show).toHaveBeenCalledWith(
      expect.objectContaining({ selectedId: clip.keys!.sourceY![0]!.id })
    );
    const sourceLabel = translate('gallery.videoReview.sourceWidth');
    expect(
      host.querySelector('input[aria-label="' + sourceLabel + '"]')?.closest('details')?.open
    ).toBe(true);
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
        <ReviewInspectorPresentation value="all">
          <ReviewShapeInspector
            {...{ clip, editor, layout }}
            time={1}
            segments={[]}
            busy={false}
            seek={vi.fn()}
          />
        </ReviewInspectorPresentation>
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
    expectActionIcon(reset, action === 'fit' ? 'scan' : 'rotate-ccw');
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

it.each([
  { name: 'shape', clip: createReviewRectangle(1, 4, 0) },
  { name: 'full-frame shape', clip: { ...createReviewRectangle(1, 4, 0), fullFrame: true } },
  { name: 'live', clip: createReviewRectangle(1, 4, 0, true) },
  { name: 'full-frame live', clip: { ...createReviewRectangle(1, 4, 0, true), fullFrame: true } },
])('places binding inside Placement for $name', async ({ clip: initialClip }) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let clip = initialClip;
  const liveTool = createLiveTool();
  if (clip.sourceX !== undefined && clip.fullFrame) {
    liveTool.update(clip.id, { place: true });
  }
  type Editor = ComponentProps<typeof ReviewShapeInspector>['editor'];
  const changeShape: Editor['changeShape'] = (_id, change) => {
    clip = change(clip);
    return Promise.resolve(true);
  };
  const editor = {
    liveTool,
    changeShape,
    curveSelection: { show: vi.fn() },
  } as unknown as Editor;
  try {
    act(() =>
      root.render(
        <InspectorLayout>
          <ReviewInspectorPresentation value="all">
            <ReviewShapeInspector
              clip={clip}
              editor={editor}
              busy={false}
              segments={[
                {
                  kind: 'keep',
                  sourceStart: 0,
                  sourceEnd: 5,
                  resultStart: 0,
                  resultEnd: 5,
                  rate: 1,
                },
              ]}
              time={1}
              seek={vi.fn()}
            />
          </ReviewInspectorPresentation>
        </InspectorLayout>
      )
    );
    if (clip.sourceX !== undefined && !clip.fullFrame) {
      const precise = host.querySelector('[data-shape-field="sourceX"]')!.closest('details')!;
      expect(precise.open).toBe(false);
      await act(async () => precise.querySelector('summary')!.click());
      expect(precise.open).toBe(true);
      expect(precise.querySelector('[data-shape-field] input:enabled')).not.toBeNull();
    }
    const binding = host.querySelector<HTMLElement>(
      `[role="group"][aria-label="${translate('gallery.videoReview.audioBinding')}"]`
    );
    expect(binding).not.toBeNull();
    const details = binding!.closest('details');
    expect(details).not.toBeNull();
    expect(details!.querySelector('summary')?.textContent).toContain(
      translate('gallery.videoReview.clipLinks')
    );
    expect(binding!.closest('[data-section="placement"]')).not.toBeNull();
    expect(details!.open).toBe(true);
    await act(async () => details!.querySelector('summary')!.click());
    expect(details!.open).toBe(false);
    await act(async () => details!.querySelector('summary')!.click());
    expect(details!.open).toBe(true);
    const timelineOption = binding!.querySelector<HTMLButtonElement>(
      `button[aria-label="${translate('gallery.videoReview.bindTimeline')}"]`
    );
    expect(timelineOption).not.toBeNull();
    await act(async () => timelineOption!.click());
    expect(clip.binding).toBe('timeline');
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('deletes only the focused property key while the editor shortcuts are mounted', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  host.dataset['ui'] = 'gallery.videoReview.dialog';
  host.tabIndex = -1;
  document.body.append(host);
  const root = createRoot(host);
  const remove = vi.fn();
  const next = 1 + 1 / 30;
  let clip = editRectangleKeys(createReviewRectangle(1, 5, 0), [
    { property: 'opacity', at: 1, value: 0.6 },
    { property: 'opacity', at: next, value: 0.6 },
    { property: 'width', at: 1, value: 0.3 },
  ]);
  const width = clip.keys?.width;
  type Editor = ComponentProps<typeof ReviewShapeInspector>['editor'];
  const changeShape = vi.fn<Editor['changeShape']>((_id, edit) => {
    clip = edit(clip);
    return Promise.resolve(true);
  });
  const editor = { changeShape, curveSelection: { show: vi.fn() } } as unknown as Editor;
  const seek = vi.fn();
  function Harness({ time }: { time: number }) {
    useReviewEditorShortcuts({
      commands: createReviewCommandFixture(() => ({ duration: 5, time })),
      navigation: { start: 0, end: 5 },
      time,
      seek,
      play: vi.fn(),
      remove,
      busy: false,
      composerAnnotation: null,
      boundaries: undefined,
      exporterPhase: 'idle',
      exporterAvailable: true,
      run: (action) => action(),
      undo: vi.fn(),
      redo: vi.fn(),
      cancelDrawing: vi.fn(),
      pointTool: vi.fn(),
      addComment: vi.fn(),
      toggleCut: vi.fn(),
    });
    return (
      <InspectorLayout>
        <ReviewInspectorPresentation value="all">
          <ReviewShapeInspector {...{ clip, editor, time, seek }} busy={false} segments={[]} />
        </ReviewInspectorPresentation>
      </InspectorLayout>
    );
  }
  function press(node: HTMLElement, key: string, init: KeyboardEventInit = {}) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    act(() => {
      node.focus();
      node.dispatchEvent(event);
    });
    return event.defaultPrevented;
  }
  const action = (name: string) =>
    host.querySelector<HTMLButtonElement>('[data-keyframe-action="' + name + '"]')!;
  const stamp = () =>
    host.querySelector('[data-ui="gallery.videoReview.keyframeTime"]')?.textContent;
  try {
    act(() => root.render(<Harness time={2} />));
    const first = action('delete');
    expect(press(first, 'Delete', { isComposing: true })).toBe(false);
    expect(press(first, 'Delete', { repeat: true })).toBe(true);
    expect(changeShape).not.toHaveBeenCalled();
    expect(press(first, 'Delete')).toBe(true);
    expect(document.activeElement).toBe(
      first.closest('[data-ui="gallery.videoReview.keyframePanel"]')
    );
    expect(remove).not.toHaveBeenCalled();
    expect(changeShape).toHaveBeenCalledOnce();
    expect(clip.keys?.opacity?.map((key) => key.at)).toEqual([next]);
    expect(clip.keys?.width).toEqual(width);
    expect(stamp()).toBe('0:01.000');

    act(() => root.render(<Harness time={2} />));
    expect(press(action('primary'), 'Delete')).toBe(true);
    expect(changeShape).toHaveBeenCalledOnce();
    act(() => root.render(<Harness time={1 + next} />));
    expect(stamp()).toBe('0:01.033');
    expect(press(action('delete'), 'Backspace')).toBe(true);
    expect(changeShape).toHaveBeenCalledTimes(2);
    expect(clip.keys).toEqual({ width });
    expect(remove).not.toHaveBeenCalled();
    expect(press(host, 'Delete')).toBe(true);
    expect(remove).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('keeps other property keys visible when viewing, switching, or editing rectangle fields', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let clip = editRectangleKeys(createReviewRectangle(1, 5, 0), [
    { property: 'opacity', at: 0, value: 0.2 },
    { property: 'opacity', at: 1, value: 1 },
    { property: 'width', at: 0, value: 0.3 },
    { property: 'width', at: 0.5, value: 0.6 },
    { property: 'width', at: 2, value: 0.8 },
  ]);
  type Editor = ComponentProps<typeof ReviewShapeInspector>['editor'];
  const changeShape = vi.fn<Editor['changeShape']>((_id, change) => {
    clip = change(clip);
    return Promise.resolve(true);
  });
  let draftPatch: Partial<typeof clip> | null = null;
  const beginGesture = vi.fn(() => true);
  const previewGesture = vi.fn((patch: Partial<typeof clip>) => {
    draftPatch = patch;
  });
  const commitGesture = vi.fn(async () => {
    if (draftPatch) {
      clip = { ...clip, ...draftPatch };
      draftPatch = null;
    }
    return true;
  });
  const cancelGesture = vi.fn(() => {
    draftPatch = null;
  });
  const hide = vi.fn();
  const show = vi.fn((_curve: Parameters<Editor['curveSelection']['show']>[0]) => hide);
  const editor = {
    changeShape,
    beginGesture,
    previewGesture,
    commitGesture,
    cancelGesture,
    curveSelection: { show },
  } as unknown as Editor;
  const seek = vi.fn();
  function render(time: number) {
    act(() =>
      root.render(
        <InspectorLayout>
          <ReviewInspectorPresentation value="all">
            <ReviewShapeInspector
              clip={clip}
              editor={editor}
              busy={false}
              segments={[]}
              time={time}
              seek={seek}
            />
          </ReviewInspectorPresentation>
        </InspectorLayout>
      )
    );
  }
  function typeInput(label: string, value: string) {
    const node = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
    if (!node) throw new Error(`Missing input ${label}`);
    act(() => {
      node.focus();
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(node, value);
      node.dispatchEvent(new Event('input', { bubbles: true }));
      node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
  }
  async function selectProperty(label: string) {
    const trigger = host.querySelector<HTMLButtonElement>(
      `button[aria-label="${translate('gallery.videoReview.keyframeProperty')}"]`
    )!;
    await act(async () => trigger.click());
    const option = [...document.body.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(
      (item) => item.textContent?.startsWith(label)
    );
    if (!option) throw new Error(`Missing property option ${label}`);
    await act(async () => option.click());
  }
  try {
    // At t=1 (elapsed 0), both Opacity and Width are recorded at the same timestamp.
    render(1);
    const panel = host.querySelector('[data-ui="gallery.videoReview.keyframePanel"]')!;
    expect(panel).not.toBeNull();
    const firstField = host.querySelector('[data-shape-field="fill"]')!;
    expect(
      firstField.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    const scopeEl = () => panel.querySelector('[data-keyframe-scope]');
    const contentFields = () =>
      [...panel.querySelectorAll<HTMLElement>('[data-shape-curve-option]')].map(
        (node) => node.dataset['shapeCurveOption']
      );
    render(0);
    expect(contentFields()).toEqual([]);
    act(() =>
      host
        .querySelector<HTMLButtonElement>(
          `button[aria-label="${translate('gallery.videoReview.focusKeyNext')}"]`
        )!
        .click()
    );
    expect(seek).toHaveBeenLastCalledWith(1);
    render(3);
    expect(panel.textContent).toContain(translate('gallery.videoReview.keyframeNoneAtTime'));
    render(1);
    // Individual Opacity scope shows only Opacity (with its recorded value), not Width.
    expect(scopeEl()?.getAttribute('data-keyframe-scope')).toBe('opacity');
    expect(contentFields()).toEqual(['opacity']);
    expect(panel.querySelector('[data-shape-curve-option="opacity"]')?.textContent).toContain(
      '20%'
    );

    // Explicit "All properties" overview shows all properties recorded at t=1 without mutating or seeking.
    changeShape.mockClear();
    seek.mockClear();
    await selectProperty(translate('gallery.videoReview.keyframeAllProperties'));
    expect(changeShape).not.toHaveBeenCalled();
    expect(seek).not.toHaveBeenCalled();
    expect(scopeEl()?.getAttribute('data-keyframe-scope')).toBe('all');
    expect(contentFields()).toEqual(['opacity', 'width']);
    expect(
      host.querySelector<HTMLButtonElement>('[data-keyframe-action="primary"]')?.disabled
    ).toBe(true);
    expect(host.querySelector('[data-keyframe-action="delete"]')).toBeNull();
    expect(panel.querySelector('[data-keyframe-hint]')?.textContent).toBe(
      translate('gallery.videoReview.keyframeSelectPropertyHint')
    );
    const overviewCurve = show.mock.calls.at(-1)![0];
    expect(overviewCurve.name).toBe(translate('gallery.videoReview.keyframeAllProperties'));
    expect(overviewCurve.points).toEqual([]);
    expect(overviewCurve.overviewPoints?.map((p) => p.at)).toEqual([0, 0.5, 1, 2]);
    // Activating a timeline summary marker in overview keeps overview scope.
    act(() => overviewCurve.overviewPoints![1]!.activate());
    expect(changeShape).not.toHaveBeenCalled();
    expect(scopeEl()?.getAttribute('data-keyframe-scope')).toBe('all');
    // Overview arrows step across unique marker timestamps across all properties.
    act(() =>
      host
        .querySelector<HTMLButtonElement>(
          `button[aria-label="${translate('gallery.videoReview.focusKeyNext')}"]`
        )!
        .click()
    );
    expect(seek).toHaveBeenLastCalledWith(1.5);
    render(1.5);
    expect(contentFields()).toEqual(['width']);
    act(() =>
      host
        .querySelector<HTMLButtonElement>(
          `button[aria-label="${translate('gallery.videoReview.focusKeyNext')}"]`
        )!
        .click()
    );
    expect(seek).toHaveBeenLastCalledWith(2);

    // Return to Opacity scope and verify Opacity-only panel state and muted overview diamonds.
    await selectProperty(translate('gallery.videoReview.shapeOpacity'));
    render(1.5);
    expect(scopeEl()?.getAttribute('data-keyframe-scope')).toBe('opacity');
    expect(contentFields()).toEqual([]);
    expect(panel.textContent).toContain(translate('gallery.videoReview.shapeBetween'));
    const initialCurve = show.mock.calls.at(-1)![0];
    expect(initialCurve.name).toBe(translate('gallery.videoReview.shapeOpacity'));
    expect(initialCurve.points.map((p) => p.at)).toEqual([0, 1]);
    // Width key at at=0 collides with Opacity key at at=0 and is deduplicated; 0.5 and 2 remain visible.
    expect(initialCurve.overviewPoints?.map((p) => p.at)).toEqual([0.5, 2]);

    // Focusing and editing an unkeyed field (Height) does not hide Opacity keys or clear the curve.
    hide.mockClear();
    typeInput(translate('gallery.videoReview.annotationHeight'), '45');
    render(1.5);
    expect(clip.height).toBeCloseTo(0.45);
    expect(clip.keys?.opacity?.map((k) => k.at)).toEqual([0, 1]);
    expect(clip.keys?.width?.map((k) => k.at)).toEqual([0, 0.5, 2]);
    expect(show.mock.calls.at(-1)![0].name).toBe(translate('gallery.videoReview.shapeOpacity'));
    expect(show.mock.calls.at(-1)![0].points.map((p) => p.at)).toEqual([0, 1]);

    // Viewing an unkeyed property (Height) via selector keeps playhead, data, and all existing marks.
    changeShape.mockClear();
    seek.mockClear();
    await selectProperty(translate('gallery.videoReview.annotationHeight'));
    expect(changeShape).not.toHaveBeenCalled();
    expect(seek).not.toHaveBeenCalled();
    expect(scopeEl()?.getAttribute('data-keyframe-scope')).toBe('height');
    expect(contentFields()).toEqual([]);
    expect(panel.textContent).toContain(translate('gallery.videoReview.keyframeNoKeys'));
    expect(panel.querySelector('[data-keyframe-nav]')).toBeNull();
    expect(panel.textContent).not.toContain(translate('gallery.videoReview.keyframeAtTime'));
    const heightViewCurve = show.mock.calls.at(-1)![0];
    expect(heightViewCurve.name).toBe(translate('gallery.videoReview.annotationHeight'));
    expect(heightViewCurve.points).toEqual([]);
    expect(heightViewCurve.overviewPoints?.map((p) => p.at)).toEqual([0, 0.5, 1, 2]);

    // Adding and removing a key from the toolbar scopes strictly to the chosen property (Height).
    const addBtn = host.querySelector<HTMLButtonElement>('[data-keyframe-action="primary"]')!;
    act(() => addBtn.click());
    render(1.5);
    expect(scopeEl()?.getAttribute('data-keyframe-scope')).toBe('height');
    expect(contentFields()).toEqual(['height']);
    expect(clip.keys?.height?.map((k) => k.at)).toEqual([0.5]);
    expect(clip.keys?.opacity?.map((k) => k.at)).toEqual([0, 1]);
    expect(clip.keys?.width?.map((k) => k.at)).toEqual([0, 0.5, 2]);
    const deleteBtn = host.querySelector<HTMLButtonElement>('[data-keyframe-action="delete"]')!;
    expect(deleteBtn).not.toBeNull();
    act(() => deleteBtn.click());
    render(1.5);
    expect(scopeEl()?.getAttribute('data-keyframe-scope')).toBe('height');
    expect(contentFields()).toEqual([]);
    expect(clip.keys?.height).toBeUndefined();
    expect(clip.keys?.opacity?.map((k) => k.at)).toEqual([0, 1]);
    expect(clip.keys?.width?.map((k) => k.at)).toEqual([0, 0.5, 2]);

    // Switching to Width from overview "At this time" does not write data or move the playhead.
    await selectProperty(translate('gallery.videoReview.keyframeAllProperties'));
    changeShape.mockClear();
    seek.mockClear();
    const widthTab = host.querySelector<HTMLButtonElement>('[data-shape-curve-option="width"]')!;
    expect(widthTab.getAttribute('aria-pressed')).toBe('false');
    act(() => widthTab.click());
    expect(changeShape).not.toHaveBeenCalled();
    expect(seek).not.toHaveBeenCalled();
    expect(scopeEl()?.getAttribute('data-keyframe-scope')).toBe('width');
    expect(contentFields()).toEqual(['width']);
    const widthCurve = show.mock.calls.at(-1)![0];
    expect(widthCurve.name).toBe(translate('gallery.videoReview.annotationWidth'));
    expect(widthCurve.points.map((p) => p.at)).toEqual([0, 0.5, 2]);
    expect(widthCurve.overviewPoints?.map((p) => p.at)).toEqual([1]);

    // Editing Width at t=1.5 (elapsed 0.5) updates Width key while preserving Opacity keys and navigation.
    typeInput(translate('gallery.videoReview.annotationWidth'), '75');
    render(1.5);
    expect(clip.keys?.width?.find((k) => k.at === 0.5)?.value).toBeCloseTo(0.75);
    expect(clip.keys?.opacity?.map((k) => k.value)).toEqual([0.2, 1]);
    const nextBtn = host.querySelector<HTMLButtonElement>(
      `button[aria-label="${translate('gallery.videoReview.focusKeyNext')}"]`
    )!;
    act(() => nextBtn.click());
    expect(seek).toHaveBeenLastCalledWith(3);

    // Activating an overview key switches the active curve back to Opacity without mutating data.
    changeShape.mockClear();
    act(() => {
      show.mock.calls.at(-1)![0].overviewPoints![0]!.activate();
    });
    expect(changeShape).not.toHaveBeenCalled();
    expect(show.mock.calls.at(-1)![0].name).toBe(translate('gallery.videoReview.shapeOpacity'));

    // Clearing Opacity keys falls back to Width instead of hiding all keys.
    const clearBtn = host.querySelector<HTMLButtonElement>(
      `button[aria-label="${translate('gallery.videoReview.shapeClear')}"]`
    )!;
    const affectedKeys = `${translate('gallery.videoReview.shapeOpacity')} (2)`;
    expect(clearBtn.getAttribute('aria-description')).toBe(affectedKeys);
    expect(clearBtn.title).toContain(affectedKeys);
    act(() => clearBtn.click());
    render(1.5);
    expect(clearBtn.getAttribute('aria-description')).toBe(
      `${translate('gallery.videoReview.annotationWidth')} (3)`
    );
    expect(clip.keys?.opacity).toBeUndefined();
    expect(clip.keys?.width?.map((k) => k.at)).toEqual([0, 0.5, 2]);
    expect(show.mock.calls.at(-1)![0].name).toBe(translate('gallery.videoReview.annotationWidth'));
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('labels the live fragment geometry group consistently and keeps tracking in pick mode', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const clip = createReviewRectangle(1, 4, 0, true);
  const liveTool = createLiveTool();
  const editor = {
    liveTool,
    changeShape: vi.fn(),
    curveSelection: { show: vi.fn() },
  } as unknown as ComponentProps<typeof ReviewShapeInspector>['editor'];
  const render = () =>
    act(() =>
      root.render(
        <InspectorLayout>
          <ReviewInspectorPresentation value="all">
            <ReviewShapeInspector
              clip={clip}
              editor={editor}
              busy={false}
              segments={[]}
              time={1}
              seek={vi.fn()}
            />
          </ReviewInspectorPresentation>
        </InspectorLayout>
      )
    );
  try {
    liveTool.update(clip.id, { place: true });
    render();
    const sizeField = host.querySelector<HTMLInputElement>(
      `input[aria-label="${translate('gallery.videoReview.liveSize')}"]`
    );
    expect(sizeField).not.toBeNull();
    const boxSummary = sizeField!.closest('details')?.querySelector('summary')?.textContent;
    expect(boxSummary).toContain(translate('gallery.videoReview.annotationGeometry'));
    expect(boxSummary).not.toContain(translate('gallery.videoReview.annotationAttachment'));
    liveTool.update(clip.id, { place: false });
    render();
    expect(
      host.querySelector(`input[aria-label="${translate('gallery.videoReview.liveSize')}"]`)
    ).toBeNull();
    expect(
      host.querySelector(`input[aria-label="${translate('gallery.videoReview.sourceWidth')}"]`)
    ).not.toBeNull();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('switches modes on one privacy area and exposes only safe appearance and motion controls', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let clip = createReviewPrivacy(1, 4, 0, 'blur');
  clip.fill = '#abcdefff';
  type Editor = ComponentProps<typeof ReviewShapeInspector>['editor'];
  const changeShape: Editor['changeShape'] = (_id, change) => {
    clip = change(clip);
    return Promise.resolve(true);
  };
  const curveSelection = { show: vi.fn(() => vi.fn()) };
  const commitGesture = vi.fn();
  const editor = {
    changeShape,
    curveSelection,
    beginGesture: () => true,
    previewGesture: (patch: typeof clip) => {
      clip = { ...clip, ...patch };
    },
    commitGesture,
  } as unknown as Editor;
  const render = () =>
    act(() =>
      root.render(
        <InspectorLayout>
          <ReviewShapeInspector
            clip={clip}
            editor={editor}
            busy={false}
            segments={[]}
            time={2}
            seek={vi.fn()}
          />
        </InspectorLayout>
      )
    );
  const field = (name: string) => host.querySelector('[data-shape-field="' + name + '"]');
  const strength = () =>
    host.querySelector<HTMLInputElement>(
      'input[aria-label="' + translate('gallery.videoReview.privacyStrength') + '"]'
    );
  const choose = (label: string) => {
    act(() => host.querySelector<HTMLButtonElement>('button[aria-label="' + label + '"]')!.click());
    render();
  };
  try {
    render();
    expect(field('width')).not.toBeNull();
    expect(field('height')).not.toBeNull();
    expect(field('opacity')).toBeNull();
    expect(field('radius')).toBeNull();
    expect(field('fill')).toBeNull();
    expect(host.textContent).toContain(translate('gallery.videoReview.privacyHint'));
    expect(host.textContent).not.toContain(translate('gallery.videoReview.shapeFull'));
    expect(host.textContent).not.toContain(translate('gallery.videoReview.shapeFade'));
    expect(host.textContent).not.toContain(translate('gallery.videoReview.layerBlend'));
    expect(
      host.querySelector('[aria-label="' + translate('gallery.videoReview.shapeType') + '"]')
    ).toBeNull();
    expect(strength()?.value).toBe('12');
    const dial = strength()!.closest('[data-ui="shared.ui.compact-inspector.numeric-dial"]')!;
    const slider = dial.querySelector<HTMLInputElement>('input[type=range]')!;
    expect([slider.min, slider.max]).toEqual(['1', '40']);
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(slider, '21');
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(commitGesture).toHaveBeenCalledOnce();
    expect(clip.privacy?.blurRadius).toBe(21);
    render();
    act(() => addReviewShapeKeyAtResultTime(curveSelection, clip.id, 2));
    expect(clip.keys?.x?.[0]?.at).toBe(1);
    render();
    const before = structuredClone(clip);
    choose(translate('gallery.videoReview.privacyModeCover'));
    expect(clip).toEqual({ ...before, privacy: { mode: 'cover', blurRadius: 21 } });
    expect(strength()).toBeNull();
    expect(host.textContent).not.toContain(translate('gallery.videoReview.privacyHint'));
    expect(field('fill')).not.toBeNull();
    expect(field('fill')!.querySelector('[data-alpha]')).toBeNull();
    expect(field('opacity')).toBeNull();
    choose(translate('gallery.videoReview.privacyModeBlur'));
    expect(clip).toEqual(before);
    expect(strength()?.value).toBe('21');
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('keeps rectangle copy time across views and hides corner radius for full-frame', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const rectangle = createReviewRectangle(1, 4, 0);
  const title = createReviewAnnotationTextClip('title', 'Caption', 1, 4, 1);
  title.parent = shapeParent(rectangle.id, rectangle);
  const seek = vi.fn();
  const copyGroup = vi.fn();
  const editor = {
    copyGroup,
    previewLane: { enabled: true, instances: [], textClips: [title] },
    changeShape: vi.fn(),
    curveSelection: { show: vi.fn() },
  } as unknown as ComponentProps<typeof ReviewShapeInspector>['editor'];
  const render = (clip: typeof rectangle, presentation: 'all' | 'sections' = 'sections') =>
    act(() =>
      root.render(
        <InspectorLayout>
          <ReviewInspectorPresentation value={presentation}>
            <ReviewShapeInspector
              key={clip.id}
              clip={clip}
              editor={editor}
              busy={false}
              segments={buildReviewTimeMap(12, [])}
              time={1}
              seek={seek}
            />
          </ReviewInspectorPresentation>
        </InspectorLayout>
      )
    );
  try {
    render(rectangle);
    const tabs = host.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    expect([...tabs].map((tab) => tab.getAttribute('aria-label') ?? tab.textContent)).toEqual([
      translate('gallery.videoReview.liveStyle'),
      translate('gallery.videoReview.annotationPlacement'),
      translate('gallery.videoReview.focusPoints'),
    ]);
    expect(host.querySelector('[data-shape-field="fill"]')).not.toBeNull();
    expect(host.querySelector('[data-shape-field="x"]')).toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.keyframePanel"]')).toBeNull();
    act(() => tabs[1]!.click());
    expect(host.querySelector('[data-shape-field="x"]')).not.toBeNull();
    const copyStart = () =>
      host.querySelector<HTMLInputElement>(
        `input[aria-label="${translate('gallery.videoReview.annotationStart')}"]`
      )!;
    await act(async () => copyStart().closest('details')!.querySelector('summary')!.click());
    act(() => {
      copyStart().focus();
      copyStart().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
      copyStart().blur();
    });
    expect(copyStart().value).toBe('4.1');
    act(() => tabs[2]!.click());
    expect(host.querySelector('[data-ui="gallery.videoReview.keyframePanel"]')).not.toBeNull();
    act(() => tabs[1]!.click());
    expect(copyStart().value).toBe('4.1');
    render(rectangle, 'all');
    expect(copyStart().value).toBe('4.1');
    render(rectangle);
    expect(copyGroup).not.toHaveBeenCalled();
    const insert = host.querySelector<HTMLButtonElement>(
      `button[aria-label="${translate('gallery.videoReview.shapeGroupInsert')}"]`
    )!;
    expectActionIcon(insert, 'copy');
    act(() => insert.click());
    expect(copyGroup).toHaveBeenCalledWith(rectangle.id, 4.1, seek);
    act(() => host.querySelector<HTMLButtonElement>('[role="tab"]')!.click());
    const radius = host.querySelector<HTMLElement>('[data-shape-field="radius"]');
    expect(radius).not.toBeNull();
    const summary = radius!.closest('details')?.querySelector('summary')?.textContent;
    expect(summary).toContain(translate('gallery.videoReview.annotationGeometry'));
    expect(summary).not.toContain(translate('gallery.videoReview.annotationPlacement'));
    const full = () =>
      [...host.querySelectorAll<HTMLElement>('.sniptale-state-choice-parameter')]
        .find((row) => row.textContent?.includes(translate('gallery.videoReview.shapeFull')))!
        .querySelector<HTMLButtonElement>('[role="radio"]')!;
    expect(full().disabled).toBe(false);
    const second = createReviewRectangle(1, 4, 1);
    editor.lane = {
      enabled: true,
      instances: [],
      shapeClips: [rectangle, second],
      graphicGroups: [
        {
          id: 'pair',
          name: 'Pair',
          members: [rectangle.id, second.id],
          x: 0.5,
          y: 0.5,
          width: 0.5,
          height: 0.25,
          rotation: 0,
          scale: 1,
        },
      ],
    };
    render(rectangle);
    expect(full().disabled).toBe(true);
    editor.lane = undefined;
    const shapeType = () =>
      host.querySelector(`[aria-label="${translate('gallery.videoReview.shapeType')}"]`);
    expect(shapeType()).not.toBeNull();
    render({ ...rectangle, fullFrame: true });
    expect(shapeType()).toBeNull();
    expect(host.querySelector('[data-shape-field="radius"]')).toBeNull();
    expect(host.querySelector('[data-shape-field="fill"] button:enabled')).not.toBeNull();
    expect(full().disabled).toBe(false);
    render(rectangle);
    expect(shapeType()).not.toBeNull();
    expect(host.querySelector('[data-shape-field="radius"]')).not.toBeNull();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
