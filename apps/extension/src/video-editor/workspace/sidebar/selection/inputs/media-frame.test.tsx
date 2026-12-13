// @vitest-environment jsdom

import {
  videoeditorFixtureMessages,
  prepareVideoEditorTranslations,
} from '../../../../testing/translations.test-support';

vi.mock('../../../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: vi.fn(async (locale: Parameters<typeof videoeditorFixtureMessages>[0]) =>
    videoeditorFixtureMessages(locale)
  ),
}));

beforeAll(async () => {
  await prepareVideoEditorTranslations('ru');
});
import { translate } from '../../../../../platform/i18n';

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createEmptyVideoProject,
  createVideoProjectAsset,
} from '../../../../../features/video/project/factories/creation';
import {
  VideoClipLinkMode,
  VideoClipTransitionKind,
  VideoMediaFitMode,
  VideoMediaShadowMode,
  VideoProjectClipType,
  type VideoProjectVideoClip,
  type VideoProjectImageClip,
} from '../../../../../features/video/project/types';
import type { WorkspaceSidebarSelectionPanelProps } from '../../contracts/selection-panel';
import { MediaFrameControls } from './media-frame';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { acquireWindowHeaderFavicon } from '../../../../../workflows/browser-frame/favicon';

vi.mock('../../../../../workflows/browser-frame/favicon', () => ({
  acquireWindowHeaderFavicon: vi.fn(),
}));

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function createClip(): VideoProjectVideoClip {
  const project = createEmptyVideoProject('Media frame');

  return {
    assetId: 'asset-1',
    duration: 10,
    fadeInMs: 0,
    fadeOutMs: 0,
    fitMode: VideoMediaFitMode.CONTAIN,
    fitScalePercent: 100,
    groupId: null,
    id: 'clip-1',
    linkMode: VideoClipLinkMode.DETACHED,
    muted: false,
    name: 'Clip 1',
    playbackRate: 1,
    shadowIntensity: 0,
    sourceDuration: 10,
    sourceStart: 0,
    startTime: 0,
    trackId: project.tracks[0]!.id,
    transform: { height: 100, opacity: 1, rotation: 0, width: 100, x: 0, y: 0 },
    transitionIn: VideoClipTransitionKind.NONE,
    transitionOut: VideoClipTransitionKind.NONE,
    type: VideoProjectClipType.VIDEO,
    volume: 1,
  };
}

function setInputValue(input: HTMLInputElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

async function renderHarness(
  handlers: Partial<WorkspaceSidebarSelectionPanelProps> = {},
  locked = false,
  clip: VideoProjectVideoClip | VideoProjectImageClip = createClip()
) {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  const project = createEmptyVideoProject();
  project.assets = [
    {
      ...createVideoProjectAsset(
        'Source',
        'VIDEO',
        { kind: 'project-asset', projectAssetId: 'source' },
        {
          width: 1920,
          height: 1080,
          duration: 10,
          size: 100,
          mimeType: 'video/mp4',
          hasAudio: false,
          audioPeaks: null,
        }
      ),
      id: clip.assetId,
    },
  ];
  await act(async () => {
    root?.render(
      <MediaFrameControls
        project={project}
        onEditMediaClip={handlers.onEditMediaClip}
        clip={clip}
        locked={locked}
        onApplyMediaClipVisualsToTrack={handlers.onApplyMediaClipVisualsToTrack ?? vi.fn()}
        onUpdateMediaClipFitMode={handlers.onUpdateMediaClipFitMode ?? vi.fn()}
        onUpdateMediaClipFitScalePercent={handlers.onUpdateMediaClipFitScalePercent ?? vi.fn()}
        onUpdateMediaClipShadowIntensity={handlers.onUpdateMediaClipShadowIntensity ?? vi.fn()}
        onUpdateMediaClipShadowMode={handlers.onUpdateMediaClipShadowMode ?? vi.fn()}
        onUpdateMediaClipShadowColor={handlers.onUpdateMediaClipShadowColor ?? vi.fn()}
        {...(handlers.recentColors ? { recentColors: handlers.recentColors } : {})}
        {...(handlers.onRememberRecentColor
          ? { onRememberRecentColor: handlers.onRememberRecentColor }
          : {})}
        onUpdateMediaClipWindowHeader={handlers.onUpdateMediaClipWindowHeader ?? vi.fn()}
      />
    );
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('workspace-sidebar/selection/media-frame', () => {
  it('renders media apply-to-track as a shared compact secondary action', async () => {
    const onApplyMediaClipVisualsToTrack = vi.fn();
    await renderHarness({ onApplyMediaClipVisualsToTrack });

    const applyButton = Array.from(container?.querySelectorAll('button') ?? []).find(
      (button) =>
        button.closest('[data-ui="video-editor.inspector.actions"]') !== null &&
        button.textContent?.includes('Применить к дорожке')
    );

    expect(container?.textContent).toContain('Вписывание');
    expect(container?.textContent).toContain('Масштаб');
    expect(applyButton).toBeDefined();
    expect(applyButton?.getAttribute('data-inspector-tone')).toBe('secondary');
    await act(async () => applyButton?.click());
    expect(onApplyMediaClipVisualsToTrack).toHaveBeenCalledWith('clip-1');
    expect(applyButton?.closest('[data-ui="video-editor.inspector.actions"]')).not.toBeNull();
  });

  it('commits media shadow intensity through the media frame controls', async () => {
    const onUpdateMediaClipShadowIntensity = vi.fn();
    const onUpdateMediaClipShadowMode = vi.fn();

    await renderHarness({
      onUpdateMediaClipShadowIntensity,
      onUpdateMediaClipShadowMode,
    });

    await act(async () =>
      container
        ?.querySelector<HTMLButtonElement>('.opacity-field button[aria-label="Тень"]')
        ?.click()
    );
    const shadowInput = container?.querySelector<HTMLInputElement>(
      '[role="spinbutton"][aria-label="Тень"]'
    );
    expect(shadowInput).toBeDefined();
    expect(container?.textContent).toContain('Тень');
    expect(container?.textContent).toContain('Режим тени');

    await act(async () => {
      shadowInput!.focus();
      setInputValue(shadowInput!, '42');
    });
    await act(async () => {
      shadowInput!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });

    expect(onUpdateMediaClipShadowIntensity).toHaveBeenCalledWith('clip-1', 42);

    await act(async () => {
      const glow = Array.from(
        container?.querySelectorAll<HTMLButtonElement>(
          '[role="group"][aria-label="Режим тени"] button'
        ) ?? []
      ).find((option) => option.textContent?.includes('Свечение'));
      expect(glow).toBeDefined();
      glow?.click();
    });

    expect(onUpdateMediaClipShadowMode).toHaveBeenCalledWith('clip-1', VideoMediaShadowMode.GLOW);
    expect(
      container?.querySelector('[data-ui="shared.ui.compact-inspector.select-field"]')
    ).not.toBeNull();
  });
});

describe('workspace-sidebar/selection/media-frame disabled state', () => {
  it('keeps media shadow mode controls disabled for locked tracks', async () => {
    await renderHarness({}, true);

    const choices = [
      ...container!.querySelectorAll<HTMLButtonElement>(
        '[role="group"][aria-label="Режим тени"] button'
      ),
    ];
    expect(choices).toHaveLength(2);
    expect(choices.every((button) => button.disabled)).toBe(true);
  });
});

it('applies a framing preset with one command and keeps exact controls folded', async () => {
  const onUpdateMediaClipFitMode = vi.fn();
  await renderHarness({ onUpdateMediaClipFitMode });
  const preset = container?.querySelector<HTMLButtonElement>(
    '[data-ui="video-editor.framing-presets"] button[aria-label="На фоне"]'
  );
  expect(preset).not.toBeNull();
  await act(async () => preset?.click());
  expect(onUpdateMediaClipFitMode).toHaveBeenCalledExactlyOnceWith(
    'clip-1',
    VideoMediaFitMode.CONTAIN,
    88
  );
  expect(container?.querySelector('details')?.open).toBe(false);
});

it('cancels a pending favicon when selection changes to another clip with the same URL', async () => {
  let finish: ((icon: string) => void) | undefined;
  vi.mocked(acquireWindowHeaderFavicon).mockImplementation(
    () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      })
  );
  const onUpdateMediaClipWindowHeader = vi.fn();
  const first = {
    ...createClip(),
    windowHeader: { ...DEFAULT_WINDOW_HEADER, faviconEnabled: true, url: 'https://example.org' },
  };
  await renderHarness({ onUpdateMediaClipWindowHeader }, false, first);
  const address = container!.querySelector<HTMLInputElement>('input[placeholder="example.com"]')!;
  await act(async () => setInputValue(address, 'https://other.example.org'));
  await act(async () => address.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));

  expect(acquireWindowHeaderFavicon).toHaveBeenCalledOnce();
  const signal = vi.mocked(acquireWindowHeaderFavicon).mock.calls[0]?.[1];
  expect(signal?.aborted).toBe(false);
  await renderHarness({ onUpdateMediaClipWindowHeader }, false, { ...first, id: 'clip-2' });
  expect(signal?.aborted).toBe(true);
  await act(async () => {
    finish?.('data:image/png;base64,late-icon');
  });
  expect(onUpdateMediaClipWindowHeader).toHaveBeenCalledTimes(1);
});

it.each(['VIDEO', 'IMAGE'] as const)(
  'edits dormant %s shadow color through the shared field and cancels without a command',
  async (type) => {
    const clip = type === 'IMAGE' ? { ...createClip(), type: 'IMAGE' as const } : createClip();
    const onUpdateMediaClipShadowColor = vi.fn();
    const onRememberRecentColor = vi.fn(async () => {});
    await renderHarness(
      {
        onUpdateMediaClipShadowColor,
        onRememberRecentColor,
        recentColors: ['#abcdef'],
      },
      false,
      clip
    );
    const trigger = () =>
      container!.querySelector<HTMLButtonElement>(
        '[data-ui="video-editor.media-shadow"] [data-ui="shared.ui.color-selector.value-trigger"]'
      )!;
    await act(async () => trigger().click());
    let input = container!.querySelector<HTMLInputElement>('input[aria-label="Цвет тени"]')!;
    await act(async () => {
      setInputValue(input, '#00ff00');
    });
    await act(async () =>
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    );
    expect(onUpdateMediaClipShadowColor).not.toHaveBeenCalled();
    expect(onRememberRecentColor).not.toHaveBeenCalled();
    await act(async () => trigger().click());
    input = container!.querySelector<HTMLInputElement>('input[aria-label="Цвет тени"]')!;
    await act(async () => {
      setInputValue(input, '#12abef');
    });
    await act(async () =>
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    );
    expect(onUpdateMediaClipShadowColor).toHaveBeenCalledExactlyOnceWith('clip-1', '#12abef');
    expect(onRememberRecentColor).toHaveBeenCalledExactlyOnceWith('#12abef');
    await renderHarness({ onUpdateMediaClipShadowColor }, true, clip);
    expect(
      container!.querySelector(
        '[data-ui="video-editor.media-shadow"] [data-ui="shared.ui.color-selector.value-trigger"]'
      )
    ).toBeNull();
  }
);

it('commits the shared radius row and preserves fine authored values on unchanged Enter', async () => {
  const onEditMediaClip = vi.fn();
  await renderHarness({ onEditMediaClip }, false, { ...createClip(), windowCornerRadius: 12.345 });
  const label = Array.from(container!.querySelectorAll('input')).find(
    (input) => input.getAttribute('aria-label') === 'Скругление углов'
  );
  expect(label).toBeDefined();
  const row = label!.closest('[data-ui="shared.ui.compact-inspector.numeric-row"]')!;
  expect(row.querySelector('input[type="range"]')).toBeNull();
  expect(row.querySelectorAll('[data-stepper-placement="sides"] button')).toHaveLength(2);
  await act(async () => {
    label!.focus();
    label!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(onEditMediaClip.mock.calls.every(([, edit]) => edit.radius === 12.345)).toBe(true);
  onEditMediaClip.mockClear();
  await act(async () => {
    setInputValue(label!, '24');
    label!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(onEditMediaClip).toHaveBeenCalledWith('clip-1', {
    kind: 'window-corner-radius',
    radius: 24,
  });
  await renderHarness({ onEditMediaClip }, true);
  const locked = Array.from(container!.querySelectorAll('input')).find(
    (input) => input.getAttribute('aria-label') === 'Скругление углов'
  );
  expect(locked?.disabled).toBe(true);
});

it('offers scalar padding and preserves unchanged rounded geometry', async () => {
  const clip = createClip();
  const onEditMediaClip = vi.fn();
  await renderHarness({ onEditMediaClip }, false, clip);
  const input =
    container!.querySelector<HTMLInputElement>('input[aria-label="Отступ"]') ??
    container!.querySelector<HTMLInputElement>('input[aria-label="Padding"]');
  expect(input).toBeTruthy();
  await act(async () => {
    input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(onEditMediaClip).not.toHaveBeenCalled();
  await act(async () => {
    setInputValue(input!, '40');
  });
  await act(async () => {
    input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(onEditMediaClip).toHaveBeenLastCalledWith(clip.id, { kind: 'padding', padding: 40 });
});

it.each([
  { locked: false, padding: 40 },
  { locked: true, padding: 40 },
  { locked: false, padding: 4096 },
])(
  'exposes a quiet explicit restore action for retained framing %j',
  async ({ locked, padding }) => {
    const onEditMediaClip = vi.fn();
    const clip = { ...createClip(), rememberedWindowLayout: { padding, windowCornerRadius: 18 } };
    await renderHarness({ onEditMediaClip }, locked, clip);
    const restore = [...container!.querySelectorAll('button')].find((button) =>
      button.textContent?.includes(translate('gallery.videoReview.windowLayoutRestore'))
    )!;
    expect(restore).toBeDefined();
    expect(restore.disabled).toBe(locked);
    await act(async () => restore.click());
    if (restore.disabled) expect(onEditMediaClip).not.toHaveBeenCalled();
    else
      expect(onEditMediaClip).toHaveBeenCalledExactlyOnceWith(clip.id, {
        kind: 'window-layout-restore',
      });
    if (padding === 4096)
      expect(restore.title).toBe(translate('gallery.videoReview.windowLayoutFitCanvas'));
  }
);

it('opens local cursor fields without Gallery and respects track locks when adding a motion', async () => {
  const onEditMediaClip = vi.fn();
  await renderHarness({ onEditMediaClip }, true);
  const summary = [...container!.querySelectorAll('summary')].find((item) =>
    item.textContent?.includes(translate('gallery.videoReview.cursorMotionTrack'))
  )!;
  await act(async () => summary.click());
  const add = () =>
    [
      ...container!.querySelectorAll<HTMLButtonElement>(
        '[data-ui="video-editor.source-cursor"] button'
      ),
    ].find((item) => item.textContent?.includes(translate('gallery.videoReview.cursorMotionAdd')))!;
  expect(add().disabled).toBe(true);
  await act(async () => add().click());
  expect(onEditMediaClip).not.toHaveBeenCalled();
  await renderHarness({ onEditMediaClip }, false);
  await act(async () => add().click());
  expect(onEditMediaClip).toHaveBeenCalledWith(
    'clip-1',
    expect.objectContaining({
      kind: 'source-cursor',
      sourceInstanceId: 'clip-1',
      value: expect.objectContaining({
        cursorMotions: [expect.objectContaining({ inherit: { appearance: true } })],
      }),
    })
  );
});

vi.mock('../../../../../features/video/project/cursor-motion/paint', () => ({
  appleCursorDataUrl: () => 'data:image/png;base64,cursor',
}));
