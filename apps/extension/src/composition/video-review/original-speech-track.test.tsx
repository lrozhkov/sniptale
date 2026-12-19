// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { ReviewOriginalSpeech } from '../../features/video/review/original-speech';

it('keeps admitted alpha speech metadata without an additional playback lane', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { ReviewAudioTrack } = await import('./audio-track');
  const host = document.createElement('div');
  const root = createRoot(host);
  const speech: ReviewOriginalSpeech = {
    enabled: false,
    transcript: {
      version: 1,
      phrases: [],
      replacements: [
        {
          id: 'accepted',
          phraseId: 'phrase',
          revision: 0,
          start: 1,
          end: 2,
          assetId: 'project-asset:audio',
          duration: 1,
          enabled: true,
          originalVolume: 0,
          text: 'Retained speech',
          textSignature: 'signature',
          profile: { modelId: 'model', voiceId: 'voice', responseFormat: 'wav' },
        },
      ],
    },
  };
  const render = () =>
    act(() =>
      root.render(
        <ReviewAudioTrack
          duration={10}
          selectedId={null}
          busy={false}
          audio={{
            original: { volume: 1, muted: false },
            music: [],
            voiceover: [],
            originalSpeech: speech,
          }}
          hasOriginalAudio={false}
          showAddedAudio={false}
          onSelect={vi.fn()}
          onMoveClip={vi.fn()}
          onTrimClip={vi.fn()}
          onOriginal={vi.fn()}
          onImportFile={vi.fn()}
        />
      )
    );
  try {
    const before = structuredClone(speech);
    render();
    expect(host.querySelector('[data-ui="gallery.videoReview.revoiceTrack"]')).toBeNull();
    expect(speech).toEqual(before);
    expect(speech.transcript.replacements).toHaveLength(1);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('shows crossed-out captions icon when off and regular icon when on while preserving action and hint', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { ReviewTextTrack } = await import('./original-speech-track');
  const { createReviewCaptionSettings } = await import('../../features/video/review/text-document');
  const { createTrackProjection } = await import('./track-projection');
  const { translate } = await import('../../platform/i18n');
  const host = document.createElement('div');
  const root = createRoot(host);
  const onToggleCaptions = vi.fn();
  const projection = createTrackProjection(10, []);
  const textDocument = { version: 1 as const, fragments: [] };
  const render = (enabled: boolean) => {
    const editor = {
      document: textDocument,
      projection,
      sourceInterval: (fragment: { start: number; end: number }) => ({
        start: fragment.start,
        end: fragment.end,
      }),
      captions: { ...createReviewCaptionSettings(), enabled },
      change: vi.fn(),
    } as unknown as Parameters<typeof ReviewTextTrack>[0]['editor'];
    act(() =>
      root.render(
        <ReviewTextTrack
          editor={editor}
          busy={false}
          onSelect={vi.fn()}
          onToggleCaptions={onToggleCaptions}
        />
      )
    );
  };
  try {
    render(false);
    const button = host.querySelector<HTMLButtonElement>(
      `button[aria-label="${translate('gallery.videoReview.captionsEnabled')}"]`
    )!;
    expect(button).not.toBeNull();
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.getAttribute('data-review-hint')).toBeTruthy();
    expect(button.querySelector('svg.lucide-captions-off')).not.toBeNull();
    expect(button.querySelector('svg.lucide-captions')).toBeNull();
    act(() => button.click());
    expect(onToggleCaptions).toHaveBeenCalledTimes(1);

    render(true);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.getAttribute('data-review-hint')).toBeTruthy();
    expect(button.querySelector('svg.lucide-captions')).not.toBeNull();
    expect(button.querySelector('svg.lucide-captions-off')).toBeNull();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
