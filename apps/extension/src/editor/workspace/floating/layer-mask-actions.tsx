import { useLayoutEffect, useRef } from 'react';
import { Check, Contrast, SquareDashedMousePointer } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { translate } from '../../../platform/i18n';
import { MAX_LAYER_MASK_FEATHER } from '../../../features/editor/document/layer-mask';
import type { LayerMaskActions } from '../../controller/layer-actions/layer-mask';
import { NumericValueField } from '../../chrome/ui';
import { useEditorController } from '../../application/controller-context';

export function CreateMaskButton({ create }: { create: () => boolean }) {
  const label = translate('editor.toolbar.layerMaskCreate');
  return (
    <ContentToolbarButton
      type="button"
      className="!h-7 !min-h-7 !w-auto !min-w-max gap-1 !px-2 whitespace-nowrap"
      dataUi="editor.mask.create"
      title={label}
      aria-label={label}
      onClick={() => create()}
    >
      <SquareDashedMousePointer aria-hidden size={16} className="shrink-0" />
      <span className="text-xs">{label}</span>
    </ContentToolbarButton>
  );
}

export function LayerMaskProperties({ actions }: { actions: LayerMaskActions }) {
  const controller = useEditorController();
  const cancel = useRef<(() => void) | undefined>(undefined);
  const clear = () => {
    cancel.current?.();
    cancel.current = undefined;
  };
  useLayoutEffect(() => clear, [actions.id, actions.feather, actions.enabled, actions.inverted]);
  const feather = translate('editor.toolbar.layerMaskFeather');
  const invert = translate('editor.toolbar.layerMaskInvert');
  const done = translate('editor.toolbar.layerMaskDone');
  return (
    <>
      <ContentToolbarButton
        type="button"
        tone="property"
        className="!h-7 !min-h-7 !w-7 !p-0"
        dataUi="editor.mask.invert"
        title={invert}
        aria-label={invert}
        active={actions.inverted}
        aria-pressed={actions.inverted}
        onClick={() => actions.change({ inverted: !actions.inverted })}
      >
        <Contrast size={16} aria-hidden />
      </ContentToolbarButton>
      <span className="pl-1 text-xs">{feather}</span>
      <div className="w-[84px] shrink-0" data-ui="editor.mask.feather">
        <NumericValueField
          label={feather}
          value={actions.feather}
          min={0}
          max={MAX_LAYER_MASK_FEATHER}
          density="compact"
          unit="px"
          enterBehavior="blur"
          keyboardStep
          onPreviewValue={(value) => {
            clear();
            cancel.current = actions.featherPreview(value);
          }}
          onCancelValue={clear}
          onCommitValue={(value) => {
            clear();
            actions.change({ feather: value });
          }}
        />
      </div>
      <ContentToolbarButton
        type="button"
        dataUi="editor.mask.done"
        title={done}
        aria-label={done}
        className="!h-7 !min-h-7 !w-7 !p-0"
        onClick={() => {
          if (actions.pixel) controller.getRasterRuntime()?.exitEditing();
          controller.selectLayer(actions.id, { focusViewport: false });
        }}
      >
        <Check size={16} aria-hidden />
      </ContentToolbarButton>
    </>
  );
}
