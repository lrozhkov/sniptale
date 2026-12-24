// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

const numericRowPropsMock = vi.hoisted(() => vi.fn());

vi.mock('../../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal()),
  translate: (key: string) => key,
}));

vi.mock('../../../../section-surface', async (importOriginal) => ({
  ...(await importOriginal()),
  settingsSectionClassName: 'settings-section',
  settingsCompactWorkbenchClassName: 'settings-compact-workbench',
  settingsMetaLabelClassName: 'meta-label',
}));

vi.mock('../../../../../ui/compact-inspector-controls', async (importOriginal) => ({
  ...(await importOriginal()),
  NumericRow: (props: {
    disabled?: boolean;
    label: string;
    onCommitValue(value: number): void;
    onPreviewValue(value: number): void;
    value: number;
  }) => {
    numericRowPropsMock(props);
    return <div data-testid="numeric-row">{props.label}</div>;
  },
}));

import { ImageSettingsSectionContent } from './content';

type ImageSettingsState = Parameters<typeof ImageSettingsSectionContent>[0]['state'];

let container: HTMLDivElement | null = null;
let root: Root | null = null;

async function renderWithState(state: ImageSettingsState) {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  await act(async () => {
    root?.render(<ImageSettingsSectionContent state={state} />);
  });
}

function createState(overrides: Partial<ImageSettingsState> = {}): ImageSettingsState {
  return {
    fullImage: {
      imageFormat: 'png',
      imageQuality: 100,
      handleFormatChange: vi.fn(),
      handleQualityPreview: vi.fn(),
      handleQualityCommit: vi.fn(),
    },
    fullCapture: {
      preferences: { freezeMotion: true, preloadLazyContent: true, floatingElements: 'once' },
      update: vi.fn(),
    },
    fullPage: {
      error: null,
      policy: {
        maxFileSizeMiB: 64,
        maxMegapixels: 64,
        minScalePercent: 50,
        profile: 'safe',
      },
      handleProfileChange: vi.fn(),
      handleValueCommit: vi.fn(),
      handleValuePreview: vi.fn(),
    },
    imageFormat: 'webp',
    imageQuality: 85,
    isLoading: false,
    isQualityDisabled: false,
    handleFormatChange: vi.fn(),
    handleQualityCommit: vi.fn(),
    handleQualityPreview: vi.fn(),
    ...overrides,
  } as ImageSettingsState;
}

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
});

describe('ImageSettingsSectionContent', () => {
  it('renders compact format and quality controls and forwards user actions', async () => {
    const state = createState({ isLoading: true });

    await renderWithState(state);

    expect(container?.textContent).not.toContain('imageSettings.section.saving');
    expect(container?.firstElementChild?.className).toContain('settings-compact-workbench');
    expect(container?.firstElementChild?.className).not.toContain('!max-w-[560px]');
    expect(container?.textContent).toContain('imageSettings.section.formatWebpLabel');
    expect(container?.querySelector('ul')).toBeNull();
    expect(container?.textContent).toContain('imageSettings.section.fullPageProfileMaximum');
    expect(container?.textContent).not.toContain('imageSettings.section.fullPageReset');
    expect(container?.textContent).not.toContain('imageSettings.section.fullPageDescription');
    expect(container?.textContent).not.toContain(
      'imageSettings.section.fullPagePreloadContentHint'
    );
    expect(container?.textContent).not.toContain('imageSettings.section.fullPagePauseMotionHint');
    expect(container?.textContent).not.toContain('imageSettings.section.fullPageLimitsDescription');

    const buttons = Array.from(container?.querySelectorAll('button') ?? []);
    await act(async () => {
      buttons[0]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    await act(async () => {
      const qualityNumericProps = numericRowPropsMock.mock.calls.find(
        ([props]) => props.label === 'imageSettings.section.qualityLabel'
      )?.[0] as
        | {
            onCommitValue(value: number): void;
            onPreviewValue(value: number): void;
          }
        | undefined;
      qualityNumericProps?.onPreviewValue(91);
      qualityNumericProps?.onCommitValue(91);
    });

    expect(state.handleFormatChange).toHaveBeenCalledWith('png');
    expect(state.handleQualityPreview).toHaveBeenCalledWith(91);
    expect(state.handleQualityCommit).toHaveBeenCalledWith(91);
  });
});

describe('ImageSettingsSectionContent quality states', () => {
  it('shows the disabled quality state for lossless PNG', async () => {
    await renderWithState(
      createState({
        imageFormat: 'png',
        imageQuality: 40,
        isQualityDisabled: true,
      })
    );

    expect(numericRowPropsMock).toHaveBeenCalledWith(
      expect.objectContaining({ disabled: true, value: 100 })
    );
  });

  it('passes the current lossy quality to the numeric scrubber', async () => {
    await renderWithState(createState({ imageQuality: 73 }));
    expect(numericRowPropsMock).toHaveBeenCalledWith(
      expect.objectContaining({ disabled: false, value: 73, unit: '%' })
    );
  });
});

it('routes full-page format and preparation controls without changing ordinary image defaults', async () => {
  const state = createState();
  await renderWithState(state);
  const section = container!.querySelector<HTMLElement>('[data-ui="settings.image.full-page"]')!;
  expect(section.textContent).toContain('imageSettings.section.fullPageUnitMp');
  expect(section.textContent).toContain('imageSettings.section.fullPageUnitMib');
  const click = (selector: string) => {
    const button = section.querySelector<HTMLButtonElement>(selector);
    expect(button).not.toBeNull();
    act(() => button!.click());
  };
  click('[title="imageSettings.section.formatJpegLabel"]');
  const clickStateChoiceOff = (labelKey: string) => {
    const labelNode = [...section.querySelectorAll('.sniptale-parameter-name')].find(
      (node) => node.textContent?.trim() === labelKey
    );
    const offRadio = labelNode
      ?.closest('.sniptale-parameter-row')
      ?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[0];
    expect(offRadio).toBeDefined();
    act(() => offRadio!.click());
  };
  clickStateChoiceOff('imageSettings.section.fullPagePreloadContent');
  clickStateChoiceOff('imageSettings.section.fullPagePauseMotion');
  const floating = Array.from(section.querySelectorAll<HTMLButtonElement>('button')).find(
    (button) => button.textContent === 'content.toolbar.fullPageFloatingHide'
  );
  expect(floating).toBeDefined();
  act(() => floating!.click());
  expect(state.fullImage.handleFormatChange).toHaveBeenCalledWith('jpeg');
  expect(state.handleFormatChange).not.toHaveBeenCalled();
  expect(state.fullCapture.update).toHaveBeenNthCalledWith(1, { preloadLazyContent: false });
  expect(state.fullCapture.update).toHaveBeenNthCalledWith(2, { freezeMotion: false });
  expect(state.fullCapture.update).toHaveBeenNthCalledWith(3, { floatingElements: 'hide' });
});

it('groups full-page capture behavior under full-page screenshots and routes save vs validation errors', async () => {
  await renderWithState(
    createState({
      fullPage: {
        error: 'imageSettings.section.fullPageSaveFailed',
        policy: {
          maxFileSizeMiB: 64,
          maxMegapixels: 64,
          minScalePercent: 50,
          profile: 'safe',
        },
        handleProfileChange: vi.fn(),
        handleValueCommit: vi.fn(),
        handleValuePreview: vi.fn(),
      },
    })
  );

  const section = container!.querySelector<HTMLElement>('[data-ui="settings.image.full-page"]')!;
  const groups = section.querySelectorAll('[data-ui="settings.group"]');
  expect(groups).toHaveLength(2);
  expect(section.textContent).not.toContain('imageSettings.section.fullPageCaptureTitle');
  const saveAlert = section.querySelector('[role="alert"]');
  expect(saveAlert?.textContent).toBe('imageSettings.section.fullPageSaveFailed');
  expect(saveAlert?.closest('[data-ui="settings.group"]')).toBeNull();

  await renderWithState(
    createState({
      fullPage: {
        error: 'imageSettings.section.fullPageInvalidValue',
        policy: {
          maxFileSizeMiB: 64,
          maxMegapixels: 64,
          minScalePercent: 50,
          profile: 'safe',
        },
        handleProfileChange: vi.fn(),
        handleValueCommit: vi.fn(),
        handleValuePreview: vi.fn(),
      },
    })
  );

  const validationAlert = section.querySelector('[role="alert"]');
  expect(validationAlert?.textContent).toBe('imageSettings.section.fullPageInvalidValue');
  expect(validationAlert?.closest('[data-ui="settings.group"]')).toBe(groups[1]);
});
