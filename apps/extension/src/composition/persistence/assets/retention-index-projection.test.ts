import { describe, expect, it } from 'vitest';
import { createVideoProjectEntry } from '../projects/index.test-support';
import { projectRetentionRow, projectRowReferenceKeys } from './retention-index-projection';
import { parseStoredWebSnapshotRecord } from '../web-snapshots/guards';
import {
  ROW_REFERENCE_FIELD,
  QUARANTINED_WEB_SNAPSHOT_REFERENCES,
  UNKNOWN_ASSET_REFERENCES,
  UNKNOWN_MEDIA_REFERENCES,
  rowReferenceKey,
  stripRowReferenceMetadata,
  withRowReferenceMetadata,
} from '../infrastructure/indexed-db/row-index-contract';

const projectAsset = {
  id: 'private',
  assetId: 'bytes',
  createdAt: 1,
  mimeType: 'image/png',
  size: 3,
};
const project = (source: unknown) => ({
  project: {
    version: 5,
    baseRecordingId: null,
    source: { kind: 'manual' },
    assets: [{ source }],
    invalidPresentation: true,
  },
});

it('projects immutable Montage history owners and historical source dependencies from the same head', () => {
  const entry = {
    ...createVideoProjectEntry(),
    history: {
      version: 1,
      epoch: 'epoch',
      past: [{ assetId: 'shared-change' }],
      future: [{ assetId: 'shared-change' }],
      sources: [
        { kind: 'project-asset', id: 'removed-private' },
        { kind: 'library-asset', id: 'origin' },
      ],
    },
  };
  expect(projectRetentionRow('video_projects', entry)).toMatchObject({
    valid: true,
    owners: [
      {
        ownerKind: 'video-project-history',
        ownerId: entry.id,
        role: 'history:change:shared-change',
        assetId: 'shared-change',
      },
    ],
  });
  expect(projectRowReferenceKeys('video_projects', entry)).toEqual(
    expect.arrayContaining(['asset:shared-change', 'project-asset:removed-private', 'media:origin'])
  );
  const malformed = { ...entry, history: { version: 99 } };
  expect(projectRowReferenceKeys('video_projects', malformed)).toEqual(
    expect.arrayContaining([UNKNOWN_ASSET_REFERENCES, UNKNOWN_MEDIA_REFERENCES])
  );
  expect(
    projectRowReferenceKeys('video_projects', {
      ...createVideoProjectEntry(),
      historyPublicationId: 'orphan-receipt',
    })
  ).toEqual(expect.arrayContaining([UNKNOWN_ASSET_REFERENCES, UNKNOWN_MEDIA_REFERENCES]));
});

describe('native deletion reference projection', () => {
  it('protects both exact Web Snapshot assets when the snapshot body cannot be read', () => {
    const snapshot = {
      id: 'web-snapshot',
      packageAssetId: 'package',
      screenshotAssetId: 'screenshot',
      manifest: { version: 999 },
      screenshotMimeType: 'broken',
    };
    expect(parseStoredWebSnapshotRecord(snapshot)).toBeNull();
    expect(projectRowReferenceKeys('web_snapshots', snapshot)).toEqual([
      'asset:package',
      'asset:screenshot',
    ]);
    expect(projectRetentionRow('web_snapshots', snapshot)).toMatchObject({
      valid: true,
      owners: [
        { ownerKind: 'web-snapshot', ownerId: 'web-snapshot', role: 'package', assetId: 'package' },
        {
          ownerKind: 'web-snapshot',
          ownerId: 'web-snapshot',
          role: 'screenshot',
          assetId: 'screenshot',
        },
      ],
    });
  });

  it.each([
    { id: '' },
    { packageAssetId: null },
    { screenshotAssetId: '' },
    { screenshotAssetId: 'package' },
    { screenshotAssetId: 'nested/screenshot' },
    { packageAssetId: 'nested\\package' },
    { packageAssetId: '.' },
    { packageAssetId: '..' },
    { packageAssetId: 'bad\u0000name' },
    { packageAssetId: 'bad\uD800name' },
    { screenshotAssetId: 'bad\uDC00name' },
  ])('keeps unresolved Web Snapshot asset bindings fail-closed (%j)', (override) => {
    expect(
      projectRowReferenceKeys('web_snapshots', {
        id: 'web-snapshot',
        packageAssetId: 'package',
        screenshotAssetId: 'screenshot',
        ...override,
      })
    ).toEqual([UNKNOWN_ASSET_REFERENCES, QUARANTINED_WEB_SNAPSHOT_REFERENCES]);
  });

  it('uses the exact keys for well-formed Unicode OPFS names', () => {
    expect(
      projectRowReferenceKeys('web_snapshots', {
        id: 'snapshot',
        packageAssetId: 'package-π',
        screenshotAssetId: 'screenshot-🎞️',
      })
    ).toEqual(['asset:package-π', 'asset:screenshot-🎞️']);
  });

  it('retains private acquisition bytes and origin membership before an editor save', () => {
    const raw = { ...projectAsset, originMediaId: 'media:origin' };
    expect(projectRetentionRow('project_assets', raw)).toMatchObject({
      valid: true,
      owners: [{ ownerKind: 'project-asset', ownerId: 'private', assetId: 'bytes', role: 'body' }],
    });
    expect(projectRowReferenceKeys('project_assets', raw)).toEqual(
      expect.arrayContaining(['asset:bytes', 'media:media:origin'])
    );
  });

  it.each([
    'recordings',
    'project_assets',
    'project_exports',
    'scenario_assets',
    'scenario_exports',
    'scenario_step_editor_documents',
    'image_workspaces',
    'web_snapshots',
    'media_library',
    'asset_refs',
    'asset_owners',
    'asset_operations',
    'sync_capture',
  ])('retains bytes when %s has unknown physical claims', (store) => {
    expect(projectRowReferenceKeys(store, { invalid: true })).toContain(UNKNOWN_ASSET_REFERENCES);
  });

  it('indexes frozen origins even when unrelated presentation fields are invalid', () => {
    expect(
      projectRowReferenceKeys(
        'video_projects',
        project({
          kind: 'project-asset',
          projectAssetId: 'private',
          originMediaId: 'original',
          originRecordingId: 'capture',
        })
      )
    ).toEqual(['project-asset:private', 'media:original', 'recording:capture']);
  });

  it('protects primary recordings even when they have no timeline placements', () => {
    expect(
      projectRowReferenceKeys('video_projects', {
        project: {
          version: 5,
          baseRecordingId: 'base',
          source: { kind: 'recording', recordingId: 'primary' },
          assets: [],
        },
      })
    ).toEqual(['recording:base', 'recording:primary']);
  });

  it('retains unknown source envelopes rather than publishing false empty keys', () => {
    expect(
      projectRowReferenceKeys('video_projects', project({ kind: 'future-source', id: 'x' }))
    ).toContain(UNKNOWN_MEDIA_REFERENCES);
    expect(
      projectRowReferenceKeys(
        'project_export_inputs',
        project({ kind: 'library-asset', mediaId: '' })
      )
    ).toContain(UNKNOWN_MEDIA_REFERENCES);
    expect(
      projectRowReferenceKeys('project_assets', { ...projectAsset, originMediaId: null })
    ).toContain(UNKNOWN_MEDIA_REFERENCES);
  });

  it('indexes detached export inputs by the same complete dependency envelope', () => {
    expect(
      projectRowReferenceKeys(
        'project_export_inputs',
        project({ kind: 'library-asset', mediaId: 'detached' })
      )
    ).toEqual(['media:detached']);
  });

  it('includes borrowed, frozen and canonical scenario identities without conflating byte IDs', () => {
    const raw = {
      id: 'child',
      assetId: 'shared-bytes',
      galleryAssetId: 'frozen',
      borrowedMediaId: 'borrowed',
    };
    const keys = projectRowReferenceKeys('scenario_assets', raw);
    expect(keys).toContain('media:frozen');
    expect(keys).toContain('media:borrowed');
    expect(keys).not.toContain('media:shared-bytes');
    expect(
      projectRowReferenceKeys('scenario_assets', { ...raw, borrowedMediaId: undefined })
    ).toContain('media:scenario-asset:child');
  });

  it('replaces forged projection metadata and preserves every other portable field', () => {
    const raw = {
      ...projectAsset,
      future: { payload: [1, 2] },
      [ROW_REFERENCE_FIELD]: ['asset:forged'],
    };
    const indexed = withRowReferenceMetadata(raw, projectRowReferenceKeys('project_assets', raw));
    expect(indexed).not.toEqual(
      expect.objectContaining({ [ROW_REFERENCE_FIELD]: ['asset:forged'] })
    );
    expect(stripRowReferenceMetadata(indexed)).toEqual({
      ...projectAsset,
      future: { payload: [1, 2] },
    });
    expect(raw[ROW_REFERENCE_FIELD]).toEqual(['asset:forged']);
  });

  it('keeps complete identities separate across namespaces', () => {
    expect(rowReferenceKey('media', 'asset:a:b')).not.toBe(rowReferenceKey('asset', 'media:a:b'));
    expect(rowReferenceKey('media', 'a:b')).not.toBe(rowReferenceKey('media', 'a'));
  });
});

it('preserves a legacy empty base recording identity in the conservative locator', () => {
  expect(
    projectRowReferenceKeys('video_projects', {
      project: {
        version: 5,
        baseRecordingId: '',
        source: { kind: 'manual' },
        assets: [],
      },
    })
  ).toContain('recording:');
});

it('projects retained and detached vector backing as authoritative immutable asset owners', () => {
  const definitionId = 'a'.repeat(64);
  for (const retained of [true, false]) {
    const backing = {
      key: `definition:${definitionId}`,
      kind: 'definition',
      definitionId,
      assetId: 'vector-bytes',
      incarnation: 'incarnation',
      retained,
    };
    expect(projectRetentionRow('editor_vector_library', backing)).toMatchObject({
      valid: true,
      owners: [
        {
          ownerKind: 'editor-vector-definition',
          ownerId: definitionId,
          role: 'body',
          assetId: 'vector-bytes',
        },
      ],
    });
    expect(projectRowReferenceKeys('editor_vector_library', backing)).toEqual([
      'asset:vector-bytes',
    ]);
  }
  expect(projectRetentionRow('editor_vector_library', { kind: 'definition' }).valid).toBe(false);
});

it('keeps library metadata and malformed advisory cache rows free of byte ownership claims', () => {
  const settings = {
    key: 'settings',
    kind: 'settings',
    incarnation: 'source',
    revision: 1,
    baseUrl: 'https://api.iconify.design/',
    networkEnabled: false,
    disclosureAccepted: false,
    sourceGeneration: 1,
  };
  expect(projectRetentionRow('editor_vector_library', settings)).toMatchObject({
    valid: true,
    owners: [],
  });
  expect(
    projectRetentionRow('editor_vector_library', { kind: 'cache', payload: 'corrupt' })
  ).toMatchObject({ valid: true, owners: [] });
  expect(projectRetentionRow('editor_vector_library', { kind: 'unknown' }).valid).toBe(false);
});
