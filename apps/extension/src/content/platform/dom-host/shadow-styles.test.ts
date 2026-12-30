import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  normalizeContentEntrypointRemUnits,
  resolveContentEntrypointStyleUrls,
} from './shadow-styles';

const { runtimeInfoGetUrlMock } = vi.hoisted(() => ({
  runtimeInfoGetUrlMock: vi.fn((path: string) => `chrome-extension://sniptale/${path}`),
}));

vi.mock('@sniptale/platform/browser/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/platform/browser/runtime')>()),
  runtimeInfo: {
    getURL: runtimeInfoGetUrlMock,
  },
}));

afterEach(() => {
  runtimeInfoGetUrlMock.mockClear();
});

describe('shadow styles', () => {
  it('keeps shadow UI dimensions independent from the host page root font size', () => {
    expect(
      normalizeContentEntrypointRemUnits(
        [
          '.h-8 { height: 2rem; } .p-3 { padding: .75rem; }',
          '.w-\\[15rem\\] { width: 15rem; }',
          '@media (min-width: 48rem) { .offset { left: -.5rem; } }',
          '.literal::after { content: "1rem"; } /* keep 2rem */',
        ].join(' ')
      )
    ).toBe(
      [
        '.h-8 { height: 32px; } .p-3 { padding: 12px; }',
        '.w-\\[15rem\\] { width: 240px; }',
        '@media (min-width: 768px) { .offset { left: -8px; } }',
        '.literal::after { content: "1rem"; } /* keep 2rem */',
      ].join(' ')
    );
  });

  it.each([
    [
      '.x { content: "a:b;{1rem}"; width: calc(1rem + var(--x, 2rem)); }',
      '.x { content: "a:b;{1rem}"; width: calc(16px + var(--x, 32px)); }',
    ],
    ['.x[data-label=":;{1rem}"] { margin: 1rem; }', '.x[data-label=":;{1rem}"] { margin: 16px; }'],
    [
      String.raw`.x { escaped\:name: 1rem; --literal: a\;b; }`,
      String.raw`.x { escaped\:name: 16px; --literal: a\;b; }`,
    ],
    [
      '/* :;{ 2rem */ .x { width: 1rem; /* :;{ 3rem */ }',
      '/* :;{ 2rem */ .x { width: 16px; /* :;{ 3rem */ }',
    ],
    [
      String.raw`.x { content: "a\";1rem"; width: 2rem; }`,
      String.raw`.x { content: "a\";1rem"; width: 32px; }`,
    ],
    [
      '@media (min-width: 10rem) { .x { width: 1rem; } }',
      '@media (min-width: 160px) { .x { width: 16px; } }',
    ],
    ['.x { content: "1rem; width: 2rem; }', '.x { content: "1rem; width: 2rem; }'],
    ['.x { width: 1rem; /* 2rem', '.x { width: 16px; /* 2rem'],
    [
      '.x { width: calc(1rem + 2rem; padding: 3rem; }',
      '.x { width: calc(16px + 32px; padding: 48px; }',
    ],
  ])('preserves CSS lexical boundaries while normalizing %s', (input, expected) => {
    expect(normalizeContentEntrypointRemUnits(input)).toBe(expected);
  });

  it('resolves callout font URLs through extension runtime URLs', () => {
    const styles = resolveContentEntrypointStyleUrls(
      "src: url('@fontsource/marck-script/files/marck-script-cyrillic-400-normal.woff2') format('woff2');"
    );
    expect(styles).toContain(
      'url("chrome-extension://sniptale/fonts/marck-script-cyrillic-400-normal.woff2")'
    );
    expect(runtimeInfoGetUrlMock).toHaveBeenCalledWith(
      'fonts/marck-script-cyrillic-400-normal.woff2'
    );
  });
});

it.each(['ui', 'text'])('maps bundled Golos %s VF from supported source forms', (role) => {
  const file = `golos-${role}-vf.woff2`;
  for (const prefix of [`/packages/ui/src/styles/golos-${role}/`, `./golos-${role}/`, './']) {
    expect(resolveContentEntrypointStyleUrls(`src: url("${prefix}${file}")`)).toBe(
      `src: url("chrome-extension://sniptale/assets/${file}")`
    );
  }
});

it('leaves unrelated font sources outside the exact bundled Golos UI inventory unchanged', () => {
  for (const source of [
    './golos-ui/golos-ui-semibold.woff2',
    './golos-ui/golos-text-regular.woff2',
    'https://example.test/golos-ui-vf.woff2',
    '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2',
  ]) {
    const declaration = `src: url("${source}")`;
    expect(resolveContentEntrypointStyleUrls(declaration)).toBe(declaration);
  }
  expect(runtimeInfoGetUrlMock).not.toHaveBeenCalled();
});

it('keeps an unresolved Interface declaration when runtime URL resolution is unavailable', () => {
  runtimeInfoGetUrlMock.mockImplementationOnce(() => {
    throw new Error('runtime unavailable');
  });
  const source = 'url("./golos-ui/golos-ui-vf.woff2")';
  expect(resolveContentEntrypointStyleUrls(source)).toBe(source);
});

it('does not resolve removed Manrope resources', () => {
  const source = 'url("./manrope-latin-wght-normal.woff2")';
  expect(resolveContentEntrypointStyleUrls(source)).toBe(source);
  expect(runtimeInfoGetUrlMock).not.toHaveBeenCalled();
});
