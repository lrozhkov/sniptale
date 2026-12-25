// @vitest-environment jsdom
import * as waveform from '../../workflows/video-review/waveform';
import * as bytes from '../../workflows/video-review/asset-bytes';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AudioTakeLevelFields } from '../../ui/audio/take-fields';
import { ReviewOriginalAudioInspector } from './original-audio-inspector';
import { ReviewSceneAudio } from './scene-inspector';
import { ReviewAudioClipEditor, ReviewAudioInspectorSection } from './audio-editor';
import { createQuickEditAudioClip } from '../../features/video/review/advanced/audio';
import type { QuickEditAudioClip } from '../../features/video/review/advanced/types';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { ReviewIntervalMap } from './interval-timing';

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
  expect(onPatch).toHaveBeenCalledWith({ volume: 0 });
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
  expect(patchClip).toHaveBeenCalledWith('voiceover', 'voice', { volume: 0 });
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
  'sets %s clip volume to zero from its shared Mute action',
  (lane) => {
    const clip = createQuickEditAudioClip({
      id: 'mute',
      assetId: 'asset:mute',
      timelineStart: 0,
      duration: 2,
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
    const mute = host.querySelector<HTMLButtonElement>(
      '[aria-label="gallery.videoReview.audioClipMute"]'
    )!;
    expect(mute.disabled).toBe(false);
    act(() => mute.click());
    expect(onPatch).toHaveBeenCalledWith({ volume: 0 });
    act(() =>
      root.render(
        <ReviewAudioClipEditor
          clip={{ ...clip, volume: 0 }}
          lane={lane}
          busy={false}
          onPatch={onPatch}
          onDelete={onDelete}
        />
      )
    );
    expect(
      host.querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.audioClipMute"]')!
        .disabled
    ).toBe(true);
  }
);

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
  click('gainNext');
  const field = host.querySelector<HTMLInputElement>(
    'input[aria-label="gallery.videoReview.gainLevel"]'
  )!;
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
  act(() =>
    host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-animation"]')!.click()
  );
  act(() => button('beatAdd').click());
  expect(onPatch).toHaveBeenLastCalledWith({ beatMarkers: [3.5] });
  show(1.75, [3.5]);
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
