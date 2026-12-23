// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, forwardRef, Profiler, Suspense, startTransition, useState } from 'react';
import { Eye, EyeOff, Volume2, type LucideProps } from 'lucide-react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import * as i18n from '../../platform/i18n';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { useReviewTrackOrder } from './track-order';
import {
  ReviewTrackControlsProvider,
  ReviewTrackHeightButton,
  ReviewTrackRow,
  ReviewTrackVisibilityButton,
  useReviewMusicSplit,
} from './track-row';

vi.mock('../../platform/i18n/catalog-transport', async (original) => {
  const actual = await original<typeof import('../../platform/i18n/catalog-transport')>();
  const { catalogFixtureMessages } =
    await import('../../platform/i18n/catalog-fixture.test-support');
  return {
    ...actual,
    loadCatalogMessages: async (locale: i18n.AppLocale) => catalogFixtureMessages(locale),
  };
});

it('allows unlocking Video without offering a source enable switch', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  const setLocked = vi.fn();
  advanced.ui.lockedTracks = { source: true };
  try {
    await act(async () =>
      root.render(
        <ReviewTrackControlsProvider
          value={{
            ui: advanced.ui,
            configuring: true,
            busy: false,
            unavailable: {},
            setEnabled: vi.fn(),
            setLocked,
          }}
        >
          <ReviewTrackRow track="source" label="Source">
            <div />
          </ReviewTrackRow>
        </ReviewTrackControlsProvider>
      )
    );
    const toggle = host.querySelector<HTMLButtonElement>('[role="switch"]');
    expect(toggle).toBeNull();
    const unlock = host.querySelector<HTMLButtonElement>('[data-review-track-locked="true"]');
    expect(unlock).toBeTruthy();
    await act(async () => unlock!.click());
    expect(setLocked).toHaveBeenCalledWith('source', false);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('keeps full-header selection separate from mini actions and lane switches', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  advanced.ui.tracks.zoom = true;
  const action = vi.fn();
  const enabled = vi.fn();
  function Fixture() {
    const [selected, select] = useState<'source' | 'zoom'>('source');
    const order = useReviewTrackOrder(true);
    return (
      <ReviewTrackControlsProvider
        value={{
          ui: advanced.ui,
          configuring: true,
          busy: false,
          unavailable: {},
          setEnabled: enabled,
          order,
          selectedTrack: selected,
          selectTrack: (track) => {
            if (track === 'source' || track === 'zoom') select(track);
          },
        }}
      >
        <ReviewTrackRow track="source" label="Source">
          <div />
        </ReviewTrackRow>
        <ReviewTrackRow
          track="zoom"
          label="Focus"
          controls={<button onClick={action}>Mini action</button>}
        >
          <div />
        </ReviewTrackRow>
      </ReviewTrackControlsProvider>
    );
  }
  try {
    await act(async () => root.render(<Fixture />));
    const source = host.querySelector<HTMLElement>('[data-review-header-track="source"]')!;
    const focus = host.querySelector<HTMLElement>('[data-review-header-track="zoom"]')!;
    const sourceSwitchSlot = source.querySelector('.review-track-reorder')!.nextElementSibling;
    expect(sourceSwitchSlot?.matches('span[aria-hidden]')).toBe(true);
    expect(sourceSwitchSlot?.nextElementSibling?.hasAttribute('data-review-row-visibility')).toBe(
      true
    );
    expect(focus.querySelector('.review-track-reorder')!.nextElementSibling).toBe(
      focus.querySelector('[role="switch"]')
    );
    expect(source.getAttribute('data-review-header-selected')).toBe('true');
    await act(async () =>
      [...focus.querySelectorAll('button')]
        .find((node) => node.textContent === 'Mini action')!
        .click()
    );
    expect(action).toHaveBeenCalledOnce();
    expect(source.getAttribute('data-review-header-selected')).toBe('true');
    await act(async () =>
      focus.querySelector<HTMLButtonElement>('[data-review-track-select]')!.click()
    );
    expect(source.getAttribute('data-review-header-selected')).toBe('false');
    expect(focus.getAttribute('data-review-header-selected')).toBe('true');
    expect(focus.querySelector('[data-review-track-select]')?.getAttribute('aria-pressed')).toBe(
      'true'
    );
    await act(async () => focus.querySelector<HTMLButtonElement>('[role="switch"]')!.click());
    expect(enabled).toHaveBeenCalledWith('zoom', false);
    expect(focus.getAttribute('data-review-header-selected')).toBe('true');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('selects an empty lane before its gesture without consuming controls, items or the surrounding gap', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  advanced.ui.tracks.text = true;
  const select = vi.fn();
  try {
    await act(async () =>
      root.render(
        <ReviewTrackControlsProvider
          value={{
            ui: advanced.ui,
            configuring: false,
            busy: false,
            unavailable: {},
            setEnabled: vi.fn(),
            selectedTrack: 'source',
            selectTrack: select,
          }}
        >
          <ReviewTrackRow track="text" label="Text">
            <div data-empty-lane>
              <button>Existing control</button>
              <div role="button">Existing fragment</div>
            </div>
          </ReviewTrackRow>
          <div data-lane-gap />
        </ReviewTrackControlsProvider>
      )
    );
    const pointer = async (node: Element, button = 0) =>
      act(async () => {
        node.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button }));
      });
    await pointer(host.querySelector('[data-empty-lane]')!);
    expect(select).toHaveBeenCalledExactlyOnceWith('text');
    select.mockClear();
    await pointer(host.querySelector('[data-empty-lane] button')!);
    await pointer(host.querySelector('[role="button"]')!);
    await pointer(host.querySelector('[data-lane-gap]')!);
    await pointer(host.querySelector('[data-empty-lane]')!, 2);
    expect(select).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('allows creation-track selection while its master is off in configuration mode', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  advanced.ui.tracks.voiceover = false;
  const select = vi.fn();
  try {
    await act(async () =>
      root.render(
        <ReviewTrackControlsProvider
          value={{
            ui: advanced.ui,
            configuring: true,
            busy: false,
            unavailable: {},
            setEnabled: vi.fn(),
            selectedTrack: 'source',
            selectTrack: select,
            selectable: { voiceover: true },
          }}
        >
          <ReviewTrackRow track="voiceover" label="Voiceover">
            <div data-empty-lane />
          </ReviewTrackRow>
        </ReviewTrackControlsProvider>
      )
    );
    const button = host.querySelector<HTMLButtonElement>('[data-review-track-select]')!;
    expect(button.disabled).toBe(false);
    await act(async () => button.click());
    expect(select).toHaveBeenCalledExactlyOnceWith('voiceover');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('publishes only the affected lane flags while commands read the latest committed receiver', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  advanced.ui.tracks.music = true;
  const commits = vi.fn();
  const first = vi.fn();
  const latest = vi.fn();
  const children = (
    <Profiler id="music" onRender={commits}>
      <ReviewTrackRow track="music" label="Music">
        <div />
      </ReviewTrackRow>
    </Profiler>
  );
  const value = {
    ui: advanced.ui,
    configuring: true,
    busy: false,
    unavailable: {},
    selectedTrack: 'source' as const,
    selectTrack: first,
    setEnabled: vi.fn(),
  };
  try {
    await act(async () =>
      root.render(
        <ReviewTrackControlsProvider value={value}>{children}</ReviewTrackControlsProvider>
      )
    );
    commits.mockClear();
    await act(async () =>
      root.render(
        <ReviewTrackControlsProvider
          value={{
            ...value,
            selectTrack: latest,
            ui: { ...value.ui, tracks: { ...value.ui.tracks, annotationEffects: false } },
          }}
        >
          {children}
        </ReviewTrackControlsProvider>
      )
    );
    expect(commits).not.toHaveBeenCalled();
    await act(async () =>
      root.render(
        <ReviewTrackControlsProvider
          value={{ ...value, selectedTrack: 'zoom', selectTrack: latest }}
        >
          {children}
        </ReviewTrackControlsProvider>
      )
    );
    expect(commits).not.toHaveBeenCalled();
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[data-review-track-select]')!.click()
    );
    expect(latest).toHaveBeenCalledExactlyOnceWith('music');
    expect(first).not.toHaveBeenCalled();
    commits.mockClear();
    await act(async () =>
      root.render(
        <ReviewTrackControlsProvider
          value={{ ...value, selectedTrack: 'music', selectTrack: latest }}
        >
          {children}
        </ReviewTrackControlsProvider>
      )
    );
    expect(
      host
        .querySelector('[data-review-header-track="music"]')
        ?.getAttribute('data-review-header-selected')
    ).toBe('true');
    expect(commits).toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it.each(['annotationEffects', 'text'] as const)(
  'changes %s visibility in both directions without committing unrelated lane controls',
  async (track) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const advanced = createQuickEditAdvancedState();
    const otherCommits = vi.fn();
    const rows = (
      <>
        <ReviewTrackRow track={track} label="Target">
          <div />
        </ReviewTrackRow>
        <Profiler id="unrelated" onRender={otherCommits}>
          <ReviewTrackRow track="music" label="Music">
            <div />
          </ReviewTrackRow>
          <ReviewTrackRow track="source" label="Source">
            <div />
          </ReviewTrackRow>
        </Profiler>
      </>
    );
    function Fixture() {
      const [enabled, setEnabled] = useState(true);
      return (
        <ReviewTrackControlsProvider
          value={{
            ui: { ...advanced.ui, tracks: { ...advanced.ui.tracks, [track]: enabled } },
            configuring: true,
            busy: false,
            unavailable: {},
            setEnabled: (_track, next) => setEnabled(next),
          }}
        >
          {rows}
        </ReviewTrackControlsProvider>
      );
    }
    try {
      await act(async () => root.render(<Fixture />));
      const toggle = host.querySelector<HTMLButtonElement>(
        `[data-review-header-track="${track}"] [role="switch"]`
      )!;
      expect(toggle.getAttribute('aria-checked')).toBe('true');
      expect(otherCommits).toHaveBeenCalled();
      otherCommits.mockClear();
      for (const expected of ['false', 'true']) {
        await act(async () => toggle.click());
        expect(toggle.getAttribute('aria-checked')).toBe(expected);
        expect(otherCommits).not.toHaveBeenCalled();
      }
    } finally {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  }
);

it.each(['annotationEffects', 'text'] as const)(
  'hides %s outside settings on disable and restores it on re-enable without committing unrelated lane controls',
  async (track) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const advanced = createQuickEditAdvancedState();
    const otherCommits = vi.fn();
    let setEnabledState!: (next: boolean) => void;
    let setConfiguringState!: (next: boolean) => void;
    const rows = (
      <>
        <ReviewTrackRow track={track} label="Target">
          <div data-existing-item="" />
        </ReviewTrackRow>
        <Profiler id="unrelated-reenable" onRender={otherCommits}>
          <ReviewTrackRow track="music" label="Music">
            <div />
          </ReviewTrackRow>
          <ReviewTrackRow track="source" label="Source">
            <div />
          </ReviewTrackRow>
        </Profiler>
      </>
    );
    function Fixture() {
      const [enabled, setEnabled] = useState(true);
      const [configuring, setConfiguring] = useState(false);
      setEnabledState = setEnabled;
      setConfiguringState = setConfiguring;
      return (
        <ReviewTrackControlsProvider
          value={{
            ui: { ...advanced.ui, tracks: { ...advanced.ui.tracks, [track]: enabled } },
            configuring,
            busy: false,
            unavailable: {},
            setEnabled: (_track, next) => setEnabled(next),
          }}
        >
          {rows}
        </ReviewTrackControlsProvider>
      );
    }
    try {
      await act(async () => root.render(<Fixture />));
      const row = () => host.querySelector(`[data-review-track="${track}"]`);
      const header = () => host.querySelector(`[data-review-header-track="${track}"]`);
      expect(row()).not.toBeNull();
      expect(row()?.getAttribute('data-review-track-muted')).toBe('false');
      expect(header()?.getAttribute('data-review-header-muted')).toBe('false');
      otherCommits.mockClear();

      await act(async () => setEnabledState(false));
      expect(row()).toBeNull();
      expect(header()).toBeNull();
      expect(otherCommits).not.toHaveBeenCalled();

      await act(async () => setConfiguringState(true));
      expect(row()).not.toBeNull();
      expect(row()?.getAttribute('data-review-track-muted')).toBe('true');
      const toggle = header()?.querySelector<HTMLButtonElement>('[role="switch"]');
      expect(toggle?.getAttribute('aria-checked')).toBe('false');
      expect(toggle?.disabled).toBe(false);

      await act(async () => setConfiguringState(false));
      expect(row()).toBeNull();
      otherCommits.mockClear();

      await act(async () => setEnabledState(true));
      expect(row()).not.toBeNull();
      expect(row()?.getAttribute('data-review-track-muted')).toBe('false');
      expect(header()?.getAttribute('data-review-header-muted')).toBe('false');
      expect(row()?.querySelector('[data-existing-item]')).not.toBeNull();
      expect(otherCommits).not.toHaveBeenCalled();
    } finally {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  }
);

it.each(['keyboard', 'mouse'] as const)(
  'toggles %s output visibility independently from track inclusion and edit lock without unrelated commits',
  async (family) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const advanced = createQuickEditAdvancedState();
    const otherCommits = vi.fn();
    let setLockedState!: (locked: boolean) => void;
    let setEnabledState!: (enabled: boolean) => void;
    let setConfiguringState!: (configuring: boolean) => void;
    const unrelated = (
      <Profiler id={`unrelated-${family}`} onRender={otherCommits}>
        <ReviewTrackRow track="music" label="Music">
          <div />
        </ReviewTrackRow>
        <ReviewTrackRow placeholder track="webcam" label="Webcam">
          <div />
        </ReviewTrackRow>
      </Profiler>
    );
    function Fixture() {
      const [enabled, setEnabled] = useState(true);
      const [outputVisible, setOutputVisible] = useState(true);
      const [locked, setLocked] = useState(false);
      const [configuring, setConfiguring] = useState(false);
      setLockedState = setLocked;
      setEnabledState = setEnabled;
      setConfiguringState = setConfiguring;
      return (
        <ReviewTrackControlsProvider
          value={{
            ui: {
              ...advanced.ui,
              tracks: { ...advanced.ui.tracks, [family]: enabled },
              lockedTracks: { [family]: locked },
            },
            configuring,
            busy: false,
            unavailable: { webcam: true },
            setEnabled: (_track, next) => setEnabled(next),
          }}
        >
          <ReviewTrackRow
            track={family}
            muted={!outputVisible}
            label={family}
            controls={
              <ReviewTrackVisibilityButton
                track={family}
                label="Toggle family"
                enabled={outputVisible}
                icon={outputVisible ? Eye : EyeOff}
                onToggle={() => setOutputVisible((value) => !value)}
              />
            }
          >
            <div data-family-marker="" />
          </ReviewTrackRow>
          {unrelated}
        </ReviewTrackControlsProvider>
      );
    }
    try {
      await act(async () => root.render(<Fixture />));
      expect(host.querySelector('[data-review-track="webcam"]')).toBeNull();
      const row = () => host.querySelector(`[data-review-track="${family}"]`);
      const header = () => host.querySelector(`[data-review-header-track="${family}"]`);
      const toggle = () =>
        header()!.querySelector<HTMLButtonElement>('[data-track-controls] button')!;
      expect(row()!.getAttribute('data-review-track-muted')).toBe('false');
      expect(toggle().disabled).toBe(false);
      otherCommits.mockClear();

      await act(async () => toggle().click());
      expect(row()!.getAttribute('data-review-track-muted')).toBe('true');
      expect(header()!.getAttribute('data-review-header-muted')).toBe('true');
      expect(row()!.querySelector('[data-family-marker]')).not.toBeNull();
      expect(toggle().disabled).toBe(false);
      expect(toggle().getAttribute('aria-pressed')).toBe('false');
      expect(otherCommits).not.toHaveBeenCalled();

      await act(async () => toggle().click());
      expect(row()!.getAttribute('data-review-track-muted')).toBe('false');
      expect(header()!.getAttribute('data-review-header-muted')).toBe('false');
      expect(toggle().getAttribute('aria-pressed')).toBe('true');
      expect(otherCommits).not.toHaveBeenCalled();

      // Edit lock leaves output visibility toggle interactive.
      await act(async () => setLockedState(true));
      expect(toggle().disabled).toBe(false);
      await act(async () => toggle().click());
      expect(toggle().getAttribute('aria-pressed')).toBe('false');

      // Disabling the track hides it outside settings and disables its output button uniformly in settings.
      await act(async () => setEnabledState(false));
      expect(row()).toBeNull();
      await act(async () => setConfiguringState(true));
      expect(row()).not.toBeNull();
      expect(toggle().disabled).toBe(true);
      expect(header()!.querySelector<HTMLButtonElement>('[role="switch"]')!.disabled).toBe(false);
    } finally {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  }
);

it('retains header identity during fresh lane and action updates while commands stay live', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  advanced.ui.tracks.music = true;
  const translations = vi.spyOn(i18n, 'translate');
  const iconRenders = vi.fn();
  const Icon = forwardRef<SVGSVGElement, LucideProps>((props, ref) => {
    iconRenders();
    return <svg {...props} ref={ref} data-header-icon="first" />;
  });
  const OtherIcon = forwardRef<SVGSVGElement, LucideProps>((props, ref) => (
    <svg {...props} ref={ref} data-header-icon="other" />
  ));
  let icon = Icon;
  let muted = false;
  let label = '3D';
  let configuring = true;
  let busy = false;
  let unavailable = false;
  let selectedTrack: import('../../features/video/review/advanced/types').QuickEditTrack = 'source';
  const first = vi.fn();
  const latest = vi.fn();
  let action = first;
  let receiver = first;
  let revision = 0;
  const render = () =>
    act(async () =>
      root.render(
        <ReviewTrackControlsProvider
          value={{
            ui: advanced.ui,
            configuring,
            busy,
            selectedTrack,
            unavailable: { music: unavailable },
            setEnabled: receiver,
            selectTrack: receiver,
          }}
        >
          <ReviewTrackRow
            track="music"
            label={label}
            icon={icon}
            muted={muted}
            controls={
              <button data-live-action onClick={action}>
                Action {revision}
              </button>
            }
          >
            <div>Lane {revision}</div>
          </ReviewTrackRow>
        </ReviewTrackControlsProvider>
      )
    );
  try {
    await render();
    const header = host.querySelector('[data-review-header-track="music"]');
    const identities = () =>
      translations.mock.calls.filter(([key]) => key === 'gallery.videoReview.trackEnabled').length;
    const initial = identities();
    expect(initial).toBeGreaterThan(0);
    const initialIcons = iconRenders.mock.calls.length;
    action = latest;
    receiver = latest;
    revision = 1;
    await render();
    expect.soft(identities()).toBe(initial);
    expect(iconRenders).toHaveBeenCalledTimes(initialIcons);
    expect(host.querySelector('[data-review-header-track="music"]')).toBe(header);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-live-action]')!.click());
    expect(latest).toHaveBeenCalledOnce();
    latest.mockClear();
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[data-review-track-select]')!.click()
    );
    expect(latest).toHaveBeenCalledExactlyOnceWith('music');
    expect(first).not.toHaveBeenCalled();
    icon = OtherIcon;
    await render();
    expect(host.querySelector('[data-header-icon="other"]')).not.toBeNull();
    muted = true;
    await render();
    expect(header?.getAttribute('data-review-header-muted')).toBe('true');
    label = 'New label';
    await render();
    expect(host.querySelector('[data-track-label]')?.textContent).toBe(label);
    configuring = false;
    await render();
    expect(host.querySelector('[role="switch"]')).toBeNull();
    configuring = true;
    busy = true;
    await render();
    expect(host.querySelector<HTMLButtonElement>('[role="switch"]')!.disabled).toBe(true);
    expect(host.querySelector<HTMLButtonElement>('[data-review-track-select]')!.disabled).toBe(
      true
    );
    busy = false;
    unavailable = true;
    await render();
    expect(host.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('false');
    expect(host.querySelector('[role="switch"]')?.getAttribute('data-review-hint')).toBe(
      i18n.translate('gallery.videoReview.trackUnavailable')
    );
    unavailable = false;
    advanced.ui = { ...advanced.ui, tracks: { ...advanced.ui.tracks, music: false } };
    await render();
    expect(host.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('false');
    advanced.ui = { ...advanced.ui, tracks: { ...advanced.ui.tracks, music: true } };
    selectedTrack = 'music';
    await render();
    expect(host.querySelector('[data-review-track-select]')?.getAttribute('aria-pressed')).toBe(
      'true'
    );
  } finally {
    await act(async () => root.unmount());
    host.remove();
    translations.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('refreshes configuration labels and tooltips on locale change with an unchanged track label', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const original = i18n.getCurrentLocale();
  await i18n.prepareTranslations('gallery', original);
  const advanced = createQuickEditAdvancedState();
  try {
    await act(async () =>
      root.render(
        <ReviewTrackControlsProvider
          value={{
            ui: advanced.ui,
            configuring: true,
            busy: false,
            unavailable: { zoom: true },
            setEnabled: vi.fn(),
          }}
        >
          <ReviewTrackRow track="zoom" label="3D">
            <div />
          </ReviewTrackRow>
        </ReviewTrackControlsProvider>
      )
    );
    const toggle = host.querySelector('[role="switch"]')!;
    const label = toggle.getAttribute('aria-label');
    const hint = toggle.getAttribute('data-review-hint');
    await act(async () => i18n.setLocalePreference(original === 'en' ? 'ru' : 'en'));
    expect(host.querySelector('[data-track-label]')?.textContent).toBe('3D');
    expect(toggle.getAttribute('aria-label')).toBe(
      `${i18n.translate('gallery.videoReview.trackEnabled')}: 3D`
    );
    expect(toggle.getAttribute('aria-label')).not.toBe(label);
    expect(toggle.getAttribute('data-review-hint')).toBe(
      i18n.translate('gallery.videoReview.trackUnavailable')
    );
    expect(toggle.getAttribute('data-review-hint')).not.toBe(hint);
  } finally {
    await act(async () => root.unmount());
    await i18n.setLocalePreference(original);
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('keeps arbitrary ruler content live when its callback changes', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const first = vi.fn();
  const latest = vi.fn();
  const render = (action: () => void) =>
    act(async () =>
      root.render(
        <ReviewTrackRow ruler label="" rulerContent={<button onClick={action}>Ruler tools</button>}>
          <div />
        </ReviewTrackRow>
      )
    );
  try {
    await render(first);
    const button = host.querySelector<HTMLButtonElement>('button')!;
    await render(latest);
    expect(host.querySelector('button')).toBe(button);
    await act(async () => button.click());
    expect(latest).toHaveBeenCalledOnce();
    expect(first).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('retains visibility presentation for unchanged visuals while its toggle callback changes', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const renders = vi.fn();
  const Icon = forwardRef<SVGSVGElement, LucideProps>((props, ref) => {
    renders();
    return <svg {...props} ref={ref} data-visibility-icon />;
  });
  const first = vi.fn();
  const latest = vi.fn();
  const render = (onToggle: () => void) =>
    act(async () =>
      root.render(
        <ReviewTrackVisibilityButton
          track="zoom"
          label="Visibility"
          enabled
          icon={Icon}
          className="lane-action"
          onToggle={onToggle}
        />
      )
    );
  try {
    await render(first);
    const initial = renders.mock.calls.length;
    expect(initial).toBeGreaterThan(0);
    const button = host.querySelector<HTMLButtonElement>('button')!;
    await render(latest);
    expect.soft(renders).toHaveBeenCalledTimes(initial);
    expect(host.querySelector('button')).toBe(button);
    await act(async () => button.click());
    expect(latest).toHaveBeenCalledOnce();
    expect(first).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('dispatches visibility commands only through the latest committed receiver across a suspended render', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const committed = vi.fn();
  const abandoned = vi.fn();
  const latest = vi.fn();
  const attempted = vi.fn();
  const pending = new Promise<void>(() => {});
  function Wait({ suspend }: { suspend: boolean }) {
    if (suspend) {
      attempted();
      throw pending;
    }
    return null;
  }
  const view = (onToggle: () => void, suspend: boolean) => (
    <Suspense fallback={<div data-waiting />}>
      <ReviewTrackVisibilityButton
        track="zoom"
        label="Visibility"
        enabled
        icon={Eye}
        onToggle={onToggle}
      />
      <Wait suspend={suspend} />
    </Suspense>
  );
  try {
    await act(async () => root.render(view(committed, false)));
    const button = host.querySelector<HTMLButtonElement>('button')!;
    await act(async () => {
      startTransition(() => root.render(view(abandoned, true)));
    });
    expect(attempted).toHaveBeenCalled();
    expect(host.querySelector('[data-waiting]')).toBeNull();
    expect(host.querySelector('button')).toBe(button);
    await act(async () => button.click());
    expect(committed).toHaveBeenCalledOnce();
    expect(abandoned).not.toHaveBeenCalled();
    await act(async () => root.render(view(latest, false)));
    expect(host.querySelector('button')).toBe(button);
    await act(async () => {
      button.focus();
      button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(latest).not.toHaveBeenCalled();
    // jsdom does not synthesize the browser's native keyboard click.
    await act(async () => button.click());
    await act(async () =>
      button.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }))
    );
    expect(latest).toHaveBeenCalledOnce();
    expect(committed).toHaveBeenCalledOnce();
    expect(abandoned).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('updates visibility glyphs, flags and labels without bypassing lane master availability', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  advanced.ui.tracks.zoom = true;
  const toggle = vi.fn();
  let enabled = true;
  let icon = Eye;
  let disabled = false;
  let unavailable = false;
  let label = 'Apply camera';
  let className = 'first-action';
  const render = () =>
    act(async () =>
      root.render(
        <ReviewTrackControlsProvider
          value={{
            ui: advanced.ui,
            configuring: true,
            busy: false,
            unavailable: { zoom: unavailable },
            setEnabled: vi.fn(),
          }}
        >
          <ReviewTrackVisibilityButton
            track="zoom"
            label={label}
            enabled={enabled}
            icon={icon}
            disabled={disabled}
            className={className}
            onToggle={toggle}
          />
        </ReviewTrackControlsProvider>
      )
    );
  try {
    await render();
    const button = host.querySelector<HTMLButtonElement>('button')!;
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.dataset['reviewHint']).toBe(i18n.translate('gallery.videoReview.hideFromVideo'));
    expect(button.querySelector('.lucide-eye')).not.toBeNull();
    enabled = false;
    icon = EyeOff;
    await render();
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.querySelector('.lucide-eye-off')).not.toBeNull();
    disabled = true;
    icon = Volume2;
    label = 'Empty audio';
    className = 'latest-action';
    await render();
    expect(button.disabled).toBe(true);
    expect(button.querySelector('.lucide-volume-2')).not.toBeNull();
    expect(button.getAttribute('aria-label')).toBe(label);
    expect(button.dataset['reviewHint']).toBe(i18n.translate('gallery.videoReview.showInVideo'));
    expect(button.classList.contains(className)).toBe(true);
    await act(async () => button.click());
    expect(toggle).not.toHaveBeenCalled();
    disabled = false;
    unavailable = true;
    await render();
    expect(button.disabled).toBe(true);
    unavailable = false;
    advanced.ui = { ...advanced.ui, tracks: { ...advanced.ui.tracks, zoom: false } };
    await render();
    expect(button.disabled).toBe(true);
    advanced.ui = { ...advanced.ui, tracks: { ...advanced.ui.tracks, zoom: true } };
    await render();
    expect(button.disabled).toBe(false);
    await act(async () => button.click());
    expect(toggle).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('receives changed authored visibility labels through the real caller locale subscription', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const original = i18n.getCurrentLocale();
  await i18n.prepareTranslations('gallery', original);
  function Caller() {
    const locale = i18n.useAppLocale();
    return (
      <ReviewTrackVisibilityButton
        track="zoom"
        label={i18n.translate('gallery.videoReview.zoomEnabled', locale)}
        enabled
        icon={Eye}
        onToggle={vi.fn()}
      />
    );
  }
  try {
    await act(async () => root.render(<Caller />));
    const button = host.querySelector<HTMLButtonElement>('button')!;
    const label = button.getAttribute('aria-label');
    await act(async () => i18n.setLocalePreference(original === 'en' ? 'ru' : 'en'));
    expect(button.getAttribute('aria-label')).not.toBe(label);
    expect(button.getAttribute('aria-label')).toBe(
      i18n.translate('gallery.videoReview.zoomEnabled')
    );
    expect(button.dataset['reviewHint']).toBe(i18n.translate('gallery.videoReview.hideFromVideo'));
  } finally {
    await act(async () => root.unmount());
    await i18n.setLocalePreference(original);
    vi.unstubAllGlobals();
  }
});

it(
  'keeps the music role disclosure button available in compact width without resetting split state' +
    ' or disturbing other lane controls',
  async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const advanced = createQuickEditAdvancedState();
    advanced.ui.tracks.music = true;
    const trailingAction = vi.fn();
    const unrelatedCommits = vi.fn();
    let setCompactWidth!: (compact: boolean) => void;
    function MusicSplitProbe() {
      const split = useReviewMusicSplit('music');
      return <div data-music-split={split ? 'true' : 'false'} />;
    }
    const unrelated = (
      <Profiler id="unrelated-compact-music" onRender={unrelatedCommits}>
        <ReviewTrackRow track="source" label="Source">
          <div />
        </ReviewTrackRow>
      </Profiler>
    );
    function Fixture() {
      const order = useReviewTrackOrder(false);
      setCompactWidth = order.setCompactWidth;
      return (
        <ReviewTrackControlsProvider
          value={{
            ui: advanced.ui,
            configuring: false,
            busy: false,
            unavailable: {},
            setEnabled: vi.fn(),
            order,
          }}
        >
          <ReviewTrackRow
            track="music"
            label="Music"
            controls={
              <button type="button" data-music-mute onClick={trailingAction}>
                Mute
              </button>
            }
          >
            <MusicSplitProbe />
          </ReviewTrackRow>
          {unrelated}
        </ReviewTrackControlsProvider>
      );
    }
    try {
      await act(async () => root.render(<Fixture />));
      const header = () => host.querySelector('[data-review-header-track="music"]')!;
      const splitButton = () =>
        header().querySelector<HTMLButtonElement>(
          '[data-review-header-bar] button[data-review-disclosure][aria-expanded]'
        );
      const probe = () => host.querySelector('[data-music-split]')!;

      expect(splitButton()).not.toBeNull();
      expect(header().querySelector('[data-track-controls] button[aria-expanded]')).toBeNull();
      expect(splitButton()!.getAttribute('aria-label')).toBe(
        i18n.translate('gallery.videoReview.splitMusicRoles')
      );
      expect(splitButton()!.getAttribute('aria-expanded')).toBe('false');
      expect(splitButton()!.querySelector('.lucide-chevron-right')).not.toBeNull();
      expect(probe().getAttribute('data-music-split')).toBe('false');

      await act(async () => splitButton()!.click());
      expect(probe().getAttribute('data-music-split')).toBe('true');
      expect(splitButton()!.getAttribute('aria-label')).toBe(
        i18n.translate('gallery.videoReview.mergeMusicRoles')
      );
      expect(splitButton()!.getAttribute('aria-expanded')).toBe('true');
      expect(splitButton()!.querySelector('.lucide-chevron-down')).not.toBeNull();

      unrelatedCommits.mockClear();
      await act(async () => setCompactWidth(true));
      expect(splitButton()).not.toBeNull();
      expect(splitButton()!.getAttribute('aria-label')).toBe(
        i18n.translate('gallery.videoReview.mergeMusicRoles')
      );
      expect(splitButton()!.getAttribute('aria-expanded')).toBe('true');
      expect(probe().getAttribute('data-music-split')).toBe('true');
      expect(unrelatedCommits).not.toHaveBeenCalled();

      const trailing = header().querySelector<HTMLButtonElement>(
        '[data-track-controls] [data-music-mute]'
      )!;
      expect(trailing).not.toBeNull();
      await act(async () => trailing.click());
      expect(trailingAction).toHaveBeenCalledOnce();

      unrelatedCommits.mockClear();
      await act(async () => setCompactWidth(false));
      expect(splitButton()).not.toBeNull();
      expect(splitButton()!.getAttribute('aria-label')).toBe(
        i18n.translate('gallery.videoReview.mergeMusicRoles')
      );
      expect(splitButton()!.getAttribute('aria-expanded')).toBe('true');
      expect(unrelatedCommits).not.toHaveBeenCalled();

      await act(async () => splitButton()!.click());
      expect(probe().getAttribute('data-music-split')).toBe('false');
      expect(splitButton()!.getAttribute('aria-label')).toBe(
        i18n.translate('gallery.videoReview.splitMusicRoles')
      );
      expect(splitButton()!.getAttribute('aria-expanded')).toBe('false');
    } finally {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  }
);

it(
  'defines shared unlayered grab/grabbing cursors for draggable timeline plates' +
    ' without overriding handles or locked/inert rows',
  () => {
    const css = readFileSync(
      resolve(process.cwd(), 'apps/extension/src/composition/video-review/track-row.css'),
      'utf8'
    );
    const stripLayers = (source: string) => {
      let out = '';
      for (let i = 0; i < source.length;) {
        if (source.startsWith('@layer ', i)) {
          const open = source.indexOf('{', i);
          let depth = 1;
          i = open + 1;
          while (i < source.length && depth > 0) {
            if (source[i] === '{') depth += 1;
            else if (source[i] === '}') depth -= 1;
            i += 1;
          }
          continue;
        }
        out += source[i];
        i += 1;
      }
      return out;
    };
    const unlayered = stripLayers(css)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\s+/g, ' ')
      .replace(/\(\s+/g, '(')
      .replace(/\s+\)/g, ')');
    const grabRule =
      "[data-review-draggable='true']:not(:disabled):not([aria-disabled='true'])" +
      ' { cursor: grab; }';
    const inheritRule =
      "[data-review-draggable='true']:not(:disabled):not([aria-disabled='true'])" +
      ' :not(.review-timeline-resize-handle)' +
      ':not(.review-timeline-resize-handle *)' +
      ':not(.review-transition-split)' +
      ':not([data-focus-key]):not([data-focus-key] *)' +
      ':not([data-motion-point]):not([data-motion-point] *)' +
      ':not([data-property-key]):not([data-property-key] *)' +
      ' { cursor: inherit; }';
    const grabbingRule =
      "[data-review-draggable='true']:not(:disabled):not([aria-disabled='true'])" +
      ":is(:active, [data-review-dragging='true'])," +
      " [data-review-dragging='true']" +
      " [data-review-draggable='true']:not(:disabled):not([aria-disabled='true'])" +
      ' { cursor: grabbing; }';
    const lockedInertRule =
      "[inert] [data-review-draggable='true']," +
      " [inert] [data-review-draggable='true'] *," +
      " [data-review-track]:has([data-review-track-locked='true'])" +
      " [data-review-draggable='true']," +
      " [data-review-track]:has([data-review-track-locked='true'])" +
      " [data-review-draggable='true'] *" +
      ' { cursor: default; }';

    const grabIndex = unlayered.indexOf(grabRule);
    const inheritIndex = unlayered.indexOf(inheritRule);
    const grabbingIndex = unlayered.indexOf(grabbingRule);
    const lockedInertIndex = unlayered.indexOf(lockedInertRule);

    expect(grabIndex).toBeGreaterThanOrEqual(0);
    expect(inheritIndex).toBeGreaterThan(grabIndex);
    expect(grabbingIndex).toBeGreaterThan(inheritIndex);
    expect(lockedInertIndex).toBeGreaterThan(grabbingIndex);
  }
);

it('keeps inclusion, row visibility, pin, reorder and output visibility interactive on locked tracks', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  advanced.ui.tracks.zoom = true;
  advanced.ui.lockedTracks = { zoom: true };
  const setEnabled = vi.fn();
  const toggleOutput = vi.fn();
  const setLocked = vi.fn();
  function Fixture() {
    const order = useReviewTrackOrder(true);
    return (
      <ReviewTrackControlsProvider
        value={{
          ui: advanced.ui,
          configuring: true,
          busy: false,
          unavailable: {},
          setEnabled,
          setLocked,
          order,
        }}
      >
        <ReviewTrackRow
          track="zoom"
          label="Zoom"
          controls={
            <ReviewTrackVisibilityButton
              track="zoom"
              label="Zoom output"
              enabled
              icon={Eye}
              onToggle={toggleOutput}
            />
          }
        >
          <div />
        </ReviewTrackRow>
      </ReviewTrackControlsProvider>
    );
  }
  try {
    await act(async () => root.render(<Fixture />));
    const header = host.querySelector<HTMLElement>('[data-review-header-track="zoom"]')!;
    const includeSwitch = header.querySelector<HTMLButtonElement>('[role="switch"]')!;
    const rowVisibility = header.querySelector<HTMLButtonElement>('[data-review-row-visibility]')!;
    const pin = header.querySelector<HTMLButtonElement>('.review-track-pin')!;
    const reorder = header.querySelector<HTMLButtonElement>('.review-track-reorder')!;
    const output = header.querySelector<HTMLButtonElement>('[data-track-controls] button')!;

    expect(includeSwitch.disabled).toBe(false);
    expect(rowVisibility.disabled).toBe(false);
    expect(pin.disabled).toBe(false);
    expect(reorder.disabled).toBe(false);
    expect(output.disabled).toBe(false);

    await act(async () => rowVisibility.click());
    expect(header.hasAttribute('data-review-header-hidden')).toBe(true);
    expect(setEnabled).not.toHaveBeenCalled();

    await act(async () => output.click());
    expect(toggleOutput).toHaveBeenCalledOnce();
    expect(setEnabled).not.toHaveBeenCalled();

    await act(async () => includeSwitch.click());
    expect(setEnabled).toHaveBeenCalledExactlyOnceWith('zoom', false);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it(
  'keeps compact track height button neutral while active' +
    ' and preserves aria-pressed, title and icon swap',
  async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    function Fixture() {
      const [compact, setCompact] = useState(false);
      return <ReviewTrackHeightButton compact={compact} onToggle={() => setCompact((v) => !v)} />;
    }
    try {
      await act(async () => root.render(<Fixture />));
      const button = host.querySelector<HTMLButtonElement>('button')!;
      expect(button.getAttribute('aria-pressed')).toBe('false');
      expect(button.getAttribute('title')).toBe(
        i18n.translate('gallery.videoReview.compactTrackHeight')
      );
      expect(button.querySelector('.lucide-chevrons-down-up')).not.toBeNull();
      expect(button.classList.contains('review-track-compact-neutral')).toBe(true);
      expect(button.className).not.toContain('aria-pressed:!text-[var(--sniptale-color-accent)]');

      await act(async () => button.click());
      expect(button.getAttribute('aria-pressed')).toBe('true');
      expect(button.getAttribute('title')).toBe(
        i18n.translate('gallery.videoReview.normalTrackHeight')
      );
      expect(button.querySelector('.lucide-chevrons-up-down')).not.toBeNull();
      expect(button.classList.contains('review-track-compact-neutral')).toBe(true);
      expect(button.className).not.toContain('aria-pressed:!text-[var(--sniptale-color-accent)]');
    } finally {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  }
);

it(
  'defines unlayered grab/grabbing/default cursors across the full track reorder button hitbox' +
    ' and its inner descendants',
  () => {
    const css = readFileSync(
      resolve(process.cwd(), 'apps/extension/src/composition/video-review/track-row.css'),
      'utf8'
    );
    const stripLayers = (source: string) => {
      let out = '';
      for (let i = 0; i < source.length;) {
        if (source.startsWith('@layer ', i)) {
          const open = source.indexOf('{', i);
          let depth = 1;
          i = open + 1;
          while (i < source.length && depth > 0) {
            if (source[i] === '{') depth += 1;
            else if (source[i] === '}') depth -= 1;
            i += 1;
          }
          continue;
        }
        out += source[i];
        i += 1;
      }
      return out;
    };
    const unlayered = stripLayers(css)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\s+/g, ' ')
      .replace(/\(\s+/g, '(')
      .replace(/\s+\)/g, ')');

    const baseRule = '.review-track-reorder { touch-action: none; }';
    const grabRule =
      ".review-track-reorder:where(:not(:disabled):not([aria-disabled='true']))" +
      ' { cursor: grab; }';
    const inheritRule =
      ".review-track-reorder:where(:not(:disabled):not([aria-disabled='true'])) *" +
      ' { cursor: inherit; }';
    const activeRule =
      ".review-track-reorder:where(:not(:disabled):not([aria-disabled='true'])):active" +
      ' { cursor: grabbing; }';
    const disabledInertRule =
      ".review-track-reorder:is(:disabled, [aria-disabled='true'], [inert])," +
      " .review-track-reorder:is(:disabled, [aria-disabled='true'], [inert]) *," +
      ' [inert] .review-track-reorder,' +
      ' [inert] .review-track-reorder *' +
      ' { cursor: default; }';
    const draggingRule =
      '.review-track-reordering, .review-track-reordering * { cursor: grabbing !important; }';

    const baseIndex = unlayered.indexOf(baseRule);
    const grabIndex = unlayered.indexOf(grabRule);
    const inheritIndex = unlayered.indexOf(inheritRule);
    const activeIndex = unlayered.indexOf(activeRule);
    const disabledInertIndex = unlayered.indexOf(disabledInertRule);
    const draggingIndex = unlayered.indexOf(draggingRule);

    expect(baseIndex).toBeGreaterThanOrEqual(0);
    expect(grabIndex).toBeGreaterThan(baseIndex);
    expect(inheritIndex).toBeGreaterThan(grabIndex);
    expect(activeIndex).toBeGreaterThan(inheritIndex);
    expect(disabledInertIndex).toBeGreaterThan(activeIndex);
    expect(draggingIndex).toBeGreaterThan(disabledInertIndex);
  }
);

it(
  'keeps track reorder hitbox unified across inner icon wrappers without changing neighboring' +
    ' header controls',
  async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const advanced = createQuickEditAdvancedState();
    advanced.ui.tracks.zoom = true;
    let setBusyState!: (busy: boolean) => void;
    let setLockedState!: (locked: boolean) => void;
    function Fixture() {
      const [busy, setBusy] = useState(false);
      const [locked, setLocked] = useState(false);
      const order = useReviewTrackOrder(true);
      setBusyState = setBusy;
      setLockedState = setLocked;
      return (
        <section data-ui="gallery.videoReview.dialog">
          <div data-ui="gallery.videoReview.trackListViewport" inert={busy}>
            <ReviewTrackControlsProvider
              value={{
                ui: { ...advanced.ui, lockedTracks: { zoom: locked } },
                configuring: true,
                busy,
                unavailable: {},
                setEnabled: vi.fn(),
                setLocked: vi.fn(),
                selectTrack: vi.fn(),
                order,
              }}
            >
              <ReviewTrackRow
                track="zoom"
                label="Zoom"
                controls={
                  <ReviewTrackVisibilityButton
                    track="zoom"
                    label="Zoom output"
                    enabled
                    icon={Eye}
                    onToggle={vi.fn()}
                  />
                }
              >
                <div />
              </ReviewTrackRow>
            </ReviewTrackControlsProvider>
          </div>
        </section>
      );
    }
    const pointer = (target: EventTarget, type: string) => {
      const event = new MouseEvent(type, { bubbles: true, button: 0, clientY: 16 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      target.dispatchEvent(event);
    };
    try {
      await act(async () => root.render(<Fixture />));
      const dialog = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.dialog"]')!;
      const header = host.querySelector<HTMLElement>('[data-review-header-track="zoom"]')!;
      const reorder = header.querySelector<HTMLButtonElement>('.review-track-reorder')!;
      const content = reorder.querySelector<HTMLElement>('.review-command-content')!;
      const icon = reorder.querySelector<SVGSVGElement>('svg')!;
      const glyph = icon.querySelector<SVGUseElement>('use')!;
      const spriteId = glyph.getAttribute('href')?.slice(1);

      expect(reorder.tagName).toBe('BUTTON');
      expect(reorder.type).toBe('button');
      expect(reorder.disabled).toBe(false);
      expect(reorder.getAttribute('aria-label')).toContain('Zoom');
      expect(spriteId).toBeTruthy();
      expect(document.getElementById(spriteId!)?.closest('defs')).not.toBeNull();
      expect(content.closest('.review-track-reorder')).toBe(reorder);
      expect(icon.closest('.review-track-reorder')).toBe(reorder);
      expect(glyph.closest('.review-track-reorder')).toBe(reorder);

      const neighbors = [
        header.querySelector('[role="switch"]'),
        header.querySelector('[data-review-row-visibility]'),
        header.querySelector('[data-review-track-locked]'),
        header.querySelector('.review-track-pin'),
        header.querySelector('[data-review-track-select]'),
        header.querySelector('[data-track-controls] button'),
      ];
      for (const neighbor of neighbors) {
        expect(neighbor).not.toBeNull();
        expect(neighbor!.classList.contains('review-track-reorder')).toBe(false);
        expect(neighbor!.closest('.review-track-reorder')).toBeNull();
      }

      // Pointer drag initiated on the inner icon enters and clears active reordering state.
      await act(async () => pointer(glyph, 'pointerdown'));
      expect(dialog.classList.contains('review-track-reordering')).toBe(true);
      await act(async () => pointer(window, 'pointerup'));
      expect(dialog.classList.contains('review-track-reordering')).toBe(false);

      // Edit-locked tracks remain reorderable.
      await act(async () => setLockedState(true));
      expect(reorder.disabled).toBe(false);

      // Busy/inert track list disables the reorder handle and blocks drag start.
      await act(async () => setBusyState(true));
      expect(reorder.disabled).toBe(true);
      expect(reorder.closest('[inert]')).not.toBeNull();
    } finally {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  }
);
