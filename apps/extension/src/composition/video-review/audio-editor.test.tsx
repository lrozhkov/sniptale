// @vitest-environment jsdom
import * as waveform from '../../workflows/video-review/waveform';
import * as bytes from '../../workflows/video-review/asset-bytes';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AudioTakeLevelFields } from '../../ui/audio/take-fields';
import { createAudioEffectInstance } from '../../features/video/audio/effects/catalog';
import { ReviewOriginalAudioInspector } from './original-audio-inspector';
import { ReviewSceneAudio } from './scene-inspector';
import { ReviewAudioClipEditor, ReviewAudioInspectorSection } from './audio-editor';
import { createQuickEditAudioClip } from '../../features/video/review/advanced/audio';
import type { QuickEditAudioClip } from '../../features/video/review/advanced/types';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { ReviewIntervalMap } from './interval-timing';
import { ReviewInspectorPresentation } from './inspector-sections';

vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) =>
    ({
      'gallery.videoReview.intervalSeconds': '{value} s',
      'shared.ui.numericDecrease': '{field} decrease',
      'shared.ui.numericIncrease': '{field} increase',
      'shared.ui.numericSliderLabel': '{field} range',
    })[key] ?? key,
}));

let root: Root;
let host: HTMLDivElement;

const onPatch = vi.fn((_patch: Partial<Omit<QuickEditAudioClip, 'id' | 'assetId'>>) => undefined);
const onDelete = vi.fn();

const setValue = (input: HTMLInputElement, value: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  onPatch.mockClear();
  onDelete.mockClear();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const renderEditor = (clip: QuickEditAudioClip) => {
  act(() => {
    root.render(
      <ReviewAudioClipEditor clip={clip} busy={false} onPatch={onPatch} onDelete={onDelete} />
    );
  });
  const field = (key: string) =>
    host.querySelector<HTMLInputElement>(`input[aria-label="gallery.videoReview.${key}"]`)!;
  return { field };
};

it('shows held Music source placement and its audible duration after Cut', async () => {
  const map = buildReviewTimeMap(10, [
    { id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
  ]);
  const clip: QuickEditAudioClip = {
    ...createQuickEditAudioClip({
      id: 'held',
      assetId: 'asset',
      timelineStart: 3,
      duration: 4,
      endMax: 10,
    }),
    timeDomain: 'result',
    freezePlacement: [{ start: 3, end: 7, offset: 0, rate: 1 }],
  };
  await act(async () =>
    root.render(
      <ReviewIntervalMap value={map}>
        <ReviewAudioClipEditor
          clip={clip}
          lane="music"
          busy={false}
          onPatch={onPatch}
          onDelete={onDelete}
        />
      </ReviewIntervalMap>
    )
  );
  const range = host.querySelector('[data-ui="gallery.videoReview.intervalRange"]')!;
  expect(range.getAttribute('title')).toBe('gallery.videoReview.sourceInterval: 3.0 – 7.0');
  expect(
    host.querySelector('[data-ui="gallery.videoReview.intervalResult"]')?.textContent
  ).toContain('3 s');
});

it('patches volume and fades from numeric fields', () => {
  const clip = createQuickEditAudioClip({
    id: 'a1',
    assetId: 'asset:1',
    timelineStart: 1,
    duration: 2,
    endMax: 10,
  });
  const { field } = renderEditor(clip);
  setValue(field('audioClipVolume'), '');
  expect(onPatch).not.toHaveBeenCalled();
  setValue(field('audioClipVolume'), '150');
  act(() => field('audioClipVolume').dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(onPatch).toHaveBeenCalledWith({ volume: 1.5 });
  act(() =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-audio-fades"]')!.click()
  );
  setValue(field('audioFadeIn'), '0.5');
  act(() => field('audioFadeIn').dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(onPatch).toHaveBeenCalledWith({ fadeIn: 0.5 });
  setValue(field('audioFadeOut'), '0.3');
  act(() => field('audioFadeOut').dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(onPatch).toHaveBeenCalledWith({ fadeOut: 0.3 });
});

it('keeps track mute and inspector mute actions available and deletes the clip', async () => {
  const clip = createQuickEditAudioClip({
    id: 'a1',
    assetId: 'asset:1',
    timelineStart: 1,
    duration: 2,
    endMax: 10,
  });
  renderEditor(clip);
  expect(host.querySelector('[aria-label="gallery.videoReview.audioClipMute"]')).not.toBeNull();
  expect(onPatch).not.toHaveBeenCalled();
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.audioClipMute"]')!
      .click()
  );
  expect(onPatch).toHaveBeenCalledWith({ muted: true });
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.audioClipDelete"]')!
      .click()
  );
  expect(onDelete).toHaveBeenCalled();
});

it('binds inspector actions to the selected lane without duplicating its heading', async () => {
  const clip = createQuickEditAudioClip({
    id: 'a1',
    assetId: 'asset:1',
    timelineStart: 1,
    duration: 2,
    endMax: 10,
  });
  const patchClip = vi.fn();
  const removeClip = vi.fn();
  const audio = { selected: { lane: 'voiceover' as const, clip }, patchClip, removeClip };
  act(() => {
    root.render(<ReviewAudioInspectorSection audio={audio as never} busy={false} />);
  });
  const editor = host.querySelector('[data-ui="gallery.videoReview.audioInspector"]')!;
  expect(editor!.textContent).toContain('gallery.videoReview.interval');
  expect(editor!.textContent).not.toContain('gallery.videoReview.audioVoiceover');
  expect(host.querySelector('[aria-label="gallery.videoReview.audioClipMute"]')).not.toBeNull();
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.audioClipDelete"]')!
      .click()
  );
  expect(removeClip).toHaveBeenCalledWith('voiceover', 'a1');
  const musicAudio = { selected: { lane: 'music' as const, clip }, patchClip, removeClip };
  act(() => root.render(<ReviewAudioInspectorSection audio={musicAudio as never} busy={false} />));
  const role = editor.querySelector<HTMLButtonElement>(
    '[aria-label="gallery.videoReview.audioRole"]'
  )!;
  expect(role.textContent).toContain('gallery.videoReview.audioMusic');
  expect(editor.textContent?.split('gallery.videoReview.audioMusic')).toHaveLength(2);
  expect(host.querySelector('[aria-label="gallery.videoReview.audioClipMute"]')).not.toBeNull();
  expect(patchClip).not.toHaveBeenCalled();
  await act(async () => role.click());
  const effect = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (item) => item.textContent === 'gallery.videoReview.audioSfx'
  )!;
  await act(async () => effect.click());
  expect(patchClip).toHaveBeenCalledWith('music', 'a1', { role: 'sfx' });
  const binding = editor.querySelector<HTMLElement>(
    '[role="group"][aria-label="gallery.videoReview.audioBinding"]'
  )!;
  const recording = binding.querySelector<HTMLButtonElement>(
    'button[aria-label="gallery.videoReview.bindRecording"]'
  )!;
  expect(recording.getAttribute('aria-pressed')).toBe('true');
  const timeline = binding.querySelector<HTMLButtonElement>(
    'button[aria-label="gallery.videoReview.bindTimeline"]'
  )!;
  await act(async () => timeline.click());
  expect(patchClip).toHaveBeenCalledWith('music', 'a1', { binding: 'timeline' });
  act(() =>
    root.render(<ReviewAudioInspectorSection audio={{ selected: null } as never} busy={false} />)
  );
  expect(host.querySelector('[data-ui="gallery.videoReview.audioInspector"]')).toBeNull();
});

it('keeps voiceover controls available under Cut without showing a cut overlap notice', () => {
  const clip = createQuickEditAudioClip({
    id: 'voice',
    assetId: 'voice-asset',
    timelineStart: 1,
    duration: 4,
    endMax: 10,
  });
  const patchClip = vi.fn();
  const removeClip = vi.fn();
  act(() =>
    root.render(
      <ReviewAudioInspectorSection
        audio={
          {
            selected: { lane: 'voiceover' as const, clip, cutSuppressed: true },
            patchClip,
            removeClip,
          } as never
        }
        busy={false}
      />
    )
  );
  expect(host.querySelector('[role="status"]')).toBeNull();
  expect(host.textContent).not.toContain('gallery.videoReview.voiceoverCut');
  const mute = host.querySelector<HTMLButtonElement>(
    '[aria-label="gallery.videoReview.audioClipMute"]'
  )!;
  expect(mute).not.toBeNull();
  expect(mute.disabled).toBe(false);
  act(() => mute.click());
  expect(patchClip).toHaveBeenCalledWith('voiceover', 'voice', { muted: true });
  expect(removeClip).not.toHaveBeenCalled();
});

it('keeps long fades available through the exact time fields', () => {
  const clip = createQuickEditAudioClip({
    id: 'music',
    assetId: 'long-music',
    timelineStart: 0,
    duration: 120,
    endMax: 120,
  });
  renderEditor(clip);
  act(() =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-audio-fades"]')!.click()
  );
  expect(host.querySelector('input[type="range"]')).toBeNull();
  expect(
    host.querySelector('button[aria-label="gallery.videoReview.audioFadeOut increase"]')
  ).not.toBeNull();
  const fade = host.querySelector<HTMLInputElement>(
    '[aria-label="gallery.videoReview.audioFadeOut"]'
  )!;
  act(() => setValue(fade, '20'));
  act(() => fade.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(onPatch).toHaveBeenLastCalledWith({ fadeOut: 20 });
});

it.each(['voiceover', 'music'] as const)('exposes an independent tempo only for %s', (lane) => {
  const clip = createQuickEditAudioClip({
    id: 'tempo',
    assetId: 'asset',
    timelineStart: 1,
    duration: 4,
    endMax: 12,
  });
  act(() =>
    root.render(
      <ReviewAudioClipEditor
        clip={clip}
        lane={lane}
        busy={false}
        onPatch={onPatch}
        onDelete={onDelete}
      />
    )
  );
  const field = host.querySelector<HTMLInputElement>(
    '[aria-label="gallery.videoReview.voiceoverTempo"]'
  );
  if (lane === 'music') {
    expect(field).toBeNull();
    return;
  }
  expect(field?.value).toBe('1');
  act(() => setValue(field!, '2'));
  act(() => field!.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(onPatch).toHaveBeenLastCalledWith({ tempo: 2 });
  // A controlled consumer echoes the accepted value before the next gesture.
  act(() =>
    root.render(
      <ReviewAudioClipEditor
        clip={{ ...clip, tempo: 2 }}
        lane={lane}
        busy={false}
        onPatch={onPatch}
        onDelete={onDelete}
      />
    )
  );
  act(() => setValue(field!, '1'));
  act(() => field!.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(onPatch).toHaveBeenLastCalledWith({ tempo: 1 });
});

it('bounds a short audio fade to its duration', () => {
  const clip = createQuickEditAudioClip({
    id: 'short',
    assetId: 'music',
    timelineStart: 0,
    duration: 2,
    endMax: 2,
  });
  const { field } = renderEditor(clip);
  act(() =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-audio-fades"]')!.click()
  );
  setValue(field('audioFadeIn'), '12');
  act(() => field('audioFadeIn').dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(onPatch).toHaveBeenLastCalledWith({ fadeIn: 2 });
});

it.each(['voiceover', 'music'] as const)(
  'restores the %s clip level after muting, selecting another clip and returning',
  (lane) => {
    let clip = {
      ...createQuickEditAudioClip({
        id: 'mute',
        assetId: 'asset:mute',
        timelineStart: 0,
        duration: 2,
        endMax: 10,
      }),
      volume: 0.37,
    };
    const patchClip = vi.fn((_lane: string, _id: string, patch: Partial<QuickEditAudioClip>) => {
      clip = { ...clip, ...patch };
    });
    const select = (current: QuickEditAudioClip) => {
      const selected = { lane, clip: current, cutSuppressed: false };
      const audio = { selected, patchClip, removeClip: vi.fn() };
      act(() => root.render(<ReviewAudioInspectorSection audio={audio} busy={false} />));
    };
    const button = (label: string) =>
      host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
    const action = 'gallery.videoReview.audioClipMute';
    select(clip);
    expect(button(action).disabled).toBe(false);
    act(() => button(lane === 'music' ? action : 'gallery.preview.player.mute').click());
    expect(patchClip).toHaveBeenCalledOnce();
    expect(patchClip).toHaveBeenCalledWith(lane, 'mute', { muted: true });

    select({ ...clip, id: 'other', muted: false, volume: 1 });
    select(clip);
    expect(button(action).disabled).toBe(true);
    expect(button('gallery.preview.player.unmute').getAttribute('aria-pressed')).toBe('true');
    const volume = host.querySelector<HTMLInputElement>(
      'input[aria-label="gallery.videoReview.audioClipVolume"]'
    )!;
    const mixer = volume.closest('[data-ui="gallery.videoReview.disclosure"]')!;
    const disclosure = mixer.querySelector('details')!;
    const level = () => disclosure.querySelector('.sniptale-disclosure-value')?.textContent;
    expect(disclosure.getAttribute('data-summary-layout')).toBe('inline');
    expect(disclosure.querySelector('.sniptale-disclosure-label')?.textContent).toBe(
      'videoEditor.sidebar.audioClipLabel'
    );
    expect(level()).toBe('37%');
    act(() => {
      disclosure.open = false;
      disclosure.dispatchEvent(new Event('toggle'));
    });
    expect(disclosure.open).toBe(false);
    expect(level()).toBe('37%');
    act(() => button('gallery.preview.player.unmute').click());
    expect(patchClip).toHaveBeenCalledTimes(2);
    expect(clip).toMatchObject({ muted: false, volume: 0.37 });
    select(clip);
    expect(volume.value).toBe('37');
    expect(disclosure.open).toBe(false);
    expect(level()).toBe('37%');
    expect(button('gallery.preview.player.mute').getAttribute('aria-pressed')).toBe('false');
  }
);

it('restores a user-entered zero level from the last audible level in the same clip', () => {
  const clip = createQuickEditAudioClip({
    id: 'zero',
    assetId: 'asset',
    timelineStart: 0,
    duration: 2,
    endMax: 10,
  });
  renderEditor({ ...clip, volume: 0.37 });
  renderEditor({ ...clip, volume: 0 });
  act(() =>
    host.querySelector<HTMLButtonElement>('[aria-label="gallery.preview.player.unmute"]')!.click()
  );
  expect(onPatch).toHaveBeenCalledWith({ muted: false, volume: 0.37 });
});

it('offers voiceover tempo presets without replacing an authored custom tempo', async () => {
  const clip = {
    ...createQuickEditAudioClip({
      id: 'custom',
      assetId: 'asset',
      timelineStart: 0,
      duration: 4,
      endMax: 10,
    }),
    tempo: 1.37,
  };
  act(() =>
    root.render(
      <ReviewAudioClipEditor
        clip={clip}
        lane="voiceover"
        busy={false}
        onPatch={onPatch}
        onDelete={onDelete}
      />
    )
  );
  expect(
    host.querySelector<HTMLInputElement>('[aria-label="gallery.videoReview.voiceoverTempo"]')?.value
  ).toBe('1.37');
  const trigger = host.querySelector<HTMLButtonElement>(
    'button[aria-label="gallery.videoReview.voiceoverTempoPreset"]'
  )!;
  const tempoGroup = trigger.closest('details')!;
  expect(tempoGroup.getAttribute('data-summary-layout')).toBe('inline');
  expect(tempoGroup.querySelector('.sniptale-disclosure-value')?.textContent).toBe('1.37×');
  expect(trigger.textContent).toContain('1.37×');
  await act(async () => trigger.click());
  const choices = [
    ...document.querySelectorAll<HTMLButtonElement>('[role="listbox"] [role="option"]'),
  ];
  expect(choices.map((choice) => choice.textContent)).toEqual([
    '0.5×',
    '0.75×',
    '1×',
    '1.5×',
    '2×',
    '4×',
  ]);
  expect(choices.every((choice) => choice.getAttribute('aria-selected') === 'false')).toBe(true);
  expect(onPatch).not.toHaveBeenCalled();
  await act(async () => choices[5]!.click());
  expect(onPatch).toHaveBeenLastCalledWith({ tempo: 4 });
});

it.each(['voiceover', 'music'] as const)(
  'displays %s lane gain as a scale with exact input',
  (lane) => {
    act(() =>
      root.render(
        <ReviewSceneAudio
          lane={lane}
          audio={{ original: { muted: false, volume: 1 }, voiceover: [], music: [] }}
          hasOriginalAudio
          onOriginal={vi.fn()}
          onLaneVolume={vi.fn()}
        />
      )
    );
    const label =
      lane === 'voiceover'
        ? 'gallery.videoReview.audioVoiceover'
        : 'gallery.videoReview.audioMusic';
    const dial = host.querySelector('[data-ui="shared.ui.compact-inspector.numeric-dial"]')!;
    const slider = dial.querySelector<HTMLInputElement>(
      `input[type="range"][aria-label="${label} range"]`
    );
    const exact = dial.querySelector<HTMLInputElement>(`input[type="text"][aria-label="${label}"]`);
    expect(slider?.value).toBe('100');
    expect(slider?.min).toBe('0');
    expect(slider?.max).toBe('200');
    expect(exact?.value).toBe('100');
  }
);

it('isolates voiceover and music lane mixers while keeping all active roles when unscoped', () => {
  const clip = createQuickEditAudioClip({
    id: 'a1',
    assetId: 'asset:1',
    timelineStart: 0,
    duration: 4,
    endMax: 10,
  });
  const audio = {
    original: { muted: false, volume: 1 },
    voiceover: [{ ...clip, id: 'vo' }],
    music: [
      { ...clip, id: 'm', role: 'music' as const },
      { ...clip, id: 'fx', role: 'sfx' as const },
      { ...clip, id: 'bg', role: 'ambience' as const },
    ],
  };
  const visibleInputs = (lane: 'original' | 'voiceover' | 'music' | undefined) => {
    act(() =>
      root.render(
        <ReviewSceneAudio
          lane={lane}
          audio={audio}
          hasOriginalAudio
          onOriginal={vi.fn()}
          onLaneVolume={vi.fn()}
        />
      )
    );
    return Array.from(host.querySelectorAll<HTMLInputElement>('input[type="text"]')).map((input) =>
      input.getAttribute('aria-label')
    );
  };
  expect(visibleInputs(undefined)).toEqual([
    'gallery.videoReview.audioOriginal',
    'gallery.videoReview.audioVoiceover',
    'gallery.videoReview.audioMusic',
    'gallery.videoReview.audioSfx',
    'gallery.videoReview.audioAmbience',
  ]);
  expect(visibleInputs('original')).toEqual(['gallery.videoReview.audioOriginal']);
  expect(visibleInputs('voiceover')).toEqual(['gallery.videoReview.audioVoiceover']);
  expect(visibleInputs('music')).toEqual([
    'gallery.videoReview.audioMusic',
    'gallery.videoReview.audioSfx',
    'gallery.videoReview.audioAmbience',
  ]);
});

it.each(['voiceover', 'music'] as const)('separates processing from %s level fields', (lane) => {
  const clip = createQuickEditAudioClip({
    id: 'effects',
    assetId: 'asset',
    timelineStart: 0,
    duration: 4,
    endMax: 10,
  });
  act(() =>
    root.render(
      <ReviewAudioClipEditor
        clip={clip}
        lane={lane}
        busy={false}
        onPatch={onPatch}
        onDelete={onDelete}
      />
    )
  );
  expect(host.querySelector('[data-ui="audio.processing-fields"]')).toBeNull();
  act(() =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-audio-effects"]')!.click()
  );
  expect(host.querySelector('[data-ui="audio.processing-fields"]')).not.toBeNull();
  expect(host.querySelector('input[aria-label="gallery.videoReview.audioClipVolume"]')).toBeNull();
  act(() =>
    host.querySelector<HTMLButtonElement>('[aria-label="audioProcessing.denoise"]')!.click()
  );
  expect(onPatch).toHaveBeenLastCalledWith({
    audioProcessing: expect.objectContaining({
      denoise: expect.objectContaining({ enabled: true }),
    }),
  });
});

it('keeps bypass and clear in the closed audio group header and preserves the chain on bypass', async () => {
  const clip = createQuickEditAudioClip({
    id: 'effects',
    assetId: 'asset',
    timelineStart: 0,
    duration: 4,
    endMax: 10,
  });
  const effect = createAudioEffectInstance('eq', 'b1b80118-71a9-4e59-89d2-a95ba0139aa1');
  const chain = { version: 1 as const, bypassed: false, effects: [effect] };
  const show = (audioProcessing: typeof chain, busy = false) =>
    act(async () =>
      root.render(
        <ReviewAudioClipEditor
          clip={{ ...clip, audioProcessing }}
          lane="voiceover"
          busy={busy}
          onPatch={onPatch}
          onDelete={onDelete}
        />
      )
    );
  await show(chain);
  act(() =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-audio-effects"]')!.click()
  );
  const panel = host.querySelector('[data-section="audio-effects"]')!;
  const header = panel.querySelector('.sniptale-disclosure-header')!;
  const button = (key: string) =>
    header.querySelector<HTMLButtonElement>(`button[aria-label="audioProcessing.${key}"]`)!;
  expect(
    panel.querySelectorAll('[role="switch"][aria-label="audioProcessing.title"]')
  ).toHaveLength(1);
  expect(panel.querySelector('[data-ui="audio.processing-fields"]')?.textContent).not.toContain(
    'audioProcessing.title'
  );
  const disclosure = header.querySelector('details')!;
  act(() => {
    disclosure.open = false;
    disclosure.dispatchEvent(new Event('toggle'));
  });
  expect(
    panel.querySelector('[data-ui="audio.processing-fields"]')?.closest('[hidden]')
  ).not.toBeNull();
  expect(button('title').getAttribute('aria-checked')).toBe('true');
  expect(button('resetAll').querySelector('.lucide-eraser')).not.toBeNull();
  act(() => button('title').click());
  const bypassed = { ...chain, bypassed: true };
  expect(onPatch).toHaveBeenCalledExactlyOnceWith({ audioProcessing: bypassed });
  await show(bypassed);
  expect(button('title').getAttribute('aria-checked')).toBe('false');
  act(() => button('title').click());
  expect(onPatch).toHaveBeenLastCalledWith({ audioProcessing: chain });
  await show(chain, true);
  expect(button('title').disabled).toBe(true);
  expect(button('resetAll').disabled).toBe(true);
  await show(chain);
  act(() => {
    button('resetAll').focus();
    button('resetAll').click();
  });
  const cleared = { ...bypassed, effects: [] };
  expect(onPatch).toHaveBeenLastCalledWith({ audioProcessing: cleared });
  await show(cleared);
  expect(button('resetAll').disabled).toBe(true);
  expect(button('title').disabled).toBe(false);
  expect(document.activeElement).toBe(button('title'));
  expect(disclosure.open).toBe(false);
});

it('keeps original gain and mute recovery hints while timeline owns range bounds', () => {
  const patchOriginal = vi.fn();
  act(() =>
    root.render(
      <ReviewOriginalAudioInspector
        audio={
          {
            selectedOriginal: { id: 'gain', start: 1, end: 3, volume: 0.5 },
            patchOriginal,
            removeOriginal: vi.fn(),
          } as never
        }
        duration={10}
        speedMuted
        originalMuted
      />
    )
  );
  expect(host.querySelector('[aria-label="gallery.videoReview.rangeStart"]')).toBeNull();
  expect(host.querySelector('[aria-label="gallery.videoReview.rangeEnd"]')).toBeNull();
  expect(host.textContent).toContain('gallery.videoReview.audioRangeSpeedHint');
  expect(host.textContent).toContain('gallery.videoReview.originalAudioMutedHint');
  const volume = host.querySelector<HTMLInputElement>(
    'input[aria-label="gallery.videoReview.volume"]'
  )!;
  act(() => setValue(volume, '120'));
  act(() => volume.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(patchOriginal).toHaveBeenCalledWith('gain', { volume: 1.2 });
});

it('retains combined level and processing fields for consumers that do not opt into sections', () => {
  const clip = createQuickEditAudioClip({
    id: 'legacy',
    assetId: 'asset',
    timelineStart: 0,
    duration: 4,
    endMax: 10,
  });
  act(() =>
    root.render(<AudioTakeLevelFields clip={clip} disabled={false} showTempo onPatch={onPatch} />)
  );
  expect(host.querySelector('[aria-label="gallery.videoReview.audioClipVolume"]')).not.toBeNull();
  expect(host.querySelector('[data-ui="audio.processing-fields"]')).not.toBeNull();
  expect(host.querySelector('[data-ui="shared.ui.compact-inspector.segmented-row"]')).toBeNull();
});

it.each(['voiceover', 'music'] as const)(
  'applies a catalog effect to the %s clip only after confirmation',
  async (lane) => {
    const clip = createQuickEditAudioClip({
      id: 'a1',
      assetId: 'asset:1',
      timelineStart: 1,
      duration: 2,
      endMax: 10,
    });
    const patchClip = vi.fn();
    const audio = { selected: { lane, clip }, patchClip, removeClip: vi.fn() };
    await act(async () => {
      root.render(<ReviewAudioInspectorSection audio={audio as never} busy={false} />);
    });
    const button = (label: string) =>
      host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
    act(() =>
      host
        .querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-audio-effects"]')!
        .click()
    );
    act(() => button('audioProcessing.addEffect').click());
    const effect = host.querySelector<HTMLButtonElement>('[data-preset-value="delay"]')!;
    act(() => effect.click());
    expect(patchClip).not.toHaveBeenCalled();
    act(() => button('gallery.videoReview.presetDrawerApply').click());
    expect(patchClip).toHaveBeenCalledOnce();
    expect(patchClip).toHaveBeenCalledWith(lane, clip.id, {
      audioProcessing: {
        version: 1,
        bypassed: false,
        effects: [expect.objectContaining({ kind: 'delay', enabled: true })],
      },
    });
  }
);

it('creates file points from speech, selects the next point and edits its level', async () => {
  const { createQuickEditAdvancedState } =
    await import('../../features/video/review/advanced/defaults');
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks.audio = true;
  const clip = createQuickEditAudioClip({
    id: 'm',
    assetId: 'music',
    timelineStart: 0,
    duration: 5,
    endMax: 10,
  });
  advanced.audio.music = [clip];
  const show = () =>
    act(() =>
      root.render(
        <ReviewAudioClipEditor
          lane="music"
          advanced={advanced}
          clip={clip}
          busy={false}
          onPatch={onPatch}
          onDelete={onDelete}
        />
      )
    );
  const click = (key: string) =>
    act(() =>
      host
        .querySelector<HTMLButtonElement>(
          'button[aria-label="gallery.videoReview.' +
            key +
            '"],button[title="gallery.videoReview.' +
            key +
            '"]'
        )!
        .click()
    );
  show();
  act(() =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-animation"]')!.click()
  );
  click('gainDuck');
  expect(host.textContent).toContain('gallery.videoReview.gainNoVoice');
  expect(onPatch).not.toHaveBeenCalled();
  advanced.audio.voiceover = [{ ...clip, id: 'speech', timelineStart: 1, duration: 2 }];
  click('gainDuck');
  const gainPoints = [
    { at: 0.85, gain: 1 },
    { at: 1, gain: 0.25 },
    { at: 3, gain: 0.25 },
    { at: 3.35, gain: 1 },
  ];
  expect(onPatch).toHaveBeenCalledWith({ gainPoints });
  clip.gainPoints = gainPoints;
  show();
  expect(
    host.querySelector('[data-ui="gallery.videoReview.duckingLevels"]')?.textContent
  ).toContain('gallery.videoReview.gainMinimum');
  const curve = host.querySelector<HTMLButtonElement>(
    '[data-ui="audio.gain-curve"] button[aria-label="gallery.videoReview.gainCurve"]'
  )!;
  expect(curve.parentElement!.textContent).not.toContain('gallery.videoReview.gainCurve');
  const svg = curve.querySelector('svg')!;
  vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 100));
  curve.setPointerCapture = vi.fn();
  const drag = (name: string, y: number) =>
    act(() => {
      curve.dispatchEvent(
        new PointerEvent(name, { bubbles: true, clientX: 0, clientY: y, pointerId: 7 })
      );
    });
  const calls = onPatch.mock.calls.length;
  drag('pointerdown', 0);
  drag('pointermove', 60);
  drag('pointercancel', 60);
  expect(onPatch).toHaveBeenCalledTimes(calls);
  drag('pointerdown', 0);
  drag('pointermove', 60);
  expect(onPatch).toHaveBeenCalledTimes(calls);
  drag('pointerup', 60);
  expect(onPatch).toHaveBeenCalledTimes(calls + 1);
  expect(onPatch).toHaveBeenLastCalledWith({
    gainPoints: [{ at: 0.85, gain: 0.4 }, ...gainPoints.slice(1)],
  });
  click('gainNext');
  const field = host.querySelector<HTMLInputElement>(
    'input[aria-label="gallery.videoReview.gainLevel"]'
  )!;
  expect(field.closest('details')?.querySelector('summary')?.textContent).toContain(
    'gallery.videoReview.gainCurve · 4'
  );
  setValue(field, '40');
  act(() => field.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(onPatch).toHaveBeenLastCalledWith({
    gainPoints: [gainPoints[0], { at: 1, gain: 0.4 }, ...gainPoints.slice(2)],
  });
  click('gainRemove');
  expect(onPatch).toHaveBeenLastCalledWith({ gainPoints: [gainPoints[0], ...gainPoints.slice(2)] });
  click('gainAdd');
  expect(onPatch).toHaveBeenLastCalledWith({
    gainPoints: expect.arrayContaining([{ at: 0.925, gain: expect.closeTo(0.625) }]),
  });
});

it('keeps the active beat and gain point across tab and list changes only for the current take', () => {
  const clip = {
    ...createQuickEditAudioClip({
      id: 'm',
      assetId: 'music',
      timelineStart: 0,
      duration: 5,
      endMax: 10,
    }),
    beatMarkers: [1, 2],
    gainPoints: [
      { at: 0.5, gain: 1 },
      { at: 1.5, gain: 0.5 },
      { at: 3, gain: 1 },
    ],
  };
  const show = (mode: 'all' | 'sections', id = 'm') =>
    act(() =>
      root.render(
        <ReviewInspectorPresentation value={mode}>
          <ReviewAudioClipEditor
            key={id}
            lane="music"
            clip={{ ...clip, id }}
            busy={false}
            onPatch={onPatch}
            onDelete={onDelete}
          />
        </ReviewInspectorPresentation>
      )
    );
  const click = (selector: string) =>
    act(() => host.querySelector<HTMLButtonElement>(selector)!.click());
  const tab = (id: string) => click(`[role="tab"][aria-controls$="-${id}"]`);
  const button = (key: string) =>
    click(
      `button[title="gallery.videoReview.${key}"],button[aria-label="gallery.videoReview.${key}"]`
    );
  const checked = () => {
    expect(host.textContent).toContain('2/2');
    expect(host.textContent).toContain('2/3');
  };
  show('sections');
  tab('animation');
  button('beatNext');
  button('gainNext');
  checked();
  tab('audio');
  tab('animation');
  checked();
  show('all');
  checked();
  show('sections');
  checked();
  expect(onPatch).not.toHaveBeenCalled();
  show('all', 'another');
  expect(host.textContent).toContain('1/2');
  expect(host.textContent).toContain('1/3');
});

it('adds a beat at the trimmed 2x playhead, refuses duplicates and removes it', () => {
  const clip = {
    ...createQuickEditAudioClip({
      id: 's',
      assetId: 'song',
      duration: 4,
      timelineStart: 1,
      endMax: 12,
    }),
    sourceOffset: 2,
    tempo: 2,
  };
  const show = (resultTime: number, beatMarkers: number[]) =>
    act(() =>
      root.render(
        <ReviewAudioClipEditor
          lane="voiceover"
          clip={{ ...clip, beatMarkers }}
          resultTime={resultTime}
          busy={false}
          onPatch={onPatch}
          onDelete={onDelete}
        />
      )
    );
  const button = (key: string) =>
    host.querySelector<HTMLButtonElement>(
      'button[title="gallery.videoReview.' +
        key +
        '"],button[aria-label="gallery.videoReview.' +
        key +
        '"]'
    )!;
  show(1.75, []);
  const tab = host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-animation"]')!;
  expect(tab.getAttribute('aria-label')).toContain('gallery.videoReview.beats');
  expect(tab.getAttribute('aria-label')).toContain('gallery.videoReview.gainCurve');
  act(() => tab.click());
  act(() => button('beatAdd').click());
  expect(onPatch).toHaveBeenLastCalledWith({ beatMarkers: [3.5] });
  show(1.75, [3.5]);
  expect(button('beatAdd').closest('details')?.querySelector('summary')?.textContent).toContain(
    'gallery.videoReview.beats · 1'
  );
  expect(button('beatAdd').disabled).toBe(true);
  show(3, [3.5]);
  expect(button('beatAdd').disabled).toBe(true);
  act(() => button('beatRemove').click());
  expect(onPatch).toHaveBeenLastCalledWith({ beatMarkers: [] });
});

it('cancels a late beat proposal on Play and edits a grid only on explicit acceptance', async () => {
  const source = vi.spyOn(bytes, 'resolveReviewAssetBytes').mockResolvedValue(new Blob(['wave']));
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof waveform.analyzeBeatWindow>>>();
  const analyze = vi.spyOn(waveform, 'analyzeBeatWindow').mockReturnValueOnce(pending.promise);
  const clip = {
    ...createQuickEditAudioClip({
      id: 'm',
      assetId: 'music',
      timelineStart: 0,
      duration: 20,
      endMax: 25,
    }),
    beatMarkers: [0.5, 2, 19],
  };
  const show = (playing: boolean) =>
    act(() =>
      root.render(
        <ReviewAudioClipEditor
          lane="music"
          clip={clip}
          resultTime={1}
          playing={playing}
          busy={false}
          onPatch={onPatch}
          onDelete={onDelete}
        />
      )
    );
  const press = async (key: string) =>
    act(async () => {
      const button = Array.from(host.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('gallery.videoReview.' + key)
      );
      if (!button) throw Error(key);
      button.click();
    });
  const proposal = { start: 1, end: 17, estimate: { first: 1.25, bpm: 120, confidence: 0.98 } };
  try {
    show(false);
    act(() =>
      host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-animation"]')!.click()
    );
    await press('beatDetect');
    expect(analyze).toHaveBeenCalledOnce();
    show(true);
    expect(analyze.mock.calls[0]![3].aborted).toBe(true);
    await act(async () => pending.resolve(proposal));
    expect(host.querySelector('[data-ui="audio.beat-proposal"]')).toBeNull();
    show(false);
    analyze.mockResolvedValueOnce({ ...proposal, estimate: null }).mockResolvedValue(proposal);
    await press('beatDetect');
    expect(host.textContent).toContain('beatUnsteady');
    await press('beatDetect');
    const field = host.querySelector<HTMLInputElement>(
      'input[aria-label="gallery.videoReview.beatTempo"]'
    )!;
    setValue(field, '60');
    act(() => field.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    expect(onPatch).not.toHaveBeenCalled();
    await press('beatReplace');
    expect(onPatch).toHaveBeenCalledWith({
      beatMarkers: [0.5, ...Array.from({ length: 16 }, (_, i) => 1.25 + i), 19],
    });
  } finally {
    source.mockRestore();
    analyze.mockRestore();
  }
});
