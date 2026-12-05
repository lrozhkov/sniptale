// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HighlighterSectionContentProps } from './types';

const { borderPresetEditorPropsSpy, presetsPanelPropsSpy } = vi.hoisted(() => ({
  borderPresetEditorPropsSpy: vi.fn(),
  presetsPanelPropsSpy: vi.fn(),
}));

vi.mock('../../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

vi.mock(
  '../../../../../composition/frame-annotation-controls/frame/linked-template-options',
  () => ({
    useLinkedAnnotationTemplateOptions: () => ({ callouts: [], stepBadges: [] }),
  })
);

vi.mock('./presets-panel', () => ({
  HighlighterPresetsPanel: (props: unknown) => {
    presetsPanelPropsSpy(props);
    return <div data-testid="presets-panel">presets</div>;
  },
}));

vi.mock('../../../../../ui/highlighter-preset-editor', () => ({
  BorderPresetEditor: (props: unknown) => {
    borderPresetEditorPropsSpy(props);
    return <div data-testid="border-preset-editor">editor</div>;
  },
}));

import { HighlighterSectionContent } from './content';
import { SettingsPresetEditorDrawer } from '../preset-editor-drawer';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

async function renderComponent(node: React.ReactNode) {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  await act(async () => {
    root?.render(node);
  });
}

function createPreset() {
  return {
    id: 'preset-1',
    name: 'Glow',
    order: 0,
    tagIds: [],
    width: 4,
    color: '#ff6600',
    style: 'solid' as const,
    radius: 6,
    padding: { top: 2, right: 3, bottom: 4, left: 5 },
    shadow: 30,
    opacity: 80,
    customCss: '',
    fillPaint: { kind: 'solid' as const, color: '#00000000' },
    fillOpacity: 0,
    inheritCustomCss: false,
    strokeOpacity: 100,
  };
}

function createProps() {
  const preset = createPreset();
  const presets: HighlighterSectionContentProps['presets'] = {
    editingPreset: preset,
    handleAddPreset: vi.fn(),
    handleCloseEditor: vi.fn(),
    handleDeletePreset: vi.fn(),
    handleMoveBefore: vi.fn(),
    handleEditPreset: vi.fn(),
    handleResetPreset: vi.fn(),
    handleSavePreset: vi.fn(),
    handleSetDefaultPreset: vi.fn(),
    handleTogglePresetEnabled: vi.fn(),
    handleUpdateDefaultEffectMode: vi.fn(),
    isEditorOpen: true,
  };
  const settings: HighlighterSectionContentProps['settings'] = {
    borderPresets: [preset],
    defaultBlurSettings: { amount: 8, blurType: 'gaussian', showBorder: true },
    defaultBorderPresetId: preset.id,
    defaultEffectMode: 'border',
    defaultFocusSettings: { opacity: 0.5, showBorder: false },
    systemPresetCatalogRevision: 1,
  };

  return {
    preset,
    props: {
      presets,
      settings,
    } satisfies HighlighterSectionContentProps,
    presets,
  };
}

function verifyRenderedState({ preset, presets, props }: ReturnType<typeof createProps>) {
  expect(presetsPanelPropsSpy).toHaveBeenCalledWith({
    presets: props.presets,
    settings: props.settings,
  });
  expect(container?.querySelector('[data-testid="effects-panel"]')).toBeNull();
  expect(borderPresetEditorPropsSpy).toHaveBeenCalledWith(
    expect.objectContaining({
      dialogContainer: SettingsPresetEditorDrawer,
      isOpen: true,
      isSaving: false,
      onSave: presets.handleSavePreset,
      preset,
    })
  );
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  borderPresetEditorPropsSpy.mockReset();
  presetsPanelPropsSpy.mockReset();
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

describe('HighlighterSectionContent', () => {
  it('renders section copy, delegates panels, and closes the editor through state', async () => {
    const rendered = createProps();

    await renderComponent(<HighlighterSectionContent {...rendered.props} />);

    verifyRenderedState(rendered);

    const borderProps = borderPresetEditorPropsSpy.mock.calls[0]?.[0] as {
      onClose: () => void;
    };
    borderProps.onClose();

    expect(rendered.presets.handleCloseEditor).toHaveBeenCalledOnce();
  });

  it('omits the preset prop when the editor is open for a new preset', async () => {
    const rendered = createProps();
    const props = {
      ...rendered.props,
      presets: {
        ...rendered.presets,
        editingPreset: undefined,
      },
    } as unknown as Parameters<typeof HighlighterSectionContent>[0];

    await renderComponent(<HighlighterSectionContent {...props} />);

    expect(borderPresetEditorPropsSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        isOpen: true,
        onSave: rendered.presets.handleSavePreset,
      })
    );
    expect(borderPresetEditorPropsSpy.mock.calls.at(-1)?.[0]).not.toHaveProperty('preset');
  });

  it('exposes defaultEffectMode in new-session defaults and wires onReset for customized system presets', async () => {
    const rendered = createProps();
    const systemPreset = {
      ...rendered.preset,
      origin: 'system' as const,
      customized: true,
    };
    await renderComponent(
      <HighlighterSectionContent
        presets={{ ...rendered.presets, editingPreset: systemPreset }}
        settings={{ ...rendered.props.settings, defaultEffectMode: 'blur' }}
      />
    );

    const effectGroup = container?.querySelector<HTMLElement>(
      '[role="group"][aria-label="highlighter.section.newSession.effectModeLabel"]'
    );
    const focusButton = [
      ...(effectGroup?.querySelectorAll<HTMLButtonElement>('button') ?? []),
    ].find((button) => button.textContent === 'content.interactiveFrame.effectFocus');
    expect(focusButton).toBeDefined();
    await act(async () => focusButton?.click());
    expect(rendered.presets.handleUpdateDefaultEffectMode).toHaveBeenCalledWith('focus');

    const editorProps = borderPresetEditorPropsSpy.mock.calls.at(-1)?.[0] as {
      onReset?: () => Promise<void>;
    };
    expect(editorProps.onReset).toBeTypeOf('function');
    await act(async () => {
      await editorProps.onReset?.();
    });
    expect(rendered.presets.handleResetPreset).toHaveBeenCalledWith(systemPreset.id);
    expect(rendered.presets.handleCloseEditor).toHaveBeenCalledOnce();
  });
});
