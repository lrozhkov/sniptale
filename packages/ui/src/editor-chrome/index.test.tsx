// @vitest-environment jsdom

import { act } from 'react';
import { CommandPressScope } from '../control-language/press';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  EditorDivider,
  EditorIconButton,
  EditorToolbarDivider,
  EditorToolbarSection,
  EditorToolbarShell,
  ImageEditorIcon,
  ScenarioEditorIcon,
  ValueBadge,
} from '@sniptale/ui/editor-chrome';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function render(node: React.ReactNode) {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  act(() => {
    root?.render(node);
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

it('renders an interactive icon button with active state metadata', () => {
  const onClick = vi.fn();
  const onMouseDown = vi.fn();

  render(
    <EditorIconButton
      title="Open project"
      active
      aria-pressed="true"
      onMouseDown={onMouseDown}
      onClick={onClick}
    >
      <span>+</span>
    </EditorIconButton>
  );

  const button = container?.querySelector('button');
  expect(button?.getAttribute('aria-label')).toBe('Open project');
  expect(button?.getAttribute('data-active')).toBe('true');
  expect(button?.getAttribute('aria-pressed')).toBe('true');
  expect(button?.className).toContain('h-9 w-9');
  expect(button?.className).toContain('cursor-pointer');
  expect(button?.className).toContain('rounded-[var(--sniptale-control-radius)]');
  expect(button?.className).toContain('font-[family-name:var(--sniptale-font-interface)]');
  expect(button?.className).toContain(
    'border-[color:color-mix(in_srgb,var(--sniptale-color-accent)_34%,var(--sniptale-control-edge)_66%)]'
  );
  expect(button?.className).toContain('text-[var(--sniptale-color-accent)]');
  expect(button?.className).not.toContain('border-transparent bg-transparent');
  expect(button?.className).not.toContain('text-[var(--sniptale-color-text-secondary)]');
  expect(button?.className).not.toContain('var(--sniptale-color-surface-hover)_84%');
  expect(button?.className).not.toContain('shadow-[0_0_0_1px_color-mix');

  act(() => {
    button?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    button?.click();
  });

  expect(onMouseDown).toHaveBeenCalledTimes(1);
  expect(onClick).toHaveBeenCalledTimes(1);
});

it('renders the shared image and scenario editor application icons', () => {
  render(
    <div>
      <ImageEditorIcon className="image-editor" />
      <ScenarioEditorIcon className="scenario-editor" />
    </div>
  );

  expect(container?.querySelector('svg.image-editor path[d*="18 22"]')).not.toBeNull();
  const guideIcon = container?.querySelector('svg.scenario-editor.lucide-book-open');
  expect(guideIcon).not.toBeNull();
  expect(guideIcon?.getAttribute('aria-hidden')).toBe('true');
  expect(guideIcon?.getAttribute('width')).toBe('24');
  expect(guideIcon?.getAttribute('height')).toBe('24');
});

it('prevents clicks when the icon button is disabled', () => {
  const onClick = vi.fn();

  render(
    <EditorIconButton title="Delete" disabled onClick={onClick}>
      <span>x</span>
    </EditorIconButton>
  );

  const button = container?.querySelector('button');
  expect(button?.disabled).toBe(true);

  act(() => {
    button?.click();
  });

  expect(onClick).not.toHaveBeenCalled();
});

it('keeps default and danger toolbar chrome separate from matte CTA icon treatments', () => {
  render(
    <div>
      <EditorDivider className="custom-divider" />
      <EditorIconButton title="Back" className="custom-button">
        <span>{'<'}</span>
      </EditorIconButton>
      <EditorIconButton title="Reset" danger disabled>
        <span>!</span>
      </EditorIconButton>
    </div>
  );

  const buttons = container?.querySelectorAll('button');
  const divider = container?.querySelector('.custom-divider');

  expect(divider?.className).toContain('h-full w-px min-h-4');
  expect(divider?.className).toContain('var(--sniptale-control-edge)');
  expect(buttons?.[0]?.getAttribute('data-active')).toBe('false');
  expect(buttons?.[0]?.className).toContain('border-transparent bg-transparent');
  expect(buttons?.[0]?.className).toContain('hover:border-[color:var(--sniptale-control-edge)]');
  expect(buttons?.[0]?.className).toContain('custom-button');
  expect(buttons?.[1]?.disabled).toBe(true);
  expect(buttons?.[1]?.className).toContain('var(--sniptale-color-danger)_22%');
  expect(buttons?.[1]?.className).toContain('cursor-default opacity-55');
  expect(buttons?.[1]?.className).toContain('var(--sniptale-color-field)_82%');
  expect(buttons?.[1]?.className).toContain('hover:border-[color:var(--sniptale-control-edge)]');
});

it('renders divider orientation and badge content', () => {
  render(
    <div>
      <EditorDivider vertical={false} />
      <ValueBadge title="Step count">12</ValueBadge>
    </div>
  );

  const divider = container?.querySelector('div[class*="h-px"]');
  const badge = container?.querySelector('span[title="Step count"]');

  expect(divider?.className).toContain('h-px');
  expect(badge?.textContent).toBe('12');
  expect(badge?.className).toContain('rounded-[var(--sniptale-control-radius)]');
  expect(badge?.className).toContain('bg-[var(--sniptale-color-field)]');
  expect(badge?.className).toContain('border-[color:var(--sniptale-control-edge)]');
  expect(badge?.className).toContain('[font:var(--sniptale-control-value-font)]');
});

it('renders shared editor toolbar shell, section, and responsive divider chrome', () => {
  render(
    <EditorToolbarShell className="custom-shell">
      <EditorToolbarSection dataUi="test.toolbar.section" className="custom-section">
        <EditorIconButton title="Tool">
          <span>+</span>
        </EditorIconButton>
      </EditorToolbarSection>
      <EditorToolbarDivider className="custom-toolbar-divider" />
    </EditorToolbarShell>
  );

  const shell = container?.firstElementChild as HTMLElement | null;
  const section = container?.querySelector('[data-ui="test.toolbar.section"]');
  const divider = container?.querySelector('.custom-toolbar-divider');

  expect(shell?.className).toContain('items-stretch');
  expect(shell?.className).toContain('rounded-none');
  expect(shell?.className).toContain('custom-shell');
  expect(section?.className).toContain('gap-1.5');
  expect(section?.className).toContain('custom-section');
  expect(divider?.className).toContain('hidden h-8 lg:block');
});

it('keeps the scoped utility target stable through hold cancellation and native activation', () => {
  const onClick = vi.fn();
  const ref = { current: null as HTMLButtonElement | null };
  render(
    <CommandPressScope value={true}>
      <EditorIconButton ref={ref} title="Undo" variant="utility" onClick={onClick}>
        <span>Undo icon</span>
      </EditorIconButton>
    </CommandPressScope>
  );
  const button = container?.querySelector('button');
  expect(ref.current).toBe(button);
  expect(button?.className).toContain(
    'h-[var(--sniptale-control-height)] w-[var(--sniptale-control-height)]'
  );
  expect(button?.className).toContain('rounded-[var(--sniptale-control-radius)]');
  expect(button?.dataset['commandChrome']).toBe('true');
  expect(button?.querySelector(':scope > .sniptale-command-content')?.textContent).toBe(
    'Undo icon'
  );
  act(() => button?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })));
  expect(button?.dataset['pressing']).toBe('true');
  act(() => button?.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(button?.dataset['pressing']).toBeUndefined();
  expect(onClick).not.toHaveBeenCalled();
  act(() => button?.click());
  expect(onClick).toHaveBeenCalledTimes(1);
});

it('uses a neutral keyboard focus outline without outline transitions on active buttons', () => {
  render(
    <EditorIconButton title="Layers" active aria-pressed="true">
      <span>L</span>
    </EditorIconButton>
  );

  const button = container?.querySelector('button');
  expect(button?.getAttribute('data-active')).toBe('true');
  expect(button?.className).toContain('text-[var(--sniptale-color-accent)]');
  expect(button?.className).toContain(
    'border-[color:color-mix(in_srgb,var(--sniptale-color-accent)_34%'
  );
  expect(button?.className).toContain(
    'transition-[background-color,border-color,color,opacity,transform,translate]'
  );
  expect(button?.className).not.toContain('transition-all');
  expect(button?.className).not.toContain(' focus-visible:outline-none');
  expect(button?.className).toContain(
    'focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2'
  );
  expect(button?.className).toContain(
    'focus-visible:border-[color:var(--sniptale-control-focus-edge)]'
  );
  expect(button?.className).toContain(
    'focus-visible:outline-[color:var(--sniptale-color-focus-ring)]'
  );
  expect(button?.className).toContain(
    'data-[focus-restoration=pointer]:focus-visible:outline-none'
  );
});

it('adopts neutral property state without changing utility or tool tones', () => {
  render(
    <CommandPressScope value={true}>
      <EditorIconButton title="Navigate" variant="property" active aria-pressed="true">
        <span>Property</span>
      </EditorIconButton>
      <EditorIconButton title="Reset" variant="utility" active>
        <span>Utility</span>
      </EditorIconButton>
    </CommandPressScope>
  );
  const property = container?.querySelector('button[title="Navigate"]');
  const utility = container?.querySelector('button[title="Reset"]');
  expect(property?.getAttribute('data-command-property')).toBe('true');
  expect(property?.getAttribute('data-active')).toBe('true');
  expect(property?.hasAttribute('data-command-chrome')).toBe(false);
  expect(property?.className).toContain('bg-[var(--sniptale-color-surface-hover)]');
  expect(property?.className).not.toContain('var(--sniptale-color-accent)');
  expect(utility?.getAttribute('data-command-chrome')).toBe('true');
  expect(utility?.hasAttribute('data-command-property')).toBe(false);
});
