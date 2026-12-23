// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ReviewTextVoiceGallery } from './text-voice-gallery';
import { useReviewTextVoiceOperation } from './use-text-voice';
import {
  ReviewInspectorDetailDrawer,
  ReviewPresetDrawerHost,
  ReviewPresetDrawerProvider,
} from './preset-drawer';
import { UnsupportedAudioFileError } from '../../workflows/video-review/audio-import';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import type { ReviewLocalTextVoicePreview } from '../../workflows/video-review/text-voice-local';
import type { MediaLibraryItem } from '../persistence/media-library/contracts';

const io = vi.hoisted(() => ({
  list: vi.fn(),
  views: vi.fn(),
  read: vi.fn(),
  prepare: vi.fn(),
  apply: vi.fn(),
  cleanup: vi.fn(),
}));
vi.mock('../persistence/media-library', () => ({ listMediaLibrary: io.list }));
vi.mock('../persistence/gallery-saved-views', () => ({
  listGallerySavedViews: io.views,
}));
vi.mock('../persistence/projects/library-asset-binding', () => ({
  readLibraryAudioBindingSource: io.read,
}));
vi.mock('../../workflows/video-review/text-voice-local', () => ({
  prepareReviewLocalTextVoice: io.prepare,
  applyReviewLocalTextVoice: io.apply,
}));
vi.mock('../../workflows/video-review/text-take', () => ({
  cleanupReviewTextTakePreview: io.cleanup,
}));
vi.mock('../../platform/i18n', () => ({
  formatDateTime: (value: number) => String(value),
  formatNumber: (value: number) => String(value),
  translate: (key: string) => key,
  useAppLocale: () => 'en',
}));
const item: MediaLibraryItem = {
  id: 'audio',
  kind: 'audio',
  filename: 'Speech.wav',
  originalFilename: 'Speech.wav',
  createdAt: 1,
  updatedAt: 1,
  mimeType: 'audio/wav',
  size: 10,
  width: null,
  height: null,
  duration: 2,
  source: { kind: 'project-asset', projectAssetId: 'asset' },
  tags: [],
  sourceUrl: null,
  sourceTitle: null,
  sourceFavicon: null,
  hasThumbnail: false,
};
const preview: ReviewLocalTextVoicePreview = {
  clipId: 'take',
  textSnapshot: {
    kind: 'gallery',
    textId: 'text',
    revision: 0,
    timingRevision: 0,
    text: 'Narration',
    start: 1,
    end: 2,
    timeDomain: 'result',
  },
  geometry: 'geometry',
  duration: 2,
  resultStart: 1,
  blob: new Blob(['audio']),
  url: 'blob:take',
  expiresAt: Infinity,
  filename: 'Speech.wav',
};
let host: HTMLDivElement;
let root: Root;
let pause: ReturnType<typeof vi.fn>;
let createUrl: ReturnType<typeof vi.fn<(value: Blob | MediaSource) => string>>;
let revokeUrl: ReturnType<typeof vi.fn<(value: string) => void>>;
let auditionAudio: { onended: (() => void) | null } | undefined;
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    }
  );
  pause = vi.fn();
  createUrl = vi.fn<(value: Blob | MediaSource) => string>(() => 'blob:audition');
  revokeUrl = vi.fn<(value: string) => void>();
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = createUrl;
      static revokeObjectURL = revokeUrl;
    }
  );
  vi.stubGlobal('Audio', function Audio() {
    const audio = {
      currentTime: 0,
      duration: 2,
      onended: null as (() => void) | null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      async play() {},
      pause,
    };
    auditionAudio = audio;
    return audio;
  });
  io.list.mockResolvedValue([item]);
  io.views.mockResolvedValue([]);
  io.read.mockResolvedValue({
    mediaId: 'audio',
    file: new File(['audio'], 'Speech.wav', { type: 'audio/wav' }),
  });
  io.prepare.mockResolvedValue(preview);
  io.apply.mockResolvedValue(undefined);
  io.cleanup.mockResolvedValue(undefined);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function render(options?: { scope?: string; withDetailDrawer?: boolean }) {
  const session = createVideoReviewSession({
    workspace: {
      aggregateId: 'video',
      sourceAssetId: 'source',
      formatVersion: 1,
      revision: 1,
      source: { duration: 10, width: 640, height: 360, mimeType: 'video/webm', size: 5 },
      advanced: createQuickEditAdvancedState(),
      history: [],
      cursor: 0,
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  });
  session.setAutosaveEnabled(false);
  const beforeRequest = vi.fn(async () => undefined);
  const onParentBack = vi.fn();
  const onParentRelease = vi.fn();
  function Harness({ scope }: { scope: string }) {
    const [detailOpen, setDetailOpen] = useState(true);
    const operation = useReviewTextVoiceOperation({
      access: { session, beforeRequest },
      ids: ['text'],
    });
    const body = (
      <>
        <ReviewTextVoiceGallery operation={operation} hasTake={operation.previews.length > 0} />
        <button
          aria-label="change-profile"
          onClick={() =>
            operation.changeProfile({
              modelId: 'voice',
              voiceId: 'voice',
              responseFormat: 'pcm',
            })
          }
        >
          Change profile
        </button>
        <button aria-label="apply-local" onClick={() => void operation.apply(operation.previews)}>
          Apply
        </button>
        <button aria-label="cancel-local" onClick={() => operation.cancel()}>
          Cancel
        </button>
        <span data-ui="test.previewCount">{operation.previews.length}</span>
        <span data-ui="test.acceptedCount">{operation.accepted.length}</span>
        <span data-ui="test.error">{operation.error ?? ''}</span>
      </>
    );
    if (!options?.withDetailDrawer) {
      return (
        <ReviewPresetDrawerProvider>
          <ReviewPresetDrawerHost scope={scope}>{body}</ReviewPresetDrawerHost>
        </ReviewPresetDrawerProvider>
      );
    }
    return (
      <ReviewPresetDrawerProvider>
        <ReviewPresetDrawerHost scope={scope}>
          <div data-test-inspector-base>Base</div>
          {detailOpen ? (
            <ReviewInspectorDetailDrawer
              dataUi="gallery.videoReview.textOperationDrawer"
              title="Voiceover"
              onBack={() => {
                onParentBack();
                setDetailOpen(false);
              }}
              onRelease={() => {
                onParentRelease();
                setDetailOpen(false);
              }}
            >
              {body}
            </ReviewInspectorDetailDrawer>
          ) : null}
        </ReviewPresetDrawerHost>
      </ReviewPresetDrawerProvider>
    );
  }
  const initialScope = options?.scope ?? 'text-1';
  await act(async () => root.render(<Harness scope={initialScope} />));
  await click('gallery.videoReview.textVoiceChooseAudio');
  return {
    session,
    beforeRequest,
    onParentBack,
    onParentRelease,
    setScope: async (nextScope: string) => {
      await act(async () => root.render(<Harness scope={nextScope} />));
    },
  };
}

function activeDrawer() {
  return document.querySelector<HTMLElement>('[data-ui="music.library.drawer"]');
}

async function click(label: string) {
  const button = [...document.querySelectorAll('button')].find(
    (node) => node.getAttribute('aria-label') === label
  );
  if (!button) throw new Error(`Missing ${label}`);
  await act(async () => button.click());
}

async function selectAndAdd(id: string) {
  const card = document.querySelector<HTMLButtonElement>(`[data-preset-value="${id}"]`);
  if (!card) throw new Error(`Missing card ${id}`);
  await act(async () => card.click());
  const add = document.querySelector<HTMLButtonElement>('.review-preset-footer-apply');
  if (!add) throw new Error('Missing footer add button');
  await act(async () => add.click());
}

async function cancelDrawer() {
  const cancel = [
    ...document.querySelectorAll<HTMLButtonElement>('.review-preset-footer button'),
  ].find((node) => node.textContent === 'common.actions.cancel');
  if (!cancel) throw new Error('Missing cancel button');
  await act(async () => cancel.click());
}

it('keeps the auditioned source after playback ends and the Library row is replaced', async () => {
  const auditioned = { file: new File(['A'], 'A.wav', { type: 'audio/wav' }) };
  io.read.mockResolvedValueOnce(auditioned);
  await render();
  await click('gallery.videoReview.musicPlay: Speech.wav');
  await act(async () => auditionAudio?.onended?.());
  io.read.mockResolvedValue({ file: new File(['B'], 'B.wav', { type: 'audio/wav' }) });
  await selectAndAdd('audio');
  expect(io.prepare).toHaveBeenCalledWith(
    expect.objectContaining({
      selection: { kind: 'library', id: 'audio', auditionedSource: auditioned },
    })
  );
});

it('keeps each auditioned row when another row is played', async () => {
  const first = { mediaId: 'audio', file: new File(['A'], 'A.wav') };
  const second = { mediaId: 'second', file: new File(['B'], 'B.wav') };
  io.list.mockResolvedValue([item, { ...item, id: 'second', filename: 'Other.wav' }]);
  io.read.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
  await render();
  await click('gallery.videoReview.musicPlay: Speech.wav');
  await click('gallery.videoReview.musicPlay: Other.wav');
  await selectAndAdd('audio');
  expect(io.prepare).toHaveBeenCalledWith(
    expect.objectContaining({
      selection: { kind: 'library', id: 'audio', auditionedSource: first },
    })
  );
});

it('releases audition identity on close before an unauditioned new choice', async () => {
  await render();
  await click('gallery.videoReview.musicPlay: Speech.wav');
  await cancelDrawer();
  await click('gallery.videoReview.textVoiceChooseAudio');
  await selectAndAdd('audio');
  expect(io.prepare).toHaveBeenCalledWith(
    expect.objectContaining({ selection: { kind: 'library', id: 'audio' } })
  );
});

it('opens the in-inspector audio drawer, auditions separately, and selects only a disposable proposal', async () => {
  const { session, beforeRequest } = await render({ withDetailDrawer: true });
  expect(document.querySelector('dialog')).toBeNull();
  const drawer = activeDrawer();
  expect(drawer).not.toBeNull();
  expect(drawer?.querySelector('h2')?.textContent).toBe(
    'gallery.videoReview.textVoiceAudioGallery'
  );
  expect(beforeRequest).not.toHaveBeenCalled();
  await click('gallery.videoReview.musicPlay: Speech.wav');
  expect(io.prepare).not.toHaveBeenCalled();
  expect(createUrl).toHaveBeenCalledOnce();
  await selectAndAdd('audio');
  expect(io.prepare).toHaveBeenCalledWith(
    expect.objectContaining({
      fragmentId: 'text',
      kind: 'gallery',
      selection: {
        kind: 'library',
        id: 'audio',
        auditionedSource: await io.read.mock.results[0]!.value,
      },
    })
  );
  expect(io.apply).not.toHaveBeenCalled();
  expect(session.getSnapshot()).toMatchObject({ dirty: false, autosaveEnabled: false });
  expect(activeDrawer()).toBeNull();
  expect(pause).toHaveBeenCalledOnce();
  expect(revokeUrl).toHaveBeenCalledWith('blob:audition');
  await act(async () => root.render(null));
  expect(io.cleanup).toHaveBeenCalledWith(session, preview);
});

it('uploads through the same drawer and keeps it open for an explicit failed preparation retry', async () => {
  await render({ withDetailDrawer: true });
  io.prepare.mockRejectedValueOnce(new Error('duration'));
  const file = new File(['audio'], 'upload.wav', { type: 'audio/wav' });
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
  expect(activeDrawer()).not.toBeNull();
  expect(io.apply).not.toHaveBeenCalled();
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
  expect(io.prepare).toHaveBeenLastCalledWith(
    expect.objectContaining({ selection: { kind: 'file', file } })
  );
  expect(activeDrawer()).toBeNull();
});

it('retains a local Gallery preview when AI parameters change', async () => {
  await render({ withDetailDrawer: true });
  await selectAndAdd('audio');
  await click('change-profile');
  expect(host.querySelector('[data-ui="test.previewCount"]')?.textContent).toBe('1');
  expect(io.cleanup).not.toHaveBeenCalled();
  expect(io.prepare).toHaveBeenCalledOnce();
  expect(io.apply).not.toHaveBeenCalled();
});

it('fences delayed audition after close and cancels a pending choice without accepting its late preview', async () => {
  let read!: (value: { file: File }) => void;
  io.read.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        read = resolve;
      })
  );
  await render({ withDetailDrawer: true });
  await click('gallery.videoReview.musicPlay: Speech.wav');
  await cancelDrawer();
  await act(async () => read({ file: new File(['audio'], 'Speech.wav') }));
  expect(createUrl).not.toHaveBeenCalled();
  await click('gallery.videoReview.textVoiceChooseAudio');
  let ready!: (value: ReviewLocalTextVoicePreview) => void;
  io.prepare.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        ready = resolve;
      })
  );
  await selectAndAdd('audio');
  const signal: AbortSignal = io.prepare.mock.calls[0]![0].signal;
  await cancelDrawer();
  expect(signal.aborted).toBe(true);
  await act(async () => ready(preview));
  expect(io.cleanup).toHaveBeenCalledOnce();
  expect(io.apply).not.toHaveBeenCalled();
  expect(host.querySelector('[data-ui="test.previewCount"]')?.textContent).toBe('0');
  // Focus returns to the opener once pending preparation settles.
  expect(document.activeElement).toBe(
    document.querySelector('button[aria-label="gallery.videoReview.textVoiceChooseAudio"]')
  );
});

it('presents known selection refusals, generic fallback, retry, and replace label after take', async () => {
  await render({ withDetailDrawer: true });
  const cases = [
    { error: new UnsupportedAudioFileError('size'), expected: 'gallery.videoReview.musicTooLarge' },
    {
      error: new UnsupportedAudioFileError('type'),
      expected: 'gallery.videoReview.musicUnsupported',
    },
    { error: new Error('stale'), expected: 'gallery.videoReview.speechChanged' },
    { error: new Error('unknown-failure'), expected: 'gallery.videoReview.musicFailed' },
  ];
  for (const entry of cases) {
    io.prepare.mockRejectedValueOnce(entry.error);
    await selectAndAdd('audio');
    expect(activeDrawer()).not.toBeNull();
    expect(activeDrawer()?.querySelector('[role="alert"]')?.textContent).toContain(entry.expected);
  }
  await selectAndAdd('audio');
  expect(activeDrawer()).toBeNull();
  const replaceButton = host.querySelector<HTMLButtonElement>(
    'button[aria-label="gallery.videoReview.textVoiceReplaceAudio"]'
  );
  expect(replaceButton).not.toBeNull();
  expect(document.activeElement).toBe(replaceButton);
  await click('gallery.videoReview.textVoiceReplaceAudio');
  expect(activeDrawer()).not.toBeNull();
});

it('returns cleanly to the parent detail drawer on Escape and closes both if inspector scope changes', async () => {
  const { onParentBack, onParentRelease, setScope } = await render({ withDetailDrawer: true });
  const parentDrawer = document.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.textOperationDrawer"]'
  )!;
  expect(parentDrawer.hasAttribute('inert')).toBe(true);
  const search = document.querySelector<HTMLInputElement>('input[type="search"]')!;
  expect(document.activeElement).toBe(search);

  await act(async () => {
    search.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
  });
  expect(activeDrawer()).toBeNull();
  expect(onParentBack).not.toHaveBeenCalled();
  expect(onParentRelease).not.toHaveBeenCalled();
  expect(parentDrawer.hasAttribute('inert')).toBe(false);
  const opener = document.querySelector<HTMLButtonElement>(
    'button[aria-label="gallery.videoReview.textVoiceChooseAudio"]'
  )!;
  expect(document.activeElement).toBe(opener);

  // Reopen and change target scope while picker is open.
  await click('gallery.videoReview.textVoiceChooseAudio');
  expect(activeDrawer()).not.toBeNull();
  await setScope('text-2');
  expect(activeDrawer()).toBeNull();
  expect(document.querySelector('[data-ui="gallery.videoReview.textOperationDrawer"]')).toBeNull();
  expect(onParentRelease).toHaveBeenCalledOnce();
});

it('restores focus to Replace audio file after pending Add and upload without disabling the trigger', async () => {
  const { onParentRelease } = await render({ withDetailDrawer: true });
  const parentDrawer = document.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.textOperationDrawer"]'
  )!;

  let resolveAdd!: (value: ReviewLocalTextVoicePreview) => void;
  io.prepare.mockImplementationOnce(
    () =>
      new Promise<ReviewLocalTextVoicePreview>((resolve) => {
        resolveAdd = resolve;
      })
  );

  const card = document.querySelector<HTMLButtonElement>('[data-preset-value="audio"]')!;
  await act(async () => card.click());
  const addFooter = document.querySelector<HTMLButtonElement>('.review-preset-footer-apply')!;
  await act(async () => {
    addFooter.focus();
    addFooter.click();
  });
  expect(io.prepare).toHaveBeenCalledTimes(1);
  expect(addFooter.disabled).toBe(false);
  expect(addFooter.getAttribute('aria-disabled')).toBe('true');
  expect(addFooter.getAttribute('aria-busy')).toBe('true');
  expect(document.activeElement).toBe(addFooter);
  expect(parentDrawer.hasAttribute('inert')).toBe(true);
  await act(async () => addFooter.click());
  expect(io.prepare).toHaveBeenCalledTimes(1);

  await act(async () => resolveAdd(preview));
  expect(activeDrawer()).toBeNull();
  expect(onParentRelease).not.toHaveBeenCalled();
  expect(parentDrawer.hasAttribute('inert')).toBe(false);
  const replaceButton = host.querySelector<HTMLButtonElement>(
    'button[aria-label="gallery.videoReview.textVoiceReplaceAudio"]'
  )!;
  expect(replaceButton).not.toBeNull();
  expect(document.activeElement).toBe(replaceButton);

  // Pending file upload keeps focus on Upload trigger and restores focus to Replace audio file.
  await act(async () => replaceButton.click());
  expect(activeDrawer()).not.toBeNull();
  expect(parentDrawer.hasAttribute('inert')).toBe(true);
  let resolveUpload!: (value: ReviewLocalTextVoicePreview) => void;
  io.prepare.mockImplementationOnce(
    () =>
      new Promise<ReviewLocalTextVoicePreview>((resolve) => {
        resolveUpload = resolve;
      })
  );
  const uploadBtn = document.querySelector<HTMLButtonElement>(
    'button[aria-label="gallery.videoReview.musicUpload"]'
  )!;
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  const file = new File(['audio'], 'nested-upload.wav', { type: 'audio/wav' });
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  await act(async () => {
    uploadBtn.focus();
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(io.prepare).toHaveBeenCalledTimes(2);
  expect(uploadBtn.disabled).toBe(false);
  expect(uploadBtn.getAttribute('aria-disabled')).toBe('true');
  expect(uploadBtn.getAttribute('aria-busy')).toBe('true');
  expect(document.activeElement).toBe(uploadBtn);

  await act(async () => resolveUpload({ ...preview, clipId: 'take-2', filename: file.name }));
  expect(activeDrawer()).toBeNull();
  expect(onParentRelease).not.toHaveBeenCalled();
  expect(parentDrawer.hasAttribute('inert')).toBe(false);
  expect(document.activeElement).toBe(replaceButton);
});

it('applies a prepared local audio preview, reports apply failure, and retries to acceptance', async () => {
  const { session } = await render({ withDetailDrawer: true });
  await selectAndAdd('audio');
  io.apply.mockRejectedValueOnce(new Error('storage'));
  await click('apply-local');
  expect(io.apply).toHaveBeenCalledTimes(1);
  expect(host.querySelector('[data-ui="test.error"]')?.textContent).toBe('failed');
  expect(host.querySelector('[data-ui="test.acceptedCount"]')?.textContent).toBe('0');
  await click('apply-local');
  expect(io.apply).toHaveBeenCalledTimes(2);
  expect(io.apply.mock.calls[1]?.[0]).toBe(session);
  expect(io.apply.mock.calls[1]?.[1]).toBe(preview);
  expect(host.querySelector('[data-ui="test.error"]')?.textContent).toBe('');
  expect(host.querySelector('[data-ui="test.acceptedCount"]')?.textContent).toBe('1');
});

it('cancels an in-flight local audio apply without reporting an error or accepting', async () => {
  await render({ withDetailDrawer: true });
  await selectAndAdd('audio');
  let rejectApply!: (reason: unknown) => void;
  io.apply.mockImplementationOnce(
    () =>
      new Promise<void>((_resolve, reject) => {
        rejectApply = reject;
      })
  );
  await click('apply-local');
  const signal: AbortSignal = io.apply.mock.calls[0]![2];
  await click('cancel-local');
  expect(signal.aborted).toBe(true);
  await act(async () => rejectApply(new DOMException('Aborted', 'AbortError')));
  expect(host.querySelector('[data-ui="test.error"]')?.textContent).toBe('');
  expect(host.querySelector('[data-ui="test.acceptedCount"]')?.textContent).toBe('0');
});
