import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ApplicationMark } from './application-mark';

it.each(['library', 'image-editor', 'video-editor', 'guides-tours'] as const)(
  'offers both densities for %s without impersonating a project thumbnail',
  (name) => {
    const markup = renderToStaticMarkup(<ApplicationMark name={name} />);
    expect(markup).toContain('aria-hidden="true"');
    expect(markup).toContain('width:24px;height:24px');
    expect(markup).toContain(`/icons/${name}-24.png`);
    expect(markup).toContain(`/icons/${name}-48.png`);
    expect(markup).not.toContain('<img');
  }
);
