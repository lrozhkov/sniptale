// @vitest-environment jsdom
import { canNavigateStandalone } from './standalone-navigation';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import {
  ReviewCanvasSettings,
  ReviewSceneAudio,
  ReviewWindowHeaderSettings,
} from './scene-inspector';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import type {
  QuickEditCanvasSize,
  QuickEditWindowHeader,
} from '../../features/video/review/advanced/types';
import { translate } from '../../platform/i18n';
import { ReviewSequenceContext } from './use-sequence';
const acquisition = vi.hoisted(() => ({ acquire: vi.fn() }));
vi.mock('../../workflows/browser-frame/favicon', () => ({
  acquireWindowHeaderFavicon: acquisition.acquire,
}));
vi.mock('./use-zoom-preview-source', () => ({
  useZoomPreviewSource: () => ({}),
  useZoomPreviewFrame: () => ({ frame: null, status: 'failed', retry: vi.fn() }),
}));

it('selects aspect and resolution, returns to native, and edits a lane master separately', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const changed = vi.fn();
  const volume = vi.fn();
  const audio = createQuickEditAdvancedState().audio;
  audio.music = [
    {
      id: 'm',
      assetId: 'm',
      timelineStart: 0,
      sourceOffset: 0,
      duration: 4,
      volume: 0.8,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    },
  ];
  audio.music.push(
    { ...audio.music[0]!, id: 'fx', role: 'sfx' },
    { ...audio.music[0]!, id: 'bg', role: 'ambience' }
  );
  const mode = vi.fn();
  audio.laneVolumes = { music: 1, voiceover: 1, sfx: 0.3, ambience: 0.4 };
  function Harness() {
    const [canvas, setCanvas] = useState<QuickEditCanvasSize>();
    return (
      <>
        <ReviewCanvasSettings
          source={{ width: 1920, height: 1080 }}
          canvas={canvas}
          onChange={(next) => {
            changed(next);
            setCanvas(next);
          }}
        />
        <ReviewSceneAudio
          audio={audio}
          lane="music"
          hasOriginalAudio={false}
          onOriginal={vi.fn()}
          onLaneVolume={volume}
          onRoleMode={mode}
        />
      </>
    );
  }
  const choose = async (label: string, text: string) => {
    await act(async () =>
      host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click()
    );
    const option = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(
      (item) => item.textContent === text
    )!;
    expect(option).toBeTruthy();
    await act(async () => option.click());
  };
  try {
    await act(async () => root.render(<Harness />));
    const solo = host.querySelectorAll<HTMLButtonElement>(
      `[aria-label="${translate('gallery.videoReview.audioMixSolo')}"]`
    );
    await act(async () => solo[1]!.click());
    expect(mode).toHaveBeenCalledWith('sfx', 'solo');
    await choose(translate('videoEditor.sidebar.canvasFormatLabel'), '9:16');
    expect(changed).toHaveBeenLastCalledWith({ width: 1080, height: 1920 });
    await choose(translate('videoEditor.sidebar.canvasResolutionLabel'), '720 × 1280');
    expect(changed).toHaveBeenLastCalledWith({ width: 720, height: 1280 });
    await choose(
      translate('videoEditor.sidebar.canvasFormatLabel'),
      translate('gallery.videoReview.canvasSource')
    );
    expect(changed).toHaveBeenLastCalledWith(undefined);
    expect(
      host.querySelector(`input[aria-label="${translate('gallery.videoReview.audioOriginal')}"]`)
    ).toBeNull();
    const field = host.querySelector<HTMLInputElement>(
      `input[aria-label="${translate('gallery.videoReview.audioMusic')}"]`
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, '35');
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });
    expect(volume).toHaveBeenCalledWith('music', 0.35);
    for (const [label, expected] of [
      ['gallery.videoReview.audioSfx', '30'],
      ['gallery.videoReview.audioAmbience', '40'],
    ] as const) {
      expect(
        host.querySelector<HTMLInputElement>(`input[aria-label="${translate(label)}"]`)?.value
      ).toBe(expected);
    }
    expect(audio.music[0]?.volume).toBe(0.8);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('dismisses open Canvas menus before cancelling the crop', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onChange = vi.fn();
  const source = { width: 1920, height: 1080 };
  const crop = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
  const findCrop = () => host.querySelector('[data-ui="gallery.videoReview.sourceCropEditor"]');
  const trigger = () =>
    host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.sourceCropEdit"]')!;
  const escape = (element: Element) =>
    act(() =>
      element.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      )
    );
  try {
    act(() =>
      root.render(
        <ReviewCanvasSettings
          source={source}
          canvas={{ ...source, crop }}
          cropPreview={{ file: new File(['video'], 'source.webm'), time: 2 }}
          onChange={onChange}
        />
      )
    );
    act(() => trigger().click());
    const editor = findCrop()!;
    for (const [key, useOption] of [
      ['videoEditor.sidebar.canvasFormatLabel', false],
      ['videoEditor.sidebar.canvasResolutionLabel', true],
    ] as const) {
      const select = host.querySelector<HTMLButtonElement>(
        `button[aria-label="${translate(key)}"]`
      )!;
      act(() => {
        select.focus();
        select.click();
      });
      const option = document.querySelector<HTMLButtonElement>('[role=listbox] [role=option]')!;
      escape(useOption ? option : select);
      expect(findCrop()).toBe(editor);
      expect(document.querySelector('[role=listbox]')).toBeNull();
      expect(document.activeElement).toBe(select);
    }
    escape(editor.querySelector('canvas')!);
    expect(findCrop()).toBeNull();
    expect(document.activeElement).toBe(trigger());
    expect(onChange).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it.each(['browser', 'application'] as const)(
  'sets the %s header scale independently',
  async (kind) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      }
    );
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const header = { ...DEFAULT_WINDOW_HEADER, kind, title: 'Source' };
    const changed = vi.fn();
    const field = () =>
      host.querySelector<HTMLButtonElement>(`[aria-label="${translate('windowHeader.scale')}"]`);
    try {
      await act(async () => root.render(<ReviewWindowHeaderSettings header={undefined} />));
      expect(field()).toBeNull();
      await act(async () =>
        root.render(<ReviewWindowHeaderSettings header={header} onChange={changed} />)
      );
      expect(field()?.textContent).toContain(translate('windowHeader.scaleAuto'));
      await act(async () => field()!.click());
      const option = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(
        (item) => item.textContent === translate('windowHeader.scaleOriginal')
      );
      await act(async () => option!.click());
      expect(changed).toHaveBeenCalledExactlyOnceWith({ ...header, scaleMode: 'original' });
    } finally {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  }
);

it('edits browser title and address independently and bounds Unicode text safely', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const changed = vi.fn();
  function Harness() {
    const [header, setHeader] = useState<QuickEditWindowHeader>({
      ...DEFAULT_WINDOW_HEADER,
      kind: 'browser' as const,
      title: 'Legacy',
    });
    return (
      <ReviewWindowHeaderSettings
        header={header}
        onChange={(next) => {
          changed(next);
          if (next) setHeader(next);
        }}
      />
    );
  }
  const edit = async (index: number, value: string) => {
    const field = host.querySelectorAll<HTMLInputElement>('input:not([type=checkbox])')[index]!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });
  };
  try {
    await act(async () => root.render(<Harness />));
    expect(host.querySelectorAll<HTMLInputElement>('input:not([type=checkbox])')[1]!.value).toBe(
      ''
    );
    await edit(1, 'https://site.test/😀');
    expect(changed).toHaveBeenLastCalledWith({
      ...DEFAULT_WINDOW_HEADER,
      kind: 'browser' as const,
      title: 'Legacy',
      url: 'https://site.test/😀',
    });
    await edit(0, 'New title');
    expect(changed).toHaveBeenLastCalledWith({
      ...DEFAULT_WINDOW_HEADER,
      kind: 'browser' as const,
      title: 'New title',
      url: 'https://site.test/😀',
    });
    await edit(1, 'x'.repeat(2047) + '😀');
    expect(changed.mock.lastCall?.[0].url).toBe('x'.repeat(2047));
    await edit(0, 't'.repeat(511) + '😀');
    expect(changed.mock.lastCall?.[0].title).toBe('t'.repeat(511));
    await edit(1, '');
    expect(changed.mock.lastCall?.[0]).toEqual({
      ...DEFAULT_WINDOW_HEADER,
      kind: 'browser' as const,
      title: 't'.repeat(511),
      url: '',
    });
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('returns focus to crop editing after Escape, Cancel and Apply', async () => {
  vi.stubEnv('MODE', 'standalone');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const button = (key: Parameters<typeof translate>[0]) => {
    const node = host.querySelector<HTMLButtonElement>(`button[aria-label="${translate(key)}"]`);
    if (!node) throw new Error(`Missing crop control: ${key}`);
    return node;
  };
  try {
    await act(async () =>
      root.render(
        <ReviewCanvasSettings
          source={{ width: 1920, height: 1080 }}
          canvas={{
            width: 1080,
            height: 1920,
            crop: { x: 0.3, y: 0, width: 0.31640625, height: 1 },
          }}
          cropPreview={{ file: new File(['video'], 'source.webm'), time: 2 }}
          onChange={vi.fn()}
        />
      )
    );
    for (const action of ['escape', 'cancel', 'apply']) {
      await act(async () => button('gallery.videoReview.sourceCropEdit').click());
      host.querySelector('canvas')!.focus();
      expect(canNavigateStandalone()).toBe(false);
      await act(async () => {
        if (action === 'escape')
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        else
          button(
            action === 'cancel' ? 'common.actions.cancel' : 'gallery.videoReview.sourceCropApply'
          ).click();
      });
      expect(canNavigateStandalone()).toBe(true);
      expect(document.activeElement).toBe(button('gallery.videoReview.sourceCropEdit'));
    }
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it('cancels a favicon request when switching projects with the same URL', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let signal: AbortSignal | undefined;
  let resolve: (icon: string) => void = () => undefined;
  acquisition.acquire.mockImplementation((_url, requestSignal) => {
    signal = requestSignal;
    return new Promise<string>((done) => {
      resolve = done;
    });
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const changed = vi.fn();
  const header = {
    ...DEFAULT_WINDOW_HEADER,
    enabled: true,
    kind: 'browser' as const,
    url: 'https://example.com',
  };
  try {
    await act(async () =>
      root.render(
        <ReviewWindowHeaderSettings identity="first" header={header} onChange={changed} />
      )
    );
    const toggle = host.querySelector<HTMLButtonElement>(
      `button[aria-label="${translate('windowHeader.favicon')}"]`
    )!;
    expect(toggle).not.toBeNull();
    await act(async () => toggle.click());
    expect(signal).toBeDefined();
    await act(async () =>
      root.render(
        <ReviewWindowHeaderSettings identity="second" header={header} onChange={changed} />
      )
    );
    expect(signal?.aborted).toBe(true);
    const before = changed.mock.calls.length;
    await act(async () => resolve('data:image/png;base64,unused-late-result'));
    expect(changed).toHaveBeenCalledTimes(before);
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

it('scopes ReviewSceneAudio roles by lane while keeping all roles in the general mixer', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const audio = createQuickEditAdvancedState().audio;
  const baseClip = {
    id: 'm',
    assetId: 'm',
    timelineStart: 0,
    sourceOffset: 0,
    duration: 4,
    volume: 0.8,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  };
  audio.voiceover = [{ ...baseClip, id: 'vo', assetId: 'vo' }];
  audio.music = [
    baseClip,
    { ...baseClip, id: 'fx', role: 'sfx' },
    { ...baseClip, id: 'bg', role: 'ambience' },
  ];
  const execution = {
    sequence: {
      sounds: [
        { id: 'mic-1', lane: 'voiceover' },
        { id: 'bgm-1', lane: 'music' },
      ],
    },
  } as never;
  const onOriginal = vi.fn();
  const onLaneVolume = vi.fn();
  const onRoleMode = vi.fn();
  const labels = () =>
    Array.from(host.querySelectorAll<HTMLInputElement>('input[type="text"]')).map((input) =>
      input.getAttribute('aria-label')
    );
  const renderLane = async (
    lane: 'original' | 'voiceover' | 'music' | undefined,
    hasOriginalAudio = true
  ) => {
    await act(async () =>
      root.render(
        <ReviewSequenceContext.Provider value={execution}>
          <ReviewSceneAudio
            audio={audio}
            lane={lane}
            hasOriginalAudio={hasOriginalAudio}
            onOriginal={onOriginal}
            onLaneVolume={onLaneVolume}
            onRoleMode={onRoleMode}
          />
        </ReviewSequenceContext.Provider>
      )
    );
  };
  try {
    await renderLane(undefined);
    expect(labels()).toEqual([
      translate('gallery.videoReview.audioOriginal'),
      translate('gallery.videoReview.audioVoiceover'),
      translate('gallery.videoReview.audioMusic'),
      translate('gallery.videoReview.audioSfx'),
      translate('gallery.videoReview.audioAmbience'),
    ]);

    await renderLane('original');
    expect(labels()).toEqual([translate('gallery.videoReview.audioOriginal')]);

    await renderLane('original', false);
    expect(host.querySelector('[data-ui="gallery.videoReview.sceneAudio"]')).toBeNull();

    await renderLane('voiceover');
    expect(labels()).toEqual([translate('gallery.videoReview.audioVoiceover')]);

    await renderLane('music');
    expect(labels()).toEqual([
      translate('gallery.videoReview.audioMusic'),
      translate('gallery.videoReview.audioSfx'),
      translate('gallery.videoReview.audioAmbience'),
    ]);

    // Voiceover sequence sound alone must not leak into the music lane mixer when audio.music is empty.
    audio.voiceover = [];
    audio.music = [];
    await renderLane('music');
    expect(labels()).toEqual([translate('gallery.videoReview.audioMusic')]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
