// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CategorizedInspector } from './index';

const sections = [
  { id: 'outline', label: 'Outline', icon: () => <span>O</span> },
  { id: 'fill', label: 'Fill', icon: () => <span>F</span> },
  { id: 'effects', label: 'Effects', icon: () => <span>E</span> },
] as const;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it('selects categories and supports roving keyboard navigation', () => {
  act(() => {
    root.render(
      <CategorizedInspector
        ariaLabel="Border categories"
        initialSection="outline"
        renderSection={(section) => <div data-section={section}>{section}</div>}
        sections={sections}
        singleTabStop
      />
    );
  });

  const outline = container.querySelector<HTMLButtonElement>('button[aria-label="Outline"]');
  const fill = container.querySelector<HTMLButtonElement>('button[aria-label="Fill"]');
  const effects = container.querySelector<HTMLButtonElement>('button[aria-label="Effects"]');
  expect(outline?.getAttribute('aria-pressed')).toBe('true');
  expect([outline?.tabIndex, fill?.tabIndex, effects?.tabIndex]).toEqual([0, -1, -1]);

  act(() => {
    const hover = new MouseEvent('pointerover', { bubbles: true });
    Object.defineProperty(hover, 'pointerType', { value: 'mouse' });
    fill?.dispatchEvent(hover);
  });
  expect(outline?.getAttribute('aria-pressed')).toBe('true');
  expect(fill?.getAttribute('aria-pressed')).toBe('false');

  act(() => fill?.click());
  expect(fill?.getAttribute('aria-pressed')).toBe('true');
  expect(container.querySelector('[data-section="fill"]')).not.toBeNull();

  act(() => {
    fill?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'End' }));
  });
  expect(effects?.getAttribute('aria-pressed')).toBe('true');
  expect(document.activeElement).toBe(effects);
  expect([outline?.tabIndex, fill?.tabIndex, effects?.tabIndex]).toEqual([-1, -1, 0]);
});

it('optionally shows the active section label above its controls', () => {
  act(() => {
    root.render(
      <CategorizedInspector
        ariaLabel="Border categories"
        initialSection="outline"
        renderSection={(section) => <div data-section={section}>{section}</div>}
        renderSectionHeadingControl={(section) => (
          <button data-heading-control={section}>On</button>
        )}
        sections={sections}
        showSectionHeading
      />
    );
  });

  const heading = container.querySelector(
    '[data-ui="shared.categorized-inspector.section-heading"]'
  );
  expect(heading?.querySelector('span')?.textContent).toBe('Outline');
  expect(heading?.className).toContain('text-[13px]');
  expect(container.querySelector('[data-heading-control="outline"]')).not.toBeNull();
  act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Fill"]')?.click());
  expect(heading?.querySelector('span')?.textContent).toBe('Fill');
  expect(container.querySelector('[data-heading-control="fill"]')).not.toBeNull();
});

it('shows a compact section status in the navigation instead of consuming header space', () => {
  act(() => {
    root.render(
      <CategorizedInspector
        ariaLabel="Template settings"
        initialSection="outline"
        renderSection={(section) => <div data-section={section}>{section}</div>}
        sections={[
          sections[0],
          { id: 'save', label: 'Save', icon: () => <span>S</span>, status: 'Unsaved' },
        ]}
      />
    );
  });

  const status = container.querySelector('[data-ui="shared.categorized-inspector.section-status"]');
  expect(status?.textContent).toBe('Unsaved');
  expect(status?.getAttribute('title')).toBe('Unsaved');
  expect(status?.closest('nav')?.className).toContain('border-solid');
});

it('wraps arrow navigation and ignores unrelated keys', () => {
  act(() => {
    root.render(
      <CategorizedInspector
        ariaLabel="Border categories"
        initialSection="fill"
        renderSection={(section) => <div data-section={section} />}
        sections={sections}
      />
    );
  });

  const button = (label: string) =>
    container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  const press = (label: string, key: string) => {
    act(() => {
      button(label)?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key }));
    });
  };

  press('Fill', 'ArrowDown');
  expect(button('Effects')?.getAttribute('aria-pressed')).toBe('true');
  press('Effects', 'ArrowRight');
  expect(button('Outline')?.getAttribute('aria-pressed')).toBe('true');
  press('Outline', 'ArrowUp');
  expect(button('Effects')?.getAttribute('aria-pressed')).toBe('true');
  press('Effects', 'Home');
  expect(button('Outline')?.getAttribute('aria-pressed')).toBe('true');
  press('Outline', 'Enter');
  expect(button('Outline')?.getAttribute('aria-pressed')).toBe('true');
});

it('falls back when the active category disappears and renders nothing without categories', () => {
  act(() => {
    root.render(
      <CategorizedInspector
        ariaLabel="Border categories"
        initialSection="fill"
        renderSection={(section) => <div data-section={section} />}
        sections={sections}
      />
    );
  });
  act(() => {
    root.render(
      <CategorizedInspector
        ariaLabel="Border categories"
        initialSection="fill"
        renderSection={(section) => <div data-section={section} />}
        sections={[sections[2]]}
      />
    );
  });
  expect(container.querySelector('[data-section="effects"]')).not.toBeNull();

  act(() => {
    root.render(
      <CategorizedInspector
        ariaLabel="Border categories"
        initialSection="fill"
        renderSection={(section) => <div data-section={section} />}
        sections={[]}
      />
    );
  });
  expect(container.innerHTML).toBe('');
});

it('reports user selection for both pointer and keyboard without reporting initialization', () => {
  const onSectionChange = vi.fn();
  act(() =>
    root.render(
      <CategorizedInspector
        ariaLabel="Sections"
        initialSection="outline"
        sections={sections}
        renderSection={(id) => id}
        onSectionChange={onSectionChange}
      />
    )
  );
  expect(onSectionChange).not.toHaveBeenCalled();
  const fill = container.querySelector<HTMLButtonElement>('[aria-label="Fill"]')!;
  act(() => fill.click());
  expect(onSectionChange).toHaveBeenLastCalledWith('fill');
  act(() => fill.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })));
  expect(onSectionChange).toHaveBeenLastCalledWith('effects');
});

it('keeps default shared scroll layout unchanged and supports independent content scrolling', () => {
  act(() => {
    root.render(
      <CategorizedInspector
        ariaLabel="Border categories"
        dataUi="test.inspector"
        initialSection="outline"
        renderSection={(section) => <div data-section={section}>{section}</div>}
        sections={sections}
      />
    );
  });

  const sharedRoot = container.querySelector<HTMLElement>('[data-ui="test.inspector"]')!;
  const sharedContent = container.querySelector<HTMLElement>(
    '[data-ui="shared.categorized-inspector.content"]'
  )!;
  expect(sharedRoot.dataset['scrollLayout']).toBeUndefined();
  expect(sharedRoot.className).toContain('min-h-48');
  expect(sharedRoot.className).not.toContain('overflow-hidden');
  expect(sharedContent.className).not.toContain('overflow-y-auto');

  act(() => {
    root.render(
      <CategorizedInspector
        ariaLabel="Border categories"
        dataUi="test.inspector"
        initialSection="outline"
        renderSection={(section) => <div data-section={section}>{section}</div>}
        scrollLayout="content"
        sections={sections}
      />
    );
  });

  const independentRoot = container.querySelector<HTMLElement>('[data-ui="test.inspector"]')!;
  const nav = container.querySelector<HTMLElement>(
    '[data-ui="shared.categorized-inspector.navigation"]'
  )!;
  const content = container.querySelector<HTMLElement>(
    '[data-ui="shared.categorized-inspector.content"]'
  )!;
  expect(independentRoot.dataset['scrollLayout']).toBe('content');
  expect(independentRoot.className).toContain('min-h-0');
  expect(independentRoot.className).toContain('flex-1');
  expect(independentRoot.className).toContain('grid-rows-[minmax(0,1fr)]');
  expect(independentRoot.className).toContain('overflow-hidden');
  expect(nav.className).toContain('min-h-0');
  expect(nav.className).toContain('overflow-y-auto');
  expect(content.className).toContain('min-h-0');
  expect(content.className).toContain('overflow-y-auto');
  expect(content.className).toContain('overscroll-contain');
  expect(content.className).toContain('[scrollbar-gutter:stable]');

  content.scrollTop = 120;
  act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Fill"]')?.click());
  expect(content.scrollTop).toBe(0);
});

it('overlays numeric statuses without changing rail rows or losing the full count', () => {
  const render = (status?: string) => {
    act(() =>
      root.render(
        <CategorizedInspector
          ariaLabel="Settings"
          initialSection="outline"
          renderSection={(section) => section}
          statusPresentation="badge"
          sections={[
            { ...sections[0], ...(status === undefined ? {} : { status }) },
            { ...sections[1], status: 'Unsaved' },
          ]}
        />
      )
    );
  };
  render();
  const button = container.querySelector<HTMLButtonElement>('button[aria-label="Outline"]')!;
  const row = button.parentElement!;
  const originalClass = button.className;
  expect(row.children).toHaveLength(1);

  render('4');
  const badge = button.querySelector<HTMLElement>('[data-status-presentation="badge"]')!;
  expect(badge.textContent).toBe('4');
  expect(badge.className).toContain('absolute');
  expect(badge.className).toContain('rounded-full');
  expect(badge.className).toContain('text-[var(--sniptale-color-warning)]');
  expect(button.className).toBe(originalClass);
  expect(row.children).toHaveLength(1);
  expect(button.title).toBe('Outline (4)');
  const description = document.getElementById(button.getAttribute('aria-describedby')!);
  expect(description?.textContent).toBe('4');

  render('125');
  expect(badge.textContent).toBe('99+');
  expect(badge.title).toBe('125');
  expect(button.title).toBe('Outline (125)');
  expect(description?.textContent).toBe('125');
  expect(button.className).toBe(originalClass);
  expect(row.children).toHaveLength(1);
  expect(
    container.querySelector('button[aria-label="Fill"]')?.nextElementSibling?.textContent
  ).toBe('Unsaved');

  render();
  expect(button.querySelector('[data-status-presentation="badge"]')).toBeNull();
  expect(button.getAttribute('aria-describedby')).toBeNull();
  expect(row.children).toHaveLength(1);
});
