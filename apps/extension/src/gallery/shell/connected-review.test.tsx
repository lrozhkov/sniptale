// @vitest-environment jsdom
import { it, expect, vi } from 'vitest';
import { act, useContext } from 'react';
import {
  ReviewAudioContext,
  ReviewPresentationContext,
  ReviewBackupContext,
  ReviewCatalogContext,
} from '../../composition/video-review/review-resources';
import { createRoot } from 'react-dom/client';
import { ConnectedReview } from './connected-review';
vi.mock('../../composition/video-review/start', () => ({ ReviewStart: () => 'start' }));
vi.mock('./app-shell', () => ({ GalleryApp: () => 'library' }));
vi.mock('../video-review/standalone-settings', () => ({ StandaloneSettings: () => null }));
vi.mock('../../platform/i18n', () => ({ translate: (s: string) => s }));
function useSources() {
  return {
    audio: useContext(ReviewAudioContext)!,
    presentation: useContext(ReviewPresentationContext)!,
    backup: useContext(ReviewBackupContext)!,
    catalog: useContext(ReviewCatalogContext)!,
  };
}
let sources: ReturnType<typeof useSources>;
let newProject: (sourceId: string) => Promise<void>;
let duplicateProject: (() => Promise<void>) | undefined;
vi.mock('../../composition/video-review', () => ({
  VideoReview({
    onBack,
    feedback,
    onNewProject,
    onDuplicateProject,
  }: {
    onBack: () => void;
    feedback: import('react').ReactNode;
    onNewProject: typeof newProject;
    onDuplicateProject?: typeof duplicateProject;
  }) {
    sources = useSources();
    newProject = onNewProject;
    duplicateProject = onDuplicateProject;
    return (
      <>
        <button onClick={onBack}>back</button>
        {feedback}
      </>
    );
  },
}));
it('recovers the archive, reports blocked navigation and releases a captured pointer', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const node = document.createElement('div');
  const root = createRoot(node);
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const connection = {
    editorOnly: false,
    idleGeneration: () => 'idle',
    libraryFile: vi.fn(),
    catalog: vi.fn(),
    waveform: vi.fn(),
    archive: vi.fn().mockResolvedValue({ id: 'download', omitted: 0 }),
    current: vi.fn().mockReturnValue(null),
    subscribe: vi.fn(() => () => {}),
    install: vi.fn(),
    settingsMessage: vi.fn(),
    read: vi
      .fn()
      .mockResolvedValueOnce({ ticket: 'saved', name: 'file.zip' })
      .mockResolvedValueOnce({ id: 'grant' })
      .mockResolvedValue(null),
    newProject: vi.fn(),
    duplicateProject: vi.fn(),
    create: vi.fn().mockResolvedValue(undefined),
    navigate: vi.fn().mockRejectedValueOnce(Error('save-required')).mockResolvedValue(undefined),
  };
  const render = () => act(async () => root.render(<ConnectedReview connection={connection} />));
  try {
    await render();
    expect(node.textContent).toContain('file.zip');
    await act(async () => node.querySelector('button')!.click());
    expect(click).toHaveBeenCalledOnce();
    expect(node.textContent).toBe('library');
    connection.editorOnly = true;
    await render();
    expect(node.textContent).toBe('start');
    for (const kind of ['create', 'open'])
      await act(async () => {
        window.dispatchEvent(new CustomEvent('sniptale-' + kind + '-project', { detail: 'p' }));
      });
    expect(connection.create).toHaveBeenCalledWith('p');
    expect(node.textContent).toContain('gallery.videoReview.saveFailed');
    const pointer = vi.fn();
    const audioAssets = [['id', { filename: 'sound.mp3' }]];
    connection.current.mockReturnValue({
      view: { audioAssets },
      pointer,
      generation: 'g',
      version: () => 'current',
      projectId: 'p',
    });
    await render();
    expect(sources.audio.initial).toEqual(audioAssets);
    await newProject('B');
    expect(connection.newProject).toHaveBeenCalledExactlyOnceWith('g', 'current', 'B');
    await duplicateProject?.();
    expect(connection.duplicateProject).toHaveBeenCalledExactlyOnceWith('g', 'current');
    await sources.audio.assets();
    await sources.audio.preview('sound');
    await sources.audio.waveform();
    await sources.catalog();
    await sources.presentation.list();
    await sources.presentation.thumbnail('image');
    expect(connection.read.mock.calls.slice(-4)).toEqual([
      [{ kind: 'audio-assets' }],
      [{ kind: 'audio-preview', id: 'sound' }],
      [{ kind: 'presentation-library' }],
      [{ kind: 'presentation-thumbnail', id: 'image' }],
    ]);
    expect(connection.catalog).toHaveBeenCalledOnce();
    await sources.presentation.list(true);
    await sources.presentation.thumbnail('recording', true);
    expect(connection.read.mock.calls.slice(-2)).toEqual([
      [{ kind: 'presentation-library', sequence: true }],
      [{ kind: 'presentation-thumbnail', id: 'recording', sequence: true }],
    ]);
    expect(connection.waveform).toHaveBeenCalledOnce();
    const options = {
      scope: 'selected' as const,
      selected: { mediaAssetIds: ['p'], scenarioProjectIds: [], videoProjectIds: [] },
      includeDrafts: true,
      includeSourceMetadata: false,
      includeTelemetry: false,
      includeWebSnapshots: false,
    };
    await expect(sources.backup(options, 27)).rejects.toThrow('closed');
    vi.stubGlobal('sniptaleConnectedGallery', connection);
    await sources.backup(options, 27);
    expect(connection.archive).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ options, revision: 27, mode: 'review' })
    );
    for (const kind of ['pointerdown', 'pointerup'])
      await act(async () => {
        window.dispatchEvent(Object.assign(new Event(kind), { isPrimary: true }));
      });
    expect(pointer.mock.calls).toEqual([[true], [false]]);
    connection.navigate.mockRejectedValueOnce(Error('save-required'));
    await act(async () => node.querySelector('button')!.click());
    expect(node.querySelector('[data-review-issue="navigation"]')?.textContent).toContain(
      'gallery.videoReview.saveFailed'
    );
    expect(connection.navigate).toHaveBeenLastCalledWith(null);
    connection.current.mockReturnValue(null);
    await render();
    expect(node.textContent).toBe('start');
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
    click.mockRestore();
  }
});

it('keeps local Gallery consent and Desktop block grants outside connected CLI and MCP export', async () => {
  const { editingToolSchemas, editorTools } =
    await import('@sniptale/runtime-contracts/video/editing');
  const exporter = editorTools.find(({ name }) => name === 'export.start');
  const input = {
    requestId: crypto.randomUUID(),
    version: crypto.randomUUID(),
    format: 'video',
    container: 'mp4',
  };
  expect(exporter?.input.safeParse(input).success).toBe(true);
  const intent = { provider: 'desktop' };
  expect(exporter?.input.safeParse({ ...input, render: intent }).success).toBe(true);
  for (const extra of [
    { action: { op: 'grant' } },
    { render: { ...intent, action: { op: 'grant' } } },
    { render: { ...intent, ticket: 'local' } },
    { render: { ...intent, url: 'http://127.0.0.1/' } },
    { render: { ...intent, grant: true } },
  ]) {
    expect(exporter?.input.safeParse({ ...input, ...extra }).success).toBe(false);
  }
  for (const mcp of [false, true]) {
    const tools = editingToolSchemas(true, mcp, mcp);
    const schema = tools.find(({ name }) => name === 'export.start')?.inputSchema;
    expect(schema?.additionalProperties).toBe(false);
    expect(schema?.properties).not.toHaveProperty('action');
    expect(schema?.properties).toMatchObject({ render: { additionalProperties: false } });
    expect(schema?.properties).not.toHaveProperty('ticket');
  }
});
