import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { SegmentedSwitch } from './index';

it('puts the property surface on the selected button itself', () => {
  const markup = renderToStaticMarkup(
    <SegmentedSwitch
      activeId="tab"
      appearance="property"
      ariaLabel="Capture target"
      density="compact"
      options={[
        { id: 'tab', label: 'Tab' },
        { id: 'area', label: 'Area', disabled: true },
      ]}
      onChange={vi.fn()}
    />
  );
  expect(markup).toContain('data-property-segments');
  expect(markup.match(/data-segment-face/g)).toHaveLength(2);
  expect(markup).not.toContain('--sniptale-group-index');
  expect(markup).toMatch(/<button[^>]*aria-pressed="true"[^>]*title="Tab"/);
  expect(markup).toMatch(/<button[^>]*disabled=""[^>]*title="Area"/);
});

it.each([false, true])(
  'renders an explicit neutral selection without accent styling (wrap=%s)',
  (wrap) => {
    const markup = renderToStaticMarkup(
      <SegmentedSwitch
        activeId="tabs"
        appearance="neutral"
        ariaLabel="Pages"
        density="compact"
        wrap={wrap}
        options={[
          { id: 'tabs', label: 'Tabs' },
          { id: 'urls', label: 'Addresses', disabled: true },
        ]}
        onChange={vi.fn()}
      />
    );
    expect(markup).not.toContain('--sniptale-color-accent');
    expect(markup).toContain('rounded-[6px]');
    expect(markup).not.toContain('font-semibold');
    expect(markup).toContain('focus-visible:outline-2');
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*title="Addresses"/);
  }
);

it('keeps long segmented labels clipped inside their own cell', () => {
  const markup = renderToStaticMarkup(
    <SegmentedSwitch
      activeId="main"
      ariaLabel="Inspector groups"
      options={[
        { id: 'info', label: 'Сведения' },
        { id: 'main', label: 'Основное' },
        { id: 'frame', label: 'Кадр' },
        { id: 'timing', label: 'Очень длинная вкладка' },
      ]}
      onChange={vi.fn()}
    />
  );

  expect(markup).toContain('overflow-hidden');
  expect(markup).toContain('--sniptale-color-accent');
  expect(markup).toContain('max-w-full truncate');
});

it('wraps long dense switch groups when requested', () => {
  const markup = renderToStaticMarkup(
    <SegmentedSwitch
      activeId="main"
      ariaLabel="Inspector groups"
      wrap
      options={[
        { id: 'info', label: 'Сведения' },
        { id: 'main', label: 'Основное' },
        { id: 'frame', label: 'Кадр' },
        { id: 'timing', label: 'Время' },
        { id: 'style', label: 'Стиль' },
      ]}
      onChange={vi.fn()}
    />
  );

  expect(markup).toContain('flex-wrap');
  expect(markup).toContain('min-w-fit max-w-full flex-auto');
  expect(markup).toContain('whitespace-normal');
  expect(markup).not.toContain('gridTemplateColumns');
});

it('keeps compact segments usable when the active item was removed', () => {
  const markup = renderToStaticMarkup(
    <SegmentedSwitch
      activeId="removed"
      ariaLabel="Groups"
      density="compact"
      options={[
        { id: 'first', label: 'First' },
        { id: 'second', label: 'Second' },
      ]}
      onChange={vi.fn()}
    />
  );
  expect(markup).toContain('!h-7');
  expect(markup).toContain('First');
  expect(markup).toContain('Second');
  expect(markup).not.toContain('NaN');
});

it.each([false, true])(
  'exposes unavailable choices as native disabled buttons (wrap=%s)',
  (wrap) => {
    const markup = renderToStaticMarkup(
      <SegmentedSwitch
        activeId="border"
        ariaLabel="Focus type"
        wrap={wrap}
        options={[
          { id: 'zoom', label: 'Zoom', disabled: true },
          { id: 'border', label: 'Border' },
        ]}
        onChange={vi.fn()}
      />
    );
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*title="Zoom"/);
    expect(markup.match(/disabled=""/g)).toHaveLength(1);
  }
);

it.each([false, true])(
  'keeps selected accent styling while using the neutral focus token on focus-visible (wrap=%s)',
  (wrap) => {
    const markup = renderToStaticMarkup(
      <SegmentedSwitch
        activeId="main"
        ariaLabel="Inspector groups"
        wrap={wrap}
        options={[
          { id: 'info', label: 'Info' },
          { id: 'main', label: 'Main' },
        ]}
        onChange={vi.fn()}
      />
    );

    expect(markup).toContain('--sniptale-color-accent');
    expect(markup).toContain('var(--sniptale-color-focus-ring)');
    expect(markup).not.toMatch(/focus-visible:[^"'\s]*--sniptale-color-accent/u);
    expect(markup).toContain('data-[focus-restoration=pointer]');
  }
);
