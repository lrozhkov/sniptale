// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  BorderPreset,
  HighlighterSettings,
} from '../../../../../features/highlighter/contracts';
vi.mock('../../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal()),
  translate: (key: string) => key,
}));

vi.mock('../../../../section-surface/panel-controls', async (importOriginal) => ({
  ...(await importOriginal()),
  SettingsSwitch: ({
    checked,
    onClick,
    ...props
  }: React.ButtonHTMLAttributes<HTMLButtonElement> & { checked: boolean }) => (
    <button {...props} type="button" aria-pressed={checked} onClick={onClick}>
      toggle
    </button>
  ),
}));

vi.mock('../../../../section-surface', async (importOriginal) => ({
  ...(await importOriginal()),
  settingsToggleRowClassName: 'toggle-row',
  SettingsStateChoice: ({
    label,
    onChange,
    value,
  }: {
    label: string;
    onChange: (next: boolean) => void;
    value: boolean;
  }) => (
    <button type="button" aria-label={label} aria-pressed={value} onClick={() => onChange(!value)}>
      toggle
    </button>
  ),
  SettingsRangeField: ({
    label,
    onChange,
    onValueCommit,
    value,
  }: {
    label?: React.ReactNode;
    onChange: (event: { target: { value: string } }) => void;
    onValueCommit?: (value: number) => void;
    value: number;
  }) => (
    <div>
      <span>{label}</span>
      <input
        data-testid="settings-range"
        type="range"
        value={value}
        onChange={(event) => onChange({ target: { value: event.currentTarget.value } })}
        onPointerUp={(event) => onValueCommit?.(Number(event.currentTarget.value))}
      />
    </div>
  ),
}));

import { HighlighterBlurControls } from './blur-controls';
import type { HighlighterEffectActions } from './useHighlighterSection';

type HighlighterBlurControlsProps = React.ComponentProps<typeof HighlighterBlurControls>;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function commitRangeValue(input: HTMLInputElement) {
  input.dispatchEvent(new Event('pointerup', { bubbles: true }));
}

function createPreset(overrides: Partial<BorderPreset> = {}): BorderPreset {
  return {
    id: overrides.id ?? 'preset-1',
    name: overrides.name ?? 'Preset',
    order: overrides.order ?? 0,
    tagIds: overrides.tagIds ?? [],
    width: overrides.width ?? 4,
    color: overrides.color ?? '#ff6600',
    style: overrides.style ?? 'solid',
    radius: overrides.radius ?? 8,
    padding: overrides.padding ?? { top: 1, right: 1, bottom: 1, left: 1 },
    shadow: overrides.shadow ?? 30,
    customCss: overrides.customCss ?? '',
    fillPaint: overrides.fillPaint ?? { kind: 'solid', color: '#00000000' },
    inheritCustomCss: overrides.inheritCustomCss ?? false,
  };
}

function createSettings(overrides: Partial<HighlighterSettings> = {}): HighlighterSettings {
  return {
    borderPresets: overrides.borderPresets ?? [createPreset()],
    defaultBorderPresetId: overrides.defaultBorderPresetId ?? 'preset-1',
    defaultEffectMode: overrides.defaultEffectMode ?? 'border',
    systemPresetCatalogRevision: overrides.systemPresetCatalogRevision ?? 1,
    defaultBlurSettings: overrides.defaultBlurSettings ?? {
      amount: 4,
      blurType: 'gaussian',
      showBorder: false,
    },
    defaultFocusSettings: overrides.defaultFocusSettings ?? {
      opacity: 0.6,
      showBorder: false,
    },
  };
}

function createEffects(): HighlighterEffectActions {
  return {
    handleUpdateBlurSettings:
      vi.fn<(blurSettings: HighlighterSettings['defaultBlurSettings']) => Promise<void>>(),
    handleUpdateFocusSettings:
      vi.fn<(focusSettings: HighlighterSettings['defaultFocusSettings']) => Promise<void>>(),
  };
}

function createProps(): HighlighterBlurControlsProps {
  const settings = createSettings();

  return {
    effects: createEffects(),
    settings,
  };
}

async function renderControls(props: HighlighterBlurControlsProps = createProps()) {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  await act(async () => {
    root?.render(<HighlighterBlurControls {...props} />);
  });

  return props;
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

describe('HighlighterBlurControls', () => {
  it('updates blur amount, blur type, and border visibility', async () => {
    const props = await renderControls();
    const range = container?.querySelector(
      'input[data-testid="settings-range"]'
    ) as HTMLInputElement;
    const toggle = container?.querySelector(
      'button[aria-label="highlighter.section.showBorderLabel"]'
    ) as HTMLButtonElement;
    const distortionButton = Array.from(container?.querySelectorAll('button') ?? []).find(
      (button) => button.textContent?.includes('highlighter.section.blurTypeDistortion')
    );

    expect(container?.textContent).toContain('highlighter.section.blurAmountLabel');
    expect(container?.textContent).toContain('highlighter.section.blurTypeLabel');

    await act(async () => {
      setInputValue(range, '9');
      commitRangeValue(range);
      distortionButton?.click();
      toggle?.click();
    });

    expect(props.effects.handleUpdateBlurSettings).toHaveBeenCalledWith({
      amount: 9,
      blurType: 'gaussian',
      showBorder: false,
    });
    expect(props.effects.handleUpdateBlurSettings).toHaveBeenCalledWith({
      amount: 4,
      blurType: 'distortion',
      showBorder: false,
    });
    expect(props.effects.handleUpdateBlurSettings).toHaveBeenCalledWith({
      amount: 4,
      blurType: 'gaussian',
      showBorder: true,
    });
  });
});

it.each([true, undefined])(
  'retains blur settings while toggling a %s capture border',
  async (showBorder) => {
    const settings = createSettings({
      defaultBlurSettings: {
        amount: 7,
        blurType: 'solid',
        ...(showBorder === undefined ? {} : { showBorder }),
      },
    });
    const props = await renderControls({ effects: createEffects(), settings });
    const toggle = container!.querySelector<HTMLButtonElement>(
      'button[aria-label="highlighter.section.showBorderLabel"]'
    )!;
    const gaussian = [...container!.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.title === 'highlighter.section.blurTypeGaussian'
    )!;
    expect(toggle.getAttribute('aria-pressed')).toBe(String(showBorder ?? false));
    await act(async () => {
      toggle.click();
      gaussian.click();
    });
    expect(props.effects.handleUpdateBlurSettings).toHaveBeenCalledWith({
      amount: 7,
      blurType: 'solid',
      showBorder: !(showBorder ?? false),
    });
    expect(props.effects.handleUpdateBlurSettings).toHaveBeenCalledWith({
      ...settings.defaultBlurSettings,
      blurType: 'gaussian',
    });
  }
);
