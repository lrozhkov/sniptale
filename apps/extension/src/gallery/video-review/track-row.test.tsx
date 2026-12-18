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
  'keeps %s mounted and muted on disable and restores it outside settings without committing unrelated lane controls',
  async (track) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const advanced = createQuickEditAdvancedState();
    const otherCommits = vi.fn();
    let setEnabledState!: (next: boolean) => void;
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
      setEnabledState = setEnabled;
      return (
        <ReviewTrackControlsProvider
          value={{
            ui: { ...advanced.ui, tracks: { ...advanced.ui.tracks, [track]: enabled } },
            configuring: false,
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
      expect(row()).not.toBeNull();
      expect(row()?.getAttribute('data-review-track-muted')).toBe('true');
      expect(header()?.getAttribute('data-review-header-muted')).toBe('true');
      expect(row()?.querySelector('[data-existing-item]')).not.toBeNull();
      expect(otherCommits).not.toHaveBeenCalled();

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
  'keeps %s visible, muted and re-enableable in place while hiding unavailable placeholders outside settings',
  async (family) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const advanced = createQuickEditAdvancedState();
    const otherCommits = vi.fn();
    let setLockedState!: (locked: boolean) => void;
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
      const [locked, setLocked] = useState(false);
      setLockedState = setLocked;
      return (
        <ReviewTrackControlsProvider
          value={{
            ui: {
              ...advanced.ui,
              tracks: { ...advanced.ui.tracks, [family]: enabled },
              lockedTracks: { [family]: locked },
            },
            configuring: false,
            busy: false,
            unavailable: { webcam: true },
            setEnabled: (_track, next) => setEnabled(next),
          }}
        >
          <ReviewTrackRow
            track={family}
            muted={!enabled}
            label={family}
            controls={
              <ReviewTrackVisibilityButton
                track={family}
                label="Toggle family"
                enabled={enabled}
                icon={enabled ? Eye : EyeOff}
                onToggle={() => setEnabled((value) => !value)}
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
      const row = () => host.querySelector(`[data-review-track="${family}"]`)!;
      const header = () => host.querySelector(`[data-review-header-track="${family}"]`)!;
      const toggle = () =>
        header().querySelector<HTMLButtonElement>('[data-track-controls] button')!;
      expect(row().getAttribute('data-review-track-muted')).toBe('false');
      expect(toggle().disabled).toBe(false);
      otherCommits.mockClear();

      await act(async () => toggle().click());
      expect(row().getAttribute('data-review-track-muted')).toBe('true');
      expect(header().getAttribute('data-review-header-muted')).toBe('true');
      expect(row().querySelector('[data-family-marker]')).not.toBeNull();
      expect(toggle().disabled).toBe(false);
      expect(toggle().getAttribute('aria-pressed')).toBe('false');
      expect(otherCommits).not.toHaveBeenCalled();

      await act(async () => toggle().click());
      expect(row().getAttribute('data-review-track-muted')).toBe('false');
      expect(header().getAttribute('data-review-header-muted')).toBe('false');
      expect(toggle().getAttribute('aria-pressed')).toBe('true');
      expect(otherCommits).not.toHaveBeenCalled();

      await act(async () => setLockedState(true));
      expect(toggle().disabled).toBe(true);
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
  'hides the music role split button in compact width without resetting split state' +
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
        header().querySelector<HTMLButtonElement>('[data-track-controls] button[aria-expanded]');
      const probe = () => host.querySelector('[data-music-split]')!;

      expect(splitButton()).not.toBeNull();
      expect(splitButton()!.getAttribute('aria-label')).toBe(
        i18n.translate('gallery.videoReview.splitMusicRoles')
      );
      expect(splitButton()!.getAttribute('aria-expanded')).toBe('false');
      expect(probe().getAttribute('data-music-split')).toBe('false');

      await act(async () => splitButton()!.click());
      expect(probe().getAttribute('data-music-split')).toBe('true');
      expect(splitButton()!.getAttribute('aria-label')).toBe(
        i18n.translate('gallery.videoReview.mergeMusicRoles')
      );
      expect(splitButton()!.getAttribute('aria-expanded')).toBe('true');

      unrelatedCommits.mockClear();
      await act(async () => setCompactWidth(true));
      expect(splitButton()).toBeNull();
      expect(probe().getAttribute('data-music-split')).toBe('true');
      expect(unrelatedCommits).not.toHaveBeenCalled();

      const trailing = header().querySelector<HTMLButtonElement>('[data-music-mute]')!;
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
      resolve(process.cwd(), 'apps/extension/src/gallery/video-review/track-row.css'),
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
