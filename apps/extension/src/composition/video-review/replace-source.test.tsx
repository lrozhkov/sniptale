// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { ReviewReplaceSource, type ReplacementResource } from './replace-source';

vi.mock('./presentation-library', () => ({
  ReviewPresentationLibrary: ({
    onSelect,
    selection,
  }: {
    onSelect(id: string): void;
    selection?: {
      back(): void;
      render(candidate: { filename: string }, inline: boolean): ReactNode;
    };
  }) =>
    selection ? (
      <>
        <button data-back onClick={selection.back} />
        {selection.render({ filename: 'B.webm' }, true)}
      </>
    ) : (
      <button data-choose onClick={() => onSelect('B')} />
    ),
}));

it('retries a failed replacement preview and aborts a pending read when returning to the list', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const sequence = sequenceFixture();
  const source = sequence.sources[0]!;
  const commitSequence = vi.fn();
  const previewSequenceInsert = vi.fn().mockRejectedValueOnce(new Error('unavailable'));
  const resource = {
    session: {
      getSnapshot: () => ({ document: { sequence } }),
      commitSequence,
      previewSequenceInsert,
    },
  } as unknown as ReplacementResource;
  const host = document.createElement('div');
  const root = createRoot(host);
  const onClose = vi.fn();
  const click = (selector: string) =>
    act(async () => host.querySelector<HTMLButtonElement>(selector)!.click());
  const confirm = '[data-ui="gallery.videoReview.sequenceConfirmReplacement"]';
  try {
    await act(async () =>
      root.render(
        <ReviewReplaceSource
          resource={resource}
          anchor={host}
          source={source}
          name="A"
          inspector
          onClose={onClose}
        />
      )
    );
    await click('[data-choose]');
    expect(host.querySelector('[role=alert]')).not.toBeNull();
    const pending = Promise.withResolvers<typeof source>();
    previewSequenceInsert.mockReturnValueOnce(pending.promise);
    await click(confirm);
    expect(host.querySelector('[role=status]')).not.toBeNull();
    const { signal, available } = previewSequenceInsert.mock.calls[1]![1];
    expect(available()).toBe(true);
    await click('[data-back]');
    expect(signal.aborted).toBe(true);
    expect(available()).toBe(false);
    await act(async () => pending.resolve({ ...source, id: 'B' }));
    expect(host.querySelector('[data-choose]')).not.toBeNull();
    expect(host.querySelector(confirm)).toBeNull();
    expect(commitSequence).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    previewSequenceInsert.mockResolvedValueOnce({ ...source, id: 'B', version: 'v1' });
    await click('[data-choose]');
    await click(confirm);
    expect(commitSequence).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'replace-source', mediaId: 'B' }),
      expect.objectContaining({ version: 'v1' })
    );
    expect(onClose).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
