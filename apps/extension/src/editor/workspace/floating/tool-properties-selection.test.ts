// @vitest-environment jsdom
import { it, expect, vi } from 'vitest';
import { resolveMaskProperties } from './tool-properties-selection';

it('offers one contextual command for the pair and properties only for the active mask', () => {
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
  const create = vi.fn(() => true);
  const controller = {
    getCreateMaskAction: vi.fn(() => create),
    getLayerMaskActions: vi.fn(() => actions),
  };
  const hidden = { createMask: null, mask: null };
  expect(resolveMaskProperties(controller, 'select', false)).toEqual(hidden);
  expect(resolveMaskProperties(controller, 'text', true)).toEqual(hidden);
  expect(controller.getLayerMaskActions).not.toHaveBeenCalled();
  expect(resolveMaskProperties(controller, 'select', true)).toEqual({
    createMask: null,
    mask: actions,
  });
  expect(controller.getCreateMaskAction).not.toHaveBeenCalled();
  expect(
    resolveMaskProperties({ ...controller, getLayerMaskActions: () => null }, 'select', true)
  ).toEqual({ createMask: create, mask: null });
  expect(controller.getCreateMaskAction).toHaveBeenLastCalledWith('layer');
  expect(resolveMaskProperties(controller, 'select', true, 'filters')).toEqual({
    createMask: create,
    mask: null,
  });
  expect(controller.getCreateMaskAction).toHaveBeenLastCalledWith('filters');
});
