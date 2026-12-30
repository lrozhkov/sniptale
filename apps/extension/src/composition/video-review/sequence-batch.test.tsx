// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { SequenceControlsContext, type Controls } from './use-sequence-controls';
import type { BatchEntry } from './batch-import';
import { SequenceBatchPanel } from './sequence-batch';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function sampleEntries(): BatchEntry[] {
  return [
    {
      id: 'e1',
      attemptId: 'a1',
      source: {
        kind: 'library',
        mediaId: 'recording:v1',
        mediaKind: 'video',
        filename: 'clip.mp4',
      },
      filename: 'clip.mp4',
      mediaKind: 'video',
      status: 'ready',
      mediaId: 'recording:v1',
      duration: 4,
      audioLane: 'music',
      savedToLibrary: true,
      preview: { id: 'src-v1', duration: 4, width: 1280, height: 720, hasAudio: true },
    },
    {
      id: 'e2',
      attemptId: 'a2',
      source: { kind: 'library', mediaId: 'img-1', mediaKind: 'image', filename: 'slide.png' },
      filename: 'slide.png',
      mediaKind: 'image',
      status: 'ready',
      mediaId: 'recording:still-1',
      duration: 3,
      audioLane: 'music',
      preview: { id: 'src-img', duration: 2 / 30, width: 1280, height: 720, hasAudio: false },
    },
    {
      id: 'e3',
      attemptId: 'a3',
      source: { kind: 'file', file: new File(['bad'], 'broken.txt', { type: 'text/plain' }) },
      filename: 'broken.txt',
      mediaKind: 'unknown',
      status: 'error',
      duration: 0,
      audioLane: 'music',
      error: 'unsupported',
    },
  ];
}

it('renders progress, supports reorder, duration edit, retry, and partial ready insert', async () => {
  const sequence = sequenceFixture(10);
  const onMove = vi.fn();
  const onRemove = vi.fn();
  const onDurationChange = vi.fn();
  const onRetry = vi.fn();
  const onConfirm = vi.fn();

  await act(async () =>
    root.render(
      <SequenceBatchPanel
        inline
        entries={sampleEntries()}
        target={{ sequence, trackId: sequence.tracks[0]!.id, time: 2, newTrack: false }}
        processing={false}
        committing={false}
        commitFailed={false}
        onChangeTarget={vi.fn()}
        onMove={onMove}
        onRemove={onRemove}
        onDurationChange={onDurationChange}
        onAudioLaneChange={vi.fn()}
        onResolveDuplicate={vi.fn()}
        onRetry={onRetry}
        onBack={vi.fn()}
        onClose={vi.fn()}
        onConfirm={onConfirm}
      />
    )
  );

  expect(host.querySelector('[data-ui="gallery.videoReview.batchSummary"]')?.textContent).toContain(
    'gallery.videoReview.batchReadyProgress'
  );
  expect(host.textContent).toContain('gallery.videoReview.batchSavedOriginalsNotice');

  // Reorder second row up
  const moveUpButtons = host.querySelectorAll<HTMLButtonElement>(
    'button[aria-label^="gallery.videoReview.batchMoveUp"]'
  );
  await act(async () => moveUpButtons[1]!.click());
  expect(onMove).toHaveBeenCalledWith(1, 0);

  // Retry failed row
  const retryButton = Array.from(host.querySelectorAll('button')).find((b) =>
    b.textContent?.includes('gallery.videoReview.batchRetryRow')
  );
  expect(retryButton).toBeTruthy();
  await act(async () => retryButton!.click());
  expect(onRetry).toHaveBeenCalledWith('e3');

  // Confirm partial ready insert
  const confirm = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.batchConfirm"]'
  )!;
  expect(confirm.disabled).toBe(false);
  expect(confirm.textContent).toContain('gallery.videoReview.batchInsertReady');
  await act(async () => confirm.click());
  expect(onConfirm).toHaveBeenCalledTimes(1);
  const [plan] = onConfirm.mock.calls[0]!;
  expect(plan.visualItems).toHaveLength(2);
});

it('exposes duplicate resolution actions and blocks confirm in basic mode without auto-switching', async () => {
  const sequence = sequenceFixture(10);
  const onResolveDuplicate = vi.fn();
  const entries: BatchEntry[] = [
    {
      id: 'dup1',
      attemptId: 'a1',
      source: { kind: 'file', file: new File(['v'], 'dup.mp4', { type: 'video/mp4' }) },
      filename: 'dup.mp4',
      mediaKind: 'video',
      status: 'duplicate',
      duration: 4,
      audioLane: 'music',
      duplicate: { existingId: 'recording:existing' },
    },
  ];

  await act(async () =>
    root.render(
      <SequenceBatchPanel
        inline
        basicMode
        entries={entries}
        target={{ sequence, trackId: sequence.tracks[0]!.id, time: 0, newTrack: false }}
        processing={false}
        committing={false}
        commitFailed={false}
        onChangeTarget={vi.fn()}
        onMove={vi.fn()}
        onRemove={vi.fn()}
        onDurationChange={vi.fn()}
        onAudioLaneChange={vi.fn()}
        onResolveDuplicate={onResolveDuplicate}
        onRetry={vi.fn()}
        onBack={vi.fn()}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />
    )
  );

  expect(host.textContent).toContain('gallery.videoReview.batchBasicModeNotice');
  const confirm = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.batchConfirm"]'
  )!;
  expect(confirm.disabled).toBe(true);

  const buttons = Array.from(host.querySelectorAll('button'));
  const useExisting = buttons.find((b) =>
    b.textContent?.includes('gallery.videoReview.batchUseExisting')
  )!;
  const addCopy = buttons.find((b) => b.textContent?.includes('gallery.videoReview.batchAddCopy'))!;
  const skip = buttons.find((b) => b.textContent?.includes('gallery.videoReview.batchSkip'))!;

  await act(async () => useExisting.click());
  await act(async () => addCopy.click());
  await act(async () => skip.click());

  expect(onResolveDuplicate).toHaveBeenNthCalledWith(1, 'dup1', 'existing');
  expect(onResolveDuplicate).toHaveBeenNthCalledWith(2, 'dup1', 'copy');
  expect(onResolveDuplicate).toHaveBeenNthCalledWith(3, 'dup1', 'skip');
});

function dispatchDrag(target: Element, type: string) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const dataTransfer = {
    effectAllowed: '',
    dropEffect: '',
    setData: vi.fn(),
  };
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
  target.dispatchEvent(event);
  return { event, dataTransfer };
}

it('renders modal header, all error codes, row controls, audio lane switch, and drag reorder', async () => {
  const sequence = sequenceFixture(10);
  const onMove = vi.fn();
  const onRemove = vi.fn();
  const onDurationChange = vi.fn();
  const onAudioLaneChange = vi.fn();
  const onBack = vi.fn();
  const onClose = vi.fn();

  const entries: BatchEntry[] = [
    {
      id: 'img-1',
      attemptId: 'a1',
      source: { kind: 'library', mediaId: 'i1', mediaKind: 'image', filename: 'slide.png' },
      filename: 'slide.png',
      mediaKind: 'image',
      status: 'ready',
      mediaId: 'recording:still-1',
      duration: 3,
      audioLane: 'music',
      preview: { id: 'src-img', duration: 2 / 30, width: 1280, height: 720, hasAudio: false },
    },
    {
      id: 'aud-1',
      attemptId: 'a2',
      source: {
        kind: 'library',
        mediaId: 'project-asset:m1',
        mediaKind: 'audio',
        filename: 'bgm.wav',
      },
      filename: 'bgm.wav',
      mediaKind: 'audio',
      status: 'ready',
      mediaId: 'project-asset:m1',
      duration: 5,
      audioLane: 'music',
    },
    {
      id: 'err-storage',
      attemptId: 'a3',
      source: { kind: 'file', file: new File(['v'], 's.mp4', { type: 'video/mp4' }) },
      filename: 's.mp4',
      mediaKind: 'video',
      status: 'error',
      duration: 0,
      audioLane: 'music',
      error: 'storage',
    },
    {
      id: 'err-size',
      attemptId: 'a4',
      source: { kind: 'file', file: new File(['a'], 'big.mp3', { type: 'audio/mpeg' }) },
      filename: 'big.mp3',
      mediaKind: 'audio',
      status: 'error',
      duration: 0,
      audioLane: 'music',
      error: 'audio-size',
    },
    {
      id: 'err-dur',
      attemptId: 'a5',
      source: { kind: 'file', file: new File(['a'], 'long.mp3', { type: 'audio/mpeg' }) },
      filename: 'long.mp3',
      mediaKind: 'audio',
      status: 'error',
      duration: 0,
      audioLane: 'music',
      error: 'audio-duration',
    },
    {
      id: 'err-type',
      attemptId: 'a6',
      source: { kind: 'file', file: new File(['a'], 'bad.mp3', { type: 'audio/mpeg' }) },
      filename: 'bad.mp3',
      mediaKind: 'audio',
      status: 'error',
      duration: 0,
      audioLane: 'music',
      error: 'audio-type',
    },
    {
      id: 'err-unknown',
      attemptId: 'a7',
      source: { kind: 'file', file: new File(['v'], 'u.mp4', { type: 'video/mp4' }) },
      filename: 'u.mp4',
      mediaKind: 'video',
      status: 'error',
      duration: 0,
      audioLane: 'music',
      error: 'failed',
    },
    {
      id: 'row-queued',
      attemptId: 'a8',
      source: { kind: 'file', file: new File(['v'], 'q.mp4', { type: 'video/mp4' }) },
      filename: 'q.mp4',
      mediaKind: 'video',
      status: 'queued',
      duration: 0,
      audioLane: 'music',
    },
    {
      id: 'row-processing',
      attemptId: 'a9',
      source: { kind: 'file', file: new File(['v'], 'p.mp4', { type: 'video/mp4' }) },
      filename: 'p.mp4',
      mediaKind: 'video',
      status: 'processing',
      duration: 0,
      audioLane: 'music',
    },
    {
      id: 'row-skipped',
      attemptId: 'a10',
      source: { kind: 'file', file: new File(['v'], 'k.mp4', { type: 'video/mp4' }) },
      filename: 'k.mp4',
      mediaKind: 'video',
      status: 'skipped',
      duration: 0,
      audioLane: 'music',
    },
  ];

  const renderPanel = (processing: boolean) =>
    act(async () =>
      root.render(
        <SequenceBatchPanel
          inline={false}
          entries={entries}
          target={{ sequence, trackId: sequence.tracks[0]!.id, time: 0, newTrack: false }}
          processing={processing}
          committing={false}
          commitFailed
          onChangeTarget={vi.fn()}
          onMove={onMove}
          onRemove={onRemove}
          onDurationChange={onDurationChange}
          onAudioLaneChange={onAudioLaneChange}
          onResolveDuplicate={vi.fn()}
          onRetry={vi.fn()}
          onBack={onBack}
          onClose={onClose}
          onConfirm={vi.fn()}
        />
      )
    );

  await renderPanel(false);

  expect(host.textContent).toContain('gallery.videoReview.batchTitle');
  expect(host.textContent).toContain('gallery.videoReview.batchErrorStorage');
  expect(host.textContent).toContain('gallery.videoReview.musicTooLarge');
  expect(host.textContent).toContain('gallery.videoReview.musicTooLong');
  expect(host.textContent).toContain('gallery.videoReview.musicUnsupported');
  expect(host.textContent).toContain('gallery.videoReview.mediaImportFailed');
  expect(host.textContent).toContain('gallery.videoReview.sequenceFailed');

  // Edit still duration
  const durationInput = host.querySelector<HTMLInputElement>('input[type="number"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      durationInput,
      '6.5'
    );
    durationInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(onDurationChange).toHaveBeenCalledWith('img-1', 6.5);

  // Move down and remove row
  const moveDown = host.querySelectorAll<HTMLButtonElement>(
    'button[aria-label^="gallery.videoReview.batchMoveDown"]'
  );
  await act(async () => moveDown[0]!.click());
  expect(onMove).toHaveBeenCalledWith(0, 1);

  const removeButtons = host.querySelectorAll<HTMLButtonElement>(
    'button[aria-label^="gallery.videoReview.batchRemoveRow"]'
  );
  await act(async () => removeButtons[0]!.click());
  expect(onRemove).toHaveBeenCalledWith('img-1');

  // Switch audio lane
  const laneButton = host.querySelector<HTMLButtonElement>(
    'button[aria-label^="gallery.videoReview.batchAudioTarget"]'
  )!;
  await act(async () => laneButton.click());
  const voiceoverOption = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[role="option"]')
  ).find((opt) => opt.textContent?.includes('gallery.videoReview.audioVoiceover'))!;
  await act(async () => voiceoverOption.click());
  expect(onAudioLaneChange).toHaveBeenCalledWith('aud-1', 'voiceover');

  // Drag and drop reorder between rows
  const items = host.querySelectorAll<HTMLLIElement>('li[role="listitem"]');
  onMove.mockClear();
  await act(async () => {
    const start = dispatchDrag(items[0]!, 'dragstart');
    expect(start.dataTransfer.effectAllowed).toBe('move');
    expect(start.dataTransfer.setData).toHaveBeenCalledWith('text/plain', 'img-1');
  });
  await act(async () => {
    const over = dispatchDrag(items[1]!, 'dragover');
    expect(over.event.defaultPrevented).toBe(true);
    expect(over.dataTransfer.dropEffect).toBe('move');
    dispatchDrag(items[1]!, 'drop');
  });
  expect(onMove).toHaveBeenCalledWith(0, 1);

  // Drag cancel via dragend clears drag state
  onMove.mockClear();
  await act(async () => {
    dispatchDrag(items[0]!, 'dragstart');
    dispatchDrag(items[0]!, 'dragend');
    dispatchDrag(items[1]!, 'drop');
  });
  expect(onMove).not.toHaveBeenCalled();

  // Busy state ignores dragstart
  await renderPanel(true);
  expect(host.textContent).toContain('common.states.loading');
  await act(async () => {
    dispatchDrag(items[0]!, 'dragstart');
    dispatchDrag(items[1]!, 'drop');
  });
  expect(onMove).not.toHaveBeenCalled();
});

it('switches destination track, toggles camera role, and gates overwrite behind confirmation', async () => {
  const sequence = sequenceFixture(10);
  const onChangeTarget = vi.fn();
  const onConfirm = vi.fn();
  let entries = [sampleEntries()[1]!];

  const renderTarget = (newTrack: boolean, camera?: boolean) =>
    act(async () =>
      root.render(
        <SequenceBatchPanel
          inline
          entries={entries}
          target={{
            sequence,
            trackId: newTrack ? 'new-track-id' : sequence.tracks[0]!.id,
            time: 2,
            newTrack,
            camera,
          }}
          processing={false}
          committing={false}
          commitFailed={false}
          onChangeTarget={onChangeTarget}
          onMove={vi.fn()}
          onRemove={vi.fn()}
          onDurationChange={vi.fn()}
          onAudioLaneChange={vi.fn()}
          onResolveDuplicate={vi.fn()}
          onRetry={vi.fn()}
          onBack={vi.fn()}
          onClose={vi.fn()}
          onConfirm={onConfirm}
        />
      )
    );

  await renderTarget(false);

  // Switch destination to new track
  const destSelect = host.querySelector<HTMLButtonElement>(
    '[aria-label="gallery.videoReview.sequenceDestination"]'
  )!;
  await act(async () => destSelect.click());
  const newTrackOpt = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[role="option"]')
  ).find((opt) => opt.textContent?.includes('gallery.videoReview.sequenceNewTrack'))!;
  await act(async () => newTrackOpt.click());
  expect(onChangeTarget).toHaveBeenCalledWith(expect.objectContaining({ newTrack: true }));

  // Switch placement mode to overwrite and verify explicit confirmation gate
  const modeSelect = host.querySelector<HTMLButtonElement>(
    '[aria-label="gallery.videoReview.insertMode"]'
  )!;
  await act(async () => modeSelect.click());
  const overwriteOpt = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[role="option"]')
  ).find((opt) => opt.textContent?.includes('gallery.videoReview.placeOverwrite'))!;
  await act(async () => overwriteOpt.click());

  const confirm = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.batchConfirm"]'
  )!;
  expect(confirm.disabled).toBe(true);
  expect(confirm.textContent).toContain('gallery.videoReview.batchOverwriteCount');

  const checkbox = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  await act(async () => checkbox.click());
  expect(confirm.disabled).toBe(false);
  entries = [{ ...entries[0]!, duration: 5 }];
  await renderTarget(false);
  expect(checkbox.checked).toBe(false);
  expect(confirm.disabled).toBe(true);
  await act(async () => checkbox.click());
  await act(async () => confirm.click());
  expect(onConfirm).toHaveBeenCalledWith(
    expect.objectContaining({ replacing: true }),
    2,
    'overwrite'
  );

  // New track mode exposes presenter/camera role toggle
  onChangeTarget.mockClear();
  await renderTarget(true, false);
  const roleLabel = Array.from(host.querySelectorAll('*')).find(
    (el) => el.textContent === 'gallery.videoReview.presenterRole'
  )!;
  const roleButtons = roleLabel.parentElement!.querySelectorAll<HTMLButtonElement>('button');
  await act(async () => roleButtons[roleButtons.length - 1]!.click());
  expect(onChangeTarget).toHaveBeenCalledWith(expect.objectContaining({ camera: true }));
});

it('blocks locked audio and occupied music, allowing voiceover overlap and a free track', () => {
  const sequence = sequenceFixture(10);
  const audio = [{ timelineStart: 1, duration: 3 }];
  function render(lane: 'voiceover' | 'music', locked: boolean, occupied: boolean) {
    const entry: BatchEntry = {
      id: 'a',
      attemptId: '1',
      mediaId: 'music',
      filename: 'audio.wav',
      mediaKind: 'audio',
      audioLane: lane,
      status: 'ready',
      duration: 2,
      source: { kind: 'library', mediaKind: 'audio', mediaId: 'music', filename: 'audio.wav' },
    };
    const controls = {
      focus: { sync: [] },
      resource: {
        session: {
          getSnapshot: () => ({
            document: {
              advancedContent: { audio: { music: occupied ? audio : [], voiceover: audio } },
            },
            snapshot: { workspace: { advanced: { ui: { lockedTracks: { [lane]: locked } } } } },
          }),
        },
      },
    } as unknown as Controls;
    act(() =>
      root.render(
        <SequenceControlsContext.Provider value={controls}>
          <SequenceBatchPanel
            inline
            entries={[entry]}
            target={{ sequence, trackId: sequence.tracks[0]!.id, time: 2, newTrack: false }}
            processing={false}
            committing={false}
            commitFailed={false}
            onChangeTarget={vi.fn()}
            onMove={vi.fn()}
            onRemove={vi.fn()}
            onDurationChange={vi.fn()}
            onAudioLaneChange={vi.fn()}
            onResolveDuplicate={vi.fn()}
            onRetry={vi.fn()}
            onBack={vi.fn()}
            onClose={vi.fn()}
            onConfirm={vi.fn()}
          />
        </SequenceControlsContext.Provider>
      )
    );
    return host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.batchConfirm"]')!
      .disabled;
  }
  expect(render('music', false, true)).toBe(true);
  expect(host.textContent).toContain('gallery.videoReview.batchMusicOccupied');
  expect(render('music', false, false)).toBe(false);
  expect(render('voiceover', true, true)).toBe(true);
  expect(host.textContent).toContain('gallery.videoReview.trackEditBlocked');
  expect(render('voiceover', false, true)).toBe(false);
  expect(host.textContent).toContain('gallery.videoReview.batchAudioOverlapNotice');
});
