import { createCameraFollowSettings } from '../../../features/video/project/camera/cursor-policy';
import { expect, it } from 'vitest';
import { projectRowReferenceKeys } from '../assets/retention-index-projection';
import {
  rowReferenceKey,
  UNKNOWN_MEDIA_REFERENCES,
} from '../infrastructure/indexed-db/row-index-contract';
import { parseVideoProjectEntry } from '../projects/read-guards';
import { VideoProjectAssetType } from '../../../features/video/project/types';
import {
  parseVideoDependencyEnvelope,
  scenarioChildUsesMedia,
  videoSourceUsesMedia,
  videoEntryIsUnrelated,
  type MediaDependencyTarget,
} from './dependencies';
import type { MediaAssetSource } from './contracts';
import {
  createVideoProjectEntryWithMediaClip,
  createVideoProjectEntry,
} from '../projects/index.test-support';

const targets = {
  screenshot: { id: 'image', source: { kind: 'screenshot' } },
  'stored-asset': { id: 'stored', source: { kind: 'stored-asset', assetId: 'object' } },
  recording: { id: 'recording:record', source: { kind: 'recording', recordingId: 'record' } },
  'project-asset': {
    id: 'project-asset:source',
    source: { kind: 'project-asset', projectAssetId: 'source' },
  },
  'project-export': {
    id: 'export:output',
    source: { kind: 'project-export', exportId: 'output', projectId: 'montage' },
  },
  'web-snapshot': { id: 'web', source: { kind: 'web-snapshot', snapshotId: 'snapshot' } },
} satisfies Record<MediaAssetSource['kind'], MediaDependencyTarget>;

it.each(['', 0, 'x'.repeat(201), { id: 'receipt' }])(
  'refuses a malformed history receipt before proving a source unrelated: %j',
  (historyPublicationId) => {
    const entry = {
      ...createVideoProjectEntry(),
      history: { version: 1, epoch: 'epoch', past: [], future: [], sources: [] },
      historyPublicationId,
    };
    expect(parseVideoDependencyEnvelope(entry)).toBeNull();
    expect(videoEntryIsUnrelated(entry, targets.screenshot, new Set())).toBe(false);
  }
);

it.each([
  ['recording', 'record', targets.recording],
  ['project-asset', 'source', targets['project-asset']],
  ['library-asset', 'image', targets.screenshot],
  ['scenario-asset', 'child', targets.screenshot],
])('retains media referenced only by historical %s targets', (kind, id, target) => {
  const entry = {
    ...createVideoProjectEntry(),
    history: {
      version: 1,
      epoch: 'epoch',
      past: [{ assetId: 'change' }],
      future: [],
      sources: [{ kind, id }],
    },
  };
  expect(videoEntryIsUnrelated(entry, target, new Set(['child']))).toBe(false);
  expect(
    videoEntryIsUnrelated(entry, { id: 'other', source: { kind: 'screenshot' } }, new Set())
  ).toBe(true);
  expect(
    videoEntryIsUnrelated({ ...entry, history: { version: 99 } }, targets.screenshot, new Set())
  ).toBe(false);
});

it.each([3, 4, 5] as const)(
  'admits v%s relationships and refuses invalid or future locators',
  (version) => {
    const entry = createVideoProjectEntryWithMediaClip({
      version,
      actionFeedback: [],
      ...(version >= 4 ? { cameraFollowDefaults: createCameraFollowSettings() } : {}),
    });
    expect(parseVideoDependencyEnvelope(entry)).not.toBeNull();
    expect(videoEntryIsUnrelated(entry, targets.screenshot, new Set())).toBe(true);
    const related = {
      ...entry,
      project: {
        ...entry.project,
        assets: [
          { ...entry.project.assets[0]!, source: { kind: 'recording', recordingId: 'record' } },
        ],
      },
    };
    expect(videoEntryIsUnrelated(related, targets.recording, new Set())).toBe(false);
    expect(
      parseVideoDependencyEnvelope({ ...entry, project: { ...entry.project, version: 999 } })
    ).toBeNull();
    expect(
      videoEntryIsUnrelated(
        {
          ...entry,
          project: {
            ...entry.project,
            assets: [{ source: { kind: 'recording', recordingId: 42 } }],
          },
        },
        targets.screenshot,
        new Set()
      )
    ).toBe(false);
  }
);

it.each(Object.values(targets))(
  'retains insertion membership across source types: $source.kind',
  (target) => {
    const child = { id: 'child', assetId: 'private', galleryAssetId: target.id };
    expect(scenarioChildUsesMedia(child, target)).toBe(true);
    expect(
      videoSourceUsesMedia(
        { kind: 'project-asset', projectAssetId: 'private', originMediaId: target.id },
        target,
        new Set()
      )
    ).toBe(true);
    expect(
      videoSourceUsesMedia({ kind: 'library-asset', mediaId: target.id }, target, new Set())
    ).toBe(true);
  }
);

it('does not infer a material relationship from shared physical bytes', () => {
  const child = { id: 'independent', assetId: 'object', galleryAssetId: null };
  expect(scenarioChildUsesMedia(child, targets['stored-asset'])).toBe(false);
  expect(
    scenarioChildUsesMedia(child, {
      id: 'scenario-asset:independent',
      source: targets['stored-asset'].source,
    })
  ).toBe(true);
});

it.each(['image', false, '', null])(
  'never treats an invalid or related video insertion locator as disjoint: %j',
  (originMediaId) => {
    const entry = createVideoProjectEntryWithMediaClip();
    const value = {
      ...entry,
      project: {
        ...entry.project,
        effectSnapshots: 'invalid',
        assets: [{ source: { kind: 'project-asset', projectAssetId: 'private', originMediaId } }],
      },
    };
    expect(videoEntryIsUnrelated(value, targets.screenshot, new Set())).toBe(false);
  }
);

it('protects a recording insertion represented by project-owned bytes', () => {
  expect(
    videoSourceUsesMedia(
      { kind: 'project-asset', projectAssetId: 'copy', originRecordingId: 'record' },
      targets.recording,
      new Set()
    )
  ).toBe(true);
});

it('retains canonical scenario identity after its published root bytes are replaced', () => {
  expect(
    scenarioChildUsesMedia(
      { id: 'captured', assetId: 'frozen-old', galleryAssetId: null },
      { id: 'scenario-asset:captured', source: { kind: 'stored-asset', assetId: 'published-new' } }
    )
  ).toBe(true);
});

it('retains a dormant background source in a schema fourteen project', () => {
  const entry = createVideoProjectEntryWithMediaClip();
  const retained = {
    ...entry,
    project: {
      ...entry.project,
      version: 14,
      assets: entry.project.assets.map((asset) => ({
        ...asset,
        source: { kind: 'library-asset' as const, mediaId: 'image' },
      })),
      sceneBackground: {
        kind: 'solid',
        color: '#123456',
        remembered: {
          image: { kind: 'image', assetId: entry.project.assets[0]!.id, imageFit: 'contain' },
        },
      },
    },
  };
  expect(parseVideoProjectEntry(retained)).not.toBeNull();
  expect(videoEntryIsUnrelated(retained, targets.recording, new Set())).toBe(true);
  expect(videoEntryIsUnrelated(retained, targets.screenshot, new Set())).toBe(false);
  expect(
    videoSourceUsesMedia({ kind: 'recording', recordingId: 'record' }, targets.recording, new Set())
  ).toBe(true);
});

it('indexes an accepted current-version project without opaque media evidence', () => {
  const entry = createVideoProjectEntryWithMediaClip({ version: 57 });
  expect(parseVideoProjectEntry(entry)).not.toBeNull();
  expect(videoEntryIsUnrelated(entry, targets.screenshot, new Set())).toBe(true);
  expect(projectRowReferenceKeys('video_projects', entry)).not.toContain(UNKNOWN_MEDIA_REFERENCES);
});

it.each([5, 57] as const)(
  'retains a recording named only by an asset recording part in v%s',
  (version) => {
    const entry = createVideoProjectEntryWithMediaClip({ version });
    const asset = entry.project.assets[0]!;
    asset.type = VideoProjectAssetType.RECORDING;
    asset.recordingPart = { recordingId: 'record', role: 'camera' };
    expect(parseVideoProjectEntry(entry)).not.toBeNull();
    expect(projectRowReferenceKeys('video_projects', entry)).toContain(
      rowReferenceKey('recording', 'record')
    );
    expect(videoEntryIsUnrelated(entry, targets.recording, new Set())).toBe(false);
  }
);
