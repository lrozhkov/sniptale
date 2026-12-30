// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi, beforeAll } from 'vitest';
import {
  loadCompositionCatalogFixture,
  prepareCompositionTranslations,
} from '../catalog-fixture.test-support';

vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadCompositionCatalogFixture>[0]) =>
    loadCompositionCatalogFixture(locale),
}));

beforeAll(() => prepareCompositionTranslations('gallery', 'en'));
import { useReviewPresentation } from './use-review-presentation';
import * as selection from './presentation-selection';
import * as attachment from '../../workflows/video-review/presentation-attachment';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import type { ReviewOperation } from '../../features/video/review/types';
import { ReviewPresentationBinding } from './presentation-binding';
import { createNeutralPresentationSettings } from '../../features/video/review/advanced/presentation';

vi.mock('../../workflows/video-review/asset-bytes', () => ({
  resolveReviewAssetBytes: async () => null,
}));

vi.mock('./presentation-library', () => ({
  ReviewPresentationLibrary: (props: {
    busy: boolean;
    onSelect(id: string): void;
    onClose(): void;
    notice?: import('react').ReactNode;
    onUpload(file: File): void;
  }) => (
    <div>
      <aside>
        {props.notice}
        <button onClick={() => props.onUpload(new File(['media'], 'movie.webm'))}>Upload</button>
      </aside>
      <button disabled={props.busy} onClick={() => props.onSelect('library-video')}>
        Choose Library media
      </button>
      <button onClick={props.onClose}>Close Library</button>
    </div>
  ),
}));
vi.mock('../../platform/i18n', async (original) => {
  const actual = await original<typeof import('../../platform/i18n')>();
  return {
    ...actual,
    useAppLocale: () => 'en',
    translate: (key: Parameters<typeof actual.translate>[0]) => actual.translate(key, 'en'),
  };
});
let host: HTMLDivElement;
let root: Root;
let editor: ComponentProps<typeof ReviewPresentationBinding>['editor'];
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  editor = {
    settings: createNeutralPresentationSettings(),
    slotModes: { intro: 'image', outro: 'none' },
    picker: null,
    pending: false,
    error: null,
    canRetry: false,
    audioUnsupported: false,
    preview: vi.fn(),
    change: vi.fn(async () => true),
    reset: vi.fn(async () => true),
    mode: vi.fn(async () => true),
    choose: vi.fn(),
    selectComputer: vi.fn(async () => true),
    selectLibrary: vi.fn(async () => true),
    retry: vi.fn(async () => true),
    retryMuted: vi.fn(async () => true),
    cancel: vi.fn(),
  };
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
async function render() {
  await act(async () => root.render(<ReviewPresentationBinding editor={editor} />));
}
function button(text: string) {
  return [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (node) => node.textContent === text || node.getAttribute('aria-label') === text
  )!;
}
it('routes computer choice and preserves the exact captured request for file admission', async () => {
  editor.settings.introControl = {
    mode: 'media',
    plain: editor.settings.fadeIn,
    media: editor.settings.fadeIn,
  };
  await render();
  act(() => button('From computer').click());
  expect(editor.choose).toHaveBeenCalledExactlyOnceWith('intro', 'media', 'computer');
  const request = { slot: 'intro', kind: 'media', source: 'computer' } as const;
  editor.picker = request;
  const click = vi.spyOn(HTMLInputElement.prototype, 'click');
  await render();
  expect(click).toHaveBeenCalledTimes(1);
  const input = host.querySelector<HTMLInputElement>('input[type=file]')!;
  expect(input.accept).toBe('image/*,video/*');
  const file = new File(['image'], 'still.png', { type: 'image/png' });
  Object.defineProperty(input, 'files', { value: [file] });
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
  expect(editor.selectComputer).toHaveBeenCalledExactlyOnceWith(request, file);
  expect(vi.mocked(editor.selectComputer).mock.calls[0]![0]).toBe(request);
  expect(editor.change).not.toHaveBeenCalled();
});
it('routes Library selection, cancellation, and explicit muted retry independently', async () => {
  const request = { slot: 'outro', kind: 'video', source: 'library' } as const;
  editor = { ...editor, picker: request, canRetry: true, audioUnsupported: true };
  await render();
  await act(async () => {
    button('Choose Library media').click();
    button('Close Library').click();
    button('Add without sound').click();
  });
  expect(editor.selectLibrary).toHaveBeenCalledExactlyOnceWith(request, 'library-video');
  expect(vi.mocked(editor.selectLibrary).mock.calls[0]![0]).toBe(request);
  expect(editor.cancel).toHaveBeenCalledOnce();
  expect(editor.retryMuted).toHaveBeenCalledOnce();
  expect(editor.retry).not.toHaveBeenCalled();
});
it('native cancellation does not submit an empty file or a settings mutation', async () => {
  editor.picker = { slot: 'intro', kind: 'video', source: 'computer' };
  await render();
  const input = host.querySelector<HTMLInputElement>('input[type=file]')!;
  act(() => input.dispatchEvent(new Event('cancel', { bubbles: true })));
  expect(editor.cancel).toHaveBeenCalledOnce();
  expect(editor.selectComputer).not.toHaveBeenCalled();
  expect(editor.change).not.toHaveBeenCalled();
});

it('forwards chosen output geometry to the silent media preview', async () => {
  editor.settings.intro = {
    mode: 'image',
    image: {
      assetId: 'project-asset:preview',
      width: 100,
      height: 100,
      duration: 3,
      fit: 'contain',
      fillColor: '#000000ff',
      crop: { panX: 0, panY: 0 },
    },
  };
  await act(async () =>
    root.render(
      <ReviewPresentationBinding editor={editor} output={{ width: 1920, height: 1080 }} />
    )
  );
  const canvas = host.querySelector('canvas');
  expect(canvas?.width).toBe(640);
  expect(canvas?.height).toBe(360);
});

it('shows effective timing without committing opposite or dormant authored durations', async () => {
  editor.settings.introControl = {
    mode: 'fade',
    plain: { enabled: true, duration: 5 },
    media: { enabled: false, duration: 4 },
  };
  editor.settings.outroControl = {
    mode: 'none',
    plain: { enabled: true, duration: 7 },
    media: { enabled: false, duration: 8 },
  };
  const before = structuredClone(editor.settings);
  await act(async () =>
    root.render(<ReviewPresentationBinding editor={editor} mainDuration={2} />)
  );
  expect(host.querySelector<HTMLInputElement>('input[aria-label="Duration"]')?.value).toBe('2');
  const fadeAudioRow = [
    ...host.querySelectorAll<HTMLElement>('[data-ui="shared.ui.compact-inspector.state-choice"]'),
  ].find((node) => node.textContent?.includes('Fade audio'))!;
  const [, fadeAudioOn] = fadeAudioRow.querySelectorAll<HTMLButtonElement>('[role="radio"]');
  await act(async () => fadeAudioOn!.click());
  const changed = vi.mocked(editor.change).mock.calls[0]![0];
  if (!changed) throw new Error('Expected settings commit');
  expect(changed.outroControl).toEqual(before.outroControl);
  expect(changed.introControl!.media).toEqual(before.introControl!.media);
  expect(changed.introControl!.plain).toEqual({ ...before.introControl!.plain, audioFade: true });
});

it('keeps Beginning as the default and routes Ending commands only after its tab is selected', async () => {
  editor.settings.outroControl = {
    mode: 'media',
    plain: editor.settings.fadeOut,
    media: editor.settings.fadeOut,
  };
  const before = structuredClone(editor.settings);
  await render();
  const tab = (name: string) =>
    host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.inspectorSectionNavigation"][data-variant="segmented"] ' +
        `[role="tab"][aria-label="${name}"]`
    )!;
  expect(tab('Beginning').getAttribute('aria-selected')).toBe('true');
  expect(host.querySelector('section[aria-label="Beginning"]')).not.toBeNull();
  expect(host.querySelector('section[aria-label="Ending"]')).toBeNull();
  act(() => tab('Ending').click());
  expect(tab('Ending').getAttribute('aria-selected')).toBe('true');
  expect(host.querySelector('section[aria-label="Beginning"]')).toBeNull();
  expect(editor.change).not.toHaveBeenCalled();
  expect(editor.mode).not.toHaveBeenCalled();
  expect(editor.choose).not.toHaveBeenCalled();
  expect(editor.preview).not.toHaveBeenCalled();
  act(() => button('From computer').click());
  expect(editor.choose).toHaveBeenCalledExactlyOnceWith('outro', 'media', 'computer');
  await act(async () => button('No effect').click());
  const changed = vi.mocked(editor.change).mock.calls[0]![0];
  if (!changed) throw new Error('Expected settings commit');
  expect(changed.outroControl?.mode).toBe('none');
  expect(changed.introControl).toEqual(before.introControl);
  expect(changed.intro).toEqual(before.intro);
});

it('keeps upload and retry actions available in the active library', async () => {
  const request = { slot: 'intro', kind: 'video', source: 'library' } as const;
  editor = {
    ...editor,
    picker: request,
    error: 'Unavailable',
    canRetry: true,
    audioUnsupported: true,
  };
  await render();
  const panel = host.querySelector('aside')!;
  expect(panel.textContent).toContain('Unavailable');
  await act(async () => panel.querySelectorAll('button').forEach((button) => button.click()));
  expect(editor.retry).toHaveBeenCalledOnce();
  expect(editor.retryMuted).toHaveBeenCalledOnce();
  expect(editor.selectComputer).toHaveBeenCalledWith(request, expect.any(File));
});

it('keeps retained publication recovery available across tabs after closing the library', async () => {
  const file = new File(['image'], 'still.png', { type: 'image/png' });
  vi.spyOn(selection, 'admitPresentationSelection').mockResolvedValue({
    acquisition: { kind: 'private-frozen-image', file, originMediaId: 'library-video' },
    media: { kind: 'image', width: 100, height: 50 },
  });
  const publish = vi.fn().mockRejectedValueOnce(new Error('publication refused'));
  const create = vi
    .spyOn(attachment, 'createReviewPresentationAttachment')
    .mockImplementation(({ attach }) => {
      let attached = false;
      const assetId = 'project-asset:attached';
      return {
        hasRetainedAsset: () => attached,
        run: async () => {
          if (!attached) await attach(assetId);
          attached = true;
          await publish();
          return { assetId };
        },
      };
    });
  let content = createQuickEditAdvancedContent();
  content.presentation = {
    ...editor.settings,
    introControl: { mode: 'media', plain: editor.settings.fadeIn, media: editor.settings.fadeIn },
  };
  const session = {
    getSnapshot: () => ({
      document: { advancedContent: content },
      snapshot: { workspace: { aggregateId: 'workspace' } },
    }),
    commitDurable: vi.fn(async (operation: ReviewOperation) => {
      if (operation.target === 'advancedContent') content = operation.after;
    }),
    reload: vi.fn(),
  };
  function Inspector() {
    const controller = useReviewPresentation({
      session,
      settings: content.presentation,
      allowed: () => true,
      flushAdvanced: async () => undefined,
      stageSettings: vi.fn(),
      pause: vi.fn(),
    });
    return <ReviewPresentationBinding editor={controller} />;
  }
  await act(async () => root.render(<Inspector />));
  act(() => button('From Library').click());
  await act(async () => button('Choose Library media').click());
  expect(publish).toHaveBeenCalledOnce();
  expect(button('Choose Library media').disabled).toBe(true);
  expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1);
  expect(host.querySelector('aside [role="alert"]')?.textContent).toContain('Beginning');
  act(() => button('Close Library').click());
  act(() => button('Ending').click());
  expect(button('Ending').getAttribute('aria-selected')).toBe('true');
  expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1);
  const alert = host.querySelector('[role="alert"]')!;
  expect(alert.textContent).toContain('Beginning');
  expect(alert.textContent).toContain('Could not save changes');
  expect(alert.contains(button('Retry'))).toBe(true);
  expect(host.querySelector('[role="tabpanel"]')?.getAttribute('aria-describedby')).toBe(alert.id);
  expect(button('Media').matches(':disabled')).toBe(true);
  act(() => button('Beginning').click());
  expect(button('From computer').matches(':disabled')).toBe(true);
  expect(button('Reset beginning').matches(':disabled')).toBe(true);
  act(() => button('Ending').click());
  await act(async () => button('Retry').click());
  expect(create).toHaveBeenCalledOnce();
  expect(session.commitDurable).toHaveBeenCalledOnce();
  expect(publish).toHaveBeenCalledTimes(2);
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(button('Media').matches(':disabled')).toBe(false);
  expect(button('Ending').getAttribute('aria-selected')).toBe('true');
});

it('keeps error recovery actions inside the local file alert next to source buttons', async () => {
  editor.settings.introControl = {
    mode: 'media',
    plain: editor.settings.fadeIn,
    media: editor.settings.fadeIn,
  };
  editor = {
    ...editor,
    errorSlot: 'intro',
    error: 'Audio codec unavailable',
    canRetry: true,
    audioUnsupported: true,
  };
  await render();
  let alert = host.querySelector<HTMLElement>('[role="alert"]')!;
  const bookendCard = button('From computer').closest('[data-ui="gallery.videoReview.disclosure"]');
  expect(bookendCard?.contains(alert)).toBe(true);
  expect(alert.textContent).toContain('Audio codec unavailable');
  const tab = (name: string) =>
    host.querySelector<HTMLButtonElement>(`[role="tab"][aria-label="${name}"]`)!;
  act(() => tab('Ending').click());
  expect(host.textContent).not.toContain('Audio codec unavailable');
  expect(host.textContent).not.toContain('Add without sound');
  act(() => tab('Beginning').click());
  expect(host.textContent).toContain('Audio codec unavailable');
  alert = host.querySelector<HTMLElement>('[role="alert"]')!;
  const retry = [...alert.querySelectorAll<HTMLButtonElement>('button')].find(
    (node) => node.textContent === 'Retry'
  )!;
  const retryMuted = [...alert.querySelectorAll<HTMLButtonElement>('button')].find(
    (node) => node.textContent === 'Add without sound'
  )!;
  expect(retry).toBeDefined();
  expect(retryMuted).toBeDefined();
  await act(async () => {
    retry.click();
    retryMuted.click();
  });
  expect(editor.retry).toHaveBeenCalledOnce();
  expect(editor.retryMuted).toHaveBeenCalledOnce();
});
