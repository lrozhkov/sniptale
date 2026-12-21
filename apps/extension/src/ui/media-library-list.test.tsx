import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { translate } from '../platform/i18n';
import { MediaLibraryList, mediaDisplayName } from './media-library-list';

it('removes only a trailing media extension and keeps a nonempty name', () => {
  expect(mediaDisplayName('Recording.v2.MP4')).toBe('Recording.v2');
  expect(mediaDisplayName('Frame.webp')).toBe('Frame');
  expect(mediaDisplayName('Voice.ogg')).toBe('Voice');
  expect(mediaDisplayName('Text.mp4.txt')).toBe('Text.mp4.txt');
  expect(mediaDisplayName('.png')).toBe('.png');
});

it('distinguishes an empty library from a filter with no matches', () => {
  const render = (total: number) =>
    renderToStaticMarkup(
      <MediaLibraryList
        label="Library"
        status="ready"
        total={total}
        items={[]}
        emptyLabel="Empty library"
        busy={false}
        onRetry={vi.fn()}
        onSelect={vi.fn()}
        thumbnail={() => null}
        renderCard={(_, card) => card}
      />
    );
  expect(render(0)).toContain('Empty library');
  expect(render(1)).toContain(translate('gallery.videoReview.noMediaMatches'));
});
