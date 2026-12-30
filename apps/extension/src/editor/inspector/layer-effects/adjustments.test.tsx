// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { NumericValueFieldProps } from '../../../ui/compact-inspector-controls';
import { LayerEffectsAdjustments } from './adjustments';
import type { LayerEffectControls } from './controls';
import type { EditorLayerEffectsTarget } from './shared';

const mocks = vi.hoisted(() => ({
  controller: { beginImageComposition: vi.fn() },
  number: vi.fn<(props: NumericValueFieldProps) => null>(() => null),
  select: vi.fn<
    (props: {
      value: string;
      options: { value: string; label: string }[];
      onChange: (mode: string) => void;
    }) => null
  >(() => null),
}));
vi.mock('../../application/controller-context', () => ({
  useEditorController: () => mocks.controller,
}));
vi.mock('../../../ui/compact-inspector-controls', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../ui/compact-inspector-controls')>()),
  NumericValueField: mocks.number,
  CompactSelect: mocks.select,
}));
vi.mock('./form', () => ({ EditorRasterEffectForm: () => null }));

it('binds one blend menu and one percentage to the open image and cancels on target change', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  const gesture = { preview: vi.fn(), commit: vi.fn(), cancel: vi.fn() };
  mocks.controller.beginImageComposition.mockReturnValue(gesture);
  const controls: LayerEffectControls = {
    pending: false,
    failedEdit: 0,
    stopPreview: vi.fn(),
    run: vi.fn(),
    onPreview: vi.fn(),
    onChange: vi.fn(),
  };
  const layer: EditorLayerEffectsTarget = {
    id: 'target',
    type: 'image',
    name: 'Image',
    effects: [],
  };
  const show = (target: EditorLayerEffectsTarget) =>
    act(() => root.render(<LayerEffectsAdjustments layer={target} controls={controls} />));
  try {
    show(layer);
    expect(mocks.number).not.toHaveBeenCalled();
    expect(mocks.select).not.toHaveBeenCalled();
    show({ ...layer, composition: { mode: 'multiply', opacity: 0.65 } });
    const menu = mocks.select.mock.lastCall![0];
    expect(menu.value).toBe('multiply');
    expect(menu.options.map((option) => option.value)).toEqual([
      'source-over',
      'screen',
      'multiply',
      'overlay',
      'difference',
    ]);
    expect(mocks.controller.beginImageComposition).not.toHaveBeenCalled();
    menu.onChange('difference');
    expect(mocks.controller.beginImageComposition).toHaveBeenCalledWith('target');
    expect(gesture.commit).toHaveBeenCalledWith('difference');
    const field = mocks.number.mock.lastCall![0];
    expect(field).toMatchObject({ value: 65, unit: '%', min: 0, max: 100, step: 5 });
    field.onPreviewValue(60);
    field.onPreviewValue(55);
    expect(gesture.preview).toHaveBeenLastCalledWith(0.55);
    field.onCommitValue(55);
    expect(gesture.commit).toHaveBeenLastCalledWith(0.55);
    expect(mocks.controller.beginImageComposition).toHaveBeenCalledTimes(2);
    field.onPreviewValue(10);
    field.onCancelValue?.(55);
    expect(gesture.cancel).toHaveBeenCalledOnce();
    field.onPreviewValue(20);
    show({ ...layer, id: 'new', composition: { mode: 'hue', opacity: 0.25 } });
    expect(gesture.cancel).toHaveBeenCalledTimes(2);
    expect(mocks.select.mock.lastCall![0].value).toBe('');
    expect(mocks.number.mock.lastCall![0].value).toBe(25);
    expect(gesture.commit).toHaveBeenCalledTimes(2);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
