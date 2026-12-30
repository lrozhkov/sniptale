import { beforeEach, expect, it, vi } from 'vitest';
import {
  editingTools,
  parseEditingRequest,
  type EditingRequest,
} from '@sniptale/runtime-contracts/video/editing';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { TOOL_TEMPLATE_KEY_PREFIX } from '../../composition/persistence/annotation-text-templates/storage';
import { AUDIO_PRESET_STORAGE_KEY } from '../../composition/persistence/audio-presets/catalog';
import { createQuickEditWatermark } from '../../features/video/project/scene/watermark';
import {
  createQuickEditAdvancedContent,
  createQuickEditAdvancedState,
} from '../../features/video/review/advanced/defaults';
import { createQuickEditWebcam } from '../../features/video/review/advanced/webcam';
import { createQuickEditZoomRegion, spatialFocus } from '../../features/video/review/advanced/zoom';
import { createReviewRectangle } from '../../features/video/review/annotation-effects/shape';
import { createSourceImageFilter } from '../../features/image-filters/contract';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import { replayReviewHistory } from '../../features/video/review/document';
import { applySequenceChange } from '../../features/video/review/montage/history';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import type { TemplateTool } from '../../features/video/review/templates/contract';
import type { ReviewDocument, ReviewOperation } from '../../features/video/review/types';
import { applyAgentTemplate, readAgentTemplates } from './agent-templates';

const storage = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
const fonts = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('../../composition/persistence/infrastructure/browser-storage', () => ({
  browserStorage: { local: storage },
}));
vi.mock('../../workflows/fonts/prepare', () => ({ prepareLibraryFonts: fonts }));

beforeEach(() => {
  storage.get.mockReset().mockResolvedValue({});
  storage.set.mockReset();
  fonts.mockReset();
});

type Apply = Extract<EditingRequest, { type: 'templates.apply' }>;

function project() {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const titles = ['a', 'b'].map((id, i) =>
    createReviewAnnotationTextClip(id, 'Private title ' + id, i, i + 1, i)
  );
  titles[0]!.color = '#123456';
  titles[1]!.color = '#fedcba';
  const document: ReviewDocument = {
    advancedContent: {
      ...createQuickEditAdvancedContent(),
      annotationEffects: { enabled: true, instances: [], textClips: titles },
    },
    edits: [],
    annotations: [],
    canvasComments: [],
  };
  const session = { getSnapshot: () => ({ document, snapshot: { workspace: { advanced } } }) };
  const version = crypto.randomUUID();
  const available = vi.fn(() => true);
  const history: ReviewOperation[] = [];
  const apply = vi.fn(async (operation: ReviewOperation, dryRun = false) => {
    if (!dryRun) history.push(operation);
  });
  const read = (tool: TemplateTool) =>
    readAgentTemplates(session, { type: 'templates.read', version, tool }, available);
  const write = (input: Pick<Apply, 'tool' | 'source' | 'target' | 'groups' | 'dryRun'>) =>
    applyAgentTemplate(
      session,
      { type: 'templates.apply', version, requestId: crypto.randomUUID(), ...input },
      available,
      apply
    );
  return { document, ui: advanced.ui, titles, read, write, available, apply, history };
}

it('lists twelve inspector tools without exposing saved values, source media or project text', async () => {
  const { document, read } = project();
  const content = document.advancedContent;
  document.sequence = sequenceFixture();
  content.annotationEffects!.shapeClips = [createReviewRectangle(0, 3, 2)];
  content.annotationEffects!.instances = [
    {
      id: 'effect',
      order: 3,
      enabled: true,
      attachment: 'content',
      start: 0,
      end: 2,
      transform: { x: 0.1, y: 0.3, width: 0.8, height: 0.4, rotation: 0 },
      snapshotId: 'private-effect',
      controls: { title: 'Private label' },
    },
  ];
  content.zoom.regions = [
    createQuickEditZoomRegion({ id: 'zoom', at: 0 }),
    spatialFocus(createQuickEditZoomRegion({ id: 'spatial', at: 3 })),
  ];
  const size = { width: 640, height: 480 };
  content.webcam = createQuickEditWebcam('project-asset:private-camera', size, size);
  content.watermark = createQuickEditWatermark('Private watermark');
  for (const tool of [
    'text',
    'shape',
    'graphic',
    'audio',
    'source-style',
    'zoom',
    'spatial',
    'cursor',
    'webcam',
    'captions',
    'background',
    'watermark',
  ] as const) {
    const catalog = await read(tool);
    editingTools
      .find((t) => t.name === 'templates.read')!
      .output.parse({ version: crypto.randomUUID(), ...catalog });
    expect(catalog.targets.length, tool).toBeGreaterThan(0);
    expect(
      catalog.targets.every((item) => item.groups.length > 0),
      tool
    ).toBe(true);
    expect(catalog.templates.some((item) => item.builtin)).toBe(
      tool === 'text' || tool === 'audio'
    );
    expect(JSON.stringify(catalog)).not.toMatch(/private|#123456|snapshot|bytes-A|media-A/i);
  }
  expect(storage.set).not.toHaveBeenCalled();
});

it('copies only selected groups, preserves placement and text, and produces one reversible change', async () => {
  const { document, titles, read, write, apply, history } = project();
  const { targets } = await read('text');
  const from = targets.find((item) => item.id === 'a')!;
  const to = targets.find((item) => item.id === 'b')!;
  expect(from.optional).toContain('blend');
  const input = {
    tool: 'text' as const,
    source: { target: from.key },
    target: to.key,
    groups: ['paint'],
  };
  expect(await write({ ...input, dryRun: true })).toEqual({ changed: true, applied: false });
  expect(apply).toHaveBeenCalledWith(expect.objectContaining({ target: 'advancedContent' }), true);
  expect(history).toHaveLength(0);
  const result = await write(input);
  editingTools
    .find((t) => t.name === 'templates.apply')!
    .output.parse({ version: crypto.randomUUID(), dirty: true, ...result });
  expect(result).toEqual({ changed: true, applied: true });
  expect(history).toHaveLength(1);
  const media = { width: 1280, height: 720, duration: 5, size: 12, mimeType: 'video/webm' };
  const replay = (cursor: number) => replayReviewHistory(history, cursor, media, document);
  const updated = replay(1).advancedContent.annotationEffects!.textClips!;
  expect(updated[1]).toEqual({ ...titles[1], color: titles[0]!.color });
  expect(updated[0]).toEqual(titles[0]);
  expect(replay(0)).toEqual(document);
  expect(replay(1).advancedContent.annotationEffects!.textClips).toEqual(updated);
  expect(await write({ ...input, target: from.key })).toEqual({ changed: false, applied: false });
  expect(history).toHaveLength(1);
});

it('requires known groups and authorized targets and rechecks locks, versions and font readiness', async () => {
  const { ui, read, write, available, apply } = project();
  const { targets } = await read('text');
  const input = {
    tool: 'text' as const,
    target: targets[1]!.key,
    source: { templateId: 'marker', revision: 'builtin' },
    groups: ['paint', 'font'],
  };
  const request = {
    type: 'templates.apply',
    requestId: crypto.randomUUID(),
    version: crypto.randomUUID(),
    ...input,
  };
  expect(() => parseEditingRequest({ ...request, source: { snapshot: {} } })).toThrow();
  expect(() => parseEditingRequest({ ...request, groups: ['paint', 'paint'] })).toThrow();
  await expect(write({ ...input, groups: ['paint', 'unknown'] })).rejects.toThrow('template-group');
  await expect(write({ ...input, target: 'other' })).rejects.toThrow('missing-target');
  ui.lockedTracks = { annotationEffects: true };
  expect((await read('text')).targets[1]!.locked).toBe(true);
  await expect(write(input)).rejects.toThrow('track-locked');
  delete ui.lockedTracks;
  fonts.mockRejectedValueOnce(Error('Private font failure'));
  await expect(write(input)).rejects.toThrow('font-unavailable');
  fonts.mockImplementationOnce(async () => {
    available.mockReturnValue(false);
  });
  await expect(write(input)).rejects.toThrow('stale');
  expect(apply).not.toHaveBeenCalled();
  available.mockReturnValue(true);
  expect(await write(input)).toEqual({ changed: true, applied: true });
});

it('uses a sparse profile record, refuses a revision change during admission and never writes settings', async () => {
  const { read, write, apply, history } = project();
  const record = {
    id: crypto.randomUUID(),
    revision: crypto.randomUUID(),
    name: 'Private text style',
    template: { version: 1, tool: 'text', groups: { paint: { color: '#765432' } } },
  };
  storage.get.mockImplementation(async () => ({
    [TOOL_TEMPLATE_KEY_PREFIX + 'text']: {
      version: 1,
      deletionRevision: null,
      records: [structuredClone(record)],
    },
  }));
  const catalog = await read('text');
  expect(catalog.profile).toBe('ready');
  const saved = catalog.templates.find((item) => !item.builtin)!;
  expect(saved.groups).toEqual(['paint']);
  expect(JSON.stringify(catalog)).not.toMatch(/Private|#765432/);
  const input = {
    tool: 'text' as const,
    target: catalog.targets[0]!.key,
    source: { templateId: saved.id, revision: saved.revision },
    groups: ['paint'],
  };
  fonts.mockImplementationOnce(async () => {
    record.revision = crypto.randomUUID();
  });
  await expect(write(input)).rejects.toThrow('stale');
  await expect(write(input)).rejects.toThrow('stale');
  expect(apply).not.toHaveBeenCalled();
  expect(await write({ ...input, source: { ...input.source, revision: record.revision } })).toEqual(
    { changed: true, applied: true }
  );
  expect(history[0]).toMatchObject({
    target: 'advancedContent',
    after: {
      annotationEffects: {
        textClips: [expect.objectContaining({ color: '#765432' }), expect.anything()],
      },
    },
  });
  expect(storage.set).not.toHaveBeenCalled();
});

it('filters disabled audio presets and commits the selected processing to the sequence owner', async () => {
  const { document, read, write, history } = project();
  document.sequence = sequenceFixture();
  storage.get.mockResolvedValue({
    [AUDIO_PRESET_STORAGE_KEY]: {
      version: 1,
      generation: crypto.randomUUID(),
      presets: [],
      preferences: { disabledIds: ['builtin:room'], defaultId: null },
    },
  });
  const { templates, targets } = await read('audio');
  expect(templates.some((option) => option.id === 'builtin:room')).toBe(false);
  expect(targets.some((target) => target.lane === 'role:sfx')).toBe(true);
  const input = {
    tool: 'audio' as const,
    target: targets.find((target) => target.lane === 'track:screen')!.key,
    source: { templateId: 'builtin:room', revision: 'builtin' },
    groups: ['effects'],
  };
  await expect(write(input)).rejects.toThrow('template-unavailable');
  const enabled = templates.find((option) => option.id === 'builtin:telephone')!;
  await write({ ...input, source: { templateId: enabled.id, revision: enabled.revision } });
  const operation = history[0];
  if (operation?.target !== 'sequence') throw Error('Expected a sequence change');
  const after = applySequenceChange(document.sequence, operation.change, 'redo');
  expect(after.tracks[0]!.audio.audioProcessing?.effects.length).toBeGreaterThan(0);
  expect(applySequenceChange(after, operation.change, 'undo')).toEqual(document.sequence);
});

it('refuses an ambiguous style interval without removing a protective filter', async () => {
  const { document, read, write, history } = project();
  const sequence = sequenceFixture();
  const track = sequence.tracks[0]!;
  const shared = { id: 'shared', start: 0, end: 1, appearance: {} };
  const enter = { type: 'dissolve' as const, duration: 0.25 };
  const donor = { ...shared, id: 'donor', start: 2, end: 3, enter };
  const sourceFilters = { version: 1 as const, filters: [createSourceImageFilter('blur', 'hide')] };
  const first = { ...track, styles: [shared, donor] };
  document.sequence = { ...sequence, tracks: [first] };
  const previous = await read('source-style');
  const target = previous.targets.find((item) => item.id === shared.id)!.key;
  const source = { target: previous.targets.find((item) => item.id === donor.id)!.key };
  const second = {
    ...track,
    id: 'other',
    clips: [{ ...track.clips[0]!, id: 'other-clip', occurrenceId: 'second' }],
    styles: [{ ...shared, appearance: { sourceFilters } }],
  };
  document.sequence = { ...sequence, tracks: [first, second] };
  const input = { tool: 'source-style' as const, source, target, groups: ['enter'] };
  await expect(write(input)).rejects.toThrow('missing-target');
  expect(history).toHaveLength(0);
  expect(document.sequence.tracks[1]!.styles[0]!.appearance.sourceFilters).toEqual(sourceFilters);
  const { targets } = await read('source-style');
  expect(targets.some((item) => item.id === shared.id)).toBe(false);
  expect(targets.some((item) => item.key === source.target)).toBe(true);
});

it('distinguishes track, clip and range owners and rejects an incompatible group without partial changes', async () => {
  const { document, read, write, history } = project();
  const sequence = sequenceFixture();
  const track = sequence.tracks[0]!;
  document.sequence = {
    ...sequence,
    tracks: [
      {
        ...track,
        styles: [
          {
            id: 'style',
            start: 1,
            end: 3,
            appearance: { windowHeader: { ...DEFAULT_WINDOW_HEADER, title: 'Private title' } },
          },
        ],
      },
    ],
  };
  const { targets } = await read('source-style');
  expect(targets).toHaveLength(3);
  expect(JSON.stringify(targets)).not.toContain('Private title');
  const range = targets.find((item) => item.id === 'style')!;
  const clip = targets.find((item) => item.id === 'a1')!;
  const input = {
    tool: 'source-style' as const,
    source: { target: range.key },
    target: clip.key,
    groups: ['windowHeader'],
  };
  await expect(write({ ...input, groups: [...input.groups, 'enter'] })).rejects.toThrow(
    'template-incompatible'
  );
  expect(history).toHaveLength(0);
  await write(input);
  const operation = history[0];
  if (operation?.target !== 'sequence') throw Error('Expected a sequence change');
  const after = applySequenceChange(document.sequence, operation.change, 'redo');
  const header = after.tracks[0]!.clips[0]!.appearance?.windowHeader;
  expect(header?.kind).toBe(DEFAULT_WINDOW_HEADER.kind);
  expect(header?.title).not.toBe('Private title');
  expect(after.tracks[0]!.styles).toEqual(document.sequence.tracks[0]!.styles);
  document.sequence = { ...sequence, tracks: [{ ...document.sequence.tracks[0]!, locked: true }] };
  expect((await read('source-style')).targets.every((item) => item.locked)).toBe(true);
  await expect(write(input)).rejects.toThrow('track-locked');
  expect(history).toHaveLength(1);
});

it('refuses private profile media and preserves independent project tools on a storage failure', async () => {
  const { read, write, apply } = project();
  const id = crypto.randomUUID();
  const revision = crypto.randomUUID();
  storage.get.mockResolvedValue({
    [TOOL_TEMPLATE_KEY_PREFIX + 'background']: {
      version: 1,
      deletionRevision: null,
      records: [
        {
          id,
          revision,
          name: 'Private',
          template: {
            version: 1,
            tool: 'background',
            groups: { background: { type: 'image', assetId: 'project-asset:foreign' } },
          },
        },
      ],
    },
  });
  const { targets, profile, templates } = await read('background');
  expect(profile).toBe('unavailable');
  expect(templates).toEqual([]);
  await expect(
    write({
      tool: 'background',
      target: targets[0]!.key,
      source: { templateId: 'tool:' + id, revision },
      groups: ['background'],
    })
  ).rejects.toThrow('template-unavailable');
  expect(apply).not.toHaveBeenCalled();
  storage.get.mockRejectedValue(Error('Private storage failure'));
  const text = await read('text');
  expect(text.profile).toBe('unavailable');
  await write({
    tool: 'text',
    target: text.targets[1]!.key,
    source: { target: text.targets[0]!.key },
    groups: ['paint'],
  });
  expect(apply).toHaveBeenCalledOnce();
});
