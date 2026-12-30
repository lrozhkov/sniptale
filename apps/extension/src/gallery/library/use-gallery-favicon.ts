import { useLayoutEffect } from 'react';

type GalleryFavicon = 'video-editor' | 'image-editor' | 'guides-tours' | 'icon';

export function useGalleryFavicon(name: GalleryFavicon | null) {
  useLayoutEffect(() => {
    if (!name) return;
    const originals = new Map<HTMLLinkElement, string>();
    for (const size of [16, 32]) {
      const link = document.head.querySelector<HTMLLinkElement>(
        `link[rel="icon"][data-gallery-icon="${size}"]`
      );
      const original = link?.getAttribute('href');
      if (!link || !original) continue;
      originals.set(link, original);
      link.href = `/icons/${name}-${size}.png`;
    }
    return () => {
      for (const [link, href] of originals) link.href = href;
    };
  }, [name]);
}
