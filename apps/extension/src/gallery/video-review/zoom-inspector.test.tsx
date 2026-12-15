// @vitest-environment jsdom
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
import { ReviewPresetDrawerHost } from './preset-drawer';
import { OverflowHintScope } from '../../ui/compact-inspector-controls/overflow-hint';

import type { QuickEditZoomRegion } from '../../features/video/review/advanced/types';
import type { QuickEditZoomRegionPatch } from '../../features/video/review/advanced/zoom';

vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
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
  const hide = vi.fn();
  const show = vi.fn((_: import('../../ui/key-speed').SpeedInterval) => hide);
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
        speedGraph={{ show }}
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
  await act(async () =>
    [...drawer().querySelectorAll('button')]
      .find((b) => b.textContent === 'gallery.videoReview.keySpeedGraph')!
      .click()
  );
  const interval = show.mock.calls.at(-1)![0];
  expect(interval.speed).toEqual({ start: 1, end: 1 });
  interval.commit({ start: 1.75, end: 0.25 });
  expect(onChangeKeySpeed).toHaveBeenCalledWith('middle', { start: 1.75, end: 0.25 });
  await act(async () => chooseLinear(drawer().querySelector(outgoingCurve)!));
  expect(onChangeKeyTransition).toHaveBeenLastCalledWith('middle', 'linear');

  await act(async () => row('end').click());
  expect(drawer().querySelector(entrance)).toBeNull();
  expect(drawer().querySelector(outgoingCurve)).toBeNull();
  expect(hide).toHaveBeenCalledOnce();
  const end = drawer().querySelector(exit)!;
  expect(end.querySelector('[data-phase="exit"]')).not.toBeNull();
  await act(async () => chooseLinear(end));
  expect(onChange).toHaveBeenLastCalledWith({ exit: { ...region.exit, type: 'linear' } });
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
  const phase = host.querySelector(`[aria-label="gallery.videoReview.${phaseLabel}"]`)!;
  expect(phase.querySelector('[aria-label="gallery.videoReview.focusCurveType"]')).not.toBeNull();
  expect(phase.querySelector('[data-ui="gallery.videoReview.motionBlurSettings"]')).toBeNull();
});

it('shares disposable tool navigation between the preview and exact fields', () => {
  const onChange = vi.fn();
  function PreviewTools() {
    const selection = useContext(ReviewSpatialToolContext)!;
    return <button onClick={() => selection.onTool('rotation')}>Rotate preview</button>;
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
  expect(field('gallery.videoReview.perspectiveX')).not.toBeNull();
  act(() =>
    [...host.querySelectorAll('button')]
      .find((button) => button.textContent === 'Rotate preview')!
      .click()
  );
  expect(field('gallery.videoReview.zoomScale')).toBeNull();
  expect(field('gallery.videoReview.perspectiveZ')).not.toBeNull();
  expect(field('gallery.videoReview.perspectiveX')).toBeNull();
  const preview = [...host.querySelectorAll('button')].find(
    (button) => button.textContent === 'Rotate preview'
  )!;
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
  expect(
    [...host.querySelectorAll('button')].find((button) => button.textContent === 'Rotate preview')
  ).toBe(preview);
  expect(field('gallery.videoReview.perspectiveZ')).not.toBeNull();
  expect(field('gallery.videoReview.perspectiveX')).toBeNull();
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
  act(() =>
    host
      .querySelector<HTMLButtonElement>('button[aria-label="gallery.videoReview.zoomScale"]')!
      .click()
  );
  const scale = host.querySelector<HTMLInputElement>(
    '[role="spinbutton"][aria-label="gallery.videoReview.zoomScale"]'
  )!;
  await inspector.type(scale, 'not-a-number');
  await inspector.commit(scale);
  expect(change).not.toHaveBeenCalled();
  await inspector.type(scale, '');
  await inspector.commit(scale);
  expect(change).not.toHaveBeenCalled();
  await inspector.type(scale, '0');
  await inspector.commit(scale);
  expect(change).not.toHaveBeenCalled();
  expect(scale.getAttribute('aria-invalid')).toBe('true');
  await inspector.type(scale, '2');
  // Typed digits stay in the draft; the commit boundary is blur/Enter.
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
      <ReviewZoomInspector
        region={{ ...region, spotlight }}
        onChange={change}
        onReset={vi.fn()}
        onDelete={vi.fn()}
      />
    );
  await act(async () => render());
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
  await type(field('gallery.videoReview.focusBlurRadius'), '8');
  await commit(field('gallery.videoReview.focusBlurRadius'));
  expect(spotlight).toMatchObject({ effect: 'blur', blur: 8, reveal: 'contract' });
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
  expect(host.textContent).toContain('videoEditor.sidebar.cursorFocusUnavailable');
  await render({ ...props, region: { ...props.region, sourceAnchor: { start: 8, end: 10 } } });
  expect(choice('editor.scene.cameraFollowCursor').disabled).toBe(true);
  expect(field('gallery.videoReview.zoomFocusX').disabled).toBe(false);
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

function expandCameraCursor() {
  act(() =>
    [...host.querySelectorAll<HTMLElement>('summary')]
      .find((button) => button.textContent?.includes('gallery.videoReview.cameraCursor'))!
      .click()
  );
}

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
  expandCameraCursor();
  const composition = host.querySelector('[data-ui="camera.composition"]');
  expect(composition?.closest('fieldset')?.disabled).toBe(true);
  expect(composition?.querySelector('[aria-pressed="true"]')?.textContent).toContain(
    'editor.scene.cameraCompositionOff'
  );
  expect(field('gallery.videoReview.perspectiveY')).not.toBeNull();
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
  expandCameraCursor();
  const orbit = host.querySelector<HTMLButtonElement>(
    '[title="editor.scene.cameraCompositionOrbit"]'
  )!;
  expect(orbit).not.toBeNull();
  await act(async () => orbit.click());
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
  expect(field('gallery.videoReview.perspectiveX')).toBeNull();
  expect(field('gallery.videoReview.zoomScale')).toBeNull();
  expect(host.querySelector('[data-ui="focus.spatialMotion"]')).toBeNull();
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
      headings: ['gallery.videoReview.focusTrajectory'],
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
