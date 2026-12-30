// @vitest-environment jsdom
import { act, Suspense, startTransition } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import {
  ReviewTimelineToolbar,
  ReviewModeControl,
  ReviewTrackControls,
  type ReviewAnnotationTool,
} from './review-toolbar';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { translate } from '../../platform/i18n';

vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: async (locale: 'en' | 'ru') =>
    (await import('../catalog-fixture.test-support')).loadCompositionCatalogFixture(locale),
}));

const buttonRenders = vi.hoisted(() => ({ count: 0 }));
vi.mock('./controls', async (original) => {
  const actual = await original<typeof import('./controls')>();
  return {
    ...actual,
    ReviewButton: (props: Parameters<typeof actual.ReviewButton>[0]) => {
      buttonRenders.count++;
      return <actual.ReviewButton {...props} />;
    },
  };
});

it('annotation addition is advanced-only, admitted through the note owner and blocked during busy phases', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  const toggle = vi.fn();
  const choose = vi.fn();
  let admitted: (() => void) | undefined;
  const tool: ReviewAnnotationTool = {
    active: true,
    onToggle: toggle,
    value: 'title',
    options: [{ value: 'title', label: 'Title' }],
    phase: 'ready',
    pending: false,
    onChoose: (value) => {
      admitted = () => choose(value);
    },
    onReload: vi.fn(),
  };
  const render = async (
    mode: 'basic' | 'advanced',
    busy = false,
    selectedTrack: Parameters<
      typeof ReviewTimelineToolbar
    >[0]['selectedTrack'] = 'annotationEffects',
    canvasGraphics = false
  ) => {
    advanced.ui.mode = mode;
    await act(async () =>
      root.render(
        <ReviewTimelineToolbar
          selectedTrack={selectedTrack}
          advanced={advanced}
          busy={busy}
          composerBusy={false}
          selection={{ kind: 'point', time: 0 }}
          edits={[]}
          annotationTool={tool}
          canvasGraphics={canvasGraphics}
          beforeAction={(action) => {
            admitted = action;
          }}
          setMode={vi.fn()}
          setTrackVisibility={vi.fn()}
          telemetryAvailable={false}
          editing={{
            mode: null,
            rate: 2,
            audio: 'speed',
            exporter: { index: null, phase: 'idle' },
            setCutting: vi.fn(),
            toggle: vi.fn(),
            canApply: vi.fn(() => true),
            changeRate: vi.fn(),
            changeAudio: vi.fn(),
          }}
        />
      )
    );
  };
  const button = () =>
    host.querySelector<HTMLButtonElement>(
      `[aria-label="${translate('gallery.videoReview.annotationEffectsAdd')}"]`
    );
  try {
    await render('basic');
    expect(button()).toBeNull();
    await render('advanced');
    const trigger = button()!;
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.hasAttribute('data-local-space-activation')).toBe(true);
    expect(trigger.classList.contains('review-command')).toBe(true);
    expect(
      host.querySelector(`[aria-label="${translate('gallery.videoReview.pointerTool')}"]`)
    ).toBeNull();
    await act(async () => trigger.click());
    expect(toggle).toHaveBeenCalledExactlyOnceWith(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const option = host.querySelector<HTMLButtonElement>('[data-preset-value="title"]')!;
    expect(option).not.toBeNull();
    await act(async () => option.click());
    expect(choose).not.toHaveBeenCalled();
    expect(admitted).toBeUndefined();
    tool.available = false;
    await render('advanced');
    expect(button()?.disabled).toBe(true);
    await act(async () => host.querySelector<HTMLButtonElement>('.review-preset-apply')!.click());
    act(() => admitted?.());
    expect(choose).toHaveBeenCalledExactlyOnceWith('title');
    tool.available = true;
    await render('advanced', true);
    expect(button()?.disabled).toBe(true);
    const selector = () => button()!;
    tool.value = '';
    await render('advanced');
    expect(selector().getAttribute('aria-describedby')).toBeNull();
    expect(host.textContent).not.toContain(
      translate('gallery.videoReview.annotationEffectsRequired')
    );
    const tools = host.querySelector('[data-ui="gallery.videoReview.editingTools"]')!;
    const captions = tools.textContent;
    const buttons = tools.querySelectorAll('button').length;
    const expectStableTools = () => {
      expect(tools.textContent).toBe(captions);
      expect(tools.querySelectorAll('button')).toHaveLength(buttons);
      expect(tools.querySelector('[role="alert"], [role="status"]')).toBeNull();
    };
    tool.phase = 'loading';
    tool.options = [];
    await render('advanced');
    expectStableTools();
    expect(selector().disabled).toBe(true);
    expect(selector().hasAttribute('aria-describedby')).toBe(false);
    expect(selector().getAttribute('aria-busy')).toBe('true');
    expect(host.querySelector('[role="status"]')?.textContent).toBe(
      translate('gallery.videoReview.annotationEffectsLoading')
    );
    tool.phase = 'failed';
    await render('advanced', true);
    expectStableTools();
    expect(host.querySelector<HTMLButtonElement>('[role="alert"] button')?.disabled).toBe(true);
    await render('advanced');
    expectStableTools();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      translate('gallery.videoReview.annotationEffectsCatalogFailed')
    );
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(
          `[aria-label="${translate('gallery.videoReview.retry')}"]`
        )!
        .click()
    );
    expect(tool.onReload).toHaveBeenCalledOnce();
    tool.phase = 'ready';
    tool.options = [];
    await render('advanced');
    expectStableTools();
    expect(selector().disabled).toBe(true);
    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      translate('gallery.videoReview.annotationEffectsCatalogEmpty')
    );
    await act(async () => host.querySelector<HTMLButtonElement>('[role="status"] button')!.click());
    expect(tool.onReload).toHaveBeenCalledTimes(2);
    tool.options = [{ value: 'title', label: 'Title' }];
    tool.pending = true;
    await render('advanced');
    expectStableTools();
    expect(selector().disabled).toBe(true);
    expect(selector().getAttribute('aria-busy')).toBe('true');
    expect(host.querySelector('[role="status"]')?.textContent).toBe(
      translate('gallery.videoReview.annotationEffectsAdding')
    );
    tool.pending = false;
    await render('advanced');
    expectStableTools();
    expect(host.querySelector('[role="status"], [role="alert"]')).toBeNull();
    expect(selector().disabled).toBe(false);
    expect(selector().getAttribute('aria-busy')).toBe('false');
    tool.addShape = vi.fn();
    await render('advanced', false, 'annotationEffects', true);
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(
          '[aria-label="' + translate('gallery.videoReview.shapeAdd') + '"]'
        )!
        .click()
    );
    expect(host.querySelector('[data-preset-value="rectangle"]')).not.toBeNull();
    expect(
      host.querySelector('[data-preset-value="blur"], [data-preset-value="cover"]')
    ).toBeNull();
    const hint = () => host.querySelector('[data-ui="gallery.videoReview.trackToolHint"]');
    advanced.ui.lockedTracks = { annotationEffects: true };
    await render('advanced');
    expect(button()).toBeNull();
    expect(hint()?.getAttribute('aria-label')).toBe(
      translate('gallery.videoReview.trackEditBlocked')
    );
    expect(hint()?.textContent).toBe('');
    for (const track of ['text', 'voiceover', 'music', 'webcam', 'actions', null] as const) {
      await render('advanced', false, track);
      expect(button()).toBeNull();
      expect(hint()?.getAttribute('aria-label')).toBe(
        translate(
          track === null
            ? 'gallery.videoReview.noTrackSelected'
            : 'gallery.videoReview.trackActionsHint'
        )
      );
      expect(hint()?.textContent).toBe('');
      expect(host.textContent).not.toContain(translate('gallery.videoReview.noTrackActions'));
    }
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('keeps one labelled mode control outside the track controls in both modes', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  const setMode = vi.fn();
  const setTrackVisibility = vi.fn();
  const render = async (mode: 'basic' | 'advanced', busy = false) => {
    advanced.ui.mode = mode;
    const controls = { advanced, busy, setMode, setTrackVisibility, telemetryAvailable: true };
    await act(async () =>
      root.render(
        <>
          <ReviewTimelineToolbar
            {...controls}
            composerBusy={false}
            selection={{ kind: 'point', time: 0 }}
            edits={[]}
            editing={{
              mode: null,
              rate: 2,
              audio: 'speed',
              exporter: { index: null, phase: 'idle' },
              setCutting: vi.fn(),
              toggle: vi.fn(),
              canApply: vi.fn(() => true),
              changeRate: vi.fn(),
              changeAudio: vi.fn(),
            }}
          />
          <ReviewModeControl advanced={advanced} busy={busy} setMode={setMode} />
          <ReviewTrackControls {...controls} />
        </>
      )
    );
  };
  const modeButton = () => {
    const buttons = host.querySelectorAll<HTMLButtonElement>(
      `[aria-label="${translate('gallery.videoReview.advancedEditing')}"]`
    );
    expect(buttons).toHaveLength(1);
    return buttons[0]!;
  };
  try {
    await render('basic');
    expect(modeButton().closest('[data-ui="gallery.videoReview.trackControls"]')).toBeNull();
    expect(modeButton().textContent).toBe(translate('gallery.videoReview.advancedEditing'));
    expect(modeButton().getAttribute('aria-pressed')).toBe('false');
    await act(async () => modeButton().click());
    expect(setMode).toHaveBeenLastCalledWith('advanced');

    await render('advanced');
    const tracks = host.querySelector('[data-ui="gallery.videoReview.trackControls"]')!;
    expect(tracks.contains(modeButton())).toBe(false);
    expect(modeButton().textContent).toBe(translate('gallery.videoReview.advancedEditing'));
    expect(modeButton().getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelector('[data-ui="gallery.videoReview.workspaceTools"]')).toBeNull();
    await act(async () => modeButton().click());
    expect(setMode).toHaveBeenLastCalledWith('basic');

    await render('advanced', true);
    expect(modeButton().disabled).toBe(true);
    await act(async () => modeButton().click());
    expect(setMode).toHaveBeenCalledTimes(2);

    await render('basic');
    expect(modeButton().closest('[data-ui="gallery.videoReview.trackControls"]')).toBeNull();
    expect(modeButton().textContent).toBe(translate('gallery.videoReview.advancedEditing'));
    expect(host.querySelector('[data-ui="gallery.videoReview.trackControls"]')).toBeNull();
    expect(setTrackVisibility).not.toHaveBeenCalled();
    expect(host.querySelector('[data-ui="gallery.videoReview.editingTools"]')).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('keeps track settings quiet while preserving active and focus states', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks.zoom = true;
  advanced.ui.tracks.audio = true;
  const setTrackVisibility = vi.fn();
  const toggle = vi.fn();
  try {
    await act(async () =>
      root.render(
        <ReviewTrackControls
          settings={{ active: true, toggle }}
          advanced={advanced}
          busy={false}
          setMode={vi.fn()}
          setTrackVisibility={setTrackVisibility}
          telemetryAvailable
        />
      )
    );
    const button = host.querySelector<HTMLButtonElement>(
      `[aria-label="${translate('gallery.videoReview.trackSettings')}"]`
    )!;
    expect(button.className).not.toContain('enabled:hover:!border-');
    expect(button.className).toContain('enabled:hover:!text-');
    expect(button.className).not.toContain('focus-visible:ring-2');
    expect(button.className).toContain('focus-visible:outline-1');
    expect(button.className).toContain('focus-visible:outline-[var(--sniptale-color-field-focus)]');
    expect(button.getAttribute('aria-pressed')).toBe('true');
    await act(async () => button.click());
    expect(toggle).toHaveBeenCalledOnce();
    expect(
      host.querySelector(`[aria-label="${translate('gallery.videoReview.advancedEditing')}"]`)
    ).toBeNull();
    expect(
      host.querySelector(`[aria-label="${translate('gallery.videoReview.telemetry')}"]`)
    ).toBeNull();
    expect(setTrackVisibility).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('keeps View and Graphics tool choices and guards busy or unavailable tools', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks.zoom = true;
  let admitted = true;
  const addRegion = vi.fn();
  let type: 'zoom' | 'spotlight' | 'lens' | 'border' | '3d' = 'zoom';
  const onToggle = vi.fn((next: typeof type) => {
    type = next;
  });
  const setCutting = vi.fn();
  const beforeAction = vi.fn((action: () => void) => {
    if (admitted) action();
  });
  const render = (active = false, busy = false, graphics = false) =>
    act(async () =>
      root.render(
        <ReviewTimelineToolbar
          selectedTrack={graphics ? 'annotationEffects' : 'zoom'}
          advanced={advanced}
          busy={busy}
          composerBusy={false}
          beforeAction={beforeAction}
          setMode={vi.fn()}
          setTrackVisibility={vi.fn()}
          telemetryAvailable
          selection={{ kind: 'point', time: 0 }}
          edits={[]}
          annotationTool={{
            active: false,
            available: true,
            value: '',
            options: [],
            phase: 'ready',
            pending: false,
            onToggle: vi.fn(),
            onChoose: vi.fn(),
            onReload: vi.fn(),
            addRegion,
            addShape: vi.fn(),
            addText: vi.fn(),
          }}
          focusTool={{
            active,
            type,
            available: true,
            onToggle: (next) => beforeAction(() => onToggle(next ?? type)),
          }}
          editing={{
            mode: null,
            rate: 2,
            audio: 'speed',
            exporter: { index: null, phase: 'idle' },
            setCutting,
            toggle: vi.fn(),
            canApply: vi.fn(() => true),
            changeRate: vi.fn(),
            changeAudio: vi.fn(),
          }}
        />
      )
    );
  const options = [
    'zoomRegionLabel',
    'focusSpotlight',
    'focusLens',
    'focus3d',
    'focusBorder',
  ] as const;
  const button = (key: (typeof options)[number]) =>
    host.querySelector<HTMLButtonElement>(
      `[aria-label="${translate(`gallery.videoReview.${key}`)}"]`
    )!;
  try {
    await render();
    expect(host.querySelectorAll('[data-ui="gallery.videoReview.focusTools"] button')).toHaveLength(
      3
    );
    expect(
      host.querySelector(`[aria-label="${translate('gallery.videoReview.focusType')}"]`)
    ).toBeNull();
    const lift = () =>
      host.querySelector<HTMLButtonElement>(
        `[aria-label="${translate('gallery.videoReview.fragmentTool')}"]`
      )!;
    const timeline = document.createElement('div');
    timeline.dataset['ui'] = 'gallery.videoReview.timeline';
    const plane = document.createElement('div');
    plane.dataset['ui'] = 'gallery.videoReview.timePlane';
    plane.tabIndex = 0;
    timeline.append(host, plane);
    document.body.append(timeline);
    expect(lift()).toBeNull();
    expect(button('focusBorder')).toBeNull();
    await render(false, false, true);
    expect(button('focusLens')).toBeNull();
    expect(
      host.querySelectorAll('[data-review-track-tool] [data-review-toolbar-label]')
    ).toHaveLength(6);
    lift().focus();
    await act(async () => lift().click());
    expect(document.activeElement).toBe(plane);
    timeline.remove();
    expect(addRegion).toHaveBeenCalledOnce();
    await render(false, true, true);
    expect(lift().disabled).toBe(true);
    await render();
    for (const [index, key] of options.entries()) {
      const graphic = key === 'focusBorder' || key === 'focusSpotlight';
      await render(false, false, graphic);
      await act(async () => button(key).click());
      expect(onToggle).toHaveBeenLastCalledWith(
        (['zoom', 'spotlight', 'lens', '3d', 'border'] as const)[index]
      );
      await render(true, false, graphic);
      expect(button(key).getAttribute('aria-pressed')).toBe('true');
    }
    await render();
    admitted = false;
    await act(async () => button('zoomRegionLabel').click());
    expect(onToggle).toHaveBeenCalledTimes(5);
    expect(beforeAction).toHaveBeenCalledTimes(6);
    admitted = true;
    await render(true, true);
    expect(button('focusLens').disabled).toBe(true);
    await act(async () => button('focusLens').click());
    expect(onToggle).toHaveBeenCalledTimes(5);
    await render(true);
    expect(
      host.querySelector(`[aria-label="${translate('gallery.videoReview.pointerTool')}"]`)
    ).toBeNull();
    expect(setCutting).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('shows the density control only in advanced mode without toggling tracks', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  const onToggle = vi.fn();
  const setTrackVisibility = vi.fn();
  try {
    for (const mode of ['basic', 'advanced'] as const) {
      advanced.ui.mode = mode;
      for (const compact of [false, true]) {
        await act(async () =>
          root.render(
            <ReviewTrackControls
              advanced={advanced}
              busy={false}
              setMode={vi.fn()}
              setTrackVisibility={setTrackVisibility}
              telemetryAvailable
              density={{ compact, onToggle }}
            />
          )
        );
        const buttons = host.querySelectorAll<HTMLButtonElement>(
          `[aria-label="${translate('gallery.videoReview.compactTrackHeight')}"]`
        );
        expect(buttons).toHaveLength(mode === 'advanced' ? 1 : 0);
        if (mode === 'basic') {
          expect(host.querySelector('[data-ui="gallery.videoReview.trackControls"]')).toBeNull();
          continue;
        }
        expect(buttons[0]!.title).toBe(
          translate(
            compact
              ? 'gallery.videoReview.normalTrackHeight'
              : 'gallery.videoReview.compactTrackHeight'
          )
        );
        expect(buttons[0]!.getAttribute('aria-pressed')).toBe(String(compact));
        await act(async () => buttons[0]!.click());
      }
    }
    expect(onToggle).toHaveBeenCalledTimes(2);
    expect(setTrackVisibility).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('keeps compact track commands in the dialog and restores focus when settings opens', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('dialog');
  host.open = true;
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const togglePinned = vi.fn();
  const toggleHeight = vi.fn();
  const toggleWidth = vi.fn();
  let compact = true;
  let configuring = false;
  const openSettings = vi.fn(() => {
    compact = false;
    configuring = true;
    render();
  });
  const render = (collapsed = false) =>
    root.render(
      <ReviewTrackControls
        advanced={advanced}
        busy={false}
        telemetryAvailable
        setMode={vi.fn()}
        setTrackVisibility={vi.fn()}
        width={{ compact, onToggle: toggleWidth }}
        density={{ compact: false, onToggle: toggleHeight }}
        disclosure={{ collapsed, toggle: togglePinned }}
        settings={{ active: configuring, toggle: openSettings }}
      />
    );
  const button = (name: string) =>
    host.querySelector<HTMLButtonElement>(`[data-ui="gallery.videoReview.${name}"]`)!;
  const menu = () => host.querySelector<HTMLElement>('[role="menu"]');
  const items = () => Array.from(menu()!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
  const key = (target: HTMLElement, value: string) =>
    act(() => target.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true })));
  const click = (target: HTMLButtonElement) => act(() => target.click());
  try {
    act(() => render());
    await click(button('trackListWidth'));
    expect(toggleWidth).toHaveBeenCalledOnce();
    const more = button('trackControlsMore');
    await key(more, 'ArrowUp');
    expect(document.activeElement).toBe(items()[2]);
    await key(items()[2]!, 'Home');
    expect(document.activeElement).toBe(items()[0]);
    await key(items()[0]!, 'ArrowDown');
    expect(document.activeElement).toBe(items()[1]);
    await click(items()[1]!);
    expect(toggleHeight).toHaveBeenCalledOnce();
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(more);
    await click(more);
    await click(items()[0]!);
    expect(togglePinned).toHaveBeenCalledOnce();
    act(() => render(true));
    await click(more);
    expect(items()[2]!.disabled).toBe(false);
    await key(items()[0]!, 'Escape');
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(more);
    await click(more);
    act(() => host.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
    expect(menu()).toBeNull();
    act(() => render());
    await click(more);
    await click(items()[2]!);
    expect(openSettings).toHaveBeenCalledOnce();
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(button('trackSettings'));
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('retains three unchanged focus buttons and dispatches only the latest committed receiver', async () => {
  const { prepareCompositionTranslations } = await import('../catalog-fixture.test-support');
  await prepareCompositionTranslations('gallery', 'en');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const rootHost = document.createElement('div');
  const root = createRoot(rootHost);
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks.zoom = true;
  const initial = vi.fn(),
    latest = vi.fn(),
    uncommitted = vi.fn();
  let available = true;
  const availableFor = vi.fn(() => available);
  const props = {
    selectedTrack: 'zoom' as const,
    advanced,
    busy: false,
    composerBusy: false,
    selection: { kind: 'point' as const, time: 0 },
    edits: [],
    telemetryAvailable: true,
    setMode: vi.fn(),
    setTrackVisibility: vi.fn(),
    editing: {
      mode: null,
      rate: 2 as const,
      audio: 'speed' as const,
      exporter: { index: null, phase: 'idle' as const },
      setCutting: vi.fn(),
      toggle: vi.fn(),
      canApply: vi.fn(() => true),
      changeRate: vi.fn(),
      changeAudio: vi.fn(),
    },
  };
  const never = new Promise<void>(() => {});
  function Pending({ suspend }: { suspend: boolean }) {
    if (suspend) throw never;
    return null;
  }
  const render = (onToggle: typeof initial, suspend = false, busy = false, hint?: string) => (
    <Suspense fallback={<span>Pending</span>}>
      <ReviewTimelineToolbar
        {...props}
        busy={busy}
        focusTool={{
          active: false,
          available: true,
          availableFor,
          onToggle,
          ...(hint ? { hint } : {}),
        }}
      />
      <Pending suspend={suspend} />
    </Suspense>
  );
  const lens = () =>
    rootHost.querySelector<HTMLButtonElement>(
      `[aria-label="${translate('gallery.videoReview.focusLens')}"]`
    )!;
  try {
    buttonRenders.count = 0;
    await act(async () => root.render(render(initial)));
    expect(buttonRenders.count).toBe(3);
    await act(async () => root.render(render(latest)));
    expect(availableFor).toHaveBeenCalledTimes(6);
    expect(buttonRenders.count).toBe(3);
    await act(async () => lens().click());
    expect(latest).toHaveBeenCalledExactlyOnceWith('lens');
    expect(initial).not.toHaveBeenCalled();
    await act(async () => startTransition(() => root.render(render(uncommitted, true))));
    await act(async () => lens().click());
    expect(latest).toHaveBeenCalledTimes(2);
    expect(uncommitted).not.toHaveBeenCalled();
    await act(async () => root.render(render(latest, false, true, 'Busy hint')));
    expect(lens().disabled).toBe(true);
    expect(lens().title).toBe('Busy hint');
    expect(buttonRenders.count).toBe(6);
    available = false;
    await act(async () => root.render(render(latest)));
    expect(lens().disabled).toBe(true);
    expect(buttonRenders.count).toBe(9);
    const englishLabel = lens().getAttribute('aria-label');
    await act(async () => prepareCompositionTranslations('gallery', 'ru'));
    expect(lens().getAttribute('aria-label')).not.toBe(englishLabel);
    expect(buttonRenders.count).toBe(12);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    await prepareCompositionTranslations('gallery', 'en');
  }
});

it('shows the Style tool only on the source track in advanced mode with busy and hint admission', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  const onAdd = vi.fn();
  const render = async (options: {
    mode: 'basic' | 'advanced';
    track?: Parameters<typeof ReviewTimelineToolbar>[0]['selectedTrack'];
    busy?: boolean;
    available?: boolean;
    hint?: string;
  }) => {
    advanced.ui.mode = options.mode;
    await act(async () =>
      root.render(
        <ReviewTimelineToolbar
          selectedTrack={options.track ?? 'source'}
          advanced={advanced}
          busy={options.busy ?? false}
          composerBusy={false}
          selection={{ kind: 'point', time: 0 }}
          edits={[]}
          sourceStyleTool={{
            available: options.available ?? true,
            hint: options.hint,
            onAdd,
          }}
          setMode={vi.fn()}
          setTrackVisibility={vi.fn()}
          telemetryAvailable={false}
          editing={{
            mode: null,
            rate: 2,
            audio: 'speed',
            exporter: { index: null, phase: 'idle' },
            setCutting: vi.fn(),
            toggle: vi.fn(),
            canApply: vi.fn(() => true),
            changeRate: vi.fn(),
            changeAudio: vi.fn(),
          }}
        />
      )
    );
  };
  const styleButton = () =>
    host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.sourceStyleAdd"]');
  try {
    await render({ mode: 'basic' });
    expect(styleButton()).toBeNull();
    await render({ mode: 'advanced', track: 'zoom' });
    expect(styleButton()).toBeNull();
    await render({ mode: 'advanced', track: 'source' });
    const button = styleButton()!;
    expect(button).not.toBeNull();
    expect(button.getAttribute('aria-label')).toBe(translate('gallery.videoReview.overlayStyle'));
    expect(button.hasAttribute('data-review-toolbar-button')).toBe(true);
    expect(button.disabled).toBe(false);
    await act(async () => button.click());
    expect(onAdd).toHaveBeenCalledOnce();
    await render({
      mode: 'advanced',
      available: false,
      hint: translate('gallery.videoReview.placement_occupied'),
    });
    expect(styleButton()?.disabled).toBe(true);
    expect(styleButton()?.title).toBe(translate('gallery.videoReview.placement_occupied'));
    await render({ mode: 'advanced', available: true, busy: true });
    expect(styleButton()?.disabled).toBe(true);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('assigns stable 1-based aria-keyshortcuts across disabled slots, track changes, and non-tool controls', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks.zoom = true;
  advanced.ui.tracks.annotationEffects = true;
  const render = async (
    track: NonNullable<Parameters<typeof ReviewTimelineToolbar>[0]['selectedTrack']>,
    options: { speedMode?: boolean; styleAvailable?: boolean } = {}
  ) => {
    await act(async () =>
      root.render(
        <ReviewTimelineToolbar
          selectedTrack={track}
          advanced={advanced}
          busy={false}
          composerBusy={false}
          selection={{ kind: 'point', time: 0 }}
          edits={[]}
          sourceStyleTool={{
            available: options.styleAvailable ?? true,
            onAdd: vi.fn(),
          }}
          focusTool={{
            active: false,
            available: true,
            onToggle: vi.fn(),
          }}
          annotationTool={{
            active: false,
            available: true,
            value: 'title',
            options: [],
            phase: 'failed',
            pending: false,
            onToggle: vi.fn(),
            onChoose: vi.fn(),
            addText: vi.fn(),
            onReload: vi.fn(),
          }}
          setMode={vi.fn()}
          setTrackVisibility={vi.fn()}
          telemetryAvailable={false}
          editing={{
            mode: options.speedMode ? 'speed' : null,
            rate: 2,
            audio: 'speed',
            exporter: { index: null, phase: 'idle' },
            setCutting: vi.fn(),
            toggle: vi.fn(),
            canApply: vi.fn(() => true),
            changeRate: vi.fn(),
            changeAudio: vi.fn(),
          }}
        />
      )
    );
  };
  const numbered = () =>
    Array.from(
      host.querySelectorAll<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.editingTools"] button[data-review-track-tool]'
      )
    ).map((button) => [
      button.getAttribute('aria-label'),
      button.getAttribute('aria-keyshortcuts'),
    ]);
  try {
    // Source track: Speed parameter selects do not shift numbering; disabled Style keeps its slot.
    await render('source', { speedMode: true, styleAvailable: false });
    expect(numbered()).toEqual([
      [translate('gallery.videoReview.cutMode'), '1'],
      [translate('gallery.videoReview.transitionMode'), '2'],
      [translate('gallery.videoReview.speedMode'), '3'],
      [translate('gallery.videoReview.overlayStyle'), '4'],
    ]);
    expect(
      host
        .querySelector(`[aria-label="${translate('gallery.videoReview.speedRate')}"]`)
        ?.hasAttribute('aria-keyshortcuts')
    ).toBe(false);

    await render('zoom');
    expect(numbered()).toEqual([
      [translate('gallery.videoReview.zoomRegionLabel'), '1'],
      [translate('gallery.videoReview.focusLens'), '2'],
      [translate('gallery.videoReview.focus3d'), '3'],
    ]);
    expect(host.querySelector('[data-ui="gallery.videoReview.focusAddKey"]')).toBeNull();
    expect(host.querySelector('[aria-keyshortcuts="6"]')).toBeNull();

    // Recovery stays outside the numbered tools.
    await render('annotationEffects');
    expect(numbered()).toEqual([
      [translate('gallery.videoReview.annotationTextAdd'), '1'],
      [translate('gallery.videoReview.focusBorder'), '2'],
      [translate('gallery.videoReview.focusSpotlight'), '3'],
      [translate('gallery.videoReview.annotationEffectsAdd'), '4'],
    ]);
    expect(
      host
        .querySelector(`[aria-label="${translate('gallery.videoReview.retry')}"]`)
        ?.hasAttribute('aria-keyshortcuts')
    ).toBe(false);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('manages the + track menu visibility, keyboard, busy/collapsed guards, and focus fallback', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { Captions, Sticker } = await import('lucide-react');
  const host = document.createElement('dialog');
  host.open = true;
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  const reenableAnnotation = vi.fn();
  const reenableText = vi.fn();
  const makeItems = (keys: readonly ('annotation' | 'text')[]) =>
    keys.map((key) =>
      key === 'annotation'
        ? { label: 'Annotations', icon: Sticker, run: reenableAnnotation }
        : { label: 'Captions', icon: Captions, run: reenableText }
    );
  const render = (options: {
    mode?: 'basic' | 'advanced';
    compactWidth?: boolean;
    collapsed?: boolean;
    busy?: boolean;
    excluded?: readonly ('annotation' | 'text')[];
  }) => {
    advanced.ui.mode = options.mode ?? 'advanced';
    return act(async () =>
      root.render(
        <ReviewTrackControls
          advanced={advanced}
          busy={options.busy ?? false}
          telemetryAvailable
          setMode={vi.fn()}
          setTrackVisibility={vi.fn()}
          width={{ compact: options.compactWidth ?? false, onToggle: vi.fn() }}
          density={{ compact: false, onToggle: vi.fn() }}
          disclosure={{ collapsed: options.collapsed ?? false, toggle: vi.fn() }}
          settings={{ active: false, toggle: vi.fn() }}
          excludedTracks={makeItems(options.excluded ?? [])}
        />
      )
    );
  };
  const plus = () =>
    host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.trackControlsAdd"]');
  const settings = () =>
    host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.trackSettings"]')!;
  const menu = () =>
    host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.trackControlsAddMenu"]');
  const items = () =>
    Array.from(menu()?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
  const key = (target: HTMLElement, value: string) =>
    act(async () => {
      target.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true }));
    });
  try {
    // Hidden in basic mode, when none excluded, and in compactWidth.
    await render({ mode: 'basic', excluded: ['annotation'] });
    expect(plus()).toBeNull();
    await render({ mode: 'advanced', excluded: [] });
    expect(plus()).toBeNull();
    await render({ mode: 'advanced', compactWidth: true, excluded: ['annotation'] });
    expect(plus()).toBeNull();

    // Width stays first. The add command follows the settings controls.
    await render({ mode: 'advanced', excluded: ['annotation', 'text'] });
    const addButton = plus()!;
    const widthToggle = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.trackListWidth"]'
    )!;
    expect(addButton).not.toBeNull();
    expect(addButton.getAttribute('aria-label')).toBe(translate('gallery.videoReview.enableTrack'));
    expect(addButton.getAttribute('data-local-space-activation')).toBe('true');
    const commands = [...widthToggle.closest('fieldset')!.querySelectorAll('button')];
    expect(commands[0]).toBe(widthToggle);
    expect(commands.indexOf(settings())).toBeGreaterThan(0);
    expect(commands.indexOf(addButton)).toBeGreaterThan(commands.indexOf(settings()));

    // Keyboard navigation: ArrowDown, End, Home, ArrowUp, Escape, Tab.
    await key(addButton, 'ArrowDown');
    expect(menu()).not.toBeNull();
    expect(document.activeElement).toBe(items()[0]);
    await key(items()[0]!, 'End');
    expect(document.activeElement).toBe(items()[1]);
    await key(items()[1]!, 'Home');
    expect(document.activeElement).toBe(items()[0]);
    await key(items()[0]!, 'ArrowUp');
    expect(document.activeElement).toBe(items()[1]);
    await key(items()[1]!, 'Escape');
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(addButton);

    await key(addButton, 'ArrowUp');
    expect(document.activeElement).toBe(items()[1]);
    await key(items()[1]!, 'Tab');
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(addButton);

    // Outside pointerdown closes without stealing focus.
    const external = document.createElement('button');
    host.append(external);
    await act(async () => addButton.click());
    expect(menu()).not.toBeNull();
    external.focus();
    await act(async () => {
      external.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(external);
    external.remove();

    // Auto-closes on busy and disables on collapsed.
    await act(async () => addButton.click());
    expect(menu()).not.toBeNull();
    await render({ mode: 'advanced', busy: true, excluded: ['annotation', 'text'] });
    expect(menu()).toBeNull();
    await render({ mode: 'advanced', collapsed: true, excluded: ['annotation', 'text'] });
    expect(plus()!.disabled).toBe(true);

    // Rejected/unchanged activation keeps focus on +; async last-track re-enable falls back to trackSettings.
    await render({ mode: 'advanced', excluded: ['annotation'] });
    await act(async () => plus()!.click());
    await act(async () => items()[0]!.click());
    expect(reenableAnnotation).toHaveBeenCalledOnce();
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(plus());

    // Async completion unmounts + and moves focus to trackSettings.
    await render({ mode: 'advanced', excluded: [] });
    expect(plus()).toBeNull();
    expect(document.activeElement).toBe(settings());

    // Escape resets pending fallback focus so a later external unmount does not steal focus.
    const bystander = document.createElement('button');
    host.append(bystander);
    await render({ mode: 'advanced', excluded: ['text'] });
    await act(async () => plus()!.click());
    await act(async () => items()[0]!.click());
    await act(async () => plus()!.click());
    await key(items()[0]!, 'Escape');
    bystander.focus();
    await render({ mode: 'advanced', excluded: [] });
    expect(document.activeElement).toBe(bystander);
    bystander.remove();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('restores + or trackSettings focus after busy async admission loses native focus', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { Captions, Sticker } = await import('lucide-react');
  const host = document.createElement('dialog');
  host.open = true;
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const makeItems = (keys: readonly ('annotation' | 'text')[]) =>
    keys.map((key) =>
      key === 'annotation'
        ? { label: 'Annotations', icon: Sticker, run: vi.fn() }
        : { label: 'Captions', icon: Captions, run: vi.fn() }
    );
  const render = (options: { busy?: boolean; excluded: readonly ('annotation' | 'text')[] }) =>
    act(async () =>
      root.render(
        <ReviewTrackControls
          advanced={advanced}
          busy={options.busy ?? false}
          telemetryAvailable
          setMode={vi.fn()}
          setTrackVisibility={vi.fn()}
          width={{ compact: false, onToggle: vi.fn() }}
          density={{ compact: false, onToggle: vi.fn() }}
          disclosure={{ collapsed: false, toggle: vi.fn() }}
          settings={{ active: false, toggle: vi.fn() }}
          excludedTracks={makeItems(options.excluded)}
        />
      )
    );
  const fieldset = () =>
    host.querySelector<HTMLFieldSetElement>('[data-ui="gallery.videoReview.trackControls"]')!;
  const plus = () =>
    host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.trackControlsAdd"]');
  const settings = () =>
    host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.trackSettings"]')!;
  const menuItems = () =>
    Array.from(
      host.querySelectorAll<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.trackControlsAddMenu"] [role="menuitem"]'
      )
    );
  const simulateDisabledFocusLoss = () => {
    expect(fieldset().disabled).toBe(true);
    const active = document.activeElement;
    if (active instanceof HTMLElement && fieldset().contains(active)) {
      // jsdom skips .blur() on disabled fieldset descendants; toggle briefly to simulate native focus loss.
      fieldset().disabled = false;
      active.blur();
      fieldset().disabled = true;
    }
    expect(document.activeElement).toBe(document.body);
  };
  const bystander = document.createElement('button');
  document.body.append(bystander);
  try {
    // 1. Controlled busy -> settled refusal: native fieldset disabling drops focus; settling restores +.
    await render({ excluded: ['annotation', 'text'] });
    await act(async () => plus()!.click());
    await act(async () => menuItems()[0]!.click());
    await render({ busy: true, excluded: ['annotation', 'text'] });
    simulateDisabledFocusLoss();
    await render({ busy: false, excluded: ['annotation', 'text'] });
    expect(document.activeElement).toBe(plus());

    // 2. Controlled busy -> settled non-last success: restores + after native focus loss.
    await act(async () => plus()!.click());
    await act(async () => menuItems()[0]!.click());
    await render({ busy: true, excluded: ['annotation', 'text'] });
    simulateDisabledFocusLoss();
    await render({ busy: false, excluded: ['text'] });
    expect(document.activeElement).toBe(plus());

    // 3. Controlled busy -> settled last-track success (unmounting while still busy): restores trackSettings.
    await act(async () => plus()!.click());
    await act(async () => menuItems()[0]!.click());
    await render({ busy: true, excluded: ['text'] });
    simulateDisabledFocusLoss();
    await render({ busy: true, excluded: [] });
    expect(plus()).toBeNull();
    await render({ busy: false, excluded: [] });
    expect(document.activeElement).toBe(settings());

    // 4. Intentional user focus elsewhere during busy admission is never stolen on refusal or success.
    await render({ excluded: ['annotation', 'text'] });
    await act(async () => plus()!.click());
    await act(async () => menuItems()[0]!.click());
    await render({ busy: true, excluded: ['annotation', 'text'] });
    bystander.focus();
    expect(document.activeElement).toBe(bystander);
    await render({ busy: false, excluded: ['annotation', 'text'] });
    expect(document.activeElement).toBe(bystander);

    await act(async () => plus()!.click());
    await act(async () => menuItems()[0]!.click());
    await render({ busy: true, excluded: ['annotation'] });
    bystander.focus();
    await render({ busy: false, excluded: [] });
    expect(document.activeElement).toBe(bystander);
  } finally {
    bystander.remove();
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('preserves sibling trackSettings focus when a held + track activation settles', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { Captions, Sticker } = await import('lucide-react');
  const host = document.createElement('dialog');
  host.open = true;
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  let resolveFirst!: () => void;
  const firstWrite = new Promise<void>((resolve) => {
    resolveFirst = resolve;
  });
  const makeItems = (keys: readonly ('annotation' | 'text')[]) =>
    keys.map((key) =>
      key === 'annotation'
        ? { label: 'Annotations', icon: Sticker, run: () => firstWrite }
        : { label: 'Captions', icon: Captions, run: vi.fn() }
    );
  const render = (excluded: readonly ('annotation' | 'text')[]) =>
    act(async () =>
      root.render(
        <ReviewTrackControls
          advanced={advanced}
          busy={false}
          telemetryAvailable
          setMode={vi.fn()}
          setTrackVisibility={vi.fn()}
          width={{ compact: false, onToggle: vi.fn() }}
          density={{ compact: false, onToggle: vi.fn() }}
          disclosure={{ collapsed: false, toggle: vi.fn() }}
          settings={{ active: false, toggle: vi.fn() }}
          excludedTracks={makeItems(excluded)}
        />
      )
    );
  const plus = () =>
    host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.trackControlsAdd"]');
  const settings = () =>
    host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.trackSettings"]')!;
  const menuItems = () =>
    Array.from(
      host.querySelectorAll<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.trackControlsAddMenu"] [role="menuitem"]'
      )
    );
  try {
    await render(['annotation', 'text']);
    await act(async () => plus()!.click());
    await act(async () => menuItems()[0]!.click());
    expect(document.activeElement).toBe(plus());

    // Simulate Shift+Tab moving focus from + to the adjacent Track Settings sibling while write is held.
    settings().focus();
    expect(document.activeElement).toBe(settings());

    // First write completes (2 -> 1): focus must stay on Track Settings, not be stolen back to +.
    await act(async () => {
      resolveFirst();
      await firstWrite;
    });
    await render(['text']);
    expect(plus()).not.toBeNull();
    expect(document.activeElement).toBe(settings());
  } finally {
    resolveFirst();
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('hands off to trackSettings after queued 2->1->0 + activations and recovers on rejection', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { Captions, Sticker } = await import('lucide-react');
  const host = document.createElement('dialog');
  host.open = true;
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  let resolveFirst!: () => void;
  let resolveSecond!: () => void;
  let rejectRetry!: (error: Error) => void;
  const firstWrite = new Promise<void>((resolve) => {
    resolveFirst = resolve;
  });
  const secondWrite = new Promise<void>((resolve) => {
    resolveSecond = resolve;
  });
  const failingWrite = new Promise<void>((_, reject) => {
    rejectRetry = reject;
  });
  let annotationRun: () => Promise<void> = () => firstWrite;
  const makeItems = (keys: readonly ('annotation' | 'text')[]) =>
    keys.map((key) =>
      key === 'annotation'
        ? { label: 'Annotations', icon: Sticker, run: () => annotationRun() }
        : { label: 'Captions', icon: Captions, run: () => secondWrite }
    );
  const render = (excluded: readonly ('annotation' | 'text')[], busy = false) =>
    act(async () =>
      root.render(
        <ReviewTrackControls
          advanced={advanced}
          busy={busy}
          telemetryAvailable
          setMode={vi.fn()}
          setTrackVisibility={vi.fn()}
          width={{ compact: false, onToggle: vi.fn() }}
          density={{ compact: false, onToggle: vi.fn() }}
          disclosure={{ collapsed: false, toggle: vi.fn() }}
          settings={{ active: false, toggle: vi.fn() }}
          excludedTracks={makeItems(excluded)}
        />
      )
    );
  const plus = () =>
    host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.trackControlsAdd"]');
  const settings = () =>
    host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.trackSettings"]')!;
  const menuItems = () =>
    Array.from(
      host.querySelectorAll<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.trackControlsAddMenu"] [role="menuitem"]'
      )
    );
  try {
    await render(['annotation', 'text']);
    await act(async () => plus()!.click());
    await act(async () => menuItems()[0]!.click());
    expect(document.activeElement).toBe(plus());

    // Reopen + while first write is still held and queue the second track.
    await act(async () => plus()!.click());
    await act(async () => menuItems()[1]!.click());
    expect(document.activeElement).toBe(plus());

    // First write settles (2 -> 1): + stays mounted and focused.
    await render(['text']);
    await act(async () => {
      resolveFirst();
      await firstWrite;
    });
    expect(plus()).not.toBeNull();
    expect(document.activeElement).toBe(plus());

    // Second write settles (1 -> 0): + unmounts and hands focus off to trackSettings.
    await render([]);
    await act(async () => {
      resolveSecond();
      await secondWrite;
    });
    expect(plus()).toBeNull();
    expect(document.activeElement).toBe(settings());

    // Pending rejection recovers focus to + if focus was dropped while waiting.
    annotationRun = () => failingWrite;
    await render(['annotation']);
    await act(async () => plus()!.click());
    await act(async () => menuItems()[0]!.click());
    plus()!.blur();
    expect(document.activeElement).toBe(document.body);
    await act(async () => {
      rejectRetry(new Error('write failed'));
      await failingWrite.catch(() => {});
    });
    expect(document.activeElement).toBe(plus());
  } finally {
    resolveFirst();
    resolveSecond();
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('keeps open-menu focus on surviving item when held A settles and recovers trigger keys', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { Captions, Sticker } = await import('lucide-react');
  const host = document.createElement('dialog');
  host.open = true;
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  let resolveA!: () => void;
  let writeA = new Promise<void>((resolve) => {
    resolveA = resolve;
  });
  const resetWriteA = () => {
    writeA = new Promise<void>((resolve) => {
      resolveA = resolve;
    });
  };
  const makeItems = (keys: readonly ('annotation' | 'text')[]) =>
    keys.map((key) =>
      key === 'annotation'
        ? { label: 'Annotations', icon: Sticker, run: () => writeA }
        : { label: 'Captions', icon: Captions, run: vi.fn() }
    );
  const render = (excluded: readonly ('annotation' | 'text')[]) =>
    act(async () =>
      root.render(
        <ReviewTrackControls
          advanced={advanced}
          busy={false}
          telemetryAvailable
          setMode={vi.fn()}
          setTrackVisibility={vi.fn()}
          width={{ compact: false, onToggle: vi.fn() }}
          density={{ compact: false, onToggle: vi.fn() }}
          disclosure={{ collapsed: false, toggle: vi.fn() }}
          settings={{ active: false, toggle: vi.fn() }}
          excludedTracks={makeItems(excluded)}
        />
      )
    );
  const plus = () =>
    host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.trackControlsAdd"]');
  const menu = () =>
    host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.trackControlsAddMenu"]');
  const menuItems = () =>
    Array.from(menu()?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
  const key = async (target: HTMLElement, value: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', {
      key: value,
      bubbles: true,
      cancelable: true,
      ...init,
    });
    await act(async () => {
      target.dispatchEvent(event);
    });
    return event;
  };
  const bystander = document.createElement('button');
  document.body.append(bystander);
  try {
    // 1. Held A -> reopen with ArrowDown (focus on A) -> settle A without choosing B: B becomes focused.
    await render(['annotation', 'text']);
    await key(plus()!, 'ArrowDown');
    expect(document.activeElement).toBe(menuItems()[0]);
    await act(async () => menuItems()[0]!.click());
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(plus());

    await key(plus()!, 'ArrowDown');
    expect(menu()).not.toBeNull();
    expect(document.activeElement).toBe(menuItems()[0]);

    await act(async () => {
      resolveA();
      await writeA;
    });
    await render(['text']);
    expect(menu()).not.toBeNull();
    expect(menuItems()).toHaveLength(1);
    expect(document.activeElement).toBe(menuItems()[0]);

    // Escape closes the surviving open menu and ArrowDown reopens onto B reliably.
    await key(menuItems()[0]!, 'Escape');
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(plus());
    await key(plus()!, 'ArrowDown');
    expect(menu()).not.toBeNull();
    expect(document.activeElement).toBe(menuItems()[0]);
    await key(menuItems()[0]!, 'Escape');

    // 2. When B already owns focus in the open menu and A disappears, focus stays on B.
    resetWriteA();
    await render(['annotation', 'text']);
    await key(plus()!, 'ArrowDown');
    await act(async () => menuItems()[0]!.click());
    await key(plus()!, 'ArrowDown');
    await key(menuItems()[0]!, 'ArrowDown');
    const itemB = menuItems()[1]!;
    expect(document.activeElement).toBe(itemB);
    await act(async () => {
      resolveA();
      await writeA;
    });
    await render(['text']);
    expect(document.activeElement).toBe(itemB);
    await key(itemB, 'Escape');

    // 3. Intentional external focus while menu is open is never stolen when A disappears.
    resetWriteA();
    await render(['annotation', 'text']);
    await key(plus()!, 'ArrowDown');
    await act(async () => menuItems()[0]!.click());
    await key(plus()!, 'ArrowDown');
    bystander.focus();
    expect(document.activeElement).toBe(bystander);
    await act(async () => {
      resolveA();
      await writeA;
    });
    await render(['text']);
    expect(document.activeElement).toBe(bystander);

    // 4. Expanded trigger recovery: ArrowDown enters menu, Escape closes, Tab/Shift+Tab closes without preventDefault.
    plus()!.focus();
    await key(plus()!, 'ArrowDown');
    expect(menu()).not.toBeNull();
    expect(document.activeElement).toBe(menuItems()[0]);

    plus()!.focus();
    await key(plus()!, 'Escape');
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(plus());

    await key(plus()!, 'ArrowDown');
    plus()!.focus();
    const tabEvent = await key(plus()!, 'Tab', { shiftKey: true });
    expect(menu()).toBeNull();
    expect(tabEvent.defaultPrevented).toBe(false);
  } finally {
    resolveA();
    bystander.remove();
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('keeps focus on body when a reopened + menu is dismissed on a blank element before held writes settle', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { Captions, Sticker } = await import('lucide-react');
  const host = document.createElement('dialog');
  host.open = true;
  document.body.append(host);
  const blank = document.createElement('div');
  document.body.append(blank);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  let resolveA!: () => void;
  let writeA = new Promise<void>((resolve) => {
    resolveA = resolve;
  });
  let resolveB!: () => void;
  let writeB = new Promise<void>((resolve) => {
    resolveB = resolve;
  });
  const resetWrites = () => {
    writeA = new Promise<void>((resolve) => {
      resolveA = resolve;
    });
    writeB = new Promise<void>((resolve) => {
      resolveB = resolve;
    });
  };
  const makeItems = (keys: readonly ('annotation' | 'text')[]) =>
    keys.map((key) =>
      key === 'annotation'
        ? { label: 'Annotations', icon: Sticker, run: () => writeA }
        : { label: 'Captions', icon: Captions, run: () => writeB }
    );
  const render = (excluded: readonly ('annotation' | 'text')[]) =>
    act(async () =>
      root.render(
        <ReviewTrackControls
          advanced={advanced}
          busy={false}
          telemetryAvailable
          setMode={vi.fn()}
          setTrackVisibility={vi.fn()}
          width={{ compact: false, onToggle: vi.fn() }}
          density={{ compact: false, onToggle: vi.fn() }}
          disclosure={{ collapsed: false, toggle: vi.fn() }}
          settings={{ active: false, toggle: vi.fn() }}
          excludedTracks={makeItems(excluded)}
        />
      )
    );
  const plus = () =>
    host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.trackControlsAdd"]');
  const settings = () =>
    host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.trackSettings"]')!;
  const menu = () =>
    host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.trackControlsAddMenu"]');
  const menuItems = () =>
    Array.from(menu()?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
  try {
    // 1. 2 -> 1: held A, reopen +, dismiss on non-focusable blank element, then settle A.
    await render(['annotation', 'text']);
    await act(async () => plus()!.click());
    await act(async () => menuItems()[0]!.click());
    expect(document.activeElement).toBe(plus());

    await act(async () => plus()!.click());
    expect(menu()).not.toBeNull();
    expect(document.activeElement).toBe(menuItems()[0]);

    expect(blank.isConnected).toBe(true);
    await act(async () => {
      blank.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(document.body);

    await act(async () => {
      resolveA();
      await writeA;
    });
    await render(['text']);
    expect(plus()).not.toBeNull();
    expect(document.activeElement).toBe(document.body);

    // Subsequent activation remains available and still performs final 1 -> 0 handoff to trackSettings.
    await act(async () => plus()!.click());
    await act(async () => menuItems()[0]!.click());
    expect(document.activeElement).toBe(plus());
    await render([]);
    await act(async () => {
      resolveB();
      await writeB;
    });
    expect(plus()).toBeNull();
    expect(document.activeElement).toBe(settings());

    // 2. 1 -> 0: held final track, reopen +, dismiss on non-focusable blank element, then settle.
    resetWrites();
    await render(['annotation']);
    await act(async () => plus()!.click());
    await act(async () => menuItems()[0]!.click());
    expect(document.activeElement).toBe(plus());

    await act(async () => plus()!.click());
    expect(menu()).not.toBeNull();
    expect(document.activeElement).toBe(menuItems()[0]);

    await act(async () => {
      blank.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(document.body);

    await render([]);
    await act(async () => {
      resolveA();
      await writeA;
    });
    expect(plus()).toBeNull();
    expect(document.activeElement).toBe(document.body);

    // 3. Already-closed menu: explicit pointerdown on blank surface while write is held revokes restoration.
    resetWrites();
    await render(['annotation']);
    await act(async () => plus()!.click());
    await act(async () => menuItems()[0]!.click());
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(plus());

    await act(async () => {
      blank.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      plus()!.blur();
    });
    expect(document.activeElement).toBe(document.body);
    await render([]);
    await act(async () => {
      resolveA();
      await writeA;
    });
    expect(plus()).toBeNull();
    expect(document.activeElement).toBe(document.body);

    // 4. Native Tab exit from reopened + menu relinquishes old restoration; Escape retains + owner for 1 -> 0 handoff.
    resetWrites();
    await render(['annotation']);
    await act(async () => plus()!.click());
    await act(async () => menuItems()[0]!.click());
    await act(async () => plus()!.click());
    const tabEvent = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    await act(async () => {
      menuItems()[0]!.dispatchEvent(tabEvent);
      plus()!.blur();
    });
    expect(tabEvent.defaultPrevented).toBe(false);
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(document.body);
    await render([]);
    await act(async () => {
      resolveA();
      await writeA;
    });
    expect(plus()).toBeNull();
    expect(document.activeElement).toBe(document.body);

    resetWrites();
    await render(['annotation']);
    await act(async () => plus()!.click());
    await act(async () => menuItems()[0]!.click());
    await act(async () => plus()!.click());
    await act(async () => {
      menuItems()[0]!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
    });
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(plus());
    await render([]);
    await act(async () => {
      resolveA();
      await writeA;
    });
    expect(plus()).toBeNull();
    expect(document.activeElement).toBe(settings());
  } finally {
    resolveA();
    resolveB();
    blank.remove();
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('anchors the + track menu on first open, reopen, and resize without flashing to left=8', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('innerWidth', 1280);
  vi.stubGlobal('innerHeight', 900);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const { Captions, Sticker } = await import('lucide-react');
  const host = document.createElement('dialog');
  host.open = true;
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const originalGetBoundingClientRect = Element.prototype.getBoundingClientRect;
  let anchor: HTMLElement | null = null;
  const rectSpy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: Element
  ) {
    if (this === anchor) {
      return {
        x: 112,
        y: 500,
        top: 500,
        bottom: 524,
        left: 112,
        right: 136,
        width: 24,
        height: 24,
        toJSON: () => ({}),
      } as DOMRect;
    }
    if (this instanceof HTMLElement && this.dataset['floatingUiRoot'] === 'true') {
      const constrainedWidth =
        this.style.position === 'fixed' ? Number.parseFloat(this.style.width) : Number.NaN;
      const width =
        Number.isFinite(constrainedWidth) && constrainedWidth > 0 ? constrainedWidth : 1280;
      const height = width < 300 ? 120 : 80;
      return {
        x: 0,
        y: 0,
        top: 0,
        bottom: height,
        left: 0,
        right: width,
        width,
        height,
        toJSON: () => ({}),
      } as DOMRect;
    }
    return originalGetBoundingClientRect.call(this);
  });
  try {
    await act(async () =>
      root.render(
        <ReviewTrackControls
          advanced={advanced}
          busy={false}
          telemetryAvailable
          setMode={vi.fn()}
          setTrackVisibility={vi.fn()}
          width={{ compact: false, onToggle: vi.fn() }}
          density={{ compact: false, onToggle: vi.fn() }}
          disclosure={{ collapsed: false, toggle: vi.fn() }}
          settings={{ active: false, toggle: vi.fn() }}
          excludedTracks={[
            { label: 'Annotations', icon: Sticker, run: vi.fn() },
            { label: 'Captions', icon: Captions, run: vi.fn() },
          ]}
        />
      )
    );
    const plus = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.trackControlsAdd"]'
    )!;
    anchor = plus.parentElement;
    expect(anchor).not.toBeNull();

    // First open must anchor immediately without waiting for ResizeObserver.
    await act(async () => plus.click());
    const firstPortal = host.querySelector<HTMLElement>('[data-floating-ui-root="true"]')!;
    expect(firstPortal).not.toBeNull();
    expect(firstPortal.style.position).toBe('fixed');
    expect(firstPortal.style.width).toBe('268px');
    expect(firstPortal.style.left).toBe('112px');
    expect(firstPortal.style.top).toBe('532px');

    // Close and reopen: stays anchored with no left-edge flash.
    await act(async () => {
      firstPortal.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(host.querySelector('[data-floating-ui-root="true"]')).toBeNull();

    await act(async () => plus.click());
    const reopenedPortal = host.querySelector<HTMLElement>('[data-floating-ui-root="true"]')!;
    expect(reopenedPortal.style.position).toBe('fixed');
    expect(reopenedPortal.style.width).toBe('268px');
    expect(reopenedPortal.style.left).toBe('112px');
    expect(reopenedPortal.style.top).toBe('532px');

    // Narrow viewport resize clamps width and horizontal position properly.
    vi.stubGlobal('innerWidth', 240);
    await act(async () => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(reopenedPortal.style.width).toBe('224px');
    expect(reopenedPortal.style.left).toBe('8px');
  } finally {
    rectSpy.mockRestore();
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
