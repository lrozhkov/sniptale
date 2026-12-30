import {
  createImageProjectItem,
  createMediaItem,
  createScenarioItem,
  createVideoProjectItem,
} from '../test-support/items';
import { expect, it } from 'vitest';
import {
  createGalleryItems,
  createRemoteRootGalleryItem,
  createScenarioExportGalleryItem,
} from './adapters';
import {
  canOpenGalleryProject,
  isGalleryMediaItem,
  isGalleryQuickEditProjectItem,
  isGalleryScenarioExportItem,
  isGalleryScenarioItem,
  isGallerySelectableItem,
  isGalleryVideoProjectAvailable,
  isGalleryVideoProjectItem,
  usesGalleryImagePresentation,
} from './types';
import { createLibraryLifecycle } from '../../../composition/persistence/library-lifecycle';
import type { MediaLibraryItem } from '../../../composition/persistence/media-library/contracts';

function createMediaLibraryItem(overrides: Partial<MediaLibraryItem> = {}): MediaLibraryItem {
  return {
    id: 'asset-1',
    kind: 'image' as const,
    filename: 'capture.png',
    originalFilename: 'capture.png',
    mimeType: 'image/png',
    size: 256,
    createdAt: 10,
    updatedAt: 10,
    width: 1280,
    height: 720,
    duration: null,
    source: { kind: 'screenshot' as const },
    sourceUrl: null,
    sourceTitle: null,
    sourceFavicon: null,
    tags: ['media'],
    hasThumbnail: false,
    ...overrides,
  };
}

it('presents two saved image projects and one original as independent cards', () => {
  const original = createMediaLibraryItem();
  const items = createGalleryItems({
    mediaItems: [original],
    imageProjects: ['one', 'two'].map((id) => ({
      aggregateId: id,
      sourceMediaId: original.id,
      name: `Edit ${id}`,
      lifecycle: createLibraryLifecycle('library', 12),
      createdAt: 12,
      updatedAt: 12,
      revision: 2,
      width: 144,
      height: 80,
    })),
    presentations: [
      {
        aggregateId: 'one',
        aggregateKind: 'image',
        presentationRevision: 2,
        thumbnailBlob: new Blob(['preview']),
        updatedAt: 13,
      },
    ],
    scenarioProjects: [],
    scenarioExportsByProjectId: new Map(),
    thumbnailIds: new Set(),
    videoProjects: [],
  });
  expect(items).toEqual([
    expect.objectContaining({
      id: 'image-project:one',
      entityId: 'one',
      type: 'image-project',
      hasThumbnail: true,
    }),
    expect.objectContaining({
      id: 'image-project:two',
      entityId: 'two',
      type: 'image-project',
      hasThumbnail: false,
    }),
    expect.objectContaining({ id: original.id, type: 'media', hasThumbnail: false }),
  ]);
  expect(items.every(isGallerySelectableItem)).toBe(true);
});

it.each([{ kind: 'screenshot' }, { kind: 'stored-asset', assetId: 'asset-1' }] as const)(
  'exposes thumbnail and Save Copy eligibility for an original with $kind storage',
  (source) => {
    const [item] = createGalleryItems({
      mediaItems: [createMediaLibraryItem({ source, imageContentState: 'original' })],
      scenarioProjects: [],
      scenarioExportsByProjectId: new Map(),
      thumbnailIds: new Set(),
      videoProjects: [],
    });
    if (!item || !isGalleryMediaItem(item)) throw new Error('Missing Gallery original.');
    expect(item).toMatchObject({ id: 'asset-1', hasThumbnail: true, presentationRevision: null });
    expect(usesGalleryImagePresentation(item)).toBe(true);
  }
);

it('requires a presentation for edited stored images and excludes other media', () => {
  const image = createMediaItem({
    imageContentState: 'edited',
    source: { kind: 'stored-asset', assetId: 'edited-object' },
  });
  expect(usesGalleryImagePresentation(image)).toBe(false);
  expect(usesGalleryImagePresentation({ ...image, presentationRevision: 0 })).toBe(true);
  expect(usesGalleryImagePresentation(createMediaItem({ kind: 'recording' }))).toBe(false);
});

it('preserves project action admission across originals and their editors', () => {
  const image = createImageProjectItem();
  const video = createVideoProjectItem();
  const scenario = createScenarioItem();

  expect(canOpenGalleryProject(image)).toBe(true);
  expect(canOpenGalleryProject({ ...image, sourceAvailable: false })).toBe(false);
  expect(
    canOpenGalleryProject({
      ...image,
      lifecycle: { ...image.project.lifecycle, trashedAt: 12 },
    })
  ).toBe(false);
  expect(canOpenGalleryProject(scenario)).toBe(true);
  expect(
    canOpenGalleryProject({
      ...scenario,
      project: { ...scenario.project, availability: 'invalid' as const },
    })
  ).toBe(false);
  expect(canOpenGalleryProject(video)).toBe(false);
  expect(isGalleryVideoProjectAvailable(video)).toBe(true);
  expect(canOpenGalleryProject(createMediaItem())).toBe(false);
});

it('keeps stored scenario images on the media thumbnail path without an aggregate revision', () => {
  const [item] = createGalleryItems({
    mediaItems: [
      createMediaLibraryItem({
        id: 'scenario-image-1',
        source: { kind: 'stored-asset', assetId: 'scenario-image-1' },
        hasThumbnail: true,
        workspaceRevision: 0,
      }),
    ],
    scenarioExportsByProjectId: new Map(),
    scenarioProjects: [],
    thumbnailIds: new Set(),
    videoProjects: [],
  });

  expect(item?.hasThumbnail).toBe(true);
  expect(item?.presentationRevision).toBeUndefined();
});

it('keeps an edited image presentation after its original moves to durable asset storage', () => {
  const [item] = createGalleryItems({
    mediaItems: [
      createMediaLibraryItem({
        source: { kind: 'stored-asset', assetId: 'original-bytes' },
        imageContentState: 'edited',
        workspaceRevision: 3,
      }),
    ],
    presentations: [
      {
        aggregateId: 'asset-1',
        aggregateKind: 'image',
        updatedAt: 10,
        presentationRevision: 3,
        thumbnailBlob: new Blob(['edited']),
      },
    ],
    scenarioProjects: [],
    scenarioExportsByProjectId: new Map(),
    thumbnailIds: new Set(),
    videoProjects: [],
  });
  expect(item).toMatchObject({ id: 'asset-1', presentationRevision: 3, hasThumbnail: true });
});

it('reconstructs each saved export under its own source project after a library reload', () => {
  const projects = ['first', 'second'].map((id, index) => ({
    availability: 'available' as const,
    id,
    name: `Project ${index + 1}`,
    createdAt: index + 1,
    updatedAt: index + 1,
  }));
  const entries = new Map(
    projects.map((project) => [
      project.id,
      [
        {
          id: `export-${project.id}`,
          projectId: project.id,
          format: 'html' as const,
          filename: `${project.id}.html`,
          createdAt: 10,
          size: 100,
        },
      ],
    ])
  );
  const items = createGalleryItems({
    mediaItems: [],
    scenarioExportsByProjectId: entries,
    scenarioProjects: projects,
    thumbnailIds: new Set(),
    videoProjects: [],
  });
  const exports = items.filter((item) => item.type === 'scenario-export');
  expect(exports).toHaveLength(2);
  expect(
    exports.map((item) => [item.exportEntry.id, item.exportEntry.projectId, item.project.id])
  ).toEqual(
    expect.arrayContaining([
      ['export-first', 'first', 'first'],
      ['export-second', 'second', 'second'],
    ])
  );
});

it('creates a mixed gallery list with scenario and export items sorted by freshness', () => {
  const scenarioProject = {
    availability: 'available' as const,
    id: 'project-1',
    name: 'Scenario',
    createdAt: 20,
    updatedAt: 25,
    lifecycle: createLibraryLifecycle('temporary', 25),
    tags: ['flow'],
  };
  const exportEntry = {
    id: 'export-1',
    projectId: 'project-1',
    format: 'html' as const,
    filename: 'scenario.html',
    createdAt: 30,
    size: 1024,
  };

  const items = createGalleryItems({
    mediaItems: [createMediaLibraryItem()],
    presentations: [
      {
        aggregateId: 'project-1',
        aggregateKind: 'scenario',
        presentationRevision: 0,
        thumbnailBlob: new Blob(['scenario']),
        updatedAt: 25,
      },
    ],
    scenarioExportsByProjectId: new Map([[scenarioProject.id, [exportEntry]]]),
    scenarioProjects: [scenarioProject],
    thumbnailIds: new Set(['scenario:project-1', 'scenario-export:export-1']),
    videoProjects: [],
  });

  expect(items.map((item) => item.id)).toEqual([
    'scenario-export:export-1',
    'scenario:project-1',
    'asset-1',
  ]);
  expectMixedGalleryItems(items);
});

function expectMixedGalleryItems(items: ReturnType<typeof createGalleryItems>): void {
  expect(isGalleryScenarioExportItem(items[0]!)).toBe(true);
  expect(isGalleryScenarioItem(items[1]!)).toBe(true);
  expect(items.every(isGallerySelectableItem)).toBe(true);
  expect(items[0]).toMatchObject({
    filename: 'scenario.html',
    hasThumbnail: true,
    kind: 'scenario-export',
    lifecycle: { storageClass: 'temporary' },
    tags: ['flow'],
    type: 'scenario-export',
  });
  expect(items[1]).toMatchObject({
    entityId: 'project-1',
    filename: 'Scenario',
    hasThumbnail: true,
    kind: 'scenario',
    type: 'scenario',
  });
  expect(items[2]).toMatchObject({
    entityId: 'asset-1',
    hasThumbnail: false,
    kind: 'image',
    type: 'media',
  });
}

it('keeps scenario projects in the gallery even when exports or tags are missing', () => {
  const items = createGalleryItems({
    mediaItems: [],
    scenarioExportsByProjectId: new Map(),
    scenarioProjects: [
      {
        availability: 'available' as const,
        id: 'project-2',
        name: 'Empty scenario',
        createdAt: 5,
        updatedAt: 6,
      },
    ],
    thumbnailIds: new Set(),
    videoProjects: [],
  });

  expect(items).toEqual([
    expect.objectContaining({
      filename: 'Empty scenario',
      hasThumbnail: false,
      id: 'scenario:project-2',
      tags: [],
      type: 'scenario',
    }),
  ]);
});

it('creates video project gallery items with stable project thumbnails', () => {
  const items = createGalleryItems({
    mediaItems: [],
    presentations: [
      {
        aggregateId: 'project-1',
        aggregateKind: 'video-project',
        presentationRevision: 0,
        thumbnailBlob: new Blob(['video']),
        updatedAt: 20,
      },
    ],
    scenarioExportsByProjectId: new Map(),
    scenarioProjects: [],
    thumbnailIds: new Set(['video-project:project-1']),
    videoProjects: [
      {
        id: 'project-1',
        name: 'Launch cut',
        createdAt: 10,
        updatedAt: 20,
        duration: 30,
        width: 1280,
        height: 720,
        clipCount: 2,
        trackCount: 1,
        thumbnailId: 'video-project:project-1',
        thumbnailSourceMediaId: 'recording:recording-1',
        retentionKind: 'video',
      },
    ],
  });

  expect(items).toEqual([
    expect.objectContaining({
      entityId: 'project-1',
      filename: 'Launch cut',
      hasThumbnail: true,
      id: 'video-project:project-1',
      kind: 'video-project',
      thumbnailSourceMediaId: 'recording:recording-1',
      type: 'video-project',
      unavailableReason: null,
    }),
  ]);
  expect(isGalleryVideoProjectItem(items[0]!)).toBe(true);
  expect(isGallerySelectableItem(items[0]!)).toBe(true);
  expect(isGalleryMediaItem(items[0]!)).toBe(false);
});

it('links recording group members to their shared video project', () => {
  const recordingGroup = {
    groupId: 'capture-1',
    order: 0,
    role: 'display' as const,
    sourceLabel: 'Window 1',
  };
  const mediaItems = [
    createMediaLibraryItem({
      id: 'recording:window-1',
      kind: 'recording',
      recordingGroup,
      source: { kind: 'recording', recordingId: 'window-1' },
    }),
    createMediaLibraryItem({
      id: 'recording:webcam',
      kind: 'recording',
      recordingGroup: { ...recordingGroup, order: 1, role: 'webcam', sourceLabel: null },
      source: { kind: 'recording', recordingId: 'webcam' },
    }),
  ];
  const items = createGalleryItems({
    mediaItems,
    scenarioExportsByProjectId: new Map(),
    scenarioProjects: [],
    thumbnailIds: new Set(),
    videoProjects: [
      {
        clipCount: 2,
        createdAt: 10,
        duration: 30,
        height: 720,
        id: 'project-1',
        name: 'Grouped capture',
        recordingIds: ['window-1', 'webcam'],
        retentionKind: 'video',
        thumbnailId: 'video-project:project-1',
        thumbnailSourceMediaId: 'recording:window-1',
        trackCount: 2,
        updatedAt: 10,
        width: 1280,
      },
    ],
  });

  expect(items.filter(isGalleryMediaItem)).toEqual([
    expect.objectContaining({
      recordingGroupView: expect.objectContaining({
        memberCount: 2,
        projectId: 'project-1',
        projectName: 'Grouped capture',
        role: 'display',
      }),
    }),
    expect.objectContaining({
      recordingGroupView: expect.objectContaining({
        memberCount: 2,
        projectId: 'project-1',
        projectName: 'Grouped capture',
        role: 'webcam',
      }),
    }),
  ]);
});

it('keeps single recording metadata without presenting it as a recording group', () => {
  const items = createGalleryItems({
    mediaItems: [
      createMediaLibraryItem({
        id: 'recording:single',
        kind: 'recording',
        recordingGroup: {
          dimensions: { height: 1080, width: 1920 },
          groupId: 'single',
          order: 0,
          role: 'display',
          sourceLabel: 'Design review',
          sourceUrl: 'https://example.com/review',
        },
        source: { kind: 'recording', recordingId: 'single' },
      }),
    ],
    scenarioExportsByProjectId: new Map(),
    scenarioProjects: [],
    thumbnailIds: new Set(),
    videoProjects: [],
  });

  expect(items).toEqual([
    expect.objectContaining({
      recordingGroup: expect.objectContaining({
        dimensions: { height: 1080, width: 1920 },
        sourceLabel: 'Design review',
      }),
      source: { kind: 'recording', recordingId: 'single' },
    }),
  ]);
  expect(items[0]).not.toHaveProperty('recordingGroupView');
});

it.each(['image', 'video', 'audio'] as const)(
  'keeps available project %s assets in the gallery',
  (kind) => {
    const media = createMediaLibraryItem({
      id: `project-asset:${kind}`,
      kind,
      source: { kind: 'project-asset', projectAssetId: kind },
    });
    const items = createGalleryItems({
      mediaItems: [media],
      scenarioExportsByProjectId: new Map(),
      scenarioProjects: [],
      thumbnailIds: new Set(),
      videoProjects: [],
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: media.id, kind, source: media.source });
  }
);

it('makes catalogue selection and Trash independent of its source project', () => {
  const project = {
    ...createScenarioItem().project,
    lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 2, trashedAt: 3 },
  };
  const entry = {
    id: 'export',
    projectId: project.id,
    filename: 'guide.html',
    format: 'html' as const,
    createdAt: 1,
    size: 42,
  };
  const active = createScenarioExportGalleryItem(project, entry);
  expect(isGallerySelectableItem(active)).toBe(true);
  expect(active.lifecycle?.trashedAt).toBeUndefined();
  expect(active.lifecycle?.updatedAt).toBe(1);
  const trashed = createScenarioExportGalleryItem(project, {
    ...entry,
    trashState: { updatedAt: 4, trashedAt: 5 },
  });
  expect(trashed.lifecycle).toMatchObject({ updatedAt: 4, trashedAt: 5 });
});

it('puts quick-edit in the shared project folder with a distinct stable identity and no source size', () => {
  const args = {
    mediaItems: [createMediaLibraryItem({ id: 'source' })],
    videoProjects: [],
    scenarioProjects: [],
    scenarioExportsByProjectId: new Map(),
    thumbnailIds: new Set<string>(),
    quickEditProjects: [
      {
        aggregateId: 'source',
        name: 'Saved edit',
        revision: 2,
        createdAt: 20,
        updatedAt: 21,
        lifecycle: { storageClass: 'library' as const, savedAt: 20, updatedAt: 21 },
        source: { duration: 3, width: 640, height: 360, mimeType: 'video/webm', size: 1000 },
        unavailableReason: null,
      },
    ],
  };
  const items = createGalleryItems(args);
  expect(items.map((item) => item.id)).toEqual(['quick-edit-project:source', 'source']);
  expect(items[0]).toMatchObject({
    type: 'quick-edit-project',
    kind: 'video-project',
    entityId: 'source',
    filename: 'Saved edit',
    size: 0,
  });
  expect(isGallerySelectableItem(items[0]!)).toBe(true);
  expect(isGalleryQuickEditProjectItem(items[0]!)).toBe(true);
  expect(canOpenGalleryProject(items[0]!)).toBe(true);
  expect(createGalleryItems(args)).toEqual(items);
  expect(createGalleryItems({ ...args, quickEditProjects: [] })).toHaveLength(1);
});

it('keeps remote cards separate from native identities and local batch admission', () => {
  const item = createRemoteRootGalleryItem({
    source: 'remote',
    tags: ['remote-tag'],
    label: 'Remote project',
    kind: 'image',
    mimeType: 'image/png',
    size: 1024,
    createdAt: 10,
    updatedAt: 20,
    conflict: false,
    unavailable: false,
    deleted: false,
    selection: {
      rootKind: 'media',
      rootId: 'remote-root',
      operationId: 'operation-1',
      sourceDigest: 'a'.repeat(64),
    },
  });
  expect(item.type).toBe('remote-root');
  expect(item.filename).toBe('Remote project');
  expect(item.tags).toEqual(['remote-tag']);
  expect(item.kind).toBe('image');
  expect(item).not.toHaveProperty('entityId');
  expect(item).not.toHaveProperty('source');
  expect(item).not.toHaveProperty('project');
  expect(isGalleryMediaItem(item)).toBe(false);
  expect(isGallerySelectableItem(item)).toBe(false);
  expect(canOpenGalleryProject(item)).toBe(true);
  expect(
    canOpenGalleryProject({
      ...item,
      remote: { ...item.remote, unavailable: true },
    })
  ).toBe(false);
});

it('preserves remote recording facets and track membership independently of receipt identity', () => {
  const group = { groupId: 'session', role: 'webcam' as const, order: 2, sourceLabel: 'Camera' };
  const item = createRemoteRootGalleryItem({
    source: 'remote',
    label: 'Recording',
    kind: 'video',
    mediaKind: 'recording',
    width: 720,
    height: 480,
    duration: 12,
    sourceUrl: 'https://lab.test/page',
    sourceTitle: 'Lesson',
    originalFilename: 'clip.webm',
    recordingGroup: group,
    mimeType: 'video/webm',
    tags: ['demo'],
    size: 12,
    createdAt: 1,
    updatedAt: 2,
    conflict: false,
    unavailable: false,
    deleted: false,
    selection: {
      rootKind: 'media',
      rootId: 'video',
      operationId: 'op',
      sourceDigest: 'a'.repeat(64),
    },
  });
  expect(item).toMatchObject({
    kind: 'recording',
    width: 720,
    height: 480,
    duration: 12,
    sourceUrl: 'https://lab.test/page',
    sourceTitle: 'Lesson',
    originalFilename: 'clip.webm',
    recordingGroup: group,
  });
  expect(item).not.toHaveProperty('entityId');
  expect(item).not.toHaveProperty('source');
});
