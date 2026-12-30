// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
vi.mock('../../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../../platform/i18n')>()),
  translate: (key: string) => key,
}));
const controller = vi.hoisted(() => ({
  selectLayer: vi.fn(),
  getLayerMaskActions: vi.fn(),
  bakeLayerEffects: vi.fn(),
}));
vi.mock('../../application/controller-context', () => ({ useEditorController: () => controller }));
import { LayerMaskControls } from './layer-mask-controls';

function setup(needsEffects = false) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const layer = {
    id: 'photo',
    selected: true,
    layerMask: {
      content: null,
      mask: null,
      enabled: true,
      linked: true,
      editable: true,
      editing: false,
    },
  };
  const actions = {
    id: layer.id,
    needsEffects,
    current: vi.fn(() => true),
    enabled: true,
    edit: vi.fn(),
    change: vi.fn(),
    remove: vi.fn(),
    apply: vi.fn(),
  };
  controller.getLayerMaskActions.mockReturnValue(actions);
  const draw = () => act(() => root.render(<LayerMaskControls layer={layer} />));
  draw();
  const button = (name: string) =>
    document.querySelector<HTMLButtonElement>('[data-ui="editor.mask.' + name + '"]')!;
  const trigger = button('thumbnail');
  const open = () =>
    act(() => {
      trigger.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true })
      );
    });
  return {
    actions,
    draw,
    layer,
    trigger,
    button,
    open,
    dispose() {
      act(() => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    },
  };
}

it('opens the mask menu by keyboard, restores focus and discards stale actions', () => {
  const { actions, draw, layer, trigger, button, open, dispose } = setup();
  try {
    open();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    act(() => button('toggle').click());
    expect(actions.change).toHaveBeenCalledExactlyOnceWith({ enabled: false });
    expect(document.activeElement).toBe(trigger);
    open();
    actions.current.mockReturnValue(false);
    draw();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(actions.remove).not.toHaveBeenCalled();
    layer.layerMask.editable = false;
    draw();
    expect(button('link').disabled).toBe(true);
    expect(trigger.disabled).toBe(true);
    expect(button('content').disabled).toBe(false);
  } finally {
    dispose();
  }
});

it('offers the existing effects command before allowing masks to be baked', async () => {
  const { actions, button, open, dispose } = setup(true);
  try {
    open();
    expect(button('apply').disabled).toBe(true);
    act(() => button('apply').click());
    expect(actions.apply).not.toHaveBeenCalled();
    controller.bakeLayerEffects.mockResolvedValue(undefined);
    await act(async () => button('effects').click());
    expect(controller.bakeLayerEffects).toHaveBeenCalledExactlyOnceWith('photo');
  } finally {
    dispose();
  }
});
