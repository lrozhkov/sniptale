import { expect, it } from 'vitest';
import {
  resolveReviewTimelineSelection,
  reviewSelectionFromTimelineKey,
  removeReviewTimelineSelection,
} from './timeline-batch-selection';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import { createQuickEditAudioClip } from '../../features/video/review/advanced/audio';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { createQuickEditSourceStyle } from '../../features/video/review/advanced/source-style';
import { createReviewDisplayMap } from '../../features/video/review/timeline';
import { anchorReviewVisualDisplay } from '../../features/video/review/visual-anchor';
import { canCloneReviewSelection, cloneReviewTimelineSelection } from './timeline-clone';

it('resolves clip ownership and colon-containing identities against retained content', () => {
  const content = createQuickEditAdvancedContent();
  content.audio.music = [
    createQuickEditAudioClip({
      id: 'clip:music',
      assetId: 'asset:1',
      timelineStart: 0,
      duration: 2,
      endMax: 10,
    }),
  ];
  expect(resolveReviewTimelineSelection('audio:clip:music', content)).toEqual({
    kind: 'audio',
    lane: 'music',
    id: 'clip:music',
  });
  expect(resolveReviewTimelineSelection('audio:missing', content)).toBeNull();
  expect(reviewSelectionFromTimelineKey('telemetry:action:source:event')).toEqual({
    kind: 'telemetry',
    ref: { kind: 'action', id: 'source:event' },
  });
  expect(reviewSelectionFromTimelineKey('telemetry:unknown:event')).toBeNull();
});

it('removes mixed authored items without deleting other clips, source records, or resource identities', () => {
  const content = createQuickEditAdvancedContent();
  content.zoom.regions = [createQuickEditZoomRegion({ id: 'focus', at: 0, duration: 2 })];
  content.audio.music = [
    createQuickEditAudioClip({
      id: 'music',
      assetId: 'asset:1',
      timelineStart: 0,
      duration: 2,
      endMax: 10,
    }),
  ];
  content.audio.voiceover = [
    createQuickEditAudioClip({
      id: 'keep',
      assetId: 'asset:2',
      timelineStart: 0,
      duration: 2,
      endMax: 10,
    }),
  ];
  const original = structuredClone(content);
  const next = removeReviewTimelineSelection(
    content,
    [
      { kind: 'zoom', id: 'focus' },
      { kind: 'audio', lane: 'music', id: 'music' },
    ],
    10
  );
  expect(next.zoom.regions).toEqual([]);
  expect(next.audio.music).toEqual([]);
  expect(next.audio.voiceover).toEqual(original.audio.voiceover);
  expect(content).toEqual(original);
});

it('resolves, removes, and clones source styles without overlapping existing styles', () => {
  const content = createQuickEditAdvancedContent();
  const display = createReviewDisplayMap(10, []);
  const first = createQuickEditSourceStyle({
    id: 'style:1',
    placement: anchorReviewVisualDisplay({ start: 1, end: 3 }, display),
    appearance: content,
  })!;
  const second = createQuickEditSourceStyle({
    id: 'style:2',
    placement: anchorReviewVisualDisplay({ start: 6, end: 8 }, display),
    appearance: content,
  })!;
  content.sourceStyles = [first, second];
  expect(resolveReviewTimelineSelection('source-style:style:1', content)).toEqual({
    kind: 'source-style',
    id: 'style:1',
  });
  expect(
    canCloneReviewSelection({ kind: 'source-style', id: 'style:1' }, content, [
      { kind: 'source-style', id: 'style:1' },
    ])
  ).toBe(true);
  const cloned = cloneReviewTimelineSelection({
    content,
    edits: [],
    selections: [{ kind: 'source-style', id: 'style:1' }],
    duration: 10,
    id: () => 'style:copy',
  });
  expect(cloned?.edits).toEqual([]);
  expect(cloned?.content.sourceStyles?.map((item) => item.id)).toEqual([
    'style:1',
    'style:2',
    'style:copy',
  ]);
  const copy = cloned?.content.sourceStyles?.find((item) => item.id === 'style:copy');
  expect(copy?.start).toBe(3);
  expect(copy?.end).toBe(5);
  const removed = removeReviewTimelineSelection(
    cloned!.content,
    [{ kind: 'source-style', id: 'style:1' }],
    10
  );
  expect(removed.sourceStyles?.map((item) => item.id)).toEqual(['style:2', 'style:copy']);
});
