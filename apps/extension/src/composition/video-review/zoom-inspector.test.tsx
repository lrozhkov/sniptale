// @vitest-environment jsdom
import { createCameraFollowSettings } from '../../features/video/project/camera/cursor-policy';
import {
  cameraPresetKeys,
  defaultVirtualCamera,
} from '../../features/video/project/motion/virtual-camera';
import {
  createQuickEditBorder,
  createQuickEditSpotlight,
} from '../../features/video/project/scene/focus-appearance';
import { act, useContext, useState } from 'react';
import { ReviewSpatialToolContext } from './spatial-controls';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ReviewZoomInspector, ReviewZoomLinkInspector } from './zoom-inspector';
import { ReviewInspectorPresentation } from './inspector-sections';
import { ReviewIntervalMap } from './interval-timing';
import {
  ReviewPlaybackPresentationClockContext,
  type ReviewPlaybackPresentationClock,
} from './playback-presentation-clock';
import { ReviewPresetDrawerHost } from './preset-drawer';
import { InspectorLayout } from '../../ui/compact-inspector-controls/layout';
import { OverflowHintScope } from '../../ui/compact-inspector-controls/overflow-hint';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { updateQuickEditFocusKey } from '../../features/video/review/advanced/focus-keyframes';

import type { QuickEditZoomRegion } from '../../features/video/review/advanced/types';
import type { QuickEditZoomRegionPatch } from '../../features/video/review/advanced/zoom';
import type { ReviewEdit } from '../../features/video/review/types';

vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) =>
    key === 'gallery.videoReview.intervalSeconds'
      ? '{value} s'
      : key === 'gallery.videoReview.focusKey'
        ? 'gallery.videoReview.focusKey:{number}'
        : key === 'gallery.videoReview.focusKeyTransitionTo'
          ? 'gallery.videoReview.focusKeyTransitionTo:{target}'
          : key === 'shared.ui.numericIncrease'
            ? '{field} increase'
            : key === 'shared.ui.numericDecrease'
              ? '{field} decrease'
              : key,
}));

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const region: QuickEditZoomRegion = {
  id: 'zoom-1',
  start: 2,
  end: 4,
  transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 },
  enter: { type: 'ease-in-out', duration: 0.3 },
  exit: { type: 'ease-in-out', duration: 0.3 },
};

const field = (label: string) => host.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;

it('opens a point drawer over the keyed overview while keeping the interval target independent', async () => {
  const onChange = vi.fn();
  const keyed: QuickEditZoomRegion = {
    ...region,
    keys: [
      { id: 'start', at: 0, family: 'zoom', transform: region.transform },
      { id: 'end', at: 1, family: 'zoom', transform: region.transform },
    ],
  };
  function Inspector() {
    const [keyId, setKeyId] = useState<string | null>(null);
    return (
      <ReviewZoomInspector
        region={keyed}
        selectedKeyId={keyId}
        onSelectKey={setKeyId}
        onClearKey={() => setKeyId(null)}
        onChange={onChange}
        onReset={vi.fn()}
        onDelete={vi.fn()}
        cursorAvailable
      />
    );
  }
  const drawer = () => host.querySelector('[data-ui="gallery.videoReview.pointDrawer"]');
  const row = (id: string) =>
    host.querySelector<HTMLButtonElement>(`[data-focus-key-row="${id}"]`)!;
  const button = (label: string) =>
    drawer()?.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  await act(async () => root.render(<Inspector />));
  expect(drawer()).toBeNull();
  expect(row('start')).not.toBeNull();
  expect(host.querySelector('[aria-controls$="-framing"]')).toBeNull();
  const follow = [
    ...host.querySelectorAll<HTMLButtonElement>('[data-ui="camera.followTarget"] button'),
  ].find((button) => button.textContent === 'editor.scene.cameraFollowCursor')!;
  const binding = host.querySelector('[aria-label="gallery.videoReview.audioBinding"]')!;
  expect(follow.compareDocumentPosition(binding) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await act(async () => follow.click());
  expect(onChange).toHaveBeenCalledExactlyOnceWith({
    followCursor: true,
    cursorComposition: { mode: 'off', amount: 0.5, smoothness: 0.6 },
  });
  await act(async () => row('start').click());
  expect(drawer()?.querySelector('[aria-label="gallery.videoReview.zoomScale"]')).not.toBeNull();
  expect(drawer()?.querySelector('[data-ui="camera.followTarget"]')).toBeNull();
  expect(button('gallery.videoReview.focusKeyPrev')?.disabled).toBe(true);
  await act(async () => button('gallery.videoReview.focusKeyNext')!.click());
  expect(row('end').getAttribute('aria-pressed')).toBe('true');
  expect(button('gallery.videoReview.focusKeyNext')?.disabled).toBe(true);
  await act(async () => {
    drawer()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(drawer()).toBeNull();
});

it('edits entrance on Start, outgoing curves on nonfinal keys, and exit on End', async () => {
  const onChange = vi.fn();
  const onChangeKeyTransition = vi.fn();
  const onChangeKeySpeed = vi.fn();
  const keyed: QuickEditZoomRegion = {
    ...region,
    keys: [
      { id: 'start', at: 0, family: 'zoom', transform: region.transform },
      { id: 'middle', at: 0.5, family: 'zoom', transform: region.transform },
      { id: 'end', at: 1, family: 'zoom', transform: region.transform },
    ],
  };
  function Inspector() {
    const [keyId, selectKey] = useState<string | null>(null);
    return (
      <ReviewZoomInspector
        region={keyed}
        selectedKeyId={keyId}
        onSelectKey={selectKey}
        onClearKey={() => selectKey(null)}
        onChange={onChange}
        onChangeKeyTransition={onChangeKeyTransition}
        onChangeKeySpeed={onChangeKeySpeed}
        onReset={vi.fn()}
        onDelete={vi.fn()}
      />
    );
  }
  const entrance = '[aria-label="gallery.videoReview.zoomTransitionIn"]';
  const exit = '[aria-label="gallery.videoReview.zoomTransitionOut"]';
  const outgoingCurve = '[data-ui="gallery.videoReview.focusKeyTransition"]';
  const drawer = () => host.querySelector('[data-ui="gallery.videoReview.pointDrawer"]')!;
  const row = (id: string) =>
    host.querySelector<HTMLButtonElement>(`[data-focus-key-row="${id}"]`)!;
  const chooseLinear = (group: Element) =>
    [...group.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'gallery.videoReview.focusCurveLinear')!
      .click();
  await act(async () => root.render(<Inspector />));
  expect(host.querySelector(entrance)).toBeNull();
  expect(host.querySelector(exit)).toBeNull();

  await act(async () => row('start').click());
  expect(drawer().querySelector(exit)).toBeNull();
  const start = drawer().querySelector(entrance)!;
  const entranceSection = start.closest('details');
  const segmentSection = drawer().querySelector(outgoingCurve)?.closest('details');
  expect(entranceSection).not.toBe(segmentSection);
  expect(segmentSection?.parentElement).toBe(entranceSection?.parentElement);
  expect(entranceSection?.parentElement?.closest('details')).toBeNull();
  expect(start.querySelector('[data-phase="enter"]')).not.toBeNull();
  expect(drawer().querySelector(outgoingCurve)).not.toBeNull();
  await act(async () => chooseLinear(start));
  expect(onChange).toHaveBeenLastCalledWith({ enter: { ...region.enter, type: 'linear' } });

  await act(async () => row('middle').click());
  expect(drawer().querySelector(entrance)).toBeNull();
  expect(drawer().querySelector(exit)).toBeNull();
  const graph = drawer().querySelector('[data-ui="key-speed-graph"]')!;
  expect(graph.closest('fieldset')?.dataset['ui']).toBe(
    'gallery.videoReview.focusKeySegmentAnimation'
  );
  const startSpeed = graph.querySelector<HTMLButtonElement>('[role="slider"]')!;
  expect(startSpeed.getAttribute('aria-valuenow')).toBe('100');
  await act(async () => {
    startSpeed.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
  });
  expect(onChangeKeySpeed).toHaveBeenCalledWith('middle', { start: 0, end: 1 });
  await act(async () => chooseLinear(drawer().querySelector(outgoingCurve)!));
  expect(onChangeKeyTransition).toHaveBeenLastCalledWith('middle', 'linear');

  await act(async () => row('end').click());
  expect(drawer().querySelector(entrance)).toBeNull();
  expect(drawer().querySelector(outgoingCurve)).toBeNull();
  expect(drawer().querySelector('[data-ui="key-speed-graph"]')).toBeNull();
  const end = drawer().querySelector(exit)!;
  expect(end.querySelector('[data-phase="exit"]')).not.toBeNull();
  await act(async () => chooseLinear(end));
  expect(onChange).toHaveBeenLastCalledWith({ exit: { ...region.exit, type: 'linear' } });
});

it('explains why a hold hides motion blur and restores the saved strength on a smooth curve', async () => {
  const onChangeKeyMotionBlur = vi.fn();
  function Inspector() {
    const [keyed, setKeyed] = useState<QuickEditZoomRegion>({
      ...region,
      keys: [
        { id: 'start', at: 0, family: 'zoom', transform: region.transform },
        {
          id: 'middle',
          at: 0.5,
          family: 'zoom',
          transform: region.transform,
          transition: 'hold',
          motionBlur: { enabled: true, strength: 0.75 },
        },
        { id: 'end', at: 1, family: 'zoom', transform: region.transform },
      ],
    });
    return (
      <ReviewZoomInspector
        region={keyed}
        selectedKeyId="middle"
        onChangeKeyTransition={(id, transition) =>
          setKeyed(updateQuickEditFocusKey(keyed, id, { transition })!)
        }
        onChangeKeyMotionBlur={onChangeKeyMotionBlur}
        onChange={vi.fn()}
        onReset={vi.fn()}
        onDelete={vi.fn()}
      />
    );
  }
  await act(async () => root.render(<Inspector />));
  const segment = host.querySelector('[data-ui="gallery.videoReview.focusKeySegmentAnimation"]')!;
  expect(segment.querySelector('[role="status"]')?.textContent).toBe(
    'gallery.videoReview.motionBlurHoldHint'
  );
  expect(segment.querySelector('[data-phase="key"]')).toBeNull();
  await act(async () =>
    segment.querySelector<HTMLButtonElement>('button[aria-label$="transitionSmooth"]')!.click()
  );
  expect(segment.querySelector('[role="status"]')).toBeNull();
  expect(field('gallery.videoReview.motionBlurStrength').value).toBe('75');
  expect(onChangeKeyMotionBlur).not.toHaveBeenCalled();
});

it('returns a Border point from the timeline to its row while overview animation is open', async () => {
  const border = createQuickEditBorder();
  const keyed: QuickEditZoomRegion = {
    ...region,
    border,
    keys: [0, 1].map((at) => ({
      id: at === 0 ? 'start' : 'end',
      at,
      family: 'border',
      border: {
        area: border.area,
        color: border.color,
        width: border.width,
        roundness: border.roundness,
        style: border.style,
      },
    })),
  };
  function Inspector() {
    const [keyId, selectKey] = useState<string | null>(null);
    return (
      <>
        <button data-test-timeline onClick={() => selectKey('start')}>
          Start marker
        </button>
        <ReviewPresetDrawerHost scope="border" detailParentTitle="Border">
          <ReviewZoomInspector
            region={keyed}
            selectedKeyId={keyId}
            onSelectKey={selectKey}
            onClearKey={() => selectKey(null)}
            onChange={vi.fn()}
            onReset={vi.fn()}
            onDelete={vi.fn()}
          />
        </ReviewPresetDrawerHost>
      </>
    );
  }
  await act(async () => root.render(<Inspector />));
  const animation = Array.from(host.querySelectorAll<HTMLElement>('summary')).find((item) =>
    item.textContent?.includes('gallery.videoReview.borderHold')
  )!;
  expect(animation).not.toBeUndefined();
  if (animation.tagName !== 'SUMMARY' || !animation.closest('details')?.open)
    await act(async () => animation.click());
  expect(host.querySelector('[aria-label="gallery.videoReview.borderHold"]')).not.toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>('[data-test-timeline]')!.click());
  const drawer = host.querySelector('[data-ui="gallery.videoReview.pointDrawer"]')!;
  await act(async () => drawer.querySelector<HTMLButtonElement>('header button')!.click());
  expect(host.querySelector('[data-ui="gallery.videoReview.pointDrawer"]')).toBeNull();
  const row = host.querySelector('[data-focus-key-row="start"]');
  expect(row).not.toBeNull();
  expect(document.activeElement).toBe(row);
});

it.each([
  ['start', 'zoomTransitionIn'],
  ['end', 'zoomTransitionOut'],
])('shows the supported 3D phase controls on %s', async (selectedKeyId, phaseLabel) => {
  const perspective = { enabled: true, rotateX: 10, rotateY: 15, rotateZ: 5, strength: 0.5 };
  const spatial: QuickEditZoomRegion = {
    ...region,
    effect: '3d',
    keys: [
      { id: 'start', at: 0, family: '3d', perspective },
      { id: 'end', at: 1, family: '3d', perspective },
    ],
    motionBlur: { enter: { enabled: true, strength: 0.5 } },
  };
  await act(async () =>
    root.render(
      <ReviewZoomInspector
        region={spatial}
        selectedKeyId={selectedKeyId}
        onChange={vi.fn()}
        onReset={vi.fn()}
        onDelete={vi.fn()}
      />
    )
  );
  const drawer = host.querySelector('[data-ui="gallery.videoReview.pointDrawer"]')!;
  await act(async () =>
    drawer.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-motion"]')!.click()
  );
  const phase = drawer.querySelector(`[aria-label="gallery.videoReview.${phaseLabel}"]`)!;
  expect(phase.querySelector('[aria-label="gallery.videoReview.focusCurveType"]')).not.toBeNull();
  expect(phase.querySelector('[data-ui="gallery.videoReview.motionBlurSettings"]')).toBeNull();
});

it('shares disposable tool navigation between the preview and exact fields', () => {
  const onChange = vi.fn();
  function PreviewTools() {
    const selection = useContext(ReviewSpatialToolContext)!;
    return (
      <button
        aria-pressed={selection.tool === 'rotation'}
        onClick={() => selection.onTool('rotation')}
      >
        Rotate preview
      </button>
    );
  }
  act(() =>
    root.render(
      <ReviewZoomInspector
        region={{ ...region, effect: '3d' }}
        onChange={onChange}
        onReset={vi.fn()}
        onDelete={vi.fn()}
        preview={<PreviewTools />}
      />
    )
  );
  const previewButton = () =>
    [...host.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent === 'Rotate preview'
    )!;
  expect(field('gallery.videoReview.perspectiveX')).not.toBeNull();
  expect(host.querySelector('[data-ui="focus.camera.orientationGesture"]')).toBeNull();
  expect(previewButton().getAttribute('aria-pressed')).toBe('false');
  act(() => previewButton().click());
  expect(field('gallery.videoReview.zoomScale')).toBeNull();
  expect(field('gallery.videoReview.perspectiveZ')).not.toBeNull();
  expect(field('gallery.videoReview.perspectiveX')).not.toBeNull();
  expect(previewButton().getAttribute('aria-pressed')).toBe('true');
  const preview = previewButton();
  act(() =>
    root.render(
      <ReviewZoomInspector
        region={{ ...region, id: 'zoom-2', effect: '3d' }}
        onChange={onChange}
        onReset={vi.fn()}
        onDelete={vi.fn()}
        preview={<PreviewTools />}
      />
    )
  );
  expect(previewButton()).toBe(preview);
  expect(field('gallery.videoReview.perspectiveZ')).not.toBeNull();
  expect(field('gallery.videoReview.perspectiveX')).not.toBeNull();
  expect(previewButton().getAttribute('aria-pressed')).toBe('true');
  expect(onChange).not.toHaveBeenCalled();
});

const type = async (node: HTMLInputElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(node, value);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

const commit = async (node: HTMLInputElement) => {
  await act(async () => {
    node.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
};

function openAnimation() {
  const tab = host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-animation"]');
  if (tab) act(() => tab.click());
}

function renderInspector(
  onChange: (patch: QuickEditZoomRegionPatch) => void,
  onReset = vi.fn(),
  onDelete = vi.fn()
) {
  act(() => {
    root.render(
      <ReviewZoomInspector
        region={region}
        onChange={onChange}
        onReset={onReset}
        onDelete={onDelete}
      />
    );
  });
  return {
    field,
    type,
    commit,
    select: (label: string) => host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!,
  };
}

it('keeps invalid and out-of-range scale drafts local until valid input', async () => {
  const change = vi.fn((_patch: QuickEditZoomRegionPatch) => undefined);
  const inspector = renderInspector(change);
  const scale = inspector.field('gallery.videoReview.zoomScale');
  await inspector.type(scale, 'not-a-number');
  await inspector.commit(scale);
  expect(change).not.toHaveBeenCalled();
  expect(scale.value).toBe('1.5');
  await inspector.type(scale, '');
  await inspector.commit(scale);
  expect(change).not.toHaveBeenCalled();
  expect(scale.value).toBe('1.5');
  await inspector.type(scale, '0');
  expect(change).not.toHaveBeenCalled();
  await inspector.commit(scale);
  expect(change).toHaveBeenLastCalledWith({ scale: 1 });
  expect(scale.value).toBe('1');
  await inspector.type(scale, '2');
  // Typed digits stay in the draft; the commit boundary is blur/Enter.
  expect(change).toHaveBeenCalledTimes(1);
  await inspector.commit(scale);
  expect(change).toHaveBeenLastCalledWith({ scale: 2 });
});

it('commits percent-mapped focus fields and dedupes a repeated commit', async () => {
  const change = vi.fn((_patch: QuickEditZoomRegionPatch) => undefined);
  const inspector = renderInspector(change);
  const focusX = inspector.field('gallery.videoReview.zoomFocusX');
  // Stored 0.5 is displayed in percent.
  expect(focusX.value).toBe('50');
  await inspector.type(focusX, '20');
  await inspector.commit(focusX);
  expect(change).toHaveBeenLastCalledWith({ centerX: 0.2 });
  await inspector.type(focusX, '20');
  await inspector.commit(focusX);
  expect(change).toHaveBeenCalledTimes(1);
  const focusY = inspector.field('gallery.videoReview.zoomFocusY');
  await inspector.type(focusY, '80');
  await inspector.commit(focusY);
  expect(change).toHaveBeenLastCalledWith({ centerY: 0.8 });
});

it('edits transition type and duration in separate enter/exit sections', async () => {
  const change = vi.fn((_patch: QuickEditZoomRegionPatch) => undefined);
  const inspector = renderInspector(change);
  openAnimation();
  const typeIn = host.querySelector<HTMLButtonElement>(
    'fieldset[aria-label$="zoomTransitionIn"] [aria-label$="focusCurveType"] button[title$="focusCurveLinear"]'
  )!;
  const typeOut = host.querySelector<HTMLButtonElement>(
    'fieldset[aria-label$="zoomTransitionOut"] [aria-label$="focusCurveType"] button[title$="focusCurveLinear"]'
  )!;
  expect(typeIn).not.toBe(typeOut);
  await act(async () => typeIn.click());
  expect(change).toHaveBeenLastCalledWith({ enter: { type: 'linear', duration: 0.3 } });
  const durationIn = host.querySelector<HTMLInputElement>(
    'fieldset[aria-label$="zoomTransitionIn"] input[aria-label$="focusPhaseDuration"]'
  )!;
  await inspector.type(durationIn, '0.5');
  await inspector.commit(durationIn);
  expect(change).toHaveBeenLastCalledWith({ enter: { type: 'ease-in-out', duration: 0.5 } });
  const durationOut = host.querySelector<HTMLInputElement>(
    'fieldset[aria-label$="zoomTransitionOut"] input[aria-label$="focusPhaseDuration"]'
  )!;
  await inspector.type(durationOut, '1');
  await inspector.commit(durationOut);
  expect(change).toHaveBeenLastCalledWith({ exit: { type: 'ease-in-out', duration: 1 } });
});

it('keeps reset and delete on their callbacks', async () => {
  const change = vi.fn((_patch: QuickEditZoomRegionPatch) => undefined);
  const reset = vi.fn();
  const remove = vi.fn();
  renderInspector(change, reset, remove);
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.zoomResetPosition"]')!
      .click()
  );
  expect(reset).toHaveBeenCalledOnce();
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.zoomDelete"]')!.click()
  );
  expect(remove).toHaveBeenCalledOnce();
});

it('edits link easing, shows the derived gap duration, and removes explicitly', async () => {
  const source: QuickEditZoomRegion = {
    ...region,
    id: 'a',
    start: 0,
    end: 2,
    linkTo: 'b',
  };
  const target: QuickEditZoomRegion = { ...region, id: 'b', start: 4, end: 6 };
  const change = vi.fn((_patch: QuickEditZoomRegionPatch) => undefined);
  const remove = vi.fn();
  act(() => {
    root.render(
      <ReviewZoomLinkInspector link={{ source, target }} onChange={change} onRemove={remove} />
    );
  });
  const panel = host.querySelector('[data-ui="gallery.videoReview.zoomLinkInspector"]')!;
  expect(panel.textContent).toContain('2.0');
  const easing = host.querySelector<HTMLButtonElement>(
    '[aria-label="gallery.videoReview.focusCurveType"] button[title="gallery.videoReview.focusCurveLinear"]'
  )!;
  await act(async () => easing.click());
  expect(change).toHaveBeenLastCalledWith({ linkEasing: 'linear' });
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.zoomLinkRemove"]')!
      .click()
  );
  expect(remove).toHaveBeenCalledOnce();
});

it('edits spotlight strength, area, reveal, rounding and blur through shared controls', async () => {
  const { createQuickEditSpotlight } =
    await import('../../features/video/project/scene/focus-appearance');
  let spotlight = createQuickEditSpotlight();
  const change = vi.fn((patch: QuickEditZoomRegionPatch) => {
    if (patch.spotlight) spotlight = patch.spotlight;
    render();
  });
  const render = () =>
    root.render(
      <InspectorLayout>
        <ReviewZoomInspector
          region={{ ...region, spotlight }}
          onChange={change}
          onReset={vi.fn()}
          onDelete={vi.fn()}
        />
      </InspectorLayout>
    );
  await act(async () => render());
  const mode = field('gallery.videoReview.focusOutside');
  expect(mode.closest('[data-layout]')?.getAttribute('data-layout')).toBe('inline');
  expect(field('gallery.videoReview.focusDim').getAttribute('aria-pressed')).toBe('true');
  expect(field('gallery.videoReview.focusBlur').title).toBe('gallery.videoReview.focusBlur');
  expect(field('gallery.videoReview.focusBlurRadius')).toBeNull();
  for (const [label, value] of [
    ['focusStrength', '40'],
    ['focusAreaX', '10'],
    ['focusAreaY', '20'],
    ['focusAreaWidth', '60'],
    ['focusAreaHeight', '70'],
    ['focusRoundness', '12'],
  ] as const) {
    await type(field(`gallery.videoReview.${label}`), value);
    await commit(field(`gallery.videoReview.${label}`));
  }
  expect(spotlight).toMatchObject({
    strength: 0.4,
    roundness: 0.12,
    area: { x: 0.1, y: 0.2, width: 0.6, height: 0.7 },
  });
  const choose = async (label: string, option: string, phase?: string) => {
    act(() =>
      host
        .querySelector<HTMLButtonElement>(
          `[role="tab"][aria-controls$="-${phase ? 'animation' : 'framing'}"]`
        )!
        .click()
    );
    const section = phase
      ? host.querySelector(`fieldset[aria-label="gallery.videoReview.${phase}"]`)!
      : host;
    const direct = section.querySelector<HTMLButtonElement>(
      `button[title="gallery.videoReview.${option}"]`
    );
    if (direct) {
      await act(async () => direct.click());
      return;
    }
    await act(async () =>
      section
        .querySelector<HTMLButtonElement>(`[aria-label="gallery.videoReview.${label}"]`)!
        .click()
    );
    await act(async () =>
      [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')]
        .find((node) => node.textContent?.includes(`gallery.videoReview.${option}`))!
        .click()
    );
  };
  expect(host.querySelector<HTMLDetailsElement>('details[data-level="group"]')?.open).toBe(false);
  await choose('spotlightRevealLabel', 'focusContract', 'zoomTransitionIn');
  expect(spotlight.exitReveal).toBe('fade');
  await choose('spotlightRevealLabel', 'focusExpand', 'zoomTransitionOut');
  expect(spotlight.exitReveal).toBe('contract');
  await choose('focusOutside', 'focusBlur');
  expect(field('gallery.videoReview.focusBlur').getAttribute('aria-pressed')).toBe('true');
  expect(field('gallery.videoReview.focusStrength')).toBeNull();
  await type(field('gallery.videoReview.focusBlurRadius'), '8');
  await commit(field('gallery.videoReview.focusBlurRadius'));
  expect(spotlight).toMatchObject({ effect: 'blur', blur: 8, reveal: 'contract' });
});

it('hides only the inactive phase duration and restores its exact field with a curve', () => {
  function Inspector() {
    const [enter, setEnter] = useState(region.enter);
    return (
      <InspectorLayout>
        <ReviewZoomInspector
          region={{ ...region, enter }}
          onChange={(patch) => {
            if (patch.enter) setEnter(patch.enter);
          }}
          onReset={vi.fn()}
          onDelete={vi.fn()}
        />
      </InspectorLayout>
    );
  }
  act(() => root.render(<Inspector />));
  openAnimation();
  const entrance = host.querySelector('fieldset[aria-label$="zoomTransitionIn"]')!;
  const exit = host.querySelector('fieldset[aria-label$="zoomTransitionOut"]')!;
  const duration = 'input[aria-label$="focusPhaseDuration"]';
  const none = entrance.querySelector<HTMLButtonElement>('[aria-label$="focusCurveNone"]')!;
  act(() => none.click());
  expect(none.getAttribute('aria-pressed')).toBe('true');
  expect(entrance.querySelector(duration)).toBeNull();
  expect(exit.querySelector<HTMLInputElement>(duration)?.value).toBe('0.3');
  act(() => entrance.querySelector<HTMLButtonElement>('[aria-label$="focusCurveLinear"]')!.click());
  const restored = entrance.querySelector<HTMLInputElement>(duration)!;
  expect(restored.disabled).toBe(false);
  expect(restored.closest('[data-layout]')?.getAttribute('data-layout')).toBe('inline');
});

it('bounds the exact transition duration by the other phase', async () => {
  const change = vi.fn();
  renderInspector(change);
  openAnimation();
  const phase = host.querySelector('fieldset')!;
  expect(phase.querySelector('input[type="range"]')).toBeNull();
  const duration = phase.querySelector<HTMLInputElement>('input')!;
  await type(duration, '12');
  await commit(duration);
  expect(change).toHaveBeenLastCalledWith({ enter: { type: 'ease-in-out', duration: 1.7 } });
});

it('keeps precise position nested while top-level parameter groups use tabs', () => {
  renderInspector(vi.fn());
  const nested = host.querySelector('details[data-level="group"]');
  expect(nested).not.toBeNull();
  expect(nested?.querySelector('summary h4')?.textContent).toBe(
    'gallery.videoReview.precisePosition'
  );
  const parents = host.querySelectorAll('details[data-level="section"]');
  expect(parents).toHaveLength(0);
  expect(host.querySelectorAll('[role="tab"]')).toHaveLength(2);
  openAnimation();
  expect(host.querySelector('[data-section="animation"]')).not.toBeNull();
});

it('retains valid longer typed phases in the exact field', async () => {
  const change = vi.fn();
  const long = { ...region, start: 0, end: 10, sourceAnchor: { start: 0, end: 20 } };
  await act(async () =>
    root.render(
      <ReviewZoomInspector region={long} onChange={change} onReset={vi.fn()} onDelete={vi.fn()} />
    )
  );
  openAnimation();
  const phase = host.querySelector('fieldset')!;
  expect(phase.querySelector('input[type="range"]')).toBeNull();
  const duration = phase.querySelector<HTMLInputElement>('input')!;
  await type(duration, '12');
  await commit(duration);
  expect(change).toHaveBeenLastCalledWith({ enter: { type: 'ease-in-out', duration: 12 } });
});

it('displays fitted legacy phases without emitting a persistence change on mount', async () => {
  const change = vi.fn();
  const legacy = {
    ...region,
    enter: { type: 'linear' as const, duration: 4 },
    exit: { type: 'linear' as const, duration: 2 },
  };
  await act(async () =>
    root.render(
      <ReviewZoomInspector region={legacy} onChange={change} onReset={vi.fn()} onDelete={vi.fn()} />
    )
  );
  openAnimation();
  const phases = host.querySelectorAll('fieldset');
  expect(Number(phases[0]!.querySelector<HTMLInputElement>('input')!.value)).toBeCloseTo(1.33);
  expect(Number(phases[1]!.querySelector<HTMLInputElement>('input')!.value)).toBeCloseTo(0.67);
  expect(change).not.toHaveBeenCalled();
  expect(legacy.enter.duration).toBe(4);
});

it('updates the opposite fractional budget live and keeps fitted values unchanged on blur', async () => {
  const { updateQuickEditZoomRegion, fitQuickEditZoomTransitions } =
    await import('../../features/video/review/advanced/zoom');
  let current = { ...region, start: 0, end: 0.6 };
  let preview: QuickEditZoomRegion | undefined;
  const render = () =>
    root.render(
      <ReviewZoomInspector
        region={current}
        {...(preview ? { spatialPreview: preview } : {})}
        onPreview={(patch) => {
          preview = patch ? updateQuickEditZoomRegion([current], current.id, patch)[0]! : undefined;
          render();
        }}
        onChange={change}
        onReset={vi.fn()}
        onDelete={vi.fn()}
      />
    );
  const change = vi.fn((patch: QuickEditZoomRegionPatch) => {
    current = updateQuickEditZoomRegion([current], current.id, patch)[0]!;
    render();
  });
  await act(async () => render());
  openAnimation();
  const field = (phase: 'In' | 'Out') =>
    host.querySelector<HTMLInputElement>(
      `fieldset[aria-label$="zoomTransition${phase}"] input[aria-label$="focusPhaseDuration"]`
    )!;
  await type(field('In'), '0.17');
  expect(current.enter.duration).toBe(0.3);
  expect(field('In').value).toBe('0.17');
  expect(change).not.toHaveBeenCalled();
  expect(current.exit.duration).toBe(0.3);
  await commit(field('In'));
  expect(current.enter.duration).toBe(0.17);
  expect(preview).toBeUndefined();
  await type(field('Out'), '0.42');
  expect(current.exit.duration).toBe(0.3);
  await commit(field('Out'));
  expect(current.exit.duration).toBe(0.42);
  current = fitQuickEditZoomTransitions({ ...current, end: 0.4 });
  await act(async () => render());
  const before = structuredClone(current);
  change.mockClear();
  await act(async () => field('Out').focus());
  await act(async () => field('Out').blur());
  expect(current).toEqual(before);
  expect(change).not.toHaveBeenCalled();
});

it('previews Border width without history writes, commits once, and cancels with Escape', async () => {
  const { BorderAppearanceFields } = await import('../../ui/focus-appearance/border');
  const { ReviewDetails } = await import('./controls');
  const { createQuickEditBorder } =
    await import('../../features/video/project/scene/focus-appearance');
  const onChange = vi.fn();
  const onPreview = vi.fn();
  act(() =>
    root.render(
      <BorderAppearanceFields
        Details={ReviewDetails}
        preferenceId="gallery.videoReview.borderPreciseArea"
        value={createQuickEditBorder()}
        onChange={onChange}
        onPreview={onPreview}
      />
    )
  );
  const increase = host.querySelector<HTMLButtonElement>(
    '[aria-label="gallery.videoReview.borderWidth increase"]'
  )!;
  expect(host.querySelector('[aria-label="gallery.videoReview.borderWidth range"]')).toBeNull();
  const press = () =>
    act(() => increase.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
  const release = () => act(() => window.dispatchEvent(new MouseEvent('pointerup')));
  press();
  expect(onChange).not.toHaveBeenCalled();
  expect(onPreview).toHaveBeenLastCalledWith(expect.objectContaining({ width: 4 }));
  release();
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ width: 4 }));
  onChange.mockClear();
  press();
  act(() =>
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
  );
  release();
  expect(onChange).not.toHaveBeenCalled();
  expect(onPreview).toHaveBeenLastCalledWith(null);
});

it('allows camera copies and explains why unresolved placements cannot be copied', () => {
  const duplicate = vi.fn();
  for (const dormant of [false, true]) {
    act(() =>
      root.render(
        <OverflowHintScope>
          <ReviewZoomInspector
            region={{ ...region, dormant }}
            onChange={vi.fn()}
            onReset={vi.fn()}
            onDelete={vi.fn()}
            onDuplicate={duplicate}
          />
        </OverflowHintScope>
      )
    );
    const button = host.querySelector<HTMLButtonElement>(
      '[aria-label="gallery.videoReview.focusDuplicate"]'
    )!;
    expect(button.disabled).toBe(dormant);
    expect(button.getAttribute('title')).toBe(
      dormant ? 'gallery.videoReview.focusDuplicateDormant' : null
    );
    act(() => button.click());
  }
  expect(duplicate).toHaveBeenCalledTimes(1);
});

it('configures entrance and exit blur separately, starts disabled and retains the other phase', async () => {
  const change = vi.fn();
  renderInspector(change);
  openAnimation();
  expect(host.querySelectorAll('[data-ui="gallery.videoReview.motionBlurSettings"]')).toHaveLength(
    2
  );
  expect(host.querySelector('[aria-label="gallery.videoReview.motionBlurStrength"]')).toBeNull();
  for (const phase of ['In', 'Out']) {
    const group = host.querySelector(`fieldset[aria-label$="zoomTransition${phase}"]`)!;
    const curve = group.querySelector('[aria-label$="focusCurveType"]')!;
    const duration = group.querySelector('input[aria-label$="focusPhaseDuration"]')!;
    const blur = group.querySelector('[data-ui="gallery.videoReview.motionBlurSettings"]')!;
    expect(curve.compareDocumentPosition(duration) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(duration.compareDocumentPosition(blur) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
  const enter = host.querySelector<HTMLButtonElement>(
    '[data-phase="enter"] [role="radio"][aria-label="shared.ui.stateChoice.on"]'
  )!;
  await act(async () => enter.click());
  expect(change).toHaveBeenLastCalledWith({
    motionBlur: { enter: { enabled: true, strength: 0.5 } },
  });
  const configured = {
    ...region,
    motionBlur: {
      enter: { enabled: true, strength: 0.2 },
      exit: { enabled: false, strength: 0.8 },
    },
  };
  act(() =>
    root.render(
      <ReviewZoomInspector
        region={configured}
        onChange={change}
        onReset={vi.fn()}
        onDelete={vi.fn()}
      />
    )
  );
  const exit = host.querySelector<HTMLButtonElement>(
    '[data-phase="exit"] [role="radio"][aria-label="shared.ui.stateChoice.on"]'
  )!;
  await act(async () => exit.click());
  expect(change).toHaveBeenLastCalledWith({
    motionBlur: { enter: configured.motionBlur.enter, exit: { enabled: true, strength: 0.8 } },
  });
});

it('edits only outgoing link exposure in the selected transition inspector', async () => {
  const change = vi.fn();
  const source = {
    ...region,
    id: 'a',
    end: 4,
    linkTo: 'b',
    motionBlur: { enter: { enabled: true, strength: 0.2 } },
  };
  const target = { ...region, id: 'b', start: 6, end: 9 };
  act(() =>
    root.render(
      <ReviewZoomLinkInspector link={{ source, target }} onChange={change} onRemove={vi.fn()} />
    )
  );
  expect(host.querySelectorAll('[data-ui="gallery.videoReview.motionBlurSettings"]')).toHaveLength(
    1
  );
  const toggle = host.querySelector<HTMLButtonElement>(
    '[data-phase="link"] [role="radio"][aria-label="shared.ui.stateChoice.on"]'
  )!;
  await act(async () => toggle.click());
  expect(change).toHaveBeenLastCalledWith({
    motionBlur: { enter: source.motionBlur.enter, link: { enabled: true, strength: 0.5 } },
  });
});

it('orders spotlight roundness before precise area and makes both animation phases disclosures', async () => {
  const { createQuickEditSpotlight } =
    await import('../../features/video/project/scene/focus-appearance');
  await act(async () =>
    root.render(
      <ReviewZoomInspector
        region={{ ...region, spotlight: createQuickEditSpotlight() }}
        onChange={vi.fn()}
        onReset={vi.fn()}
        onDelete={vi.fn()}
      />
    )
  );
  const strength = host.querySelector('[aria-label="gallery.videoReview.focusStrength"]')!;
  const roundness = host.querySelector('[aria-label="gallery.videoReview.focusRoundness"]')!;
  const area = [...host.querySelectorAll('summary h4')].find(
    (node) => node.textContent === 'gallery.videoReview.preciseArea'
  )!;
  expect(
    strength.compareDocumentPosition(roundness) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
  expect(roundness.compareDocumentPosition(area) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  openAnimation();
  const phases = [...host.querySelectorAll('summary h4')].filter((node) =>
    node.textContent?.includes('zoomTransition')
  );
  expect(phases.map((node) => node.textContent)).toEqual([
    'gallery.videoReview.zoomTransitionIn',
    'gallery.videoReview.zoomTransitionOut',
  ]);
});

it.each([
  ['dim', 'focusStrength', 'strength'],
  ['blur', 'focusBlurRadius', 'blur'],
  ['dim', 'focusRoundness', 'roundness'],
  ['dim', 'focusAreaX', 'area'],
  ['dim', 'focusAreaWidth', 'area'],
] as const)(
  'Spotlight %s %s previews, cancels and accepts independently',
  async (effect, label, target) => {
    const value = { ...createQuickEditSpotlight(), effect };
    const preview = vi.fn();
    const change = vi.fn();
    await act(async () =>
      root.render(
        <ReviewZoomInspector
          region={{ ...region, spotlight: value }}
          onPreview={preview}
          onChange={change}
          onReset={vi.fn()}
          onDelete={vi.fn()}
        />
      )
    );
    const range = host.querySelector<HTMLInputElement>(
      `input[type="range"][aria-label^="gallery.videoReview.${label}"]`
    );
    const increase = host.querySelector<HTMLButtonElement>(
      `[aria-label="gallery.videoReview.${label} increase"]`
    );
    const key = (type: string, key: string) =>
      act(() => range!.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true })));
    const press = () =>
      increase && !range
        ? act(() => increase!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })))
        : key('keydown', 'ArrowRight');
    const release = () =>
      increase && !range
        ? act(() => window.dispatchEvent(new MouseEvent('pointerup')))
        : key('keyup', 'ArrowRight');
    press();
    expect(preview.mock.lastCall![0].spotlight[target]).not.toEqual(value[target]);
    expect(change).not.toHaveBeenCalled();
    if (increase && !range) {
      act(() =>
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
      );
    } else key('keydown', 'Escape');
    release();
    expect(preview).toHaveBeenLastCalledWith(null);
    expect(change).not.toHaveBeenCalled();
    press();
    release();
    expect(change).toHaveBeenCalledOnce();
    expect(change.mock.lastCall![0].spotlight[target]).not.toEqual(value[target]);
  }
);

it('selects cursor framing without spatial controls and retains manual settings', async () => {
  const change = vi.fn();
  const props = {
    region: {
      ...region,
      perspective: { enabled: true, rotateX: 10, rotateY: 15, rotateZ: 5, strength: 0.5 },
    },
    onChange: change,
    onReset: vi.fn(),
    onDelete: vi.fn(),
    cursorPath: {
      version: 1 as const,
      smoothing: 0.5,
      sensitivity: 0.5,
      mode: 'fixed' as const,
      gapPolicy: 'hold' as const,
      segments: [
        {
          id: 'path',
          binding: { kind: 'project' as const },
          start: 0,
          end: 6,
          keys: [
            {
              id: 'focus',
              time: 1,
              x: 0.2,
              y: 0.3,
              anchor: 'manual' as const,
              authored: true as const,
              interpolation: 'smooth' as const,
            },
          ],
        },
      ],
    },
  };
  const choice = (key: string) =>
    [...host.querySelectorAll<HTMLButtonElement>('[data-ui="camera.followTarget"] button')].find(
      (button) => button.textContent === key
    )!;
  const render = (current = props) =>
    act(async () =>
      root.render(
        <ReviewInspectorPresentation value="all">
          <ReviewZoomInspector {...current} />
        </ReviewInspectorPresentation>
      )
    );
  await render();
  await act(async () => choice('editor.scene.cameraFollowCursor').click());
  expect(change).toHaveBeenCalledExactlyOnceWith({
    followCursor: true,
    cursorComposition: { mode: 'off', amount: 0.5, smoothness: 0.6 },
  });
  expect(props.region.perspective.rotateY).toBe(15);
  await render({ ...props, region: { ...props.region, followCursor: true } });
  expect(field('gallery.videoReview.zoomFocusX')).toBeNull();
  expect(field('gallery.videoReview.zoomScale').disabled).toBe(false);
  expect(host.querySelector('[data-ui="camera.composition"]')).toBeNull();
  await act(async () => choice('editor.scene.cameraFollowManual').click());
  expect(change).toHaveBeenLastCalledWith({ followCursor: false });
  await render({ ...props, cursorPath: { ...props.cursorPath, segments: [] } });
  expect(choice('editor.scene.cameraFollowCursor').disabled).toBe(true);
  await act(async () => choice('editor.scene.cameraFollowCursor').click());
  expect(change).toHaveBeenCalledTimes(2);
  expect(host.querySelector('[data-ui="camera.cursorStatus"]')).toBeNull();
  expect(choice('editor.scene.cameraFollowCursor').title).toBe(
    'videoEditor.sidebar.cursorFocusUnavailable'
  );
  await render({ ...props, region: { ...props.region, sourceAnchor: { start: 8, end: 10 } } });
  expect(choice('editor.scene.cameraFollowCursor').disabled).toBe(true);
  expect(field('gallery.videoReview.zoomFocusX').disabled).toBe(false);
});

it('identifies inherited and local camera settings before opening cursor follow details', () => {
  const change = vi.fn();
  const render = (current: QuickEditZoomRegion) =>
    act(() =>
      root.render(
        <ReviewZoomInspector
          region={current}
          cursorAvailable
          onChange={change}
          onReset={vi.fn()}
          onDelete={vi.fn()}
        />
      )
    );
  const settings = () =>
    host.querySelector('[data-ui="cameraFollow.settings"]')?.querySelector('details');
  const reset = () =>
    host.querySelector<HTMLButtonElement>(
      '[data-ui="cameraFollow.settings"] .sniptale-disclosure-header ' +
        'button[aria-label="videoEditor.sidebar.cameraResetPolicy"]'
    )!;
  const following = { ...region, followCursor: true };
  render(following);
  expect(settings()?.open).toBe(false);
  expect(reset().disabled).toBe(true);
  expect(settings()?.querySelector('summary')?.textContent).toBe(
    'videoEditor.sidebar.cameraInherited'
  );
  render({ ...following, cameraFollow: createCameraFollowSettings() });
  expect(settings()?.querySelector('summary')?.textContent).toBe(
    'videoEditor.sidebar.cameraOverride'
  );
  expect(reset().disabled).toBe(false);
  act(() => reset().click());
  expect(change).toHaveBeenCalledExactlyOnceWith({ cameraFollow: null });
  expect(settings()?.open).toBe(false);
  change.mockClear();
  render({ ...following, followCursor: false });
  expect(settings()).toBeUndefined();
  expect(change).not.toHaveBeenCalled();
});

it('keeps authored follow while explicit archive availability changes without inline cursor data', () => {
  const change = vi.fn();
  const props = {
    region: { ...region, followCursor: true },
    onChange: change,
    onReset: vi.fn(),
    onDelete: vi.fn(),
  };
  const cursor = () =>
    [...host.querySelectorAll<HTMLButtonElement>('[data-ui="camera.followTarget"] button')].find(
      (b) => b.textContent === 'editor.scene.cameraFollowCursor'
    )!;
  const render = (cursorAvailable: boolean) =>
    act(() =>
      root.render(
        <ReviewInspectorPresentation value="all">
          <ReviewZoomInspector {...props} cursorAvailable={cursorAvailable} />
        </ReviewInspectorPresentation>
      )
    );
  render(true);
  expect(cursor().disabled).toBe(false);
  expect(cursor().getAttribute('aria-pressed')).toBe('true');
  render(false);
  expect(cursor().disabled).toBe(true);
  expect(cursor().getAttribute('aria-pressed')).toBe('true');
  expect(change).not.toHaveBeenCalled();
});

it('puts lens scale first and explains cursor availability once the check finishes', () => {
  const change = vi.fn();
  const render = (cursorAvailable: boolean, cursorPending = false) =>
    act(() =>
      root.render(
        <ReviewZoomInspector
          region={{ ...region, spotlight: createQuickEditSpotlight('lens') }}
          cursorPending={cursorPending}
          cursorAvailable={cursorAvailable}
          onChange={change}
          onReset={vi.fn()}
          onDelete={vi.fn()}
        />
      )
    );
  const status = () => host.querySelector('[data-ui="camera.cursorStatus"]');
  const cursor = () => field('editor.scene.cameraFollowCursor');
  render(false, true);
  const scale = field('gallery.videoReview.focusLensMagnification');
  const shape = field('gallery.videoReview.clickLensShape');
  const optics = field('gallery.videoReview.clickLensOptics');
  const precise = [...host.querySelectorAll('summary')].find((item) =>
    item.textContent?.includes('gallery.videoReview.precisePosition')
  )!;
  expect(optics.compareDocumentPosition(precise) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(scale.compareDocumentPosition(shape) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(field('gallery.videoReview.focusLensDiameter')).not.toBeNull();
  expect(field('gallery.videoReview.clickLensEdgeWidth')).toBeNull();
  expect(cursor().disabled).toBe(true);
  expect(status()).toBeNull();
  render(false);
  expect(status()).toBeNull();
  expect(cursor().title).toBe('videoEditor.sidebar.cursorFocusUnavailable');
  act(() => cursor().click());
  expect(change).not.toHaveBeenCalled();
  render(true);
  expect(status()).toBeNull();
  act(() => cursor().click());
  expect(change).toHaveBeenCalledExactlyOnceWith({ followCursor: true });
});

it('remembers lens placement independently of spotlight geometry across views', async () => {
  const onChange = vi.fn();
  const render = (kind: 'lens' | 'spotlight', value: 'sections' | 'all') =>
    act(async () =>
      root.render(
        <ReviewInspectorPresentation value={value} section="selected" selectionScope="zoom">
          <ReviewZoomInspector
            region={{ ...region, id: kind, spotlight: createQuickEditSpotlight(kind) }}
            onChange={onChange}
            onReset={vi.fn()}
            onDelete={vi.fn()}
          />
        </ReviewInspectorPresentation>
      )
    );
  const position = () => field('gallery.videoReview.focusAreaX').closest('details')!;
  await render('lens', 'sections');
  const lens = position();
  expect(lens.open).toBe(false);
  await act(async () => {
    lens.open = true;
    lens.dispatchEvent(new Event('toggle'));
  });
  await render('spotlight', 'all');
  expect(position().open).toBe(false);
  await render('lens', 'all');
  expect(position().open).toBe(true);
  await render('lens', 'sections');
  expect(position().open).toBe(true);
  expect(onChange).not.toHaveBeenCalled();
});

it('keeps focus timing and each 3D motion group one level deep in all settings', async () => {
  const onChange = vi.fn();
  const onCommitTiming = vi.fn();
  const keyed: QuickEditZoomRegion = {
    ...region,
    keys: [{ id: 'mid', at: 0.5, family: 'zoom', transform: region.transform }],
  };
  const camera = { ...region, effect: '3d' as const };
  const topLevel = (control: Element) => {
    const details = control.closest('details')!;
    expect(details.dataset['level']).toBe('section');
    expect(details.parentElement?.closest('details')).toBeNull();
    return details;
  };
  for (const active of [region, keyed, camera]) {
    await act(async () =>
      root.render(
        <ReviewInspectorPresentation value="all">
          <ReviewZoomInspector
            region={active}
            onChange={onChange}
            onAddKey={vi.fn()}
            onCommitTiming={onCommitTiming}
            timingDuration={10}
            onReset={vi.fn()}
            onDelete={vi.fn()}
          />
        </ReviewInspectorPresentation>
      )
    );
    const interval = topLevel(field('gallery.videoReview.rangeStart'));
    expect(interval.querySelector('[role="slider"]')).toBeNull();
    expect(topLevel(field('gallery.videoReview.zoomTransitionDuration'))).toBe(interval);
  }
  const groups = [
    topLevel(host.querySelector('[data-ui="gallery.videoReview.cameraControl"]')!),
    topLevel(host.querySelector('[data-ui="gallery.videoReview.cameraPoseKey"]')!),
    topLevel(field('gallery.videoReview.zoomTransitionIn')),
    topLevel(field('gallery.videoReview.zoomTransitionOut')),
  ];
  expect(new Set(groups).size).toBe(4);
  await act(async () => groups[0]!.querySelector('summary')!.click());
  expect(groups.map((group) => group.open)).toEqual([false, true, true, true]);
  expect(onChange).not.toHaveBeenCalled();
  expect(onCommitTiming).not.toHaveBeenCalled();
});

it('shows Border animation phases independently in all settings', async () => {
  const props = {
    region: { ...region, border: createQuickEditBorder() },
    onChange: vi.fn(),
    onReset: vi.fn(),
    onDelete: vi.fn(),
  };
  await act(async () =>
    root.render(
      <ReviewInspectorPresentation value="all">
        <ReviewZoomInspector {...props} />
      </ReviewInspectorPresentation>
    )
  );
  const phaseDetails = ['zoomTransitionIn', 'borderHold', 'zoomTransitionOut'].map((phase) =>
    host.querySelector(`[aria-label="gallery.videoReview.${phase}"]`)?.closest('details')
  );
  expect(phaseDetails.every(Boolean)).toBe(true);
  expect(new Set(phaseDetails.map((details) => details?.parentElement)).size).toBe(1);
  for (const details of phaseDetails) {
    expect(details?.parentElement?.closest('details')).toBeNull();
  }
});

it('keeps saved 3D composition disabled without a cursor and exposes manual angles', async () => {
  const onChange = vi.fn();
  await act(async () =>
    root.render(
      <ReviewZoomInspector
        region={{
          ...region,
          effect: '3d',
          cursorComposition: { mode: 'left', amount: 0.5, smoothness: 0.6 },
        }}
        cursorAvailable={false}
        onChange={onChange}
        onReset={vi.fn()}
        onDelete={vi.fn()}
      />
    )
  );
  expect(field('gallery.videoReview.perspectiveY')).not.toBeNull();
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-motion"]')!.click()
  );
  const control = host.querySelector('[data-ui="gallery.videoReview.cameraControl"]')!;
  expect(control).not.toBeNull();
  const cursorButton = control.querySelector<HTMLButtonElement>(
    'button[aria-label="gallery.videoReview.cameraControlCursor"]'
  )!;
  expect(cursorButton.disabled).toBe(true);
  const manualButton = control.querySelector<HTMLButtonElement>(
    'button[aria-label="gallery.videoReview.cameraControlManual"]'
  )!;
  expect(manualButton.getAttribute('aria-pressed')).toBe('true');
  expect(control.querySelector('[data-ui="camera.cursorStatus"]')).not.toBeNull();
  expect(onChange).not.toHaveBeenCalled();
});

it('offers cursor rotation only on 3D and has no focus-type chooser', async () => {
  const change = vi.fn();
  const spatial = {
    ...region,
    effect: '3d' as const,
    cursorComposition: { mode: 'off' as const, amount: 0.5, smoothness: 0.6 },
  };
  await act(async () =>
    root.render(
      <ReviewZoomInspector
        region={spatial}
        cursorAvailable
        onChange={change}
        onReset={vi.fn()}
        onDelete={vi.fn()}
      />
    )
  );
  expect(host.querySelector('[data-ui="gallery.videoReview.focusType"]')).toBeNull();
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-motion"]')!.click()
  );
  const cursorMode = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.cameraControl"] button[aria-label="gallery.videoReview.cameraControlCursor"]'
  )!;
  expect(cursorMode).not.toBeNull();
  await act(async () => cursorMode.click());
  expect(change).toHaveBeenLastCalledWith({
    cursorComposition: { mode: 'orbit', amount: 0.5, smoothness: 0.6 },
  });
  await act(async () =>
    root.render(
      <ReviewZoomInspector
        region={{ ...spatial, cursorComposition: { ...spatial.cursorComposition, mode: 'orbit' } }}
        cursorAvailable
        onChange={change}
        onReset={vi.fn()}
        onDelete={vi.fn()}
      />
    )
  );
  expect(host.querySelector('[data-ui="focus.spatialMotion"]')).toBeNull();
  expect(host.querySelector('[data-ui="camera.composition"]')).not.toBeNull();
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-framing"]')!.click()
  );
  expect(field('gallery.videoReview.perspectiveX')).toBeNull();
  expect(field('gallery.videoReview.zoomScale')).toBeNull();
  expect(host.querySelector('[data-ui="focus.spatialMotion"]')).toBeNull();
  expect(host.querySelector('[data-ui="camera.composition"]')).not.toBeNull();
});

it('groups keyed Focus overview sections across all five families and omits empty groups', async () => {
  const spotlight = createQuickEditSpotlight();
  const lens = { ...createQuickEditSpotlight(), effect: 'magnify' as const, magnification: 2 };
  const border = createQuickEditBorder();
  const perspective = { enabled: true, rotateX: 10, rotateY: 15, rotateZ: 5, strength: 0.5 };
  const cases: readonly {
    name: string;
    region: QuickEditZoomRegion;
    headings: readonly string[];
    hasAnimation: boolean;
    phaseLabels?: readonly string[];
  }[] = [
    {
      name: 'zoom',
      region: {
        ...region,
        keys: [
          { id: 'start', at: 0, family: 'zoom', transform: region.transform },
          { id: 'end', at: 1, family: 'zoom', transform: region.transform },
        ],
      },
      headings: ['gallery.videoReview.properties', 'gallery.videoReview.focusTrajectory'],
      hasAnimation: false,
    },
    {
      name: 'lens',
      region: {
        ...region,
        spotlight: lens,
        keys: [0, 1].map((at) => ({
          id: at === 0 ? 'start' : 'end',
          at,
          family: 'lens' as const,
          spotlight: { area: lens.area, magnification: 2, roundness: lens.roundness },
        })),
      },
      headings: ['gallery.videoReview.properties', 'gallery.videoReview.focusTrajectory'],
      hasAnimation: false,
    },
    {
      name: '3d',
      region: {
        ...region,
        effect: '3d',
        keys: [
          { id: 'start', at: 0, family: '3d', perspective },
          { id: 'end', at: 1, family: '3d', perspective },
        ],
      },
      headings: ['gallery.videoReview.properties', 'gallery.videoReview.focusTrajectory'],
      hasAnimation: false,
    },
    {
      name: 'spotlight',
      region: {
        ...region,
        spotlight,
        keys: [0, 1].map((at) => ({
          id: at === 0 ? 'start' : 'end',
          at,
          family: 'spotlight' as const,
          spotlight: {
            area: spotlight.area,
            effect: 'dim' as const,
            strength: spotlight.strength,
            blur: spotlight.blur,
            roundness: spotlight.roundness,
          },
        })),
      },
      headings: ['gallery.videoReview.properties', 'gallery.videoReview.focusTrajectory'],
      hasAnimation: false,
    },
    {
      name: 'border',
      region: {
        ...region,
        border,
        keys: [0, 1].map((at) => ({
          id: at === 0 ? 'start' : 'end',
          at,
          family: 'border' as const,
          border: {
            area: border.area,
            color: border.color,
            width: border.width,
            roundness: border.roundness,
            style: border.style,
          },
        })),
      },
      headings: [
        'gallery.videoReview.properties',
        'gallery.videoReview.focusTrajectory',
        'videoEditor.sidebar.inspectorGroupAnimation',
      ],
      hasAnimation: true,
      phaseLabels: ['gallery.videoReview.borderHold'],
    },
    {
      name: 'legacy-held-zoom',
      region: {
        ...region,
        keys: [{ id: 'mid', at: 0.5, family: 'zoom', transform: region.transform }],
      },
      headings: [
        'gallery.videoReview.properties',
        'gallery.videoReview.focusTrajectory',
        'videoEditor.sidebar.inspectorGroupAnimation',
      ],
      hasAnimation: true,
      phaseLabels: [
        'gallery.videoReview.zoomTransitionIn',
        'gallery.videoReview.zoomTransitionOut',
      ],
    },
  ];

  for (const item of cases) {
    await act(async () =>
      root.render(
        <ReviewZoomInspector
          region={item.region}
          onChange={vi.fn()}
          onReset={vi.fn()}
          onDelete={vi.fn()}
          cursorAvailable
        />
      )
    );
    const groups = [...host.querySelectorAll<HTMLElement>('section.review-focus-overview-group')];
    expect(groups.length, item.name).toBe(item.headings.length);
    const headings = groups.map((group) => {
      const heading = group.querySelector<HTMLHeadingElement>(
        ':scope > h3.review-focus-overview-heading'
      );
      expect(heading, `${item.name} heading`).not.toBeNull();
      expect(group.getAttribute('aria-labelledby'), `${item.name} aria-labelledby`).toBe(
        heading!.id
      );
      return heading!.textContent;
    });
    expect(headings, item.name).toEqual(item.headings);
    const binding = host.querySelector<HTMLElement>(
      '[role="group"][aria-label="gallery.videoReview.audioBinding"]'
    );
    expect(binding, `${item.name} binding`).not.toBeNull();
    expect(
      binding?.closest('[data-section="points"]'),
      `${item.name} binding section`
    ).not.toBeNull();
    const trajectoryHeading = groups
      .find(
        (group) =>
          group.querySelector(':scope > h3')?.textContent === 'gallery.videoReview.focusTrajectory'
      )
      ?.querySelector('h3');
    const pointsGroup = host.querySelector(
      '[data-ui="gallery.videoReview.focusPointsSection"] [role="group"]'
    );
    expect(pointsGroup?.getAttribute('aria-labelledby'), item.name).toBe(trajectoryHeading?.id);
    expect(host.querySelector('[data-focus-boundary="start"]'), item.name).not.toBeNull();
    expect(host.querySelector('[data-focus-boundary="end"]'), item.name).not.toBeNull();

    const animationSection = host.querySelector<HTMLElement>(
      'section[data-ui="gallery.videoReview.focusOverviewAnimation"]'
    );
    expect(Boolean(animationSection), item.name).toBe(item.hasAnimation);
    if (animationSection && item.phaseLabels) {
      expect(animationSection.querySelector('.review-inspector-columns'), item.name).toBeNull();
      const disclosures = [
        ...animationSection.querySelectorAll<HTMLDetailsElement>(
          ':scope > details[data-ui="gallery.videoReview.disclosure"]'
        ),
      ];
      expect(disclosures.length, item.name).toBe(item.phaseLabels.length);
      expect(
        disclosures.map((details) => ({
          level: details.dataset['level'],
          title: details.querySelector('summary > h4')?.textContent,
          nestedInDetails: details.parentElement?.closest('details') !== null,
        })),
        item.name
      ).toEqual(
        item.phaseLabels.map((title) => ({
          level: 'group',
          title,
          nestedInDetails: false,
        }))
      );
      if (disclosures.length === 2) {
        const [first, second] = disclosures;
        expect(first!.open).toBe(true);
        expect(second!.open).toBe(true);
        await act(async () => first!.querySelector('summary')!.click());
        expect(first!.open).toBe(false);
        expect(second!.open).toBe(true);
      }
    }
  }
});

it('returns keyboard focus to the last selected key row on Back and Escape from the point drawer', async () => {
  const keyed: QuickEditZoomRegion = {
    ...region,
    keys: [
      { id: 'start', at: 0, family: 'zoom', transform: region.transform },
      { id: 'middle', at: 0.5, family: 'zoom', transform: region.transform },
      { id: 'end', at: 1, family: 'zoom', transform: region.transform },
    ],
  };
  function Inspector() {
    const [keyId, setKeyId] = useState<string | null>(null);
    return (
      <ReviewPresetDrawerHost scope="zoom" detailParentTitle="Zoom">
        <ReviewZoomInspector
          region={keyed}
          selectedKeyId={keyId}
          onSelectKey={setKeyId}
          onClearKey={() => setKeyId(null)}
          onChange={vi.fn()}
          onReset={vi.fn()}
          onDelete={vi.fn()}
        />
      </ReviewPresetDrawerHost>
    );
  }
  const drawer = () => host.querySelector('[data-ui="gallery.videoReview.pointDrawer"]');
  const row = (id: string) =>
    host.querySelector<HTMLButtonElement>(`[data-focus-key-row="${id}"]`)!;
  const navButton = (label: string) =>
    drawer()!.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;

  await act(async () => root.render(<Inspector />));
  await act(async () => row('start').click());
  expect(drawer()).not.toBeNull();
  await act(async () => navButton('gallery.videoReview.focusKeyNext').click());
  await act(async () => {
    drawer()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(drawer()).toBeNull();
  expect(document.activeElement).toBe(row('middle'));

  await act(async () => row('end').click());
  expect(drawer()).not.toBeNull();
  await act(async () => navButton('gallery.videoReview.focusKeyPrev').click());
  await act(async () => drawer()!.querySelector<HTMLButtonElement>('header button')!.click());
  expect(drawer()).toBeNull();
  expect(document.activeElement).toBe(row('middle'));
});

it('opens a link from an authored boundary without writing a dormant transition', async () => {
  const open = vi.fn(),
    onChange = vi.fn();
  const keyed: QuickEditZoomRegion = {
    ...region,
    keys: [
      { id: 'a', at: 0, family: 'zoom', transform: region.transform },
      { id: 'b', at: 1, family: 'zoom', transform: region.transform },
    ],
  };
  await act(async () =>
    root.render(
      <ReviewZoomInspector
        region={keyed}
        onChange={onChange}
        selectedKeyId="b"
        onSelectKey={vi.fn()}
        onClearKey={vi.fn()}
        onReset={vi.fn()}
        onDelete={vi.fn()}
        connections={{ exit: { duration: 1.26, open } }}
      />
    )
  );
  const drawer = host.querySelector('[data-ui="gallery.videoReview.pointDrawer"]')!;
  const link = drawer.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.openTransition"]'
  )!;
  expect(link.textContent).toContain('1.3');
  expect(drawer.querySelector('fieldset[aria-label$="zoomTransitionOut"]')).toBeNull();
  await act(async () => link.click());
  expect(open).toHaveBeenCalledOnce();
  expect(onChange).not.toHaveBeenCalled();
});

it('keeps cursor composition global across camera keys', async () => {
  const pose = {
    enabled: true,
    rotateX: 5,
    rotateY: 10,
    rotateZ: 0,
    strength: 0.4,
    camera: defaultVirtualCamera(),
  };
  await act(async () =>
    root.render(
      <ReviewZoomInspector
        region={{
          ...region,
          effect: '3d',
          perspective: pose,
          keys: cameraPresetKeys(pose, 'detail'),
        }}
        onSelectKey={vi.fn()}
        onChange={vi.fn()}
        onReset={vi.fn()}
        onDelete={vi.fn()}
      />
    )
  );
  expect(host.querySelectorAll('[data-focus-key-row]')).toHaveLength(2);
  expect(host.querySelectorAll('[data-ui="camera.composition"]')).toHaveLength(1);
  expect(host.querySelector('[data-ui="camera.cursorStatus"]')).not.toBeNull();
});

it('places binding inside the framing section across all unkeyed focus types', async () => {
  const cases: readonly {
    name: string;
    region: QuickEditZoomRegion;
    section: 'framing' | 'motion';
    cursorAvailable?: boolean;
  }[] = [
    { name: 'zoom', region, section: 'framing' },
    {
      name: 'spotlight',
      region: { ...region, spotlight: createQuickEditSpotlight() },
      section: 'framing',
    },
    {
      name: 'lens',
      region: {
        ...region,
        spotlight: { ...createQuickEditSpotlight(), effect: 'magnify', magnification: 2 },
      },
      section: 'framing',
    },
    { name: 'border', region: { ...region, border: createQuickEditBorder() }, section: 'framing' },
    { name: '3d', region: { ...region, effect: '3d' }, section: 'motion' },
    {
      name: '3d-cursor',
      region: {
        ...region,
        effect: '3d',
        cursorComposition: { mode: 'orbit', amount: 0.5, smoothness: 0.6 },
      },
      section: 'framing',
      cursorAvailable: true,
    },
  ];
  for (const item of cases) {
    const onChange = vi.fn();
    await act(async () =>
      root.render(
        <ReviewZoomInspector
          region={item.region}
          cursorAvailable={item.cursorAvailable}
          onChange={onChange}
          onReset={vi.fn()}
          onDelete={vi.fn()}
        />
      )
    );
    const tab = host.querySelector<HTMLButtonElement>(
      `[role="tab"][aria-controls$="-${item.section}"]`
    );
    if (tab) await act(async () => tab.click());
    const binding = host.querySelector<HTMLElement>(
      '[role="group"][aria-label="gallery.videoReview.audioBinding"]'
    );
    expect(binding, item.name).not.toBeNull();
    expect(binding?.closest(`[data-section="${item.section}"]`), item.name).not.toBeNull();
    if (item.region.effect !== '3d') {
      const position = field(
        item.name === 'zoom' ? 'gallery.videoReview.zoomFocusX' : 'gallery.videoReview.focusAreaX'
      ).closest('details')!;
      expect(
        binding!.compareDocumentPosition(position) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      expect(position.contains(binding)).toBe(false);
    }
    const buttons = [...binding!.querySelectorAll<HTMLButtonElement>('button')];
    expect(
      buttons.map((b) => b.getAttribute('aria-label')),
      item.name
    ).toEqual(['gallery.videoReview.bindTimeline', 'gallery.videoReview.bindRecording']);
    expect(
      buttons.every((b) => !b.disabled),
      item.name
    ).toBe(true);
    expect(buttons[1]?.getAttribute('aria-pressed'), item.name).toBe('true');
    await act(async () => buttons[0]!.click());
    expect(onChange, item.name).toHaveBeenCalledExactlyOnceWith({ binding: 'timeline' });
  }
});

it('pairs 3D preview with camera groups, active mode params, and auto-composition', async () => {
  const onChange = vi.fn();
  const pose = {
    enabled: true,
    rotateX: 10,
    rotateY: 15,
    rotateZ: 0,
    strength: 0.5,
    camera: defaultVirtualCamera(),
  };
  const spatial: QuickEditZoomRegion = {
    ...region,
    effect: '3d',
    perspective: pose,
    cursorComposition: { mode: 'off', amount: 0.5, smoothness: 0.6 },
  };
  await act(async () =>
    root.render(
      <ReviewZoomInspector
        region={spatial}
        cursorAvailable
        onChange={onChange}
        onReset={vi.fn()}
        onDelete={vi.fn()}
        preview={<div data-test-3d-preview>3D Preview</div>}
      />
    )
  );
  const framing = host.querySelector('[data-section="framing"]')!;
  const preview = framing.querySelector('[data-test-3d-preview]')!;
  const rotateX = framing.querySelector('input[aria-label="gallery.videoReview.perspectiveX"]')!;
  const rotateY = framing.querySelector('input[aria-label="gallery.videoReview.perspectiveY"]')!;
  const rotateZ = framing.querySelector('input[aria-label="gallery.videoReview.perspectiveZ"]')!;
  expect(rotateY).not.toBeNull();
  expect(rotateZ).not.toBeNull();
  const lensSummary = [...framing.querySelectorAll('summary')].find((node) =>
    node.textContent?.includes('gallery.videoReview.cameraLensGroup')
  )!;
  const focusSummary = [...framing.querySelectorAll('summary')].find((node) =>
    node.textContent?.includes('gallery.videoReview.cameraFocus')
  )!;
  expect(preview.compareDocumentPosition(rotateX) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(
    rotateX.compareDocumentPosition(lensSummary) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
  expect(
    lensSummary.compareDocumentPosition(focusSummary) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();

  await act(async () =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-position"]')!.click()
  );
  const position = host.querySelector('[data-section="position"]')!;
  expect(
    position.querySelector('input[aria-label="gallery.videoReview.camera_targetX"]')
  ).not.toBeNull();
  expect(
    position.querySelector('input[aria-label="gallery.videoReview.camera_targetY"]')
  ).not.toBeNull();
  expect(
    position.querySelector('input[aria-label="gallery.videoReview.camera_distance"]')
  ).not.toBeNull();

  await act(async () =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-motion"]')!.click()
  );
  const motion = host.querySelector('[data-section="motion"]')!;
  const motionSummary = [...motion.querySelectorAll('summary')].find((node) =>
    node.textContent?.includes('gallery.videoReview.cameraMotionGroup')
  )!;
  expect(motionSummary).not.toBeUndefined();

  // Manual mode is open immediately: shows preset move, hides inactive SpatialMotionFields.
  expect(motion.querySelector('[data-ui="gallery.videoReview.cameraAnimation"]')).not.toBeNull();
  expect(motion.querySelector('[data-ui="focus.spatialMotion"]')).toBeNull();
  const presetTrigger = motion.querySelector<HTMLButtonElement>(
    'button[aria-label="gallery.videoReview.cameraMove"]'
  )!;
  expect(presetTrigger).not.toBeNull();
  await act(async () => presetTrigger.click());
  const shiftOption = [
    ...document.body.querySelectorAll<HTMLButtonElement>('[role="option"]'),
  ].find((node) => node.textContent?.includes('gallery.videoReview.cameraPreset_shift'))!;
  await act(async () => shiftOption.click());
  expect(onChange).toHaveBeenCalledWith({
    keys: cameraPresetKeys(pose, 'shift').map((key) => ({ ...key, id: expect.any(String) })),
  });

  // Switching to auto-motion emits enabled spatialMotion and shows SpatialMotionFields when active.
  const autoMotionBtn = motion.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.cameraControl"] button[aria-label="gallery.videoReview.cameraControlAutoMotion"]'
  )!;
  await act(async () => autoMotionBtn.click());
  expect(onChange).toHaveBeenLastCalledWith({
    spatialMotion: {
      enabled: true,
      end: { ...pose, rotateY: -15 },
      easing: 'ease-in-out',
    },
  });
  await act(async () =>
    root.render(
      <ReviewZoomInspector
        region={{
          ...spatial,
          spatialMotion: { enabled: true, end: { ...pose, rotateY: -15 }, easing: 'ease-in-out' },
        }}
        cursorAvailable
        onChange={onChange}
        onReset={vi.fn()}
        onDelete={vi.fn()}
        preview={<div data-test-3d-preview>3D Preview</div>}
      />
    )
  );
  expect(host.querySelector('[data-ui="focus.spatialMotion"]')).not.toBeNull();

  await act(async () =>
    root.render(
      <ReviewZoomInspector
        region={{
          ...spatial,
          cursorComposition: { mode: 'orbit', amount: 0.5, smoothness: 0.6 },
        }}
        cursorAvailable
        onChange={onChange}
        onReset={vi.fn()}
        onDelete={vi.fn()}
        preview={<div data-test-3d-preview>3D Preview</div>}
      />
    )
  );
  expect(host.querySelector('[data-ui="gallery.videoReview.cameraAnimation"]')).toBeNull();
  expect(host.querySelector('[data-ui="focus.spatialMotion"]')).toBeNull();
  expect(host.querySelector('[role="tab"][aria-controls$="-position"]')).toBeNull();
  const framingTab = host.querySelector<HTMLButtonElement>(
    '[role="tab"][aria-controls$="-framing"]'
  );
  if (framingTab) act(() => framingTab.click());
  const autoBlock = host.querySelector('[data-ui="gallery.videoReview.cameraAutoComposition"]')!;
  expect(autoBlock).not.toBeNull();
  expect(autoBlock.querySelector('[data-test-3d-preview]')).not.toBeNull();
  expect(autoBlock.querySelector('[data-ui="gallery.videoReview.cameraControl"]')).not.toBeNull();
  expect(autoBlock.querySelector('[data-ui="camera.composition"]')).not.toBeNull();
  expect(
    autoBlock.querySelector('input[aria-label="gallery.videoReview.perspectiveX"]')
  ).toBeNull();
});

it('keeps 3D keyframes panel in the Keys section with Whole pose scope, nav, add, and delete', async () => {
  const onAddKey = vi.fn();
  const onDeleteKey = vi.fn();
  const onSelectKey = vi.fn();
  const pose = {
    enabled: true,
    rotateX: 10,
    rotateY: 15,
    rotateZ: 0,
    strength: 0.5,
    camera: defaultVirtualCamera(),
  };
  const spatial: QuickEditZoomRegion = { ...region, effect: '3d', perspective: pose };
  const render = (props: Partial<Parameters<typeof ReviewZoomInspector>[0]>) =>
    act(async () =>
      root.render(
        <ReviewZoomInspector
          region={spatial}
          onAddKey={onAddKey}
          onDeleteKey={onDeleteKey}
          onSelectKey={onSelectKey}
          onChange={vi.fn()}
          onReset={vi.fn()}
          onDelete={vi.fn()}
          {...props}
        />
      )
    );
  await render({ canAddKey: false });
  const panel = () => host.querySelector('[data-ui="gallery.videoReview.keyframePanel"]')!;
  const diamond = () =>
    host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.cameraPoseKey"]')!;
  // Unkeyed 3D keeps the keyframes panel out of camera settings and exposes it in the Motion tab.
  expect(panel()).toBeNull();
  const motionTab = host.querySelector<HTMLButtonElement>(
    '[role="tab"][aria-controls$="-motion"]'
  )!;
  expect(motionTab).not.toBeNull();
  await act(async () => motionTab.click());
  expect(panel()).not.toBeNull();
  expect(panel().querySelector('[data-keyframe-scope="whole-pose"]')?.textContent).toContain(
    'gallery.videoReview.keyframeWholePose'
  );
  const toolbarButtons = () => [
    ...panel().querySelectorAll<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.keyframeToolbar"] button'
    ),
  ];
  expect(
    toolbarButtons().map((b) => b.dataset['keyframeNav'] ?? b.dataset['keyframeAction'])
  ).toEqual(['primary']);
  expect(diamond().getAttribute('aria-label')).toBe('gallery.videoReview.focusAddKey');
  expect(diamond().hasAttribute('aria-description')).toBe(false);
  expect(diamond().disabled).toBe(true);

  await render({ canAddKey: true, busy: true });
  expect(diamond().disabled).toBe(true);

  await render({ canAddKey: true, busy: false });
  expect(diamond().disabled).toBe(false);
  await act(async () => diamond().click());
  expect(onAddKey).toHaveBeenCalledOnce();

  const keyed: QuickEditZoomRegion = {
    ...spatial,
    keys: [
      { id: 'start', at: 0, family: '3d', perspective: pose },
      { id: 'mid', at: 0.5, family: '3d', perspective: pose },
      { id: 'end', at: 1, family: '3d', perspective: pose },
    ],
  };
  await render({
    region: keyed,
    selectedKeyId: null,
    canAddKey: true,
    busy: false,
    onSelectKey,
    onClearKey: vi.fn(),
  });
  expect(host.querySelectorAll('[data-ui="gallery.videoReview.keyframePanel"]')).toHaveLength(1);
  expect(
    toolbarButtons().map((b) => b.dataset['keyframeNav'] ?? b.dataset['keyframeAction'])
  ).toEqual(['prev', 'primary', 'next']);
  expect(host.querySelector('[data-ui="gallery.videoReview.focusInspectorAddKey"]')).toBeNull();

  await render({
    region: keyed,
    selectedKeyId: 'start',
    canAddKey: true,
    busy: false,
    onSelectKey,
    onClearKey: vi.fn(),
  });
  const drawer = () => host.querySelector('[data-ui="gallery.videoReview.pointDrawer"]')!;
  expect(host.querySelectorAll('[data-ui="gallery.videoReview.keyframePanel"]')).toHaveLength(1);
  expect(drawer().querySelector('[data-camera-key-header="true"]')).not.toBeNull();
  expect(
    drawer().querySelector('[data-ui="gallery.videoReview.keyframeTime"]')?.textContent
  ).toBeTruthy();
  expect(drawer().querySelector('[data-keyframe-scope="whole-pose"]')).toBeNull();
  expect(diamond().getAttribute('aria-description')).toBeTruthy();
  // Boundary keys cannot be deleted; drawer header does not duplicate prev/next.
  const edgeDelete = drawer().querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.focusInspectorDeleteKey"]'
  )!;
  expect(edgeDelete.disabled).toBe(true);
  await act(async () => edgeDelete.click());
  expect(
    drawer().querySelector('header [aria-label="gallery.videoReview.zoomResetPosition"]')
  ).not.toBeNull();
  expect(
    drawer().querySelectorAll('button[aria-label="gallery.videoReview.focusKeyNext"]')
  ).toHaveLength(1);
  await act(async () => diamond().click());
  expect(onAddKey).toHaveBeenCalledTimes(2);
  expect(onDeleteKey).not.toHaveBeenCalled();

  await act(async () =>
    panel().querySelector<HTMLButtonElement>('[data-keyframe-nav="next"]')!.click()
  );
  expect(onSelectKey).toHaveBeenLastCalledWith('mid');

  await render({
    region: keyed,
    selectedKeyId: 'mid',
    canAddKey: true,
    busy: false,
    onSelectKey,
    onClearKey: vi.fn(),
  });
  const deleteButtons = drawer().querySelectorAll<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.focusInspectorDeleteKey"]'
  );
  expect(deleteButtons).toHaveLength(1);
  expect(deleteButtons[0]).toBe(edgeDelete);
  expect(deleteButtons[0]!.disabled).toBe(false);
  await act(async () => deleteButtons[0]!.click());
  expect(onDeleteKey).toHaveBeenCalledWith('mid');
});

it('shows 3D pose contents in the canonical panel without row-level diamonds and reveals fields', async () => {
  const baseCamera = defaultVirtualCamera();
  const firstPose = {
    enabled: true,
    rotateX: 12,
    rotateY: 18,
    rotateZ: 0,
    strength: 0.5,
    camera: baseCamera,
  };
  const secondPose = {
    ...firstPose,
    camera: { ...baseCamera, targetX: 0.65, fov: 34 },
  };
  const unkeyed: QuickEditZoomRegion = {
    ...region,
    effect: '3d',
    perspective: firstPose,
  };
  const keyed: QuickEditZoomRegion = {
    ...unkeyed,
    keys: [
      { id: 'k1', at: 0, family: '3d', perspective: firstPose },
      {
        id: 'k2',
        at: 0.5,
        family: '3d',
        perspective: secondPose,
        depthOfField: {
          enabled: true,
          mode: 'depth',
          x: 0.25,
          y: 0.5,
          width: 0.2,
          softness: 0.3,
          strength: 0.5,
        },
      },
      { id: 'k3', at: 1, family: '3d', perspective: firstPose },
    ],
  };

  // Unkeyed manual framing: panel lives in Motion tab, no per-field diff markers or summary strip.
  await act(async () =>
    root.render(
      <ReviewZoomInspector
        region={unkeyed}
        onAddKey={vi.fn()}
        canAddKey
        onChange={vi.fn()}
        onReset={vi.fn()}
        onDelete={vi.fn()}
      />
    )
  );
  expect(host.querySelector('[data-ui="gallery.videoReview.keyframePanel"]')).toBeNull();
  expect(host.querySelector('[data-pose-changed]')).toBeNull();
  expect(host.querySelector('.review-camera-pose-field-mark')).toBeNull();
  expect(host.querySelector('[data-ui="focus.camera.poseSummary"]')).toBeNull();
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-motion"]')!.click()
  );
  expect(host.querySelector('[data-ui="gallery.videoReview.keyframePanel"]')).not.toBeNull();

  // Keyed overview with no selected key: no point drawer and no per-field diff markers.
  await act(async () =>
    root.render(
      <ReviewZoomInspector
        region={keyed}
        selectedKeyId={null}
        onSelectKey={vi.fn()}
        onClearKey={vi.fn()}
        onAddKey={vi.fn()}
        canAddKey
        onChange={vi.fn()}
        onReset={vi.fn()}
        onDelete={vi.fn()}
      />
    )
  );
  expect(host.querySelector('[data-ui="gallery.videoReview.pointDrawer"]')).toBeNull();
  expect(host.querySelector('[data-pose-changed]')).toBeNull();
  expect(host.querySelector('.review-camera-pose-field-mark')).toBeNull();

  // First key selected: key contents compared against initial neutral pose, zero row-level diamonds.
  await act(async () =>
    root.render(
      <ReviewZoomInspector
        region={keyed}
        selectedKeyId="k1"
        onSelectKey={vi.fn()}
        onClearKey={vi.fn()}
        onAddKey={vi.fn()}
        canAddKey
        onChange={vi.fn()}
        onReset={vi.fn()}
        onDelete={vi.fn()}
      />
    )
  );
  const drawer = () => host.querySelector('[data-ui="gallery.videoReview.pointDrawer"]')!;
  const firstSummary = drawer().querySelector('[data-ui="focus.camera.poseSummary"]')!;
  expect(firstSummary).not.toBeNull();
  expect(firstSummary.getAttribute('data-first-key')).toBe('true');
  expect(
    [...firstSummary.querySelectorAll<HTMLElement>('[data-ui="focus.camera.changedField"]')].map(
      (node) => node.dataset['cameraField']
    )
  ).toEqual(['rotateX', 'rotateY']);
  expect(drawer().querySelector('[data-pose-changed]')).toBeNull();
  expect(drawer().querySelector('.review-camera-pose-field-mark')).toBeNull();
  expect(drawer().querySelectorAll('[data-ui="gallery.videoReview.cameraPoseKey"]')).toHaveLength(
    1
  );

  // Second key selected: compared against previous key k1, still zero row-level diamonds.
  await act(async () =>
    root.render(
      <ReviewZoomInspector
        region={keyed}
        selectedKeyId="k2"
        onSelectKey={vi.fn()}
        onClearKey={vi.fn()}
        onAddKey={vi.fn()}
        canAddKey
        onChange={vi.fn()}
        onReset={vi.fn()}
        onDelete={vi.fn()}
      />
    )
  );
  const secondSummary = drawer().querySelector('[data-ui="focus.camera.poseSummary"]')!;
  expect(secondSummary.getAttribute('data-first-key')).toBe('false');
  expect(
    [...secondSummary.querySelectorAll<HTMLElement>('[data-ui="focus.camera.changedField"]')].map(
      (node) => node.dataset['cameraField']
    )
  ).toEqual(['targetX', 'fov', 'depthStrength', 'depthX']);
  expect(drawer().querySelector('[data-pose-changed]')).toBeNull();
  expect(drawer().querySelector('.review-camera-pose-field-mark')).toBeNull();
  expect(drawer().querySelectorAll('[data-ui="gallery.videoReview.cameraPoseKey"]')).toHaveLength(
    1
  );

  // Clicking a changed chip for a position field switches to the Position tab and focuses it.
  const targetXChip = secondSummary.querySelector<HTMLButtonElement>(
    '[data-ui="focus.camera.changedField"][data-camera-field="targetX"]'
  )!;
  await act(async () => targetXChip.click());
  const targetXInputs = drawer().querySelectorAll<HTMLInputElement>(
    'input[aria-label="gallery.videoReview.camera_targetX"]'
  );
  expect(targetXInputs).toHaveLength(1);
  expect(document.activeElement).toBe(targetXInputs[0]);

  // Clicking a changed chip for a camera field switches back to Camera and focuses it.
  const fovChip = secondSummary.querySelector<HTMLButtonElement>(
    '[data-ui="focus.camera.changedField"][data-camera-field="fov"]'
  )!;
  await act(async () => fovChip.click());
  const fovInput = drawer().querySelector<HTMLInputElement>(
    'input[aria-label="gallery.videoReview.camera_fov"]'
  )!;
  expect(fovInput).not.toBeNull();
  expect(document.activeElement).toBe(fovInput);

  // Clicking a changed chip for another preview tool switches tool and opens its disclosure.
  const depthXChip = secondSummary.querySelector<HTMLButtonElement>(
    '[data-ui="focus.camera.changedField"][data-camera-field="depthX"]'
  )!;
  await act(async () => depthXChip.click());
  const depthXInput = drawer().querySelector<HTMLInputElement>(
    'input[aria-label="gallery.videoReview.depthX"]'
  )!;
  expect(depthXInput).not.toBeNull();
  expect(depthXInput.closest('details')?.open).toBe(true);

  // With manual focus off, only fields that can be revealed are shortcuts.
  await act(async () =>
    root.render(
      <ReviewZoomInspector
        region={keyed}
        selectedKeyId="k3"
        onChange={vi.fn()}
        onReset={vi.fn()}
        onDelete={vi.fn()}
      />
    )
  );
  expect(drawer().querySelector('[aria-label="gallery.videoReview.depthMode"]')).not.toBeNull();
  expect(
    [...drawer().querySelectorAll<HTMLElement>('[data-ui="focus.camera.changedField"]')].map(
      (node) => node.dataset['cameraField']
    )
  ).toEqual(['targetX', 'fov']);
});

it('opens Lens and Precise Position and focuses depth chip', async () => {
  const onChange = vi.fn();
  const pose = {
    enabled: true,
    rotateX: 10,
    rotateY: 16,
    rotateZ: 0,
    strength: 0.5,
    camera: defaultVirtualCamera(),
  };
  const keyed: QuickEditZoomRegion = {
    ...region,
    effect: '3d',
    perspective: pose,
    keys: [
      { id: 'k1', at: 0, family: '3d', perspective: pose },
      {
        id: 'k2',
        at: 1,
        family: '3d',
        perspective: pose,
        depthOfField: {
          enabled: true,
          mode: 'depth',
          x: 0.25,
          y: 0.5,
          width: 0.35,
          softness: 0.3,
          strength: 0.5,
        },
      },
    ],
  };
  await act(async () =>
    root.render(
      <ReviewZoomInspector
        region={keyed}
        selectedKeyId="k2"
        onSelectKey={vi.fn()}
        onClearKey={vi.fn()}
        onChange={onChange}
        onReset={vi.fn()}
        onDelete={vi.fn()}
      />
    )
  );
  const drawer = () => host.querySelector('[data-ui="gallery.videoReview.pointDrawer"]')!;
  const focusDetails = () =>
    drawer().querySelector<HTMLDetailsElement>('[data-camera-group="focus"] details')!;
  expect(focusDetails().open).toBe(true);
  await act(async () => focusDetails().querySelector('summary')!.click());
  expect(focusDetails().open).toBe(false);
  expect(drawer().querySelector('input[aria-label="gallery.videoReview.depthX"]')).toBeNull();

  const chip = drawer().querySelector<HTMLButtonElement>(
    '[data-ui="focus.camera.changedField"][data-camera-field="depthX"]'
  )!;
  expect(chip).not.toBeNull();
  await act(async () => chip.click());

  expect(focusDetails().open).toBe(true);
  const depthXInput = drawer().querySelector<HTMLInputElement>(
    'input[aria-label="gallery.videoReview.depthX"]'
  )!;
  expect(depthXInput).not.toBeNull();
  expect(depthXInput.closest('details')?.open).toBe(true);
  expect(document.activeElement).toBe(depthXInput);
  expect(onChange).not.toHaveBeenCalled();
});

it('navigates 3D Keys overview from accepted result clock', async () => {
  const onSelectKey = vi.fn();
  const pose = {
    enabled: true,
    rotateX: 10,
    rotateY: 15,
    rotateZ: 0,
    strength: 0.5,
    camera: defaultVirtualCamera(),
  };
  const keyed: QuickEditZoomRegion = {
    ...region,
    effect: '3d',
    sourceAnchor: { start: 2, end: 4 },
    perspective: pose,
    keys: [
      { id: 'start', at: 0, family: '3d', perspective: pose },
      { id: 'mid', at: 0.5, family: '3d', perspective: pose },
      { id: 'end', at: 1, family: '3d', perspective: pose },
    ],
  };
  let resultTime: number | null = 2.5;
  const listeners = new Set<() => void>();
  const clock: ReviewPlaybackPresentationClock = {
    read: () => resultTime ?? 0,
    readResult: () => resultTime,
    isPlaying: () => false,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const setClock = async (next: number | null) => {
    resultTime = next;
    await act(async () => {
      for (const listener of listeners) listener();
    });
  };
  const render = async (edits: readonly ReviewEdit[] = [], selectedKeyId: string | null = null) => {
    const segments = buildReviewTimeMap(10, edits);
    await act(async () =>
      root.render(
        <ReviewPlaybackPresentationClockContext.Provider value={clock}>
          <ReviewIntervalMap.Provider value={segments}>
            <ReviewZoomInspector
              region={keyed}
              selectedKeyId={selectedKeyId}
              onSelectKey={onSelectKey}
              onClearKey={vi.fn()}
              onChange={vi.fn()}
              onReset={vi.fn()}
              onDelete={vi.fn()}
            />
          </ReviewIntervalMap.Provider>
        </ReviewPlaybackPresentationClockContext.Provider>
      )
    );
  };
  const panel = () => host.querySelector('[data-ui="gallery.videoReview.keyframePanel"]')!;
  const timeEl = () => panel().querySelector('[data-ui="gallery.videoReview.keyframeTime"]')!;
  const prevBtn = () => panel().querySelector<HTMLButtonElement>('[data-keyframe-nav="prev"]')!;
  const nextBtn = () => panel().querySelector<HTMLButtonElement>('[data-keyframe-nav="next"]')!;

  await render();
  expect(timeEl().textContent).toBe('2.5');
  expect(prevBtn().disabled).toBe(false);
  expect(nextBtn().disabled).toBe(false);
  await act(async () => prevBtn().click());
  expect(onSelectKey).toHaveBeenLastCalledWith('start');
  await act(async () => nextBtn().click());
  expect(onSelectKey).toHaveBeenLastCalledWith('mid');

  // At start and end boundaries (including exact region end past the 1e-6 inset).
  await setClock(2.0);
  expect(prevBtn().disabled).toBe(true);
  expect(nextBtn().disabled).toBe(false);
  await act(async () => nextBtn().click());
  expect(onSelectKey).toHaveBeenLastCalledWith('mid');

  await setClock(4.0);
  expect(prevBtn().disabled).toBe(false);
  expect(nextBtn().disabled).toBe(true);
  await act(async () => prevBtn().click());
  expect(onSelectKey).toHaveBeenLastCalledWith('mid');

  await setClock(4.5);
  expect(prevBtn().disabled).toBe(false);
  expect(nextBtn().disabled).toBe(true);
  await act(async () => prevBtn().click());
  expect(onSelectKey).toHaveBeenLastCalledWith('end');

  // Cut hiding the middle key skips it in overview navigation.
  const cutEdits: ReviewEdit[] = [
    { id: 'cut-1', kind: 'cut', requestedStart: 2.5, requestedEnd: 3.5, start: 2.5, end: 3.5 },
  ];
  await setClock(2.5);
  await render(cutEdits);
  expect(prevBtn().disabled).toBe(false);
  expect(nextBtn().disabled).toBe(false);
  await act(async () => prevBtn().click());
  expect(onSelectKey).toHaveBeenLastCalledWith('start');
  await act(async () => nextBtn().click());
  expect(onSelectKey).toHaveBeenLastCalledWith('end');

  // Freeze before the region shifts projected key times on the result clock.
  const freezeEdits: ReviewEdit[] = [
    {
      id: 'freeze-1',
      kind: 'freeze',
      requestedStart: 1,
      requestedEnd: 1,
      start: 1,
      end: 1,
      duration: 2,
      frameTime: 1,
      frameDuration: 1 / 30,
    },
  ];
  await setClock(4.5);
  await render(freezeEdits);
  expect(timeEl().textContent).toBe('4.5');
  await act(async () => prevBtn().click());
  expect(onSelectKey).toHaveBeenLastCalledWith('start');
  await act(async () => nextBtn().click());
  expect(onSelectKey).toHaveBeenLastCalledWith('mid');

  // Explicit selected key preserves its header time and adjacent-key navigation.
  await render([], 'mid');
  expect(timeEl().textContent).toBe('3.0 s');
  await act(async () => prevBtn().click());
  expect(onSelectKey).toHaveBeenLastCalledWith('start');
  await act(async () => nextBtn().click());
  expect(onSelectKey).toHaveBeenLastCalledWith('end');
});

it('clears camera reveal requests after handling so returning to the tab keeps focus on the tab', async () => {
  const baseCamera = defaultVirtualCamera();
  const firstPose = {
    enabled: true,
    rotateX: 10,
    rotateY: 16,
    rotateZ: 0,
    strength: 0.5,
    camera: baseCamera,
  };
  const secondPose = {
    ...firstPose,
    camera: { ...baseCamera, targetX: 0.65, fov: 34 },
  };
  const keyed: QuickEditZoomRegion = {
    ...region,
    effect: '3d',
    perspective: firstPose,
    keys: [
      { id: 'k1', at: 0, family: '3d', perspective: firstPose },
      { id: 'k2', at: 1, family: '3d', perspective: secondPose },
    ],
  };
  await act(async () =>
    root.render(
      <ReviewZoomInspector
        region={keyed}
        selectedKeyId="k2"
        onSelectKey={vi.fn()}
        onClearKey={vi.fn()}
        onChange={vi.fn()}
        onReset={vi.fn()}
        onDelete={vi.fn()}
      />
    )
  );
  const drawer = () => host.querySelector('[data-ui="gallery.videoReview.pointDrawer"]')!;
  const targetXChip = () =>
    drawer().querySelector<HTMLButtonElement>(
      '[data-ui="focus.camera.changedField"][data-camera-field="targetX"]'
    )!;
  const framingTab = () =>
    drawer().querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-framing"]')!;
  const positionTab = () =>
    drawer().querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-position"]')!;

  await act(async () => targetXChip().click());
  const firstTargetX = drawer().querySelector<HTMLInputElement>(
    'input[aria-label="gallery.videoReview.camera_targetX"]'
  )!;
  expect(document.activeElement).toBe(firstTargetX);

  await act(async () => {
    framingTab().focus();
    framingTab().click();
  });
  await act(async () => {
    positionTab().focus();
    positionTab().click();
  });
  const secondTargetX = drawer().querySelector<HTMLInputElement>(
    'input[aria-label="gallery.videoReview.camera_targetX"]'
  )!;
  expect(secondTargetX).not.toBeNull();
  expect(document.activeElement).toBe(positionTab());
  expect(document.activeElement).not.toBe(secondTargetX);

  // Clicking the same chip again still reveals and focuses the field.
  await act(async () => targetXChip().click());
  expect(document.activeElement).toBe(secondTargetX);
});

it('respects locks, gaps and source mapping in 2D focus timing', async () => {
  const field = (label: string) =>
    host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  const onCommitTiming = vi.fn();
  const timingMap = buildReviewTimeMap(10, []);
  const openTimeTab = async () => {
    const tab = host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-time"]')!;
    expect(tab).not.toBeNull();
    await act(async () => tab.click());
  };

  // Unkeyed 2D zoom with timing support replaces the read-only interval with the editable Time tab.
  await act(async () =>
    root.render(
      <ReviewZoomInspector
        region={region}
        timingMap={timingMap}
        timingDuration={10}
        onCommitTiming={onCommitTiming}
        onChange={vi.fn()}
        onReset={vi.fn()}
        onDelete={vi.fn()}
      />
    )
  );
  expect(host.querySelector('[data-ui="gallery.videoReview.interval"]')).toBeNull();
  await openTimeTab();
  const startInput = field('gallery.videoReview.rangeStart');
  const durationInput = field('gallery.videoReview.zoomTransitionDuration');
  expect(startInput.disabled).toBe(false);
  expect(durationInput.disabled).toBe(false);
  await type(startInput, '3');
  await commit(startInput);
  expect(onCommitTiming).toHaveBeenLastCalledWith({ start: 3, end: 5 }, 'move');
  await type(durationInput, '3.5');
  await commit(durationInput);
  expect(onCommitTiming).toHaveBeenLastCalledWith({ start: 2, end: 5.5 }, 'end');

  // Keyed 2D zoom also exposes the editable Time tab.
  const keyed: QuickEditZoomRegion = {
    ...region,
    keys: [
      { id: 'start', at: 0, family: 'zoom', transform: region.transform },
      { id: 'end', at: 1, family: 'zoom', transform: region.transform },
    ],
  };
  await act(async () =>
    root.render(
      <ReviewZoomInspector
        region={keyed}
        timingMap={timingMap}
        timingDuration={10}
        onCommitTiming={onCommitTiming}
        onChange={vi.fn()}
        onReset={vi.fn()}
        onDelete={vi.fn()}
      />
    )
  );
  expect(host.querySelector('[data-ui="gallery.videoReview.interval"]')).toBeNull();
  await openTimeTab();
  const keyedStart = field('gallery.videoReview.rangeStart');
  await type(keyedStart, '1');
  await commit(keyedStart);
  expect(onCommitTiming).toHaveBeenLastCalledWith({ start: 1, end: 3 }, 'move');

  // Track lock blocks timing edits.
  onCommitTiming.mockClear();
  await act(async () =>
    root.render(
      <ReviewZoomInspector
        region={region}
        timingMap={timingMap}
        timingDuration={10}
        timingLocked
        onCommitTiming={onCommitTiming}
        onChange={vi.fn()}
        onReset={vi.fn()}
        onDelete={vi.fn()}
      />
    )
  );
  await openTimeTab();
  expect(field('gallery.videoReview.rangeStart').disabled).toBe(true);
  expect(field('gallery.videoReview.zoomTransitionDuration').disabled).toBe(true);

  // Spanning a track gap blocks timing edits and shows the gap notice.
  await act(async () =>
    root.render(
      <ReviewZoomInspector
        region={region}
        timingMap={timingMap}
        timingDuration={10}
        timingGaps={[{ start: 2.5, end: 3 }]}
        onCommitTiming={onCommitTiming}
        onChange={vi.fn()}
        onReset={vi.fn()}
        onDelete={vi.fn()}
      />
    )
  );
  await openTimeTab();
  expect(field('gallery.videoReview.rangeStart').disabled).toBe(true);
  expect(host.querySelector('[role="status"]')?.textContent).toBe(
    'gallery.videoReview.focusTimingGap'
  );

  // Recording-anchored region without a time map stays blocked.
  await act(async () =>
    root.render(
      <ReviewZoomInspector
        region={{ ...region, sourceAnchor: { start: 2, end: 4 } }}
        timingDuration={10}
        onCommitTiming={onCommitTiming}
        onChange={vi.fn()}
        onReset={vi.fn()}
        onDelete={vi.fn()}
      />
    )
  );
  await openTimeTab();
  expect(field('gallery.videoReview.rangeStart').disabled).toBe(true);
  expect(onCommitTiming).not.toHaveBeenCalled();
});

it('aligns 3D key button accessible name and action with on-key vs addable playhead state', async () => {
  const onAddKey = vi.fn();
  const pose = {
    enabled: true,
    rotateX: 10,
    rotateY: 15,
    rotateZ: 0,
    strength: 0.5,
    camera: defaultVirtualCamera(),
  };
  const keyed: QuickEditZoomRegion = {
    ...region,
    effect: '3d',
    perspective: pose,
    keys: [
      { id: 'start', at: 0, family: '3d', perspective: pose },
      { id: 'mid', at: 0.5, family: '3d', perspective: pose },
      { id: 'end', at: 1, family: '3d', perspective: pose },
    ],
  };
  const render = (canAddKey: boolean) =>
    act(async () =>
      root.render(
        <ReviewZoomInspector
          region={keyed}
          selectedKeyId="mid"
          canAddKey={canAddKey}
          onAddKey={onAddKey}
          onSelectKey={vi.fn()}
          onClearKey={vi.fn()}
          onChange={vi.fn()}
          onReset={vi.fn()}
          onDelete={vi.fn()}
        />
      )
    );
  const diamond = () =>
    host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.cameraPoseKey"]')!;

  await render(false);
  expect(diamond().dataset['keyframeState']).toBe('on-key');
  expect(diamond().getAttribute('aria-label')).toBe('gallery.videoReview.focusKey:1');
  expect(diamond().getAttribute('aria-pressed')).toBe('true');
  expect(diamond().hasAttribute('aria-description')).toBe(false);
  expect(diamond().disabled).toBe(true);
  await act(async () => diamond().click());
  expect(onAddKey).not.toHaveBeenCalled();

  await render(true);
  expect(diamond().dataset['keyframeState']).toBe('between');
  expect(diamond().getAttribute('aria-label')).toBe('gallery.videoReview.focusAddKey');
  expect(diamond().getAttribute('aria-pressed')).toBe('false');
  expect(diamond().getAttribute('aria-description')).toBe('gallery.videoReview.focusKey:1');
  expect(diamond().disabled).toBe(false);
  await act(async () => diamond().click());
  expect(onAddKey).toHaveBeenCalledOnce();
});

it('names the outgoing key transition section with the next key target', async () => {
  const keyed: QuickEditZoomRegion = {
    ...region,
    keys: [
      { id: 'start', at: 0, family: 'zoom', transform: region.transform },
      { id: 'middle', at: 0.5, family: 'zoom', transform: region.transform },
      { id: 'end', at: 1, family: 'zoom', transform: region.transform },
    ],
  };
  const render = (selectedKeyId: string) =>
    act(async () =>
      root.render(
        <ReviewZoomInspector
          region={keyed}
          selectedKeyId={selectedKeyId}
          onSelectKey={vi.fn()}
          onClearKey={vi.fn()}
          onChange={vi.fn()}
          onChangeKeyTransition={vi.fn()}
          onReset={vi.fn()}
          onDelete={vi.fn()}
        />
      )
    );
  const segmentFieldset = () =>
    host.querySelector<HTMLFieldSetElement>(
      '[data-ui="gallery.videoReview.focusKeySegmentAnimation"]'
    );

  await render('start');
  expect(segmentFieldset()?.getAttribute('aria-label')).toBe(
    'gallery.videoReview.focusKeyTransitionTo:gallery.videoReview.focusKey:1'
  );
  expect(segmentFieldset()?.closest('details')?.querySelector('summary')?.textContent).toContain(
    'gallery.videoReview.focusKeyTransitionTo:gallery.videoReview.focusKey:1'
  );

  await render('middle');
  expect(segmentFieldset()?.getAttribute('aria-label')).toBe(
    'gallery.videoReview.focusKeyTransitionTo:gallery.videoReview.focusKeyEnd'
  );
  expect(segmentFieldset()?.closest('details')?.querySelector('summary')?.textContent).toContain(
    'gallery.videoReview.focusKeyTransitionTo:gallery.videoReview.focusKeyEnd'
  );

  await render('end');
  expect(segmentFieldset()).toBeNull();
});
