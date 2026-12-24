// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DesignSystemOverviewSection } from './overview-section';

vi.mock('../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n')>()),
  translate: (key: string, locale: string) => `${locale}.${key}`,
}));

let container: HTMLDivElement | null = null;
let root: Root | null = null;

describe('DesignSystemOverviewSection', () => {
  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    root = null;
    container?.remove();
    container = null;
  });

  it('describes the live catalog without usage estimates', async () => {
    await act(async () => {
      root?.render(<DesignSystemOverviewSection title="Catalog" locale="en" />);
    });
    expect(container?.querySelector('#overview h1')?.textContent).toBe('Catalog');
    expect(container?.textContent).toContain('en.designSystem.page.catalogStatsDescription');
    expect(container?.textContent).not.toContain('designSystem.page.usageCoverageLabel');
  });
});
