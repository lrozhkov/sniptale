import { expect, it } from 'vitest';

import { createTempRoot, writeFile } from '../../../test-support/test-helpers';
import { readThemeContract } from './theme-roles.mjs';
import { getThemeSourceFailures } from './theme-sources.mjs';

const file = 'packages/ui/src/styles/design-tokens.css';
const shared = `:root, .sniptale-theme-dark, [data-theme=dark], :host([data-theme=dark]),
.sniptale-theme-light, [data-theme=light], :host([data-theme=light]) { --sniptale-color-sample: #abc; }`;
const tokens =
  shared.replace(
    '#abc;',
    `var(--local);
  --local: var(--sniptale-palette-dark-text);
  --sniptale-color-accent-fill: #aabbcc;
  --sniptale-color-text-on-accent: #222222;`
  ) + ':root,:host{--sniptale-palette-dark-text:#123456}';
const missing = '--sniptale-color-not-registered';

it('checks aliases, host inheritance and the specific missing scheme', () => {
  expect(readThemeContract(tokens, file).failures).toEqual([]);
  const light = tokens.replace(':host([data-theme=light])', '.other');
  expect(readThemeContract(light, file).failures).toContain(
    file + ' :host([data-theme=light]) missing theme role --sniptale-color-sample'
  );
  const withoutDefault = tokens.replace(':root,:host{', ':root{');
  expect(readThemeContract(withoutDefault, file).failures).toContain(
    file + ' :host([data-theme=dark]) missing theme role --sniptale-palette-dark-text'
  );
  const cyclic = tokens.replace('#123456', 'var(--sniptale-color-sample, #fff)');
  expect(readThemeContract(cyclic, file).failures.join('\n')).toContain('cyclic theme role');
  const fallback = tokens.replace(
    '#123456',
    'var(--sniptale-color-text-on-accent,var(' + missing + '))'
  );
  expect(readThemeContract(fallback, file).failures.join('\n')).toContain(missing);
});

it('does not silently accept missing or empty inputs', () => {
  const root = createTempRoot('theme-empty-');
  expect(getThemeSourceFailures(root)).toEqual([file + ' is missing']);
  writeFile(root, file, '');
  expect(getThemeSourceFailures(root)).toEqual([
    file + ' has no shared theme roles',
    file + ' has no consumer sources',
  ]);
});

it('finds static references in each source owner without executing the sources', () => {
  const root = createTempRoot('theme-read-');
  writeFile(root, file, tokens);
  const sources = {
    'apps/extension/src/view.tsx': '<span className="text-[var(' + missing + ')]"/>',
    'apps/extension/public/paint.js':
      'throw Error(); style.setProperty("' + missing + '","#abcdef")',
    'apps/editor/entry.mjs': 'document.body.style.color = `var(' + missing + ', black)`',
    'apps/editor/page.html': '<p style="color:var(' + missing + ')">',
    'packages/ui/src/button.svg': '<path stroke="var(' + missing + ')"/>',
    'packages/ui/src/button.css': '.left{' + missing + ':red} .right{fill:var(' + missing + ')}',
  };
  for (const [name, text] of Object.entries(sources)) writeFile(root, name, text);
  expect(getThemeSourceFailures(root)).toEqual(
    Object.keys(sources)
      .sort()
      .map((name) => name + ':1 unknown theme role ' + missing)
  );
});

it('separates content and local properties from the required accent label', () => {
  const root = createTempRoot('theme-label-');
  writeFile(root, file, tokens);
  const css = 'packages/ui/src/button.css';
  const view = 'apps/extension/src/view.tsx';
  const fill = '--sniptale-color-accent-fill';
  const label = '--sniptale-color-text-on-accent';
  writeFile(
    root,
    css,
    '.paint{--local:#fff;fill:var(--local);stroke:var(--sniptale-color-sample)}'
  );
  writeFile(root, view, '// var(' + missing + ')\nconst paint = {stroke:"#abcdef",fill:"white"};');
  writeFile(
    root,
    'apps/editor/page.html',
    '<!--var(' + missing + ')--><p style="color:red">Document</p>'
  );
  writeFile(root, 'apps/extension/src/broken.test.ts', 'throw Error("var(' + missing + ')")');
  expect(getThemeSourceFailures(root)).toEqual([]);
  writeFile(
    root,
    css,
    '.action{background:var(' + fill + ');color:var(' + label + ');color:white}'
  );
  writeFile(root, view, 'const button = "bg-[var(' + fill + ')] text-white";');
  expect(getThemeSourceFailures(root)).toEqual(
    [view, css].map((name) => name + ':1 ' + fill + ' requires ' + label)
  );
  writeFile(root, view, 'const button = "bg-[var(' + fill + ')] text-[color:var(' + label + ')]";');
  writeFile(root, css, '.action{' + label + ':#fff}');
  expect(getThemeSourceFailures(root)).toEqual([css + ':1 local override of ' + label]);
});
