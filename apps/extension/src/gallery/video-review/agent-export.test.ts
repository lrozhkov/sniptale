import { afterEach, expect, it, vi } from 'vitest';
import { sequenceBackupWorkspace } from '../../composition/persistence/review-workspaces/backup-restore.test-support';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { createTextTakeBatchFixture } from '../../workflows/video-review/text-take-batch.test-support';
import { exportReviewedMaterial } from '../../workflows/video-review/material-export';
import * as planner from '../../workflows/video-review/render-planner';
import { agentExportCapabilities, exportAgentMaterial } from './agent-export';
import type { OutputContext } from './agent-output';

vi.mock('../../workflows/video-review/material-export', async (original) => ({
  ...(await original<typeof import('../../workflows/video-review/material-export')>()),
  exportReviewedMaterial: vi.fn(),
}));

afterEach(() => vi.resetAllMocks());

function materialExport(session: ReturnType<typeof createTextTakeBatchFixture>['session']) {
  const context = {
    resource: { session, filename: 'project.webm' },
    exporter: { index: { physical: { duration: 40 } } },
  } as unknown as OutputContext;
  return (material: Parameters<typeof exportAgentMaterial>[1], mainOffset = 0) =>
    exportAgentMaterial(context, material, mainOffset, new AbortController().signal, vi.fn());
}

it('uses the admitted main placement and text IDs for both subtitle formats', async () => {
  const { session } = createTextTakeBatchFixture();
  const output = materialExport(session);
  try {
    const srt = await output({ kind: 'subtitles', format: 'srt', ids: ['text-1'] }, 2);
    const text = await srt.text();
    expect(text).toContain('00:00:05,000');
    expect(text).toContain('Narration 1');
    expect(text).not.toContain('Narration 0');
    const vtt = await output({ kind: 'subtitles', format: 'vtt', onlyShown: true });
    expect(await vtt.text()).toContain('WEBVTT');
    await expect(output({ kind: 'subtitles', format: 'srt', ids: ['gone'] })).rejects.toThrow(
      'missing-target'
    );
    await expect(output({ kind: 'subtitles', format: 'vtt', language: 'zz' })).rejects.toThrow(
      'empty-range'
    );
  } finally {
    await session.dispose();
  }
});

it('matches published chapters and escapes marker titles for CSV on their own clock', async () => {
  const workspace = sequenceBackupWorkspace(1);
  workspace.advanced.ui.mode = 'advanced';
  const session = createVideoReviewSession({ workspace, draft: null });
  const sequence = session.getSnapshot().document.sequence!;
  sequence.structure = {
    scenes: [],
    markers: [
      { id: 'm', time: 0.25, title: '=1+"2"', chapter: false, color: 'blue' },
      { id: 'c', time: 1.75, title: 'Steps', chapter: true, color: 'teal' },
    ],
  };
  const output = materialExport(session);
  try {
    const chapters = await output({ kind: 'chapters', format: 'txt', source: 'markers' }, 2);
    expect(await chapters.text()).toBe('00:03 Steps');
    const markers = await output({ kind: 'markers', format: 'csv' }, 2);
    expect(await markers.text()).toBe('00:00.25,"\'=1+""2"""\r\n00:01.75,"Steps"');
    await expect(output({ kind: 'chapters', format: 'txt', source: 'scenes' })).rejects.toThrow(
      'empty-range'
    );
  } finally {
    await session.dispose();
  }
});

it('forwards physical input and edited bounds to the existing material owner', async () => {
  const { session } = createTextTakeBatchFixture();
  const output = materialExport(session);
  const selection = { start: 0.25, end: 1.5 };
  const render = vi.mocked(exportReviewedMaterial);
  render.mockRejectedValue(Error('encoding-failed'));
  try {
    for (const material of [
      { kind: 'frame', time: 1 },
      { kind: 'audio', scope: 'selection', selection },
      { kind: 'animation', format: 'webp', selection, fps: 15, resolution: '480P' },
    ] as const) {
      await expect(output(material)).rejects.toThrow('encoding-failed');
      const request = render.mock.calls.at(-1)![0];
      expect(request.snapshot).toBe(session.getSnapshot().snapshot);
      expect(request.index.duration).toBe(40);
      expect(request.material).toMatchObject(
        material.kind === 'frame'
          ? material
          : {
              ...material,
              selection: { kind: 'range', ...selection, result: selection },
            }
      );
    }
  } finally {
    await session.dispose();
  }
});

it('reads the saved project without opening media or using the active export dialog', async () => {
  const workspace = sequenceBackupWorkspace(1);
  workspace.advanced.ui.mode = 'advanced';
  const session = createVideoReviewSession({ workspace, draft: null });
  const profiles = [{ container: 'webm', codec: 'vp9', audio: 'opus' }] as const;
  const query = vi
    .spyOn(planner, 'reviewBrowserProfiles')
    .mockResolvedValueOnce([...profiles])
    .mockResolvedValue([]);
  const version = crypto.randomUUID();
  const signal = new AbortController().signal;
  const index = {
    duration: workspace.source.duration,
    rotation: 0,
    container: 'webm',
    videoCodec: 'vp9',
    audioCodec: 'opus',
    boundaries: [0, workspace.source.duration],
  };
  const exporter = {
    index: null,
    renderSettings: { format: 'mp4', frameRate: 60 },
    checkingCodecs: true,
  };
  const context = {
    resource: {
      session,
      get file() {
        throw Error('unexpected media access');
      },
    },
    exporter,
  } as unknown as OutputContext;
  try {
    await expect(agentExportCapabilities(context, version, signal)).rejects.toThrow('indexing');
    expect(query).not.toHaveBeenCalled();
    Object.assign(exporter, { index });
    const before = session.getSnapshot();
    expect(await agentExportCapabilities(context, version, signal)).toEqual({
      version,
      providers: [
        { provider: 'browser', status: 'available', profiles },
        { provider: 'server', status: 'unavailable', reason: 'not-configured' },
      ],
    });
    expect(await agentExportCapabilities(context, version, signal, undefined, 8874171)).toEqual({
      version,
      providers: [{ provider: 'server', status: 'unavailable', reason: 'not-configured' }],
    });
    expect(query).toHaveBeenCalledOnce();
    const [facts] = query.mock.calls[0]!;
    expect(facts).toMatchObject({
      signal,
      index: { container: 'webm' },
      includeBookends: true,
      fragmentOffset: 0,
    });
    expect(facts).not.toHaveProperty('renderSettings');
    expect((await agentExportCapabilities(context, version, signal)).providers[0]).toEqual({
      provider: 'browser',
      status: 'unavailable',
      reason: 'unsupported',
    });
    const binding = vi.fn();
    vi.stubGlobal('__sniptaleLocalRender', binding);
    expect(
      (await agentExportCapabilities(context, version, signal, crypto.randomUUID())).providers[1]
    ).toEqual({
      provider: 'server',
      status: 'unavailable',
      reason: 'unsupported',
    });
    expect(binding).not.toHaveBeenCalled();
    expect(session.getSnapshot()).toEqual(before);
  } finally {
    vi.unstubAllGlobals();
    query.mockRestore();
    await session.dispose();
  }
});
