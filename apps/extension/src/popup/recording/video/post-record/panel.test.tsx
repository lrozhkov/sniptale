// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const {
  deleteVideoPostRecordResultMock,
  downloadSavedRecordingTracksMock,
  openLatestRecordingInGalleryMock,
  openSavedRecordingInVideoEditorMock,
} = vi.hoisted(() => ({
  deleteVideoPostRecordResultMock: vi.fn(),
  downloadSavedRecordingTracksMock: vi.fn(),
  openLatestRecordingInGalleryMock: vi.fn(),
  openSavedRecordingInVideoEditorMock: vi.fn(),
}));

vi.mock('../../../../platform/i18n/popup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../platform/i18n/popup')>()),
  translate: (key: string) => key,
}));

vi.mock('../../../../workflows/media-hub/post-record-actions', () => ({
  deleteVideoPostRecordResult: deleteVideoPostRecordResultMock,
  downloadSavedRecordingTracks: downloadSavedRecordingTracksMock,
  openLatestRecordingInGallery: openLatestRecordingInGalleryMock,
  openSavedRecordingInVideoEditor: openSavedRecordingInVideoEditorMock,
}));

import { VideoPostRecordPanel } from './panel';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const RESULT = {
  primaryRecordingId: 'recording-1',
  projectId: null,
  recordingId: 'recording-1',
};

async function renderPanel(onAcknowledge = vi.fn().mockResolvedValue(undefined)) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);

  await act(async () => {
    root?.render(<VideoPostRecordPanel result={RESULT} onAcknowledge={onAcknowledge} />);
  });

  return { onAcknowledge };
}

function findButton(label: string) {
  const button = Array.from(container?.querySelectorAll('button') ?? []).find(
    (candidate) => candidate.textContent === label
  );
  if (!button) {
    throw new Error(`Button not found: ${label}`);
  }
  return button;
}

function clickButton(label: string) {
  const button = findButton(label);
  button.click();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'confirm',
    vi.fn(() => true)
  );
  deleteVideoPostRecordResultMock.mockResolvedValue(undefined);
  downloadSavedRecordingTracksMock.mockResolvedValue(undefined);
  openLatestRecordingInGalleryMock.mockResolvedValue(undefined);
  openSavedRecordingInVideoEditorMock.mockResolvedValue(undefined);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('groups edit and library actions and runs one explicit decision', async () => {
  await renderPanel();

  const buttons = Array.from(container?.querySelectorAll('button') ?? []);
  expect(buttons[0]?.parentElement).toBe(buttons[1]?.parentElement);
  expect(buttons[2]?.parentElement).not.toBe(buttons[0]?.parentElement);
  expect(buttons.map((button) => button.textContent)).toEqual([
    'popup.video.postRecordOpenEditor',
    'popup.video.postRecordOpenGallery',
    'popup.video.postRecordDownload',
    'popup.video.postRecordClose',
    'popup.video.postRecordDelete',
  ]);

  await act(async () => {
    clickButton('popup.video.postRecordOpenEditor');
  });

  expect(openSavedRecordingInVideoEditorMock).toHaveBeenCalledWith(RESULT);
  expect(openLatestRecordingInGalleryMock).not.toHaveBeenCalled();
  expect(downloadSavedRecordingTracksMock).not.toHaveBeenCalled();
});

it('matches Main tiles for editor and library and keeps other actions secondary', async () => {
  await renderPanel();

  for (const button of container?.querySelectorAll('button') ?? []) {
    expect(button.className).toContain('rounded-[6px]');
    expect(button.className).toContain('font-normal');
    expect(button.className).toContain('focus-visible:');
    expect(button.className).not.toContain('font-medium');
    if (
      button.textContent === 'popup.video.postRecordOpenGallery' ||
      button.textContent === 'popup.video.postRecordOpenEditor'
    ) {
      expect(button.className).toContain('min-h-[88px]');
      expect(button.className).toContain('flex-col');
      expect(button.querySelector('svg')?.getAttribute('class')).toContain('h-6 w-6');
      expect(button.querySelector('svg')?.getAttribute('class')).toContain('color-accent');
      expect(button.querySelector('svg')?.getAttribute('class')).toContain('group-hover:scale-110');
      expect(button.querySelector('svg')?.getAttribute('class')).toContain(
        'motion-reduce:group-hover:scale-100'
      );
    } else {
      if (
        ['postRecordDownload', 'postRecordClose'].some(
          (key) => button.textContent === `popup.video.${key}`
        )
      ) {
        expect(button.className).toContain('bg-transparent');
      }
      expect(button.className).not.toContain('bg-[var(--sniptale-color-surface-input)]');
      expect(button.querySelector('svg')?.getAttribute('class')).not.toMatch(/scale-|color-accent/);
    }
  }
});

it('disables every action and rejects same-tick re-entry while a decision is pending', async () => {
  let finishDecision!: () => void;
  openSavedRecordingInVideoEditorMock.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finishDecision = resolve;
    })
  );
  await renderPanel();

  await act(async () => {
    clickButton('popup.video.postRecordOpenEditor');
    clickButton('popup.video.postRecordOpenEditor');
    await Promise.resolve();
  });

  expect(openSavedRecordingInVideoEditorMock).toHaveBeenCalledOnce();
  expect(
    Array.from(container?.querySelectorAll('button') ?? []).every((button) => button.disabled)
  ).toBe(true);

  await act(async () => finishDecision());
});

it('opens the saved recording directly in the gallery', async () => {
  await renderPanel();

  await act(async () => {
    clickButton('popup.video.postRecordOpenGallery');
  });

  expect(openLatestRecordingInGalleryMock).toHaveBeenCalledWith('recording-1');
});

it('closes after deleting confirmed saved outputs', async () => {
  const { onAcknowledge } = await renderPanel();

  await confirmDelete();

  expect(window.confirm).not.toHaveBeenCalled();
  expect(onAcknowledge).toHaveBeenCalled();
  expect(deleteVideoPostRecordResultMock).toHaveBeenCalledWith(RESULT);
});

it('keeps the panel open and reports an error when deletion fails', async () => {
  const { onAcknowledge } = await renderPanel();
  deleteVideoPostRecordResultMock.mockRejectedValueOnce(new Error('delete failed'));

  await confirmDelete();

  expect(onAcknowledge).not.toHaveBeenCalled();
  expect(container?.textContent).toContain('popup.video.postRecordActionError');
});

it('keeps deleted-media authority visible when the acknowledgement write fails', async () => {
  const onAcknowledge = vi.fn().mockRejectedValueOnce(new Error('session write failed'));
  await renderPanel(onAcknowledge);

  await confirmDelete();

  expect(deleteVideoPostRecordResultMock).toHaveBeenCalledWith(RESULT);
  expect(onAcknowledge).toHaveBeenCalledOnce();
  expect(container?.textContent).toContain('popup.video.postRecordTitle');
  expect(container?.textContent).toContain('popup.video.postRecordActionError');
});

it('requires a delayed second click and cancels confirmation on Escape', async () => {
  await renderPanel();
  await act(async () => {
    clickButton('popup.video.postRecordDelete');
    clickButton('popup.video.postRecordDelete');
  });
  expect(window.confirm).not.toHaveBeenCalled();
  expect(deleteVideoPostRecordResultMock).not.toHaveBeenCalled();
  await act(async () => vi.advanceTimersByTime(200));
  const button = findButton('popup.video.postRecordDeleteConfirm');
  await act(async () =>
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  );
  expect(findButton('popup.video.postRecordDelete')).toBe(button);
  expect(deleteVideoPostRecordResultMock).not.toHaveBeenCalled();
});

it('cancels confirmation when focus leaves or the recording changes', async () => {
  const { onAcknowledge } = await renderPanel();
  const button = findButton('popup.video.postRecordDelete');
  await act(async () => {
    button.focus();
    button.click();
  });
  await act(async () => vi.advanceTimersByTime(200));
  await act(async () => findButton('popup.video.postRecordClose').focus());
  expect(findButton('popup.video.postRecordDelete')).toBe(button);
  await act(async () => button.click());
  await act(async () => vi.advanceTimersByTime(200));
  await act(async () =>
    root?.render(
      <VideoPostRecordPanel
        result={{ ...RESULT, recordingId: 'recording-2' }}
        onAcknowledge={onAcknowledge}
      />
    )
  );
  expect(findButton('popup.video.postRecordDelete')).toBeDefined();
  expect(deleteVideoPostRecordResultMock).not.toHaveBeenCalled();
});

it('retries a failed editor tab and acknowledges only success', async () => {
  const { onAcknowledge } = await renderPanel();
  openSavedRecordingInVideoEditorMock.mockRejectedValueOnce(new Error('tab failed'));
  await act(async () => clickButton('popup.video.postRecordOpenEditor'));
  expect(onAcknowledge).not.toHaveBeenCalled();
  expect(container?.querySelector('[role="alert"]')).not.toBeNull();
  await act(async () => clickButton('popup.video.postRecordOpenEditor'));
  expect(openSavedRecordingInVideoEditorMock).toHaveBeenLastCalledWith(RESULT);
  expect(onAcknowledge).toHaveBeenCalledOnce();
});

async function confirmDelete() {
  await act(async () => clickButton('popup.video.postRecordDelete'));
  await act(async () => vi.advanceTimersByTime(200));
  await act(async () => clickButton('popup.video.postRecordDeleteConfirm'));
}
