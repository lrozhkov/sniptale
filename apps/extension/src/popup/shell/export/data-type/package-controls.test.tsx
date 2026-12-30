// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { PackageDestinationSwitch, type PopupPackageDestination } from './package-controls';

vi.mock('../../../../platform/i18n/popup', () => ({ translate: (key: string) => key }));

it('keeps the Library icon on the save destination across selection and disabled states', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const onChange = vi.fn();
  function show(destination: PopupPackageDestination, disabled = false) {
    act(() => {
      root.render(
        <PackageDestinationSwitch
          destination={destination}
          disabled={disabled}
          onChange={onChange}
        />
      );
    });
    const button = host.querySelector<HTMLButtonElement>(
      'button[aria-label="popup.export.packageDestinationLibrary"]'
    );
    expect(host.querySelectorAll('.lucide-iris-library')).toHaveLength(1);
    expect(button?.querySelector('.lucide-iris-library[aria-hidden="true"]')).toBeTruthy();
    expect(button?.getAttribute('aria-pressed')).toBe(String(destination === 'save'));
    expect(button?.disabled).toBe(disabled);
    return button;
  }
  try {
    const initial = show('export');
    act(() => initial?.click());
    expect(onChange).toHaveBeenCalledExactlyOnceWith('save');
    const active = show('save');
    act(() => active?.click());
    const disabled = show('html', true);
    act(() => disabled?.click());
    expect(onChange).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
