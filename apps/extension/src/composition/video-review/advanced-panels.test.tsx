// @vitest-environment jsdom
import { translate } from '../../platform/i18n';
import { createQuickEditBorder } from '../../features/video/project/scene/focus-appearance';
import { buildReviewTimeMap } from '../../features/video/review/timeline';

import { InspectorDisclosurePreferences } from '../inspector-disclosures/state';
import { ReviewDetails } from './controls';
import { createInspectorDisclosureStore } from '../persistence/inspector-disclosures/store';
import { hideAllToasts } from '@sniptale/ui/product-feedback/toast-service';
import { act, useContext, useState } from 'react';
import { ReviewSpatialToolContext } from './spatial-controls';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { setImmediate as settleHostTurn } from 'node:timers/promises';
import { ReviewAdvancedPanels, ReviewSceneProperties } from './advanced-panels';
import { ReviewZoomInspector } from './zoom-inspector';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { useReviewZoomEditor, useReviewZoomPreview } from './zoom-editor';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import type { QuickEditAdvancedState } from '../../features/video/review/advanced/types';

vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) =>
    ({
      'shared.ui.numericDecrease': '{field} decrease',
      'shared.ui.numericIncrease': '{field} increase',
      'shared.ui.numericSliderLabel': '{field} range',
      'gallery.videoReview.intervalSeconds': '{value} s',
    })[key] ?? key,
}));

let root: Root;
let host: HTMLDivElement;

const requireFromTest = createRequire(import.meta.url);
const requireFromReact = createRequire(requireFromTest.resolve('react-dom'));
const scheduler: unknown = requireFromReact('scheduler');

function schedulerApi() {
  if (
    typeof scheduler !== 'object' ||
    scheduler === null ||
    !('unstable_scheduleCallback' in scheduler) ||
    typeof scheduler.unstable_scheduleCallback !== 'function' ||
    !('unstable_IdlePriority' in scheduler) ||
    typeof scheduler.unstable_IdlePriority !== 'number' ||
    !('unstable_NormalPriority' in scheduler) ||
    typeof scheduler.unstable_NormalPriority !== 'number'
  ) {
    throw new Error('React scheduler does not provide the required cleanup API');
  }
  return {
    schedule: scheduler.unstable_scheduleCallback,
    idle: scheduler.unstable_IdlePriority,
    normal: scheduler.unstable_NormalPriority,
  };
}

function settleReactCallbacks() {
  const { schedule, idle } = schedulerApi();
  return new Promise<void>((resolve) => {
    schedule(idle, () => {
      resolve();
      return null;
    });
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
    hideAllToasts();
  });
  // Native details toggles use a DOM task; React passive work can span host turns.
  await settleHostTurn();
  await settleReactCallbacks();
  expect(document.querySelectorAll('[data-ui="shared.toast.host"]')).toHaveLength(0);
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('settles React callbacks that yield across host turns before cleanup completes', async () => {
  const { schedule, normal } = schedulerApi();
  let completed = 0;
  function continuation(): typeof continuation | null {
    completed += 1;
    return completed < 100 ? continuation : null;
  }
  schedule(normal, continuation);
  await settleReactCallbacks();
  expect(completed).toBe(100);
});

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function Harness({ pending = false }: { pending?: boolean }) {
  const [advanced, setAdvanced] = useState<QuickEditAdvancedState>(createQuickEditAdvancedState());
  const setBackground = (
    update: (
      background: QuickEditAdvancedState['background']
    ) => QuickEditAdvancedState['background']
  ) => setAdvanced((current) => ({ ...current, background: update(current.background) }));
  const zoom = useReviewZoomEditor({
    setZoom: (update) => setAdvanced((current) => ({ ...current, zoom: update(current.zoom) })),
    zoom: advanced.zoom,
    timelineDuration: 10,
  });
  return (
    <>
      <button
        type="button"
        aria-label="toggleMode"
        onClick={() =>
          setAdvanced((current) => ({
            ...current,
            ui: { ...current.ui, mode: current.ui.mode === 'basic' ? 'advanced' : 'basic' },
          }))
        }
      />
      <button type="button" aria-label="addZoom" onClick={() => zoom.add(3, 10)} />
      {advanced.ui.mode === 'advanced' ? (
        <ReviewSceneProperties
          background={advanced.background}
          canvas={advanced.canvas}
          source={{ width: 320, height: 180 }}
          onCanvas={vi.fn()}
          audio={advanced.audio}
          hasOriginalAudio={true}
          onOriginalVolume={vi.fn()}
          onLaneVolume={vi.fn()}
          busy={false}
          pending={pending}
          failed={false}
          onImportImage={vi.fn()}
          setBackground={setBackground}
        />
      ) : null}
      <ReviewAdvancedPanels advanced={advanced} zoom={zoom} />
    </>
  );
}

const button = (key: string) => {
  const match = Array.from(host.querySelectorAll('button')).find(
    (node) => node.getAttribute('aria-label') === key || node.textContent === key
  );
  if (!match) throw new Error(`Missing button: ${key}`);
  return match;
};

it('shows the same authored source seconds as the focus block under Speed', () => {
  const region = {
    ...createQuickEditZoomRegion({ id: 'focus', at: 2, duration: 1 }),
    sourceAnchor: { start: 4, end: 6 },
  };
  act(() =>
    root.render(
      <ReviewZoomInspector
        region={region}
        onChange={vi.fn()}
        onReset={vi.fn()}
        onDelete={vi.fn()}
      />
    )
  );
  const interval = host.querySelector('[data-ui="gallery.videoReview.interval"]')!;
  expect(interval.textContent).toContain('4.0 – 6.0');
});

it('edits the background paint and the selected zoom region through the panel callbacks', async () => {
  act(() => root.render(<Harness />));
  expect(host.querySelector('[data-ui="gallery.videoReview.backgroundInspector"]')).toBeNull();
  await act(async () => button('toggleMode').click());
  expect(host.querySelector('[role="tab"][aria-controls$="-background"]')).toBeNull();
  expect(host.querySelector('[role="tab"][aria-controls$="-window-header"]')).toBeNull();
  expect(host.querySelector('[role="tab"][aria-controls$="-source-filters"]')).toBeNull();
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-canvas"]')!.click()
  );
  expect(host.querySelector('[data-ui="gallery.videoReview.backgroundInspector"]')).not.toBeNull();
  expect(host.querySelector('[data-ui="gallery.videoReview.zoomInspector"]')).toBeNull();

  await act(async () => button('gallery.videoReview.backgroundSolid').click());
  expect(button('gallery.videoReview.backgroundSolid').getAttribute('aria-pressed')).toBe('true');
  expect(button('gallery.videoReview.backgroundNone').getAttribute('aria-pressed')).toBe('false');
  await act(async () => button('gallery.videoReview.backgroundNone').click());
  expect(button('gallery.videoReview.backgroundNone').getAttribute('aria-pressed')).toBe('true');

  await act(async () => button('addZoom').click());
  expect(host.querySelector('[data-ui="gallery.videoReview.zoomInspector"]')).not.toBeNull();
  expect(host.querySelector('[data-ui="gallery.videoReview.backgroundInspector"]')).not.toBeNull();
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-framing"]')!.click()
  );
  const focusX = host.querySelector<HTMLInputElement>(
    '[aria-label="gallery.videoReview.zoomFocusX"]'
  )!;
  expect(focusX.value).toBe('50');
  await act(async () => {
    setInputValue(focusX, '20');
    focusX.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
  expect(focusX.value).toBe('20');
  await act(async () => button('gallery.videoReview.zoomResetPosition').click());
  expect(focusX.value).toBe('50');
  await act(async () => button('gallery.videoReview.zoomDelete').click());
  expect(host.querySelector('[data-ui="gallery.videoReview.zoomInspector"]')).toBeNull();

  await act(async () => button('toggleMode').click());
  expect(host.querySelector('[data-ui="gallery.videoReview.backgroundInspector"]')).toBeNull();
});

it('restores nested disclosure choices after another object and a fresh editor mount', async () => {
  const values: Record<string, unknown> = {};
  const storage = {
    get: async () => values,
    set: async (next: Record<string, unknown>) => {
      Object.assign(values, next);
    },
  };
  let store = createInspectorDisclosureStore(storage);
  const render = (scope: string, instance: string) =>
    root.render(
      <InspectorDisclosurePreferences scope={scope} store={store}>
        <ReviewDetails key={instance} preferenceId="precise-position" label="Precise position">
          <input defaultValue="draft" />
        </ReviewDetails>
      </InspectorDisclosurePreferences>
    );
  await act(async () => render('gallery:zoom', 'first'));
  const details = host.querySelector('details')!;
  await act(async () => {
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
  });
  await act(async () => render('gallery:scene', 'scene'));
  expect(host.querySelector('details')!.open).toBe(false);
  await act(async () => render('gallery:zoom', 'second'));
  expect(host.querySelector('details')!.open).toBe(true);
  await act(async () => root.render(null));
  store = createInspectorDisclosureStore(storage);
  await act(async () => render('gallery:zoom', 'another-project'));
  expect(host.querySelector('details')!.open).toBe(true);
});

it('keeps dormant focus unchanged without offering type conversion', async () => {
  const { createQuickEditSpotlight } =
    await import('../../features/video/project/scene/focus-appearance');
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.zoom.regions = [
    {
      ...createQuickEditZoomRegion({ id: 'dormant', at: 1, duration: 2, endMax: 10 }),
      spotlight: createQuickEditSpotlight(),
      dormant: true,
    },
    createQuickEditZoomRegion({ id: 'camera', at: 2, duration: 2, endMax: 10 }),
  ];
  const setZoom = vi.fn();
  function DormantHarness() {
    const zoom = useReviewZoomEditor({
      zoom: advanced.zoom,
      timelineDuration: 10,
      selection: 'dormant',
      setZoom,
    });
    return <ReviewAdvancedPanels advanced={advanced} zoom={zoom} />;
  }
  act(() => root.render(<DormantHarness />));
  expect(host.querySelector('[data-ui="gallery.videoReview.focusType"]')).toBeNull();
  expect(advanced.zoom.regions[0]!.dormant).toBe(true);
  expect(advanced.zoom.regions[1]!.id).toBe('camera');
  expect(setZoom).not.toHaveBeenCalled();
});

it('routes Border numeric drafts through the panel and cancels without a durable mutation', async () => {
  const { createQuickEditBorder } =
    await import('../../features/video/project/scene/focus-appearance');
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const region = {
    ...createQuickEditZoomRegion({ id: 'border', at: 1, duration: 2, endMax: 10 }),
    border: createQuickEditBorder(),
  };
  advanced.zoom.regions = [region];
  const setZoom = vi.fn();
  function DraftWidth({ zoom }: { zoom: ReturnType<typeof useReviewZoomEditor> }) {
    const preview = useReviewZoomPreview(zoom);
    return <output data-testid="draft-width">{preview.previewRegion(region).border!.width}</output>;
  }
  function DraftHarness() {
    const zoom = useReviewZoomEditor({
      zoom: advanced.zoom,
      timelineDuration: 10,
      selection: region.id,
      setZoom,
    });
    return (
      <>
        <DraftWidth zoom={zoom} />
        <ReviewAdvancedPanels advanced={advanced} zoom={zoom} />
      </>
    );
  }
  act(() => root.render(<DraftHarness />));
  const increase = host.querySelector<HTMLButtonElement>(
    '[aria-label="gallery.videoReview.borderWidth increase"]'
  )!;
  act(() => increase.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
  expect(host.querySelector('[data-testid="draft-width"]')!.textContent).toBe('4');
  expect(region.border.width).toBe(3);
  expect(setZoom).not.toHaveBeenCalled();
  act(() =>
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
  );
  act(() => window.dispatchEvent(new MouseEvent('pointerup')));
  expect(host.querySelector('[data-testid="draft-width"]')!.textContent).toBe('3');
  expect(setZoom).not.toHaveBeenCalled();
});

it('duplicates the selected overlay through the panel binding and selects its independent copy', () => {
  const initial = createQuickEditAdvancedState();
  initial.ui.mode = 'advanced';
  initial.zoom.regions = [
    {
      ...createQuickEditZoomRegion({ id: 'original', at: 1 }),
      border: createQuickEditBorder(),
      sourceAnchor: { start: 1, end: 3 },
    },
  ];
  initial.audio.voiceoverSegments = buildReviewTimeMap(10, [
    { id: 'cut', kind: 'cut', start: 1.5, end: 2, requestedStart: 1.5, requestedEnd: 2 },
  ]);
  let state = initial;
  let selected: string | null = null;
  function CopyHarness() {
    const [advanced, setAdvanced] = useState(initial);
    const zoom = useReviewZoomEditor({
      zoom: advanced.zoom,
      setZoom: (update) => setAdvanced((current) => ({ ...current, zoom: update(current.zoom) })),
      timelineDuration: 10,
    });
    state = advanced;
    selected = zoom.selection;
    return (
      <>
        <button aria-label="selectOriginal" onClick={() => zoom.setSelection('original')} />
        <ReviewAdvancedPanels advanced={advanced} zoom={zoom} />
      </>
    );
  }
  act(() => root.render(<CopyHarness />));
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="selectOriginal"]')!.click());
  const copy = host.querySelector<HTMLButtonElement>(
    '[aria-label="gallery.videoReview.focusDuplicate"]'
  )!;
  expect(copy.disabled).toBe(false);
  expect(host.textContent).not.toContain('gallery.videoReview.cutOverlapHint');
  act(() => copy.click());
  expect(state.zoom.regions).toHaveLength(2);
  expect(selected).not.toBe('original');
  expect(state.zoom.regions.find((item) => item.id === selected)?.sourceAnchor).toEqual({
    start: 1,
    end: 3,
  });
  expect(state.zoom.regions.find((item) => item.id === selected)?.border).toEqual(
    initial.zoom.regions[0]!.border
  );
});

it('does not insert a loading paragraph above scene sections during background import', async () => {
  act(() => root.render(<Harness pending />));
  await act(async () => button('toggleMode').click());
  expect(host.textContent).not.toContain('gallery.videoReview.backgroundImporting');
});

function SpatialDraftNavigation() {
  const controls = useContext(ReviewSpatialToolContext)!;
  return (
    <>
      <button aria-label="draftTilt" onClick={() => controls.onTool('tilt')} />
      <button aria-label="draftFocus" onClick={() => controls.onTool('focus')} />
    </>
  );
}

function mountSpatialDraftPanel(name = 'perspectiveX') {
  const initial = createQuickEditAdvancedState();
  initial.ui.mode = 'advanced';
  const region = {
    ...createQuickEditZoomRegion({ id: 'spatial-draft', at: 1, duration: 2, endMax: 10 }),
    effect: '3d' as const,
    cursorComposition: { mode: 'off' as const, amount: 0.5, smoothness: 0.6 },
    perspective: { enabled: true, rotateX: 10, rotateY: 20, rotateZ: 30, strength: 0.5 },
    depthOfField: {
      enabled: true,
      mode: 'area' as const,
      x: 0.5,
      y: 0.5,
      width: 0.2,
      softness: 0.3,
      strength: 0.5,
    },
  };
  initial.zoom.regions = [region];
  let authored = initial;
  let owner: ReturnType<typeof useReviewZoomEditor>;
  const mutations = vi.fn();
  function SpatialDraftPanel() {
    const [advanced, setAdvanced] = useState(initial);
    const zoom = useReviewZoomEditor({
      zoom: advanced.zoom,
      selection: region.id,
      timelineDuration: 10,
      setZoom: (update) => {
        mutations();
        setAdvanced((current) => ({ ...current, zoom: update(current.zoom) }));
      },
    });
    authored = advanced;
    owner = zoom;
    return (
      <ReviewAdvancedPanels
        advanced={advanced}
        zoom={zoom}
        zoomPreview={() => <SpatialDraftNavigation />}
      />
    );
  }
  act(() => root.render(<SpatialDraftPanel />));
  act(() =>
    host
      .querySelector<HTMLButtonElement>(
        `button[aria-label="${name === 'depthWidth' ? 'draftFocus' : 'draftTilt'}"]`
      )!
      .click()
  );
  if (name === 'depthWidth') {
    const lensSummary = host.querySelector<HTMLElement>('[data-camera-group="lens"] summary')!;
    act(() => lensSummary.click());
    const preciseSummary = host.querySelector<HTMLElement>(
      '[data-ui="focus.camera.depth"] details summary'
    )!;
    act(() => preciseSummary.click());
  }
  const input = (name: string) => {
    const node = host.querySelector<HTMLInputElement>(
      `input[aria-label="gallery.videoReview.${name}"]`
    );
    if (!node) throw new Error(`Missing spatial numeric input: ${name}`);
    return node;
  };
  return {
    region,
    input,
    mutations,
    slider: (name: string) => {
      const node = input(name)
        .closest('[data-ui="shared.ui.compact-inspector.numeric-dial"]')
        ?.querySelector<HTMLInputElement>('input[type="range"]');
      if (!node) throw new Error(`Missing spatial numeric slider: ${name}`);
      return node;
    },
    authored: () => authored.zoom.regions[0]!,
    owner: () => owner,
  };
}

it.each(['perspectiveX', 'depthWidth'])(
  'mirrors the real zoom-owner %s draft and restores authored values on cancellation',
  (name) => {
    const panel = mountSpatialDraftPanel(name);
    act(() =>
      panel.owner().preview(panel.region.id, {
        perspective: { ...panel.region.perspective, rotateX: 34.2 },
        depthOfField: { ...panel.region.depthOfField, width: 0.508 },
      })
    );
    expect(panel.input(name).value).toBe(name === 'perspectiveX' ? '34.2' : '50.8');
    expect(panel.authored()).toEqual(panel.region);
    expect(panel.mutations).not.toHaveBeenCalled();
    act(() => panel.owner().preview(panel.region.id, null));
    expect(panel.input(name).value).toBe(name === 'perspectiveX' ? '10' : '20');
    expect(panel.mutations).not.toHaveBeenCalled();
  }
);

it.each(['perspectiveX', 'depthWidth'])(
  'commits one %s dial edit after its transient value has rerendered through the real panel',
  async (name) => {
    const panel = mountSpatialDraftPanel(name);
    const slider = panel.slider(name);
    const expected = name === 'perspectiveX' ? 10.1 : 20.1;
    await act(async () => {
      slider.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      setInputValue(slider, String(expected));
    });
    expect(panel.input(name).value).toBe(String(expected));
    expect(panel.authored()).toEqual(panel.region);
    expect(panel.mutations).not.toHaveBeenCalled();
    await act(async () => window.dispatchEvent(new MouseEvent('pointerup')));
    expect(panel.mutations).toHaveBeenCalledTimes(1);
    expect(
      name === 'perspectiveX'
        ? panel.authored().perspective?.rotateX
        : panel.authored().depthOfField?.width
    ).toBeCloseTo(name === 'perspectiveX' ? expected : expected / 100);
    expect(panel.input(name).value).toBe(String(expected));
  }
);

it.each(['perspectiveX', 'depthWidth'])(
  'cancels %s dial preview and ignores its later pointerup after exact fields have synchronized',
  async (name) => {
    const panel = mountSpatialDraftPanel(name);
    const slider = panel.slider(name);
    const expected = name === 'perspectiveX' ? 10.1 : 20.1;
    await act(async () => {
      slider.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      setInputValue(slider, String(expected));
    });
    expect(panel.input(name).value).toBe(String(expected));
    await act(async () =>
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    );
    await act(async () => window.dispatchEvent(new MouseEvent('pointerup')));
    expect(panel.input(name).value).toBe(name === 'perspectiveX' ? '10' : '20');
    expect(panel.authored()).toEqual(panel.region);
    expect(panel.mutations).not.toHaveBeenCalled();
  }
);

it.each(['perspectiveX', 'depthWidth'])(
  'commits %s text once on Enter without focusing the next exact field',
  async (name) => {
    const panel = mountSpatialDraftPanel(name);
    const field = panel.input(name);
    act(() => field.focus());
    await act(async () => setInputValue(field, '45'));
    expect(panel.authored()).toEqual(panel.region);
    await act(async () =>
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    );
    expect(panel.mutations).toHaveBeenCalledTimes(1);
    expect(
      name === 'perspectiveX'
        ? panel.authored().perspective?.rotateX
        : panel.authored().depthOfField?.width
    ).toBe(name === 'perspectiveX' ? 45 : 0.45);
    expect(panel.input(name).value).toBe('45');
    expect(document.activeElement).toBe(document.body);
  }
);

it('keeps computer admission cancellation reachable while Scene controls are disabled', async () => {
  const advanced = createQuickEditAdvancedState();
  const cancel = vi.fn();
  await act(async () =>
    root.render(
      <ReviewSceneProperties
        background={advanced.background}
        canvas={advanced.canvas}
        source={{ width: 320, height: 180 }}
        audio={advanced.audio}
        hasOriginalAudio={false}
        onCanvas={vi.fn()}
        onOriginalVolume={vi.fn()}
        onLaneVolume={vi.fn()}
        busy
        pending={false}
        failed={false}
        onImportImage={vi.fn()}
        setBackground={vi.fn()}
        presentation={{
          editor: {
            settings: {
              fadeIn: { enabled: false, duration: 0.4 },
              fadeOut: { enabled: false, duration: 0.4 },
              color: '#000000ff',
              audioFade: false,
              intro: { mode: 'none' },
              outro: { mode: 'none' },
            },
            slotModes: { intro: 'image', outro: 'none' },
            picker: { slot: 'intro', kind: 'image', source: 'computer' },
            pending: true,
            error: null,
            canRetry: false,
            audioUnsupported: false,
            preview: vi.fn(),
            change: vi.fn(async () => false),
            reset: vi.fn(async () => false),
            mode: vi.fn(async () => false),
            choose: vi.fn(),
            selectComputer: vi.fn(async () => false),
            selectLibrary: vi.fn(async () => false),
            retry: vi.fn(async () => false),
            retryMuted: vi.fn(async () => false),
            cancel,
          },
        }}
      />
    )
  );
  const button = host.querySelector<HTMLButtonElement>('[aria-label="common.actions.cancel"]')!;
  expect(button).not.toBeNull();
  expect(button.matches(':disabled')).toBe(false);
  expect(button.closest('fieldset')).toBeNull();
  expect(host.querySelector('fieldset')?.disabled).toBe(true);
  act(() => button.click());
  expect(cancel).toHaveBeenCalledOnce();
});

it('dispatches shared source filter controls through the Gallery content adapter', async () => {
  const advanced = createQuickEditAdvancedState(),
    onSourceFilters = vi.fn();
  act(() =>
    root.render(
      <ReviewSceneProperties
        background={advanced.background}
        canvas={advanced.canvas}
        source={{ width: 320, height: 180 }}
        audio={advanced.audio}
        hasOriginalAudio={false}
        onCanvas={vi.fn()}
        onOriginalVolume={vi.fn()}
        onLaneVolume={vi.fn()}
        busy={false}
        pending={false}
        failed={false}
        onImportImage={vi.fn()}
        setBackground={vi.fn()}
        sourceFilters={undefined}
        onSourceFilters={onSourceFilters}
      />
    )
  );
  expect(host.querySelector('[data-section="canvas"]')).not.toBeNull();
  expect(host.querySelector('[role="tab"][aria-controls$="-source-filters"]')).toBeNull();
  act(() =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-style"]')!.click()
  );
  act(() =>
    host
      .querySelector<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.sourceStyleInspector"] [role="tab"][aria-controls$="-filter"]'
      )!
      .click()
  );
  const add = [...host.querySelectorAll('button')].find(
    (item) => item.getAttribute('aria-label') === translate('videoEditor.sidebar.sourceFiltersAdd')
  );
  if (!add) throw new Error('Missing shared source filter controls');
  act(() => add.click());
  const bloom = [...document.querySelectorAll<HTMLButtonElement>('button[data-preset-value]')].find(
    (item) => item.textContent === translate('videoEditor.sidebar.sourceFiltersAddBloom')
  );
  if (!bloom) throw new Error('Missing Bloom option');
  await act(async () => bloom.click());
  expect(onSourceFilters).not.toHaveBeenCalled();
  const back = host.querySelector<HTMLButtonElement>('.review-preset-apply')!;
  await act(async () => back.click());
  expect(onSourceFilters).toHaveBeenCalledWith({
    version: 1,
    filters: [expect.objectContaining({ kind: 'bloom', enabled: true, intensity: 1 })],
  });
  expect(
    host
      .querySelector(
        '[data-ui="gallery.videoReview.sourceStyleInspector"] [role="tab"][aria-controls$="-filter"]'
      )
      ?.getAttribute('aria-selected')
  ).toBe('true');
});

it('selects, adds at explicit result time, and deletes a Focus point through ReviewAdvancedPanels', () => {
  const initial = createQuickEditAdvancedState();
  initial.ui.mode = 'advanced';
  const focusRegion = {
    ...createQuickEditZoomRegion({ id: 'focus', at: 1, duration: 4, endMax: 10 }),
    keys: [
      {
        id: 'key-a',
        family: 'zoom' as const,
        at: 0.2,
        transform: { scale: 2, centerX: 0.4, centerY: 0.4 },
      },
      {
        id: 'key-b',
        family: 'zoom' as const,
        at: 0.8,
        transform: { scale: 3, centerX: 0.6, centerY: 0.6 },
      },
    ],
  };
  initial.zoom.regions = [focusRegion];
  let authored = initial;
  function PointsHarness() {
    const [advanced, setAdvanced] = useState(initial);
    const [selectedKeyId, setSelectedKeyId] = useState<string | null>(null);
    const zoom = useReviewZoomEditor({
      zoom: advanced.zoom,
      setZoom: (update) => setAdvanced((current) => ({ ...current, zoom: update(current.zoom) })),
      timelineDuration: 10,
      selection: focusRegion.id,
      selectedKeyId,
      onSelectKey: (_id, keyId) => setSelectedKeyId(keyId ?? null),
    });
    authored = advanced;
    return <ReviewAdvancedPanels advanced={advanced} zoom={zoom} focusTime={3} />;
  }
  act(() => root.render(<PointsHarness />));

  const keyARow = host.querySelector<HTMLButtonElement>('[data-focus-key-row="key-a"]')!;
  const drawer = () => host.querySelector('[data-ui="gallery.videoReview.pointDrawer"]');
  const deleteButton = () =>
    drawer()?.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.focusInspectorDeleteKey"]'
    );
  expect(drawer()).toBeNull();
  act(() => keyARow.click());
  expect(keyARow.getAttribute('aria-pressed')).toBe('true');
  expect(deleteButton()?.disabled).toBe(false);
  act(() => drawer()?.querySelector<HTMLButtonElement>('header button')?.click());
  expect(drawer()).toBeNull();

  const addButton = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.focusInspectorAddKey"]'
  )!;
  expect(addButton.disabled).toBe(false);
  act(() => addButton.click());
  const keysAfterAdd = authored.zoom.regions[0]!.keys!;
  expect(keysAfterAdd.map((item) => item.at)).toEqual([0.2, 0.5, 0.8]);
  const addedKey = keysAfterAdd[1]!;
  expect(
    host.querySelector(`[data-focus-key-row="${addedKey.id}"]`)?.getAttribute('aria-pressed')
  ).toBe('true');
  expect(addButton.disabled).toBe(true);

  act(() => deleteButton()?.click());
  expect(authored.zoom.regions).toHaveLength(1);
  expect(authored.zoom.regions[0]).toMatchObject({ id: 'focus', start: 1, end: 5 });
  expect(authored.zoom.regions[0]!.keys).toEqual(focusRegion.keys);
  expect(addButton.disabled).toBe(false);
});

it('renders separate Appearance and Trajectory sections for the Cursor track without source controls', () => {
  const advanced = createQuickEditAdvancedState();
  act(() =>
    root.render(
      <ReviewSceneProperties
        track="cursorMotion"
        cursorAppearance={<div data-testid="cursor-appearance-slot">appearance</div>}
        cursorPath={<div data-testid="cursor-path-slot">path</div>}
        background={advanced.background}
        canvas={advanced.canvas}
        source={{ width: 320, height: 180 }}
        audio={advanced.audio}
        hasOriginalAudio={false}
        onCanvas={vi.fn()}
        onOriginalVolume={vi.fn()}
        onLaneVolume={vi.fn()}
        busy={false}
        pending={false}
        failed={false}
        onImportImage={vi.fn()}
        setBackground={vi.fn()}
      />
    )
  );
  const appearanceTab = host.querySelector<HTMLButtonElement>(
    '[role="tab"][aria-controls$="-cursor-appearance"]'
  );
  const pathTab = host.querySelector<HTMLButtonElement>(
    '[role="tab"][aria-controls$="-cursor-path"]'
  );
  expect(appearanceTab).not.toBeNull();
  expect(pathTab).not.toBeNull();
  expect(host.querySelector('[role="tab"][aria-controls$="-canvas"]')).toBeNull();
  expect(host.querySelector('[data-testid="cursor-appearance-slot"]')).not.toBeNull();
  act(() => pathTab!.click());
  expect(host.querySelector('[data-testid="cursor-path-slot"]')).not.toBeNull();
});

it('opens an active camera link from either boundary and restores the exit after unlinking', async () => {
  const initial = createQuickEditAdvancedState();
  initial.ui.mode = 'advanced';
  const left = { ...createQuickEditZoomRegion({ id: 'a', at: 1, duration: 2 }), linkTo: 'b' };
  const right = createQuickEditZoomRegion({ id: 'b', at: 4, duration: 2 });
  initial.zoom = { enabled: true, regions: [left, right] };
  function Pair() {
    const [advanced, set] = useState(initial);
    const zoom = useReviewZoomEditor({
      zoom: advanced.zoom,
      timelineDuration: 10,
      setZoom: (update) => set((current) => ({ ...current, zoom: update(current.zoom) })),
    });
    return (
      <>
        <button onClick={() => zoom.setSelection('a')}>left</button>
        <button onClick={() => zoom.setSelection('b')}>right</button>
        <ReviewAdvancedPanels zoom={zoom} advanced={advanced} />
      </>
    );
  }
  act(() => root.render(<Pair />));
  const phase = (name: string) =>
    host.querySelector('fieldset[aria-label="gallery.videoReview.zoomTransition' + name + '"]');
  const connection = () =>
    host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.openTransition"]');
  act(() => button('right').click());
  act(() =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-animation"]')?.click()
  );
  expect(phase('In')).toBeNull();
  expect(phase('Out')).not.toBeNull();
  expect(connection()?.textContent).toContain('1.0');
  act(() => button('left').click());
  act(() =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-animation"]')?.click()
  );
  expect(phase('In')).not.toBeNull();
  expect(phase('Out')).toBeNull();
  await act(async () => connection()!.click());
  expect(host.querySelector('[data-ui="gallery.videoReview.zoomLinkInspector"]')).not.toBeNull();
  await act(async () => button('gallery.videoReview.zoomLinkRemove').click());
  act(() => button('left').click());
  act(() =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-animation"]')?.click()
  );
  expect(phase('Out')).not.toBeNull();
  expect(connection()).toBeNull();
});
