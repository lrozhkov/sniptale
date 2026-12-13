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
