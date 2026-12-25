// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { InspectorShellHeaderSegment } from './header';
import {
  INSPECTOR_SHELL_COLLAPSED_WIDTH_CLASS,
  INSPECTOR_SHELL_EXPANDED_WIDTH_CLASS,
} from './tokens';
import { InspectorShellFrame, InspectorShellHeaderAction, InspectorShellPanel } from './frame';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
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
  vi.unstubAllGlobals();
});

it('renders frame, panel, header segment, and both header action variants', () => {
  const onClick = vi.fn();

  act(() => {
    root?.render(
      <InspectorShellFrame>
        <InspectorShellPanel>
          <InspectorShellHeaderSegment>
            <span>Segment</span>
          </InspectorShellHeaderSegment>
          <InspectorShellHeaderAction title="Collapse" onClick={onClick}>
            <span>-</span>
          </InspectorShellHeaderAction>
          <InspectorShellHeaderAction title="Surface" onClick={onClick} variant="surface">
            <span>+</span>
          </InspectorShellHeaderAction>
        </InspectorShellPanel>
      </InspectorShellFrame>
    );
  });

  const [compactButton, surfaceButton] = Array.from(container?.querySelectorAll('button') ?? []);
  const frame = container?.querySelector('aside');
  const panel = container?.querySelector('div[data-ui="shared.ui.inspector-shell-panel"]');
  const segment = container?.querySelector('[data-ui="shared.ui.inspector-shell-header-segment"]');

  expect(frame).not.toBeNull();
  expect(frame?.className).toContain('border-[color:var(--sniptale-control-edge)]');
  expect(frame?.className).toContain('font-[family-name:var(--sniptale-font-interface)]');
  expect(panel).not.toBeNull();
  expect(panel?.className).toContain('bg-[var(--sniptale-color-surface-panel)]');
  expect(segment?.className).toContain(INSPECTOR_SHELL_EXPANDED_WIDTH_CLASS);
  expect(segment?.className).toContain('border-[color:var(--sniptale-control-edge)]');
  expect(compactButton?.className).toContain('bg-transparent');
  expect(compactButton?.className).toContain(
    'h-[var(--sniptale-control-height)] w-[var(--sniptale-control-height)]'
  );
  expect(compactButton?.className).toContain('rounded-[var(--sniptale-control-radius)]');
  expect(compactButton?.className).toContain(
    'focus-visible:border-[color:var(--sniptale-control-focus-edge)]'
  );
  expect(compactButton?.className).toContain(
    'focus-visible:outline-[color:var(--sniptale-color-focus-ring)]'
  );
  expect(surfaceButton?.className).toContain('border-[color:var(--sniptale-control-edge)]');
  expect(surfaceButton?.className).toContain('bg-[var(--sniptale-color-field)]');

  act(() => {
    compactButton?.click();
    surfaceButton?.click();
  });

  expect(onClick).toHaveBeenCalledTimes(2);
});

it('switches the shared frame and header segment to collapsed width and forwards aria state', () => {
  const onClick = vi.fn();

  act(() => {
    root?.render(
      <InspectorShellFrame collapsed>
        <InspectorShellPanel id="inspector-panel-body">
          <InspectorShellHeaderSegment collapsed>
            <InspectorShellHeaderAction
              title="Expand"
              aria-expanded={false}
              aria-controls="inspector-panel-body"
              disabled
              onClick={onClick}
            >
              <span>+</span>
            </InspectorShellHeaderAction>
          </InspectorShellHeaderSegment>
        </InspectorShellPanel>
      </InspectorShellFrame>
    );
  });

  const frame = container?.querySelector('aside');
  const segment = container?.querySelector('[data-ui="shared.ui.inspector-shell-header-segment"]');
  const button = container?.querySelector('button');

  expect(frame?.className).toContain(INSPECTOR_SHELL_COLLAPSED_WIDTH_CLASS);
  expect(segment?.className).toContain(INSPECTOR_SHELL_COLLAPSED_WIDTH_CLASS);
  expect(container?.querySelector('#inspector-panel-body')).not.toBeNull();
  expect(button?.getAttribute('aria-expanded')).toBe('false');
  expect(button?.getAttribute('aria-controls')).toBe('inspector-panel-body');
  expect(button?.disabled).toBe(true);

  act(() => {
    button?.click();
  });

  expect(onClick).not.toHaveBeenCalled();
});
