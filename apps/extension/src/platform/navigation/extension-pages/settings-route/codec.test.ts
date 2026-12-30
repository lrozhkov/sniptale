import { describe, expect, it } from 'vitest';
import {
  buildSettingsRouteUrl,
  resolveSettingsRoute,
  SETTINGS_SECTION_IDS,
  SETTINGS_SECTION_VIEWS,
  updateSettingsRouteView,
  type SettingsRoute,
} from './codec';

const BASE = 'chrome-extension://test/apps/extension/src/settings/index.html';

describe('settings route codec', () => {
  it('round trips required permissions without losing a media permission intent', () => {
    const route = { section: 'access-data', view: 'required-permissions' } as const;
    const url = buildSettingsRouteUrl(`${BASE}?requestMediaAccess=camera`, route);
    expect(resolveSettingsRoute(url).route).toEqual(route);
    expect(url.searchParams.get('requestMediaAccess')).toBe('camera');
    expect(updateSettingsRouteView(route, 'permissions')).toEqual({
      section: 'access-data',
      view: 'permissions',
    });
  });
  it('redirects the legacy AI security view to common secret protection', () => {
    const result = resolveSettingsRoute(
      `${BASE}?keep=1&section=ai-connections&view=security#anchor`
    );
    expect(result.route).toEqual({ section: 'access-data', view: 'secret-protection' });
    expect(result.shouldReplace).toBe(true);
    expect(result.source).toBe('legacy');
    expect(result.normalizedUrl.searchParams.get('section')).toBe('access-data');
    expect(result.normalizedUrl.searchParams.get('view')).toBe('secret-protection');
    expect(result.normalizedUrl.searchParams.get('keep')).toBe('1');
    expect(result.normalizedUrl.hash).toBe('#anchor');
  });

  it('round trips the canonical shared protection route without replacement', () => {
    const route = { section: 'access-data', view: 'secret-protection' } as const;
    const url = buildSettingsRouteUrl(`${BASE}?keep=1#anchor`, route);
    expect(resolveSettingsRoute(url)).toMatchObject({
      route,
      shouldReplace: false,
      source: 'canonical',
    });
    expect(url.searchParams.get('keep')).toBe('1');
    expect(url.hash).toBe('#anchor');
  });

  it('exposes the canonical leaf and view inventory', () => {
    expect(SETTINGS_SECTION_IDS).toHaveLength(17);
    expect(SETTINGS_SECTION_VIEWS).toMatchObject({
      fonts: [],
      'interface-browser': ['interface', 'context-menu'],
      annotations: ['borders', 'callouts', 'numbering', 'tags'],
      'video-effects': ['animation', 'transition', 'audio'],
      'media-quality': ['image', 'video'],
      saving: ['settings', 'files', 'drafts', 'storage', 'templates', 'queue', 'connection'],
      'editor-resources': ['palettes', 'surfaces', 'gradients', 'backgrounds', 'icons'],
      'ai-connections': ['integrations', 'chrome-ai'],
      'ai-prompts': ['templates', 'scenario-templates', 'prompts'],
      'native-app': ['connection'],
      'access-data': ['permissions', 'required-permissions', 'privacy', 'secret-protection'],
      'settings-transfer': ['export', 'import'],
      'events-logs': [],
    });
  });

  it.each([
    ['appearance', 'interface-browser', 'interface'],
    ['ai', 'ai-connections', 'integrations'],
    ['presets', 'screen-sizes', undefined],
    ['saves', 'saving', 'settings'],
    ['storage-drafts', 'saving', 'drafts'],
    ['drafts', 'saving', 'drafts'],
    ['highlighter', 'annotations', 'borders'],
    ['editor', 'editor-resources', 'palettes'],
    ['image', 'media-quality', 'image'],
    ['video', 'media-quality', 'video'],
    ['quickactions', 'quick-actions', undefined],
    ['voice-input', 'voice-input', undefined],
    ['native-app', 'native-app', 'connection'],
    ['native-hotkeys', 'native-app', 'connection'],
    ['native-screenshots', 'native-app', 'connection'],
    ['native-video', 'native-app', 'connection'],
    ['native-telemetry', 'native-app', 'connection'],
    ['templates', 'ai-prompts', 'templates'],
    ['permissions', 'access-data', 'permissions'],
    ['privacy', 'access-data', 'privacy'],
  ])('normalizes legacy section %s', (legacy, section, view) => {
    const result = resolveSettingsRoute(`${BASE}?keep=1&section=${legacy}#anchor`);
    expect(result.route).toEqual(view ? { section, view } : { section });
    expect(result.shouldReplace).toBe(true);
    expect(result.normalizedUrl.searchParams.get('keep')).toBe('1');
    expect(result.normalizedUrl.hash).toBe('#anchor');
  });

  it('keeps canonical and implicit-default URLs unchanged', () => {
    const implicit = resolveSettingsRoute(`${BASE}?keep=1#anchor`);
    const canonical = resolveSettingsRoute(
      `${BASE}?section=media-quality&view=video&keep=1#anchor`
    );
    expect(implicit.shouldReplace).toBe(false);
    expect(implicit.route).toEqual({ section: 'interface-browser', view: 'interface' });
    expect(implicit.normalizedUrl.toString()).toBe(`${BASE}?keep=1#anchor`);
    expect(canonical.shouldReplace).toBe(false);
    expect(canonical.route).toEqual({ section: 'media-quality', view: 'video' });
  });

  it('replaces invalid sections and views with route defaults', () => {
    const unknownSection = resolveSettingsRoute(`${BASE}?section=missing&keep=1`);
    const unknownView = resolveSettingsRoute(`${BASE}?section=annotations&view=missing`);
    expect(unknownSection.route).toEqual({ section: 'interface-browser', view: 'interface' });
    expect(unknownSection.normalizedUrl.searchParams.get('keep')).toBe('1');
    expect(unknownView.route).toEqual({ section: 'annotations', view: 'borders' });
    expect(unknownView.normalizedUrl.searchParams.get('view')).toBe('borders');
  });

  it('resolves Interface views and preserves unrelated URL state', () => {
    const implicitInterface = resolveSettingsRoute(
      `${BASE}?section=interface-browser&keep=1#anchor`
    );
    expect(implicitInterface.route).toEqual({ section: 'interface-browser', view: 'interface' });
    expect(implicitInterface.shouldReplace).toBe(false);
    expect(implicitInterface.normalizedUrl.toString()).toBe(
      `${BASE}?section=interface-browser&keep=1#anchor`
    );

    const contextMenu = resolveSettingsRoute(
      `${BASE}?keep=1&section=interface-browser&view=context-menu#anchor`
    );
    expect(contextMenu.route).toEqual({ section: 'interface-browser', view: 'context-menu' });
    expect(contextMenu.shouldReplace).toBe(false);
    expect(
      buildSettingsRouteUrl(contextMenu.normalizedUrl, { section: 'interface-browser' }).toString()
    ).toBe(`${BASE}?keep=1&section=interface-browser&view=interface#anchor`);
    expect(updateSettingsRouteView(contextMenu.route, 'interface')).toEqual({
      section: 'interface-browser',
      view: 'interface',
    });
    expect(() => updateSettingsRouteView(contextMenu.route, 'missing')).toThrow();

    const invalid = resolveSettingsRoute(
      `${BASE}?keep=1&section=interface-browser&view=missing#anchor`
    );
    expect(invalid.route).toEqual({ section: 'interface-browser', view: 'interface' });
    expect(invalid.shouldReplace).toBe(true);
    expect(invalid.normalizedUrl.toString()).toBe(
      `${BASE}?keep=1&section=interface-browser&view=interface#anchor`
    );
  });

  it('builds canonical URLs while preserving unrelated query and hash values', () => {
    const result = buildSettingsRouteUrl(`${BASE}?keep=1&section=old&view=old#anchor`, {
      section: 'access-data',
      view: 'privacy',
    });
    expect(result.toString()).toBe(`${BASE}?keep=1&section=access-data&view=privacy#anchor`);
    expect(buildSettingsRouteUrl(BASE, { section: 'annotations' }).searchParams.get('view')).toBe(
      'borders'
    );
    expect(
      buildSettingsRouteUrl(BASE, { section: 'annotations', view: 'tags' }).searchParams.get('view')
    ).toBe('tags');
    expect(buildSettingsRouteUrl(BASE, { section: 'ai-prompts' }).searchParams.get('view')).toBe(
      'templates'
    );
    expect(buildSettingsRouteUrl(BASE, { section: 'saving' }).searchParams.get('view')).toBe(
      'settings'
    );
    expect(
      buildSettingsRouteUrl(BASE, { section: 'ai-connections' }).searchParams.get('view')
    ).toBe('integrations');
  });

  it('round-trips the Files subpage while old Saving URLs retain their default', () => {
    const files = buildSettingsRouteUrl(`${BASE}?keep=1#anchor`, {
      section: 'saving',
      view: 'files',
    });
    expect(files.toString()).toBe(`${BASE}?keep=1&section=saving&view=files#anchor`);
    expect(resolveSettingsRoute(files)).toMatchObject({
      route: { section: 'saving', view: 'files' },
      shouldReplace: false,
    });
    expect(resolveSettingsRoute(`${BASE}?section=saving`)).toMatchObject({
      route: { section: 'saving', view: 'settings' },
      shouldReplace: false,
    });
  });

  it('opens Drafts as a Saving subpage without changing existing Saving URLs', () => {
    const drafts = buildSettingsRouteUrl(`${BASE}?keep=1#anchor`, {
      section: 'saving',
      view: 'drafts',
    });
    expect(resolveSettingsRoute(drafts)).toMatchObject({
      route: { section: 'saving', view: 'drafts' },
      shouldReplace: false,
    });
    for (const view of ['settings', 'storage', 'templates', 'files'] as const) {
      expect(resolveSettingsRoute(`${BASE}?section=saving&view=${view}`)).toMatchObject({
        route: { section: 'saving', view },
        shouldReplace: false,
      });
    }
  });
});

it('opens scenario layouts as a canonical settings leaf', () => {
  const url = buildSettingsRouteUrl(BASE, { section: 'scenario-layouts' });
  expect(resolveSettingsRoute(url)).toMatchObject({
    route: { section: 'scenario-layouts' },
    shouldReplace: false,
    source: 'canonical',
  });
});

it('round trips the saving connection subpage through the normal Settings route', () => {
  const route = { section: 'saving', view: 'connection' } as const;
  expect(resolveSettingsRoute(buildSettingsRouteUrl(BASE, route)).route).toEqual(route);
});

it.each(['all', 'problems', 'action-required'] as const)(
  'round trips the allowlisted queue filter %s',
  (queueFilter) => {
    const route = { section: 'saving', view: 'queue', queueFilter } as const;
    const url = buildSettingsRouteUrl(`${BASE}?keep=1#anchor`, route);
    expect(url.searchParams.get('queueFilter')).toBe(queueFilter);
    expect(resolveSettingsRoute(url)).toMatchObject({
      route,
      shouldReplace: false,
      source: 'canonical',
    });
  }
);

it.each([
  'section=saving&view=queue&queueFilter=unknown',
  'section=saving&view=queue&queueFilter=',
  'section=saving&view=queue&queueFilter=problems&queueFilter=action-required',
  'section=saving&view=connection&queueFilter=problems',
  'section=annotations&view=tags&queueFilter=all',
  'queueFilter=action-required',
  'section=missing&queueFilter=problems',
])('removes an invalid, duplicate or nonqueue filter: %s', (query) => {
  const result = resolveSettingsRoute(`${BASE}?${query}&keep=1#anchor`);
  expect(result.shouldReplace).toBe(true);
  expect(result.normalizedUrl.searchParams.has('queueFilter')).toBe(false);
  expect(result.normalizedUrl.searchParams.get('keep')).toBe('1');
  expect(result.normalizedUrl.hash).toBe('#anchor');
  expect('queueFilter' in result.route).toBe(false);
});
it('drops a queue filter on navigation to another view while retaining the active queue view filter', () => {
  const queue = { section: 'saving', view: 'queue', queueFilter: 'problems' } as const;
  expect(updateSettingsRouteView(queue, 'queue')).toEqual(queue);
  const connection = updateSettingsRouteView(queue, 'connection');
  expect(connection).toEqual({ section: 'saving', view: 'connection' });
  const url = buildSettingsRouteUrl(
    `${BASE}?section=saving&view=queue&queueFilter=problems&keep=1`,
    connection
  );
  expect(url.searchParams.has('queueFilter')).toBe(false);
  expect(url.searchParams.get('keep')).toBe('1');
  expect(resolveSettingsRoute(`${BASE}?section=saving&view=queue`).route).toEqual({
    section: 'saving',
    view: 'queue',
  });
});
it('rejects an invalid queue filter at the builder boundary without accepting arbitrary route state', () => {
  const queue = { section: 'saving', view: 'queue' } as const;
  Object.defineProperty(queue, 'queueFilter', { value: 'server-controlled', enumerable: true });
  expect(() => buildSettingsRouteUrl(BASE, queue)).toThrow('queue filter');
  const connection = { section: 'saving', view: 'connection' } as const;
  Object.defineProperty(connection, 'queueFilter', { value: 'problems', enumerable: true });
  expect(() => buildSettingsRouteUrl(BASE, connection)).toThrow('queue filter');
});

it('builds valid defaults from generic section-only navigation without carrying a queue filter', () => {
  for (const section of SETTINGS_SECTION_IDS) {
    const route: SettingsRoute = { section };
    const url = buildSettingsRouteUrl(`${BASE}?queueFilter=problems&keep=1`, route);
    const resolved = resolveSettingsRoute(url);
    expect(resolved.route.section).toBe(section);
    expect(resolved.route.view).toBe(SETTINGS_SECTION_VIEWS[section][0]);
    expect(url.searchParams.has('queueFilter')).toBe(false);
    expect(url.searchParams.get('keep')).toBe('1');
  }
});

it('opens icon catalog management through the canonical Settings route', () => {
  const route = { section: 'editor-resources', view: 'icons' } as const;
  expect(resolveSettingsRoute(buildSettingsRouteUrl(BASE, route))).toMatchObject({
    route,
    shouldReplace: false,
  });
});

it('normalizes legacy editor-resources?view=tools bookmarks to palettes', () => {
  const result = resolveSettingsRoute(`${BASE}?keep=1&section=editor-resources&view=tools#anchor`);
  expect(result.route).toEqual({ section: 'editor-resources', view: 'palettes' });
  expect(result.shouldReplace).toBe(true);
  expect(result.source).toBe('legacy');
  expect(result.normalizedUrl.searchParams.get('section')).toBe('editor-resources');
  expect(result.normalizedUrl.searchParams.get('view')).toBe('palettes');
  expect(result.normalizedUrl.searchParams.get('keep')).toBe('1');
  expect(result.normalizedUrl.hash).toBe('#anchor');

  const direct = resolveSettingsRoute(`${BASE}?section=editor-resources&keep=1#anchor`);
  expect(direct.route).toEqual({ section: 'editor-resources', view: 'palettes' });
  expect(direct.shouldReplace).toBe(false);
  expect(direct.source).toBe('canonical');
});

it('redirects legacy editor-resources?view=audio bookmarks to video-effects?view=audio', () => {
  const result = resolveSettingsRoute(`${BASE}?keep=1&section=editor-resources&view=audio#anchor`);
  expect(result.route).toEqual({ section: 'video-effects', view: 'audio' });
  expect(result.shouldReplace).toBe(true);
  expect(result.source).toBe('legacy');
  expect(result.normalizedUrl.searchParams.get('section')).toBe('video-effects');
  expect(result.normalizedUrl.searchParams.get('view')).toBe('audio');
  expect(result.normalizedUrl.searchParams.get('keep')).toBe('1');
  expect(result.normalizedUrl.hash).toBe('#anchor');
});

it('supports canonical deep links and default first views for video-effects and settings-transfer', () => {
  const directEffects = resolveSettingsRoute(`${BASE}?section=video-effects&keep=1#anchor`);
  expect(directEffects.route).toEqual({ section: 'video-effects', view: 'animation' });
  expect(directEffects.shouldReplace).toBe(false);
  expect(directEffects.source).toBe('canonical');

  const transitionUrl = buildSettingsRouteUrl(`${BASE}?keep=1#anchor`, {
    section: 'video-effects',
    view: 'transition',
  });
  expect(transitionUrl.toString()).toBe(
    `${BASE}?keep=1&section=video-effects&view=transition#anchor`
  );
  expect(resolveSettingsRoute(transitionUrl)).toMatchObject({
    route: { section: 'video-effects', view: 'transition' },
    shouldReplace: false,
    source: 'canonical',
  });
  expect(
    updateSettingsRouteView({ section: 'video-effects', view: 'animation' }, 'transition')
  ).toEqual({
    section: 'video-effects',
    view: 'transition',
  });
  const audioUrl = buildSettingsRouteUrl(`${BASE}?keep=1#anchor`, {
    section: 'video-effects',
    view: 'audio',
  });
  expect(audioUrl.toString()).toBe(`${BASE}?keep=1&section=video-effects&view=audio#anchor`);
  expect(resolveSettingsRoute(audioUrl)).toMatchObject({
    route: { section: 'video-effects', view: 'audio' },
    shouldReplace: false,
    source: 'canonical',
  });
  expect(
    updateSettingsRouteView({ section: 'video-effects', view: 'transition' }, 'audio')
  ).toEqual({
    section: 'video-effects',
    view: 'audio',
  });
  expect(resolveSettingsRoute(`${BASE}?section=video-effects&view=missing`)).toMatchObject({
    route: { section: 'video-effects', view: 'animation' },
    shouldReplace: true,
    source: 'invalid',
  });

  const directTransfer = resolveSettingsRoute(`${BASE}?section=settings-transfer&keep=1#anchor`);
  expect(directTransfer.route).toEqual({ section: 'settings-transfer', view: 'export' });
  expect(directTransfer.shouldReplace).toBe(false);
  expect(directTransfer.source).toBe('canonical');

  const importUrl = buildSettingsRouteUrl(`${BASE}?keep=1#anchor`, {
    section: 'settings-transfer',
    view: 'import',
  });
  expect(importUrl.toString()).toBe(`${BASE}?keep=1&section=settings-transfer&view=import#anchor`);
  expect(resolveSettingsRoute(importUrl)).toMatchObject({
    route: { section: 'settings-transfer', view: 'import' },
    shouldReplace: false,
    source: 'canonical',
  });
  expect(
    updateSettingsRouteView({ section: 'settings-transfer', view: 'export' }, 'import')
  ).toEqual({
    section: 'settings-transfer',
    view: 'import',
  });
  expect(resolveSettingsRoute(`${BASE}?section=settings-transfer&view=missing`)).toMatchObject({
    route: { section: 'settings-transfer', view: 'export' },
    shouldReplace: true,
    source: 'invalid',
  });
});
