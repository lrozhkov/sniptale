// @vitest-environment jsdom
import { expect, it } from 'vitest';
import {
  observeReviewInspectorFormWidths,
  reviewInspectorFormWidthTargets,
} from './inspector-form-width';

function fixture() {
  const inspector = document.createElement('aside');
  inspector.dataset['ui'] = 'gallery.videoReview.inspector';
  inspector.innerHTML = `
    <div class="review-inspector-section-body" id="ordinary"></div>
    <div data-ui="gallery.videoReview.disclosure">
      <div class="review-inspector-section-body" role="tabpanel" id="disclosed">
        <div class="review-inspector-columns"><div id="dc1"></div><div id="dc2"></div></div>
      </div>
    </div>
    <div class="review-inspector-section-body" role="tabpanel" id="tab">
      <div class="review-inspector-columns"><div id="c1"></div><div id="c2"></div></div>
    </div>
    <div data-ui="gallery.videoReview.trackWorkspace">
      <div role="tabpanel">
        <div class="sniptale-parameter-stack" id="track-stack">
          <div class="review-inspector-columns"><div id="tc1"></div><div id="tc2" hidden></div></div>
          <div id="track-footer"></div>
        </div>
      </div>
    </div>
    <div class="review-track-items-host" id="track-list"></div>
    <div class="review-inspector-scroll">
      <div id="ordinary-scroll"></div>
      <div data-ui="gallery.videoReview.inspectorSections" id="sections"></div>
      <div id="wrapped-sections"><div data-ui="gallery.videoReview.inspectorSections"></div></div>
      <section data-ui="gallery.videoReview.exportSection" id="export">
        <div id="export-header"></div>
        <div id="export-wrapper">
          <div data-ui="gallery.videoReview.exportSettings" id="export-settings">
            <div class="review-inspector-columns"><div id="ec1"></div><div id="ec2"></div></div>
            <div id="export-setting"></div>
          </div>
          <div id="export-action"></div>
        </div>
      </section>
    </div>`;
  return inspector;
}

it('constrains the canonical single-column groups and preserves visible multi-column layouts', () => {
  const inspector = fixture();
  const ids = () =>
    [...reviewInspectorFormWidthTargets(inspector)].map((element) => element.id).sort();
  expect(ids()).toEqual(
    [
      'c1',
      'c2',
      'dc1',
      'dc2',
      'disclosed',
      'ec1',
      'ec2',
      'export-action',
      'export-header',
      'export-setting',
      'ordinary',
      'ordinary-scroll',
      'tc1',
      'tc2',
      'track-list',
      'track-stack',
    ].sort()
  );
  inspector.querySelector('#tc2')!.removeAttribute('hidden');
  inspector.querySelector('#c2')!.setAttribute('hidden', '');
  inspector.querySelector('#ec2')!.setAttribute('hidden', '');
  expect(ids()).toContain('tab');
  expect(ids()).toContain('track-footer');
  expect(ids()).not.toContain('track-stack');
  expect(ids()).toContain('export');
});

it('updates inspector width markers on hide, reparent and disposal', async () => {
  const inspector = fixture();
  const outside = document.createElement('div');
  const stop = observeReviewInspectorFormWidths(inspector);
  const marked = (id: string) =>
    inspector.querySelector(`#${id}`)?.hasAttribute('data-review-form-width');
  expect(marked('tab')).toBe(false);
  expect(marked('track-stack')).toBe(true);
  inspector.querySelector('#c2')!.setAttribute('hidden', '');
  inspector.querySelector('#tc2')!.removeAttribute('hidden');
  await Promise.resolve();
  expect(marked('tab')).toBe(true);
  expect(marked('track-stack')).toBe(false);
  expect(marked('track-footer')).toBe(true);
  const child = inspector.querySelector('#ordinary')!;
  expect(child.hasAttribute('data-review-form-width')).toBe(true);
  outside.append(child);
  await Promise.resolve();
  expect(child.hasAttribute('data-review-form-width')).toBe(false);
  stop();
  expect(inspector.querySelector('[data-review-form-width]')).toBeNull();
});
