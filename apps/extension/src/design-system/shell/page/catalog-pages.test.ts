import { expect, it } from 'vitest';
import { DESIGN_SYSTEM_REGISTRY } from '../../catalog/registry';
import { buildCatalogPages } from './catalog-pages';
import type { DesignSystemRegistryEntry } from '../../catalog/registry/types';

const keys = (entries: DesignSystemRegistryEntry[]) =>
  entries
    .flatMap((entry) =>
      entry.variants.map((variant) => entry.componentId + '.' + variant.variantId)
    )
    .sort();

it('places every active example once without promoting legacy examples', () => {
  const entries = DESIGN_SYSTEM_REGISTRY.filter(
    (e) => e.status === 'active' && e.previewFidelity === 'canonical'
  );
  const pages = buildCatalogPages(entries);
  expect(keys(pages.flatMap((p) => p.entries))).toEqual(keys(entries));
  expect(keys(pages.find((page) => page.id === 'input')!.entries)).toContain(
    'shared.ui.compact-inspector-controls.curve'
  );
  expect(new Set(pages.map((p) => p.id)).size).toBe(pages.length);
  expect(
    pages
      .filter((p) => p.entries.some((e) => e.componentId.startsWith('shared.ui.popup-')))
      .map((p) => p.id)
  ).toEqual(['popup']);
});

it('keeps only matching variants and removes empty pages', () => {
  const entry = DESIGN_SYSTEM_REGISTRY.find(
    (e) => e.componentId === 'shared.ui.compact-inspector-controls'
  )!;
  const pages = buildCatalogPages([
    { ...entry, variants: entry.variants.filter((v) => v.variantId === 'paint') },
  ]);
  expect(pages.map((p) => p.id)).toEqual(['color']);
  expect(keys(pages[0]!.entries)).toEqual([entry.componentId + '.paint']);
  expect(buildCatalogPages([])).toEqual([]);
});
