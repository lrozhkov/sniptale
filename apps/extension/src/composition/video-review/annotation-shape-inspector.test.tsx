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
import type { ReviewKeyDragDraft } from './timeline-resize-guide';
import {
  createReviewRectangle,
  editRectangleKeys,
} from '../../features/video/review/annotation-effects/shape';
import { translate } from '../../platform/i18n';
import { InspectorLayout } from '../../ui/compact-inspector-controls/layout';
import { FollowRegion } from './live-region-follow';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { buildReviewTimeMap } from '../../features/video/review/timeline';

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
  const changeShape = vi.fn();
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
    expect(changeShape.mock.calls[0]![1](clip)).toEqual(updated);
    expect(release).toHaveBeenCalledTimes(2);
  } finally {
    act(() => root.unmount());
    spy.mockRestore();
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
    expect(host.querySelector('[data-shape-field="opacity"]')).not.toBeNull();
    expect(host.querySelector('[data-shape-field="fill"] [data-alpha]')).toBeNull();
    click(translate('gallery.videoReview.shapeName'));
    expect(clip).toEqual(original);
    render(1.15);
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
    click(translate('gallery.videoReview.snapBeat'));
    expect(clip.keys?.opacity?.[1]).toEqual({ ...before, at: 1.2 - 1 });
    project(1.1)!.commit();
    expect(clip.keys?.opacity?.[1]?.at).toBeCloseTo(0.2);
    render(1.2);
    click(translate('gallery.videoReview.focusDeleteKey'));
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
        </InspectorLayout>
      )
    );
    const binding = host.querySelector<HTMLElement>(
      `[role="group"][aria-label="${translate('gallery.videoReview.audioBinding')}"]`
    );
    expect(binding).not.toBeNull();
    const details = binding!.closest('details');
    expect(details).not.toBeNull();
    expect(details!.querySelector('summary')?.textContent).toContain(
      translate('gallery.videoReview.annotationPlacement')
    );
    expect(binding!.closest('[data-section="rectangle"]')).not.toBeNull();
    await act(async () => details!.querySelector('summary')!.click());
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
          <ReviewShapeInspector
            clip={clip}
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
    act(() => clearBtn.click());
    render(1.5);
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
          <ReviewShapeInspector
            clip={clip}
            editor={editor}
            busy={false}
            segments={[]}
            time={1}
            seek={vi.fn()}
          />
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

it('places rectangle corner radius in Geometry instead of Placement and hides it for full-frame', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const editor = {
    changeShape: vi.fn(),
    curveSelection: { show: vi.fn() },
  } as unknown as ComponentProps<typeof ReviewShapeInspector>['editor'];
  const render = (clip: ComponentProps<typeof ReviewShapeInspector>['clip']) =>
    act(() =>
      root.render(
        <InspectorLayout>
          <ReviewShapeInspector
            clip={clip}
            editor={editor}
            busy={false}
            segments={[]}
            time={1}
            seek={vi.fn()}
          />
        </InspectorLayout>
      )
    );
  try {
    const rectangle = createReviewRectangle(1, 4, 0);
    render(rectangle);
    const radius = host.querySelector<HTMLElement>('[data-shape-field="radius"]');
    expect(radius).not.toBeNull();
    const summary = radius!.closest('details')?.querySelector('summary')?.textContent;
    expect(summary).toContain(translate('gallery.videoReview.annotationGeometry'));
    expect(summary).not.toContain(translate('gallery.videoReview.annotationPlacement'));
    render({ ...rectangle, fullFrame: true });
    expect(host.querySelector('[data-shape-field="radius"]')).toBeNull();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
