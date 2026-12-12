import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';

const bootstrap = vi.hoisted(() => vi.fn());
vi.mock('../ui/page-bootstrap', () => ({ renderPageShell: bootstrap }));
vi.mock('./shell/standalone', () => ({ StandaloneReview: () => 'Managed editor' }));
vi.mock('./shell/app-shell', () => ({ GalleryApp: () => 'Library' }));
vi.mock('./shell/app-shell/persistence-admission', () => ({
  GalleryPersistenceAdmission: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
  bootstrap.mockClear();
});

it.each([
  ['standalone', '?managed', 'Managed editor'],
  ['standalone', '', 'Library'],
  ['production', '?managed', 'Library'],
])('routes %s %s only after persistence admission', async (mode, search, expected) => {
  vi.stubEnv('MODE', mode);
  vi.stubGlobal('location', new URL('http://127.0.0.1/' + search));
  await import('./index');
  expect(bootstrap).toHaveBeenCalledOnce();
  expect(renderToStaticMarkup(bootstrap.mock.calls[0]?.[0].element)).toContain(
    '<main>' + expected + '</main>'
  );
});
