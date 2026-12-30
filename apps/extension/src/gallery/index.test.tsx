import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';

const bootstrap = vi.hoisted(() => vi.fn());
vi.mock('../ui/page-bootstrap', () => ({ renderPageShell: bootstrap }));
vi.mock('./shell/connected-review', () => ({ ConnectedReview: () => 'Connected editor' }));
vi.mock('./video-review/connected-session', () => ({ connectedReview: vi.fn() }));
vi.mock('./video-review/project-resources', () => ({
  connectedResources: () => ({ asset: vi.fn() }),
}));
vi.mock('../platform/runtime-messaging/standalone', () => ({ installSettingsBridge: vi.fn() }));
vi.mock('./shell/standalone', () => ({ StandaloneReview: () => 'Managed editor' }));
vi.mock('./shell/app-shell', () => ({ GalleryApp: () => 'Library' }));
vi.mock('../composition/library-admission', () => ({
  LibraryAdmission: ({ children }: { children: ReactNode }) => <main>{children}</main>,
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

it('installs the standalone client without opening a second persistence owner', async () => {
  vi.stubEnv('MODE', 'standalone');
  vi.stubGlobal('location', new URL('http://127.0.0.1/?managed'));
  const connection = { install: vi.fn(), read: vi.fn() };
  vi.stubGlobal('sniptaleConnectedGallery', connection);
  await import('./index');
  expect(connection.install).toHaveBeenCalledExactlyOnceWith(expect.any(Function));
  expect(connection).toHaveProperty('asset');
  expect(bootstrap).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ captureRuntimeLog: false })
  );
  const markup = renderToStaticMarkup(bootstrap.mock.calls[0]?.[0].element);
  expect(markup).toContain('Connected editor');
  expect(markup).not.toContain('<main>');
});

it('keeps extension Gallery recovery inside library admission even with a connected global', async () => {
  vi.stubEnv('MODE', 'production');
  vi.stubGlobal('location', new URL('chrome-extension://extension/gallery/index.html'));
  const install = vi.fn();
  vi.stubGlobal('sniptaleConnectedGallery', { install });
  await import('./index');
  const markup = renderToStaticMarkup(bootstrap.mock.calls[0]?.[0].element);
  expect(markup).toContain('<main>Library</main>');
  expect(install).not.toHaveBeenCalled();
});
