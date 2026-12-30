// @vitest-environment jsdom
import { act, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useGalleryFavicon } from './use-gallery-favicon';

function Surface({ name }: { name: Parameters<typeof useGalleryFavicon>[0] }) {
  useGalleryFavicon(name);
  return null;
}

function favicon(path: string, size?: number) {
  const link = document.createElement('link');
  link.rel = 'icon';
  link.href = path;
  if (size) link.dataset['galleryIcon'] = String(size);
  document.head.append(link);
  return link;
}

it('restores both Library icons across tool changes without taking over unrelated links', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  const other = favicon('/other.png');
  const links = [16, 32].map((size) => favicon(`../../icons/library-${size}.png`, size));
  const paths = () => links.map((link) => link.getAttribute('href'));
  const originals = paths();
  const render = (name: Parameters<typeof useGalleryFavicon>[0]) =>
    act(() =>
      root.render(
        <StrictMode>
          <Surface name={name} />
        </StrictMode>
      )
    );
  try {
    for (const mark of ['image-editor', 'guides-tours', 'icon', 'video-editor'] as const) {
      render(mark);
      expect(paths()).toEqual([`/icons/${mark}-16.png`, `/icons/${mark}-32.png`]);
    }
    render(null);
    expect(paths()).toEqual(originals);
    links[1]!.remove();
    render('video-editor');
    expect(paths()[0]).toBe('/icons/video-editor-16.png');
    expect(other.getAttribute('href')).toBe('/other.png');
  } finally {
    act(() => root.unmount());
    for (const link of [...links, other]) link.remove();
    vi.unstubAllGlobals();
  }
  expect(paths()).toEqual(originals);
});
