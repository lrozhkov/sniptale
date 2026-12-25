// @vitest-environment jsdom

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ScenarioMetadataSectionView } from './section';
import { CommandPressScope } from '@sniptale/ui/control-language/press';

describe('ScenarioMetadataSectionView', () => {
  it('renders the canonical compact section shell with design tokens for metadata items', () => {
    const markup = renderToStaticMarkup(
      <ScenarioMetadataSectionView
        title="Page"
        items={[
          { label: 'URL', value: 'https://example.test' },
          { label: 'Viewport', value: '0, 0 • 1280 × 720' },
        ]}
      />
    );

    expect(markup).toContain('Page');
    expect(markup).toContain('URL');
    expect(markup).toContain('https://example.test');
    expect(markup).toContain('rounded-[var(--sniptale-radius-md)]');
    expect(markup).toContain('border-[color:var(--sniptale-control-edge)]');
    expect(markup).toContain('bg-[var(--sniptale-color-field)]');
    expect(markup).toContain('[font-family:var(--sniptale-font-interface)]');
    expect(markup).toContain('min-h-[var(--sniptale-control-height)]');
    expect(markup).toContain('[font:var(--sniptale-control-value-font)]');
    expect(markup).toContain('sniptale-color-text-secondary');
    expect(markup).toContain('sniptale-color-text-primary');
    expect(markup).toContain('!select-text');
    expect(markup).toContain('[overflow-wrap:anywhere]');
    expect(markup).toContain('grid-cols-1');
    expect(markup).toContain('min-[440px]:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]');
  });

  it('uses one semantic definition list without legacy styling regardless of press scope', () => {
    const data = {
      title: 'Page',
      items: [{ label: 'URL', value: 'https://example.test/path?value=complete' }],
    };
    const standalone = renderToStaticMarkup(<ScenarioMetadataSectionView {...data} />);
    const scoped = renderToStaticMarkup(
      <CommandPressScope value={true}>
        <ScenarioMetadataSectionView {...data} />
      </CommandPressScope>
    );

    expect(standalone).toBe(scoped);
    expect(standalone).not.toContain('rounded-[18px]');
    expect(standalone).not.toContain('rounded-[4px]');
    expect(standalone).not.toContain('uppercase');
    expect(standalone).toContain('<h2');
    expect(standalone).toContain('<dl');
    expect(standalone).toContain('<dt');
    expect(standalone).toContain('<dd');
    expect(standalone).toContain(data.items[0]!.value);
    expect(standalone).not.toContain('<input');
  });
});
