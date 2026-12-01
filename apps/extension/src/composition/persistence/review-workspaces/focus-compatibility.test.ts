import { createQuickEditBorder } from '../../../features/video/project/scene/focus-appearance';
import { describe, expect, it } from 'vitest';
import {
  createQuickEditAdvancedContent,
  createQuickEditAdvancedState,
} from '../../../features/video/review/advanced/defaults';
import { createQuickEditZoomRegion } from '../../../features/video/review/advanced/zoom';
import { DEFAULT_CAMERA_PERSPECTIVE } from '../../../features/video/project/motion/spatial';

import { QUICK_EDIT_ADVANCED_SCHEMA_VERSION } from '../../../features/video/review/advanced/types';
import {
  replayReviewHistory,
  reviewAdvancedContentBaseline,
} from '../../../features/video/review/document';
import { parseVideoWorkspace } from './parser';
import { parsePortableVideoReview, prepareVideoReviewRestore } from './backup-restore';

function legacyWorkspace(cursor: number) {
  const before = { ...createQuickEditAdvancedContent(), schemaVersion: 2 };
  const { cursorComposition: _modernCursorComposition, ...region } = createQuickEditZoomRegion({
    id: 'old-zoom',
    at: 1,
  });
  const after = {
    ...before,
    zoom: { enabled: true, regions: [region] },
  };
  return {
    aggregateId: 'recording:focus-compatibility',
    sourceAssetId: 'source-asset',
    formatVersion: 1,
    source: { duration: 10, width: 640, height: 360, size: 6, mimeType: 'video/webm' },
    revision: 2,
    createdAt: 1,
    updatedAt: 2,
    cursor,
    advanced: { ...createQuickEditAdvancedState(), schemaVersion: 2 },
    history: [{ id: 'old-operation', at: 2, target: 'advancedContent', before, after }],
  };
}

describe('Focus payload compatibility through workspace and archive boundaries', () => {
  it('replays outgoing Zoom motion blur under the new schema and refuses the same key in v40', () => {
    const zoom = createQuickEditZoomRegion({ id: 'keyed-blur', at: 1, duration: 4 });
    const keys = [
      { id: 'start', at: 0, family: 'zoom' as const, transform: zoom.transform },
      { id: 'end', at: 1, family: 'zoom' as const, transform: zoom.transform },
    ];
    const before = {
      ...createQuickEditAdvancedContent(),
      schemaVersion: 40,
      zoom: { enabled: true, regions: [{ ...zoom, keys }] },
    };
    const after = {
      ...before,
      schemaVersion: QUICK_EDIT_ADVANCED_SCHEMA_VERSION,
      zoom: {
        enabled: true,
        regions: [
          {
            ...zoom,
            keys: [{ ...keys[0]!, motionBlur: { enabled: true, strength: 0.75 } }, keys[1]!],
          },
        ],
      },
    };
    const old = legacyWorkspace(1);
    const operation = { id: 'blur-key', at: 2, target: 'advancedContent', before, after };
    const input = {
      ...old,
      advanced: { ...old.advanced, ...before },
      history: [operation],
    };
    const admitted = parseVideoWorkspace(input)!;
    expect(admitted).not.toBeNull();
    const { sourceAssetId, ...portable } = admitted;
    const restored = prepareVideoReviewRestore({
      review: parsePortableVideoReview({ workspace: portable, draft: null }, input.aggregateId),
      sourceAggregateId: input.aggregateId,
      targetAggregateId: 'recording:keyed-blur-restore',
      sourceAssetId,
    });
    const workspace = parseVideoWorkspace(restored.workspace)!;
    const replay = (cursor: number) =>
      replayReviewHistory(
        workspace.history,
        cursor,
        workspace.source,
        reviewAdvancedContentBaseline(workspace.advanced)
      ).advancedContent.zoom.regions;
    expect(replay(0)).toEqual(before.zoom.regions);
    expect(replay(1)).toEqual(after.zoom.regions);
    expect(
      parseVideoWorkspace({
        ...input,
        history: [{ ...operation, after: { ...after, schemaVersion: 40 } }],
      })
    ).toBeNull();
  });

  it('retains separate 3D composition settings through workspace and portable history admission', () => {
    const region = {
      ...createQuickEditZoomRegion({ id: 'keyed-3d', at: 1, duration: 4 }),
      effect: '3d' as const,
      cursorComposition: { mode: 'right' as const, amount: 0.5, smoothness: 0.6 },
      keys: [0, 0.5, 1].map((at) => ({
        id: `3d-${at}`,
        at,
        family: '3d' as const,
        perspective: DEFAULT_CAMERA_PERSPECTIVE,
      })),
    };
    const before = {
      ...createQuickEditAdvancedContent(),
      schemaVersion: 39,
      zoom: { enabled: true, regions: [region] },
    };
    const edited = { mode: 'left' as const, amount: 0.7, smoothness: 0.4 };
    const after = {
      ...before,
      schemaVersion: QUICK_EDIT_ADVANCED_SCHEMA_VERSION,
      zoom: {
        enabled: true,
        regions: [
          {
            ...region,
            keys: region.keys.map((key) =>
              key.at === 0.5 ? { ...key, cursorComposition: edited } : key
            ),
          },
        ],
      },
    };
    const old = legacyWorkspace(1);
    const raw = {
      ...old,
      advanced: { ...old.advanced, ...before },
      history: [{ id: 'composition-edit', at: 2, target: 'advancedContent', before, after }],
    };
    const workspace = parseVideoWorkspace(raw)!;
    expect(workspace).not.toBeNull();
    const { sourceAssetId, ...portable } = workspace;
    const restored = prepareVideoReviewRestore({
      review: parsePortableVideoReview({ workspace: portable, draft: null }, raw.aggregateId),
      sourceAggregateId: raw.aggregateId,
      targetAggregateId: 'recording:keyed-3d-restore',
      sourceAssetId,
    });
    const admitted = parseVideoWorkspace(restored.workspace)!;
    expect(admitted).not.toBeNull();
    const replay = (cursor: number) =>
      replayReviewHistory(
        admitted.history,
        cursor,
        admitted.source,
        reviewAdvancedContentBaseline(admitted.advanced)
      ).advancedContent.zoom.regions[0];
    expect(replay(0)).toEqual(region);
    expect(replay(1)).toEqual(after.zoom.regions[0]);
    expect(
      parseVideoWorkspace({
        ...raw,
        history: [{ ...raw.history[0], after: { ...after, schemaVersion: 39 } }],
      })
    ).toBeNull();
  });

  it.each([0, 1])(
    'normalizes v2 baseline and retained undo/redo content at cursor %i',
    (cursor) => {
      const legacy = legacyWorkspace(cursor);
      const workspace = parseVideoWorkspace(legacy);
      expect(workspace).not.toBeNull();
      expect(legacy.advanced.schemaVersion).toBe(2);
      expect(workspace!.advanced.schemaVersion).toBe(QUICK_EDIT_ADVANCED_SCHEMA_VERSION);
      expect(workspace!.history[0]).toMatchObject({
        before: { schemaVersion: QUICK_EDIT_ADVANCED_SCHEMA_VERSION },
        after: { schemaVersion: QUICK_EDIT_ADVANCED_SCHEMA_VERSION },
      });
      const baseline = reviewAdvancedContentBaseline(workspace!.advanced);
      expect(
        replayReviewHistory(workspace!.history, 0, workspace!.source, baseline).advancedContent.zoom
          .regions
      ).toHaveLength(0);
      expect(
        replayReviewHistory(workspace!.history, 1, workspace!.source, baseline).advancedContent.zoom
          .regions[0]?.id
      ).toBe('old-zoom');
      expect(parseVideoWorkspace(JSON.parse(JSON.stringify(workspace)))).toEqual(workspace);
    }
  );

  it('preserves Border and overlapping focus across portable restore and history replay', () => {
    const workspace = parseVideoWorkspace(legacyWorkspace(1))!;
    const before = replayReviewHistory(
      workspace.history,
      1,
      workspace.source,
      reviewAdvancedContentBaseline(workspace.advanced)
    ).advancedContent;
    const border = {
      ...createQuickEditZoomRegion({ id: 'border', at: 1 }),
      border: {
        ...createQuickEditBorder(),
        reveal: 'draw-ccw' as const,
        exitReveal: 'erase-ccw' as const,
        segmentPercent: 65,
        motion: 'pulse' as const,
        loop: true,
        period: 4,
      },
    };
    const after = { ...before, zoom: { enabled: true, regions: [...before.zoom.regions, border] } };
    const next = {
      ...workspace,
      cursor: 2,
      history: [
        ...workspace.history,
        { id: 'border-operation', at: 3, target: 'advancedContent' as const, before, after },
      ],
    };
    const { sourceAssetId: _source, ...portable } = next;
    const review = parsePortableVideoReview({ workspace: portable, draft: null }, next.aggregateId);
    const restored = prepareVideoReviewRestore({
      review,
      sourceAggregateId: next.aggregateId,
      targetAggregateId: 'recording:restored',
      sourceAssetId: 'restored-source',
    });
    const parsed = parseVideoWorkspace(restored.workspace)!;
    expect(parsed).not.toBeNull();
    const document = replayReviewHistory(
      parsed.history,
      parsed.cursor,
      parsed.source,
      reviewAdvancedContentBaseline(parsed.advanced)
    );
    expect(document.advancedContent.zoom.regions).toEqual(after.zoom.regions);
    expect(parseVideoWorkspace(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
    expect(
      replayReviewHistory(
        parsed.history,
        1,
        parsed.source,
        reviewAdvancedContentBaseline(parsed.advanced)
      ).advancedContent.zoom.regions
    ).toHaveLength(1);
  });

  it('normalizes retained Border segment size in baseline and redo without altering authored timing', () => {
    const { segmentPercent: _newSize, ...oldBorder } = createQuickEditBorder();
    const region = {
      ...createQuickEditZoomRegion({ id: 'retained', at: 1 }),
      border: oldBorder,
    };
    const content = {
      ...createQuickEditAdvancedContent(),
      zoom: { enabled: true, regions: [region] },
    };
    const raw = {
      ...legacyWorkspace(0),
      advanced: { ...createQuickEditAdvancedState(), zoom: content.zoom },
      history: [
        {
          id: 'retained-operation',
          at: 2,
          target: 'advancedContent',
          before: content,
          after: {
            ...content,
            zoom: { enabled: true, regions: [{ ...region, border: { ...oldBorder, width: 6 } }] },
          },
        },
      ],
    };
    const parsed = parseVideoWorkspace(raw)!;
    expect(parsed).not.toBeNull();
    expect(parsed.advanced.zoom.regions[0]?.border?.segmentPercent).toBe(25);
    const replayed = replayReviewHistory(
      parsed.history,
      1,
      parsed.source,
      reviewAdvancedContentBaseline(parsed.advanced)
    );
    expect(replayed.advancedContent.zoom.regions[0]).toMatchObject({
      border: { segmentPercent: 25 },
      enter: region.enter,
      exit: region.exit,
    });
    expect(parseVideoWorkspace(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
    expect(
      parseVideoWorkspace({
        ...raw,
        advanced: {
          ...raw.advanced,
          zoom: {
            enabled: true,
            regions: [{ ...region, border: { ...oldBorder, segmentPercent: 101 } }],
          },
        },
      })
    ).toBeNull();
  });

  it('normalizes legacy rotation and roundtrips a counterclockwise speed edit through history', () => {
    const { motion: _motion, ...legacyBorder } = createQuickEditBorder();
    const old = {
      ...createQuickEditZoomRegion({ id: 'legacy-rotation', at: 1 }),
      border: { ...legacyBorder, style: 'dashed', loop: true, period: 10 },
    };
    const before = { ...createQuickEditAdvancedContent(), zoom: { enabled: true, regions: [old] } };
    const after = {
      ...before,
      zoom: {
        enabled: true,
        regions: [{ ...old, border: { ...old.border, motion: 'counterclockwise', period: 20 } }],
      },
    };
    const raw = {
      ...legacyWorkspace(1),
      advanced: { ...createQuickEditAdvancedState(), zoom: before.zoom },
      history: [{ id: 'rotation-speed', at: 2, target: 'advancedContent', before, after }],
    };
    const parsed = parseVideoWorkspace(raw)!;
    expect(parsed).not.toBeNull();
    expect(parsed.advanced.zoom.regions[0]?.border).toMatchObject({
      motion: 'clockwise',
      loop: true,
      period: 10,
    });
    const replayed = replayReviewHistory(
      parsed.history,
      1,
      parsed.source,
      reviewAdvancedContentBaseline(parsed.advanced)
    );
    expect(replayed.advancedContent.zoom.regions[0]?.border).toMatchObject({
      motion: 'counterclockwise',
      loop: true,
      period: 20,
    });
    expect(parseVideoWorkspace(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
    expect(
      parseVideoWorkspace({
        ...raw,
        history: [
          {
            ...raw.history[0],
            after: {
              ...after,
              zoom: {
                enabled: true,
                regions: [{ ...old, border: { ...old.border, motion: 'invalid' } }],
              },
            },
          },
        ],
      })
    ).toBeNull();
  });

  it.each([0, 1])('retains a legacy Solid hold toggle at cursor %i', (cursor) => {
    const { motion: _motion, ...border } = createQuickEditBorder();
    const region = { ...createQuickEditZoomRegion({ id: 'solid', at: 1 }), border };
    const before = {
      ...createQuickEditAdvancedContent(),
      zoom: { enabled: true, regions: [region] },
    };
    const after = {
      ...before,
      zoom: { enabled: true, regions: [{ ...region, border: { ...border, loop: true } }] },
    };
    const raw = {
      ...legacyWorkspace(cursor),
      advanced: { ...createQuickEditAdvancedState(), zoom: before.zoom },
      history: [{ id: 'hold-toggle', at: 2, target: 'advancedContent', before, after }],
    };
    const unchanged = structuredClone(raw);
    const parsed = parseVideoWorkspace(raw);
    expect(parsed).not.toBeNull();
    expect(raw).toEqual(unchanged);
    expect(parsed!.cursor).toBe(cursor);
    expect(parsed!.history).toHaveLength(1);
    const baseline = reviewAdvancedContentBaseline(parsed!.advanced);
    for (const step of [0, 1]) {
      expect(
        replayReviewHistory(parsed!.history, step, parsed!.source, baseline).advancedContent.zoom
          .regions[0]?.border?.loop
      ).toBe(step === 1);
    }
    expect(parseVideoWorkspace(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
    const { sourceAssetId: _source, ...portable } = raw;
    expect(
      parsePortableVideoReview({ workspace: portable, draft: null }, raw.aggregateId)
    ).toBeTruthy();
  });

  it('rejects unsupported future content even in the unapplied redo suffix', () => {
    const raw = legacyWorkspace(0);
    raw.history[0]!.after.schemaVersion = 999;
    expect(parseVideoWorkspace(raw)).toBeNull();
    const { sourceAssetId: _source, ...portable } = raw;
    expect(() =>
      parsePortableVideoReview({ workspace: portable, draft: null }, raw.aggregateId)
    ).toThrow();
  });
});
