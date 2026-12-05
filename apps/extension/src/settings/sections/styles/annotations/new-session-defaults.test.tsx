// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { AnnotationNewSessionDefaults } from './new-session-defaults';

const copy = {
  enabledDescription: 'Enabled description',
  enabledLabel: 'Enable by default',
  frameTemplate: 'From frame settings',
  primaryTemplate: 'Default template',
  sourceDescription: 'Source description',
  sourceLabel: 'Appearance',
  sectionDescription: 'Applies next session',
  sectionTitle: 'For new sessions',
};

it('preserves control appearance while saving without admitting another mutation', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onEnabledChange = vi.fn();
  const props = {
    copy,
    defaults: { enabled: true, templateSource: 'forced' as const },
    disabled: true,
    pending: true,
    onEnabledChange,
    onTemplateSourceChange: vi.fn(),
  };
  try {
    await act(async () => root.render(<AnnotationNewSessionDefaults {...props} />));
    const stateChoiceRow = host
      .querySelector('[role="radiogroup"]')
      ?.closest<HTMLElement>('[data-ui="settings.control-row"]');
    expect(stateChoiceRow?.className).toContain('[&_button:disabled]:!opacity-100');
    const selectTrigger = host.querySelector<HTMLButtonElement>('[aria-haspopup="listbox"]');
    expect(selectTrigger?.className).toContain('disabled:!opacity-100');
    for (const control of host.querySelectorAll<HTMLButtonElement>('button')) {
      expect(control.disabled).toBe(true);
      control.click();
    }
    expect(onEnabledChange).not.toHaveBeenCalled();
    expect(props.onTemplateSourceChange).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('exposes current defaults and routes both controls through explicit actions', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const onEnabledChange = vi.fn();
  const onTemplateSourceChange = vi.fn();
  await act(async () =>
    root.render(
      <AnnotationNewSessionDefaults
        copy={copy}
        defaults={{ enabled: false, templateSource: 'frame-default' }}
        disabled={false}
        onEnabledChange={onEnabledChange}
        onTemplateSourceChange={onTemplateSourceChange}
      />
    )
  );

  const group = host.querySelector('[role="radiogroup"]');
  const labelId = group?.getAttribute('aria-labelledby');
  expect(labelId ? document.getElementById(labelId)?.textContent : null).toBe(copy.enabledLabel);
  const [offChoice, onChoice] = Array.from(
    group?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? []
  );
  expect(offChoice?.getAttribute('aria-checked')).toBe('true');
  expect(onChoice?.getAttribute('aria-checked')).toBe('false');
  act(() => onChoice?.click());
  expect(onEnabledChange).toHaveBeenCalledWith(true);

  act(() => host.querySelector<HTMLButtonElement>('[aria-haspopup="listbox"]')?.click());
  const forced = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(
    (option) => option.textContent === copy.primaryTemplate
  );
  act(() => forced?.click());
  expect(onTemplateSourceChange).toHaveBeenCalledWith('forced');

  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
