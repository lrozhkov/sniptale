// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
vi.mock('../../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../../platform/i18n')>()),
  translate: (key: string) => key,
}));
const exitEditing = vi.hoisted(() => vi.fn());
const controller = vi.hoisted(() => ({
  getRasterRuntime: () => ({ exitEditing }),
  selectLayer: vi.fn(),
  getLayerMaskActions: vi.fn(),
  bakeLayerEffects: vi.fn(),
}));
vi.mock('../../application/controller-context', () => ({ useEditorController: () => controller }));
import { CreateMaskButton, LayerMaskProperties } from './layer-mask-actions';
it('uses the selection toolbar for create, invert, native pixels and return to content', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const button = (name: string) =>
    host.querySelector<HTMLButtonElement>('[data-ui="editor.mask.' + name + '"]')!;
  const create = vi.fn(() => true);
  const actions = {
    id: 'photo',
    editing: true,
    enabled: true,
    inverted: false,
    linked: true,
    feather: 0,
    current: () => true,
    change: vi.fn(() => true),
    needsEffects: false,
    remove: vi.fn(() => true),
    edit: vi.fn(() => true),
    apply: vi.fn(async () => true),
    featherPreview: vi.fn(() => undefined),
  };
  try {
    act(() => root.render(<CreateMaskButton create={create} />));
    expect(button('create').textContent).toBe('editor.toolbar.layerMaskCreate');
    act(() => button('create').click());
    expect(create).toHaveBeenCalledOnce();
    act(() => root.render(<LayerMaskProperties actions={actions} />));
    expect(button('create')).toBeNull();
    expect(button('invert').getAttribute('aria-pressed')).toBe('false');
    act(() => button('invert').click());
    expect(actions.change).toHaveBeenCalledExactlyOnceWith({ inverted: true });
    expect(button('feather').querySelector('input')).not.toBeNull();
    act(() => button('done').click());
    expect(controller.selectLayer).toHaveBeenCalledExactlyOnceWith('photo', {
      focusViewport: false,
    });
    expect(exitEditing).not.toHaveBeenCalled();
    act(() => root.render(<LayerMaskProperties actions={{ ...actions, pixel: true }} />));
    act(() => button('done').click());
    expect(exitEditing).toHaveBeenCalledOnce();
    expect(controller.selectLayer).toHaveBeenCalledTimes(2);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
