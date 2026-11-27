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
    (await import('../test-support/translations.test-support')).loadGalleryCatalogFixture(locale),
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
    failure: null,
    retryable: true,
    onChoose: (value) => {
      admitted = () => choose(value);
    },
    onReload: vi.fn(),
    onRetry: vi.fn(),
  };
  const render = async (
    mode: 'basic' | 'advanced',
    busy = false,
    selectedTrack: Parameters<
      typeof ReviewTimelineToolbar
    >[0]['selectedTrack'] = 'annotationEffects'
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
    tool.phase = 'loading';
    tool.options = [];
    await render('advanced');
    expect(selector().disabled).toBe(true);
    expect(selector().hasAttribute('aria-describedby')).toBe(false);
    expect(selector().textContent).toContain(
      translate('gallery.videoReview.annotationEffectsLoading')
    );
    tool.phase = 'failed';
    await render('advanced');
    expect(selector().textContent).toContain(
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
    expect(selector().disabled).toBe(true);
    expect(selector().textContent).toContain(
      translate('gallery.videoReview.annotationEffectsCatalogEmpty')
    );
    tool.options = [{ value: 'title', label: 'Title' }];
    tool.pending = true;
    await render('advanced');
    expect(selector().disabled).toBe(true);
    expect(button()?.disabled).toBe(true);
    expect(host.querySelector('[role="status"]')?.textContent).toBe(
      translate('gallery.videoReview.annotationEffectsAdding')
    );
    tool.pending = false;
    tool.failure = translate('gallery.videoReview.annotationEffectsUnsupported');
    tool.retryable = false;
    await render('advanced');
    expect(host.querySelector('[role="alert"] button')).toBeNull();
    expect(selector().disabled).toBe(false);
    tool.failure = translate('gallery.videoReview.annotationEffectsAddFailed');
    tool.retryable = true;
    await render('advanced');
    await act(async () => host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
    expect(tool.onRetry).not.toHaveBeenCalled();
    act(() => admitted?.());
    expect(tool.onRetry).toHaveBeenCalledOnce();
    for (const track of ['text', 'voiceover', 'music', 'webcam', 'actions', null] as const) {
      await render('advanced', false, track);
      expect(button()).toBeNull();
      expect(host.querySelector('[data-ui="gallery.videoReview.trackToolHint"]')?.textContent).toBe(
        translate(
          track === null
            ? 'gallery.videoReview.noTrackSelected'
            : 'gallery.videoReview.trackActionsHint'
        )
      );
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
    expect(button.className).toContain('focus-visible:ring-2');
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

it('offers five direct focus types, retains the choice, and preserves admission and busy guards', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks.zoom = true;
  let admitted = true;
  let type: 'zoom' | 'spotlight' | 'lens' | 'border' | '3d' = 'zoom';
  const onToggle = vi.fn((next: typeof type) => {
    type = next;
  });
  const setCutting = vi.fn();
  const beforeAction = vi.fn((action: () => void) => {
    if (admitted) action();
  });
  const render = (active = false, busy = false) =>
    act(async () =>
      root.render(
        <ReviewTimelineToolbar
          selectedTrack="zoom"
          advanced={advanced}
          busy={busy}
          composerBusy={false}
          beforeAction={beforeAction}
          setMode={vi.fn()}
          setTrackVisibility={vi.fn()}
          telemetryAvailable
          selection={{ kind: 'point', time: 0 }}
          edits={[]}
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
      5
    );
    expect(
      host.querySelector(`[aria-label="${translate('gallery.videoReview.focusType')}"]`)
    ).toBeNull();
    for (const [index, key] of options.entries()) {
      await act(async () => button(key).click());
      expect(onToggle).toHaveBeenLastCalledWith(
        (['zoom', 'spotlight', 'lens', '3d', 'border'] as const)[index]
      );
      await render(true);
      expect(button(key).getAttribute('aria-pressed')).toBe('true');
    }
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
    expect(items()[2]!.disabled).toBe(true);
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

it('retains five unchanged focus buttons and dispatches only the latest committed receiver', async () => {
  const { prepareGalleryTranslations } = await import('../test-support/translations.test-support');
  await prepareGalleryTranslations('en');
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
    expect(buttonRenders.count).toBe(5);
    await act(async () => root.render(render(latest)));
    expect(availableFor).toHaveBeenCalledTimes(10);
    expect(buttonRenders.count).toBe(5);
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
    expect(buttonRenders.count).toBe(10);
    available = false;
    await act(async () => root.render(render(latest)));
    expect(lens().disabled).toBe(true);
    expect(buttonRenders.count).toBe(15);
    const englishLabel = lens().getAttribute('aria-label');
    await act(async () => prepareGalleryTranslations('ru'));
    expect(lens().getAttribute('aria-label')).not.toBe(englishLabel);
    expect(buttonRenders.count).toBe(20);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    await prepareGalleryTranslations('en');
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
    options: { speedMode?: boolean; styleAvailable?: boolean; addKeyAvailable?: boolean } = {}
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
            addKey: {
              available: options.addKeyAvailable ?? false,
              onAdd: vi.fn(),
            },
          }}
          annotationTool={{
            active: false,
            available: true,
            value: 'title',
            options: [{ value: 'title', label: 'Title' }],
            phase: 'ready',
            pending: false,
            failure: 'Failed',
            retryable: true,
            onToggle: vi.fn(),
            onChoose: vi.fn(),
            addText: vi.fn(),
            onReload: vi.fn(),
            onRetry: vi.fn(),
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

    // Zoom track: all 5 focus modes + 6th Add Keyframe (even when disabled).
    await render('zoom', { addKeyAvailable: false });
    expect(numbered()).toEqual([
      [translate('gallery.videoReview.zoomRegionLabel'), '1'],
      [translate('gallery.videoReview.focusSpotlight'), '2'],
      [translate('gallery.videoReview.focusLens'), '3'],
      [translate('gallery.videoReview.focus3d'), '4'],
      [translate('gallery.videoReview.focusBorder'), '5'],
      [translate('gallery.videoReview.focusAddKey'), '6'],
    ]);

    // Annotation track: only Add Annotation + Add Text are numbered; Retry recovery is excluded.
    await render('annotationEffects');
    expect(numbered()).toEqual([
      [translate('gallery.videoReview.annotationEffectsAdd'), '1'],
      [translate('gallery.videoReview.annotationTextAdd'), '2'],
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
