// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { translate } from '../../platform/i18n';
import { captureProjectCover, ReviewProjectInfo } from './project-info';
import { createQuickEditWebcam } from '../../features/video/review/advanced/webcam';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
vi.mock('../persistence/media-library', () => ({
  getMediaLibraryEntry: async (id: string) =>
    id === 'media-B' ? { filename: 'added.mp4' } : undefined,
}));
const read = vi.hoisted(() => vi.fn());
vi.mock('../../workflows/video-review/webcam-source', () => ({
  readReviewWebcamInformation: read,
}));
vi.mock('./project-controls', () => ({
  ReviewProjectTitle: ({ name }: { name: string }) => <span>{name}</span>,
}));
const source = { width: 640, height: 480, duration: 12, size: 16836, mimeType: 'video/webm' };
const base = {
  resource: { file: new File(['video'], 'screen.webm'), source },
  name: 'Project',
  busy: false,
  onRename: undefined,
  index: null,
  camera: createQuickEditWebcam('project-asset:camera', source, source),
  cameraPending: true,
  cameraAttempt: 0,
  active: true,
};
afterEach(() => {
  read.mockReset();
  vi.unstubAllGlobals();
});
it('lists active file facts and drops the opening file after deletion while keeping its session', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const sequence = sequenceFixture();
  const original = sequence.sources[0]!;
  const second = {
    ...original,
    id: 'B',
    mediaId: 'media-B',
    assetId: 'new',
    width: 1024,
    height: 768,
  };
  const resource = { ...base.resource, sequenceSource: original };
  try {
    await act(async () =>
      root.render(
        <ReviewProjectInfo
          {...base}
          resource={resource}
          sequence={{ ...sequence, sources: [original, second] }}
        />
      )
    );
    expect(host.textContent).toContain('screen.webm');
    expect(host.textContent).toContain('added.mp4');
    expect(host.textContent).toContain('1920 × 1080');
    await act(async () =>
      root.render(
        <ReviewProjectInfo
          {...base}
          resource={resource}
          sequence={{ ...sequence, sources: [second] }}
        />
      )
    );
    expect(host.textContent).not.toContain('screen.webm');
    expect(host.textContent).not.toContain('1920 × 1080');
    expect(host.textContent).toContain('1024 × 768');
  } finally {
    act(() => root.unmount());
  }
});

it('waits for camera publication, then displays the retained source facts and original name', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  read.mockResolvedValue({ source, filename: 'original-camera.webm' });
  try {
    await act(async () => root.render(<ReviewProjectInfo {...base} />));
    expect(read).not.toHaveBeenCalled();
    const camera = host.querySelector('[data-ui="gallery.videoReview.projectCameraInfo"]')!;
    expect(camera.querySelector('[role="status"]')?.textContent).toContain(
      translate('common.states.loading')
    );
    await act(async () => root.render(<ReviewProjectInfo {...base} cameraPending={false} />));
    expect(read).toHaveBeenCalledOnce();
    expect(read.mock.calls[0]?.[0]).toBe('project-asset:camera');
    expect(camera.textContent).toContain('original-camera.webm');
    expect(camera.textContent).toContain('640 × 480');
    expect(camera.textContent).toContain('0:12.000');
    expect(camera.textContent).not.toContain('project-asset:');
    expect(host.textContent).toContain('Project');
  } finally {
    await act(async () => root.unmount());
  }
});
it('cancels a stale metadata read and permits an explicit recovery attempt after failure', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  let finish!: (value: { source: typeof source; filename: string }) => void;
  read.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  try {
    await act(async () => root.render(<ReviewProjectInfo {...base} cameraPending={false} />));
    const signal: AbortSignal = read.mock.calls[0]![1];
    await act(async () =>
      root.render(<ReviewProjectInfo {...base} cameraPending={false} active={false} />)
    );
    expect(signal.aborted).toBe(true);
    await act(async () => finish({ source, filename: 'stale.webm' }));
    expect(host.textContent).not.toContain('stale.webm');
    read.mockRejectedValueOnce(new Error('unavailable'));
    await act(async () => root.render(<ReviewProjectInfo {...base} cameraPending={false} />));
    expect(host.textContent).toContain('Project');
    const camera = host.querySelector('[data-ui="gallery.videoReview.projectCameraInfo"]')!;
    expect(camera.querySelector('[role="alert"]')?.textContent).toContain(
      translate('gallery.preview.sourceMissing')
    );
    read.mockResolvedValueOnce({ source, filename: 'recovered.webm' });
    await act(async () =>
      root.render(<ReviewProjectInfo {...base} cameraPending={false} cameraAttempt={1} />)
    );
    expect(host.textContent).toContain('recovered.webm');
    expect(camera.querySelector('[role="alert"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
  }
});

it('keeps the previous cover after refusal and replaces it on explicit retry', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const old = new Blob(['old']);
  const chosen = new Blob(['chosen']);
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL(blob: Blob | MediaSource) {
        return blob === chosen ? 'blob:chosen' : 'blob:old';
      }
      static override revokeObjectURL() {}
    }
  );
  const host = document.createElement('div');
  const root = createRoot(host);
  const save = vi.fn().mockRejectedValueOnce(Error('busy')).mockResolvedValueOnce(chosen);
  try {
    await act(async () =>
      root.render(<ReviewProjectInfo {...base} readCover={async () => old} onSetCover={save} />)
    );
    const cover = host.querySelector('[data-ui="gallery.videoReview.projectCover"]')!;
    const title = cover.previousElementSibling!;
    expect(title.getAttribute('data-layout')).toBe('inline');
    expect(title.querySelector('.sniptale-parameter-name')?.textContent).toBe(
      translate('videoEditor.app.projectNameLabel')
    );
    expect(title.querySelector('.sniptale-parameter-value')?.textContent).toBe(base.name);
    expect(cover.closest('.sniptale-parameter-row')).toBeNull();
    const button = cover.querySelector('button')!;
    expect(host.querySelector('img')?.src).toBe('blob:old');
    await act(async () => button.click());
    expect(host.querySelector('img')?.src).toBe('blob:old');
    await act(async () => button.click());
    expect(host.querySelector('img')?.src).toBe('blob:chosen');
    expect(save).toHaveBeenCalledTimes(2);
  } finally {
    act(() => root.unmount());
    vi.restoreAllMocks();
  }
});

it('captures only the published composition, ignoring hidden canvases and controls', async () => {
  const stage = document.createElement('div');
  stage.dataset['ui'] = 'gallery.videoReview.stage';
  const video = document.createElement('video');
  const output = document.createElement('div');
  output.dataset['ui'] = 'gallery.videoReview.manualPreview';
  const front = document.createElement('canvas');
  front.dataset['previewFront'] = 'true';
  stage.append(video, output);
  output.append(document.createElement('canvas'), front, document.createElement('button'));
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage,
    fillRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) =>
    callback(new Blob(['frame']))
  );
  try {
    await captureProjectCover(video);
    expect(drawImage).toHaveBeenCalledWith(front, 0, 0);
    front.remove();
    expect(() => captureProjectCover(video)).toThrow('frame-unavailable');
  } finally {
    vi.restoreAllMocks();
  }
});
