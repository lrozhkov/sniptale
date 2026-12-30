import { expect, it } from 'vitest';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { mergeReviewContent } from './content-merge';

function content() {
  const value = createQuickEditAdvancedContent();
  const region = createQuickEditZoomRegion({ id: 'zoom', at: 0, duration: 1, endMax: 4 });
  value.zoom = { enabled: true, regions: [region] };
  return value;
}
it('merges different properties of a stable region and rejects a conflicting parameter or a deletion', () => {
  const base = content();
  const manual = structuredClone(base);
  const remote = structuredClone(base);
  manual.zoom.regions[0]!.transform.centerX = 0.25;
  remote.zoom.regions[0]!.transform.centerY = 0.65;
  expect(mergeReviewContent(base, manual, remote).zoom.regions[0]?.transform).toMatchObject({
    centerX: 0.25,
    centerY: 0.65,
  });
  remote.zoom.regions[0]!.transform.centerX = 0.75;
  expect(() => mergeReviewContent(base, manual, remote)).toThrow('conflict');
  remote.zoom.regions = [];
  expect(() => mergeReviewContent(base, manual, remote)).toThrow('conflict');
});

it('keeps independent edits when another writer changed the inherited caption font', () => {
  const base = content();
  const style = {
    position: 'bottom',
    font: 'face-golos',
    fontSize: 0.04,
    color: '#ffffffff',
    background: '#000000ff',
  } as const;
  base.captions = { enabled: true, style };
  base.text = {
    version: 1,
    fragments: [
      {
        id: 'cue',
        text: 'Line',
        originalText: '',
        timeDomain: 'result',
        start: 0,
        end: 1,
        revision: 0,
        timingRevision: 0,
        showInVideo: true,
        alignment: 'manual',
      },
    ],
  };
  const remote = structuredClone(base);
  remote.captions!.style.font = 'face-literata';
  const proposed = structuredClone(base);
  proposed.text!.fragments[0]!.showInVideo = false;
  const merged = mergeReviewContent(base, proposed, remote);
  expect(merged.text?.fragments[0]?.showInVideo).toBe(false);
  expect(merged.captions?.style.font).toBe('face-literata');
  proposed.text!.fragments[0]!.style = { ...style, margin: 0.25 };
  expect(() => mergeReviewContent(base, proposed, remote)).toThrow('conflict');
  proposed.text!.fragments[0]!.style = { ...style, font: 'face-oswald', margin: 0.25 };
  const selected = mergeReviewContent(base, proposed, remote);
  expect(selected.text?.fragments[0]?.style?.font).toBe('face-oswald');
  expect(selected.captions?.style.font).toBe('face-literata');
});
