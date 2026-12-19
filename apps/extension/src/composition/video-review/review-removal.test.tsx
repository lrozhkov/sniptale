// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';
import { planReviewBatch } from '../../features/video/review/editing-commands';
import type { ReviewDocument, ReviewSelection } from '../../features/video/review/types';
import { ReviewRemovalProvider, useReviewRemoval, useReviewRemovalSource } from './review-removal';

it('lists only surviving dependents, cancels and refuses stale confirmations', async () => {
  const base: ReviewDocument = {
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: reviewAdvancedContentBaseline(createQuickEditAdvancedState()),
  };
  const time = { start: 1, end: 3, timeDomain: 'result' as const };
  const advancedContent = planReviewBatch(base, 10, [
    { type: 'shape.create', ...time, ref: 'plate' },
    { type: 'title.create', ...time, text: 'PRIO', parent: { id: '$plate', at: 1 } },
    { type: 'spatial.create', ...time, ref: 'first' },
    { type: 'spatial.create', ...time, start: 4, end: 6, connect: { from: '$first' } },
  ]).after;
  let current = { ...base, advancedContent };
  const listeners = new Set<() => void>();
  const session = {
    getSnapshot: () => ({ document: current }),
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
  let draft: ReviewDocument['advancedContent'] | undefined;
  const lane = advancedContent.annotationEffects!;
  const targets: ReviewSelection[] = [
    { kind: 'annotation-effect', id: lane.shapeClips![0]!.id },
    { kind: 'zoom', id: advancedContent.zoom.regions[1]!.id },
  ];
  const remove = vi.fn();
  let request: ReturnType<typeof useReviewRemoval>;
  function Consumer() {
    useReviewRemovalSource(() => draft ?? current.advancedContent);
    request = useReviewRemoval();
    return null;
  }
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const open = () =>
    act(async () => {
      request(targets, remove);
    });
  const click = async (index: number) =>
    act(async () => {
      document
        .querySelectorAll<HTMLButtonElement>('.sniptale-confirm-actions button')
        [index]!.click();
    });
  try {
    await act(async () =>
      root.render(
        <ReviewRemovalProvider session={session}>
          <Consumer />
        </ReviewRemovalProvider>
      )
    );
    await open();
    expect(document.body.textContent).toContain('PRIO');
    expect(document.body.textContent).toContain('gallery.videoReview.focus3d');
    await click(0);
    expect(remove).not.toHaveBeenCalled();
    await open();
    current = { ...current };
    await click(1);
    expect(remove).not.toHaveBeenCalled();
    await open();
    await click(1);
    expect(remove).toHaveBeenCalledOnce();
    const valid = remove.mock.calls[0]![0];
    expect(valid()).toBe(true);
    current = { ...current };
    expect(valid()).toBe(false);
    await open();
    current = { ...current };
    await act(async () => {
      for (const emit of listeners) emit();
    });
    expect.soft(document.querySelector('.sniptale-confirm-dialog')).toBeNull();
    current = base;
    draft = advancedContent;
    await open();
    expect.soft(remove).toHaveBeenCalledOnce();
    current = { ...base, advancedContent: structuredClone(advancedContent) };
    draft = undefined;
    await act(async () => {
      for (const emit of listeners) emit();
    });
    await click(1);
    expect(remove).toHaveBeenCalledTimes(2);
    expect(remove.mock.calls[1]![0]()).toBe(true);
    targets.push(
      { kind: 'annotation-effect', id: lane.textClips![0]!.id },
      { kind: 'zoom', id: advancedContent.zoom.regions[0]!.id }
    );
    await open();
    expect(remove).toHaveBeenCalledTimes(3);
    expect(document.querySelector('.sniptale-confirm-dialog')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
