import { useCallback, useEffect, useRef, useState } from 'react';
import type { EditorRasterEffect } from '../../../features/editor/document/effects';
import type { EditorLayerEffectsTarget } from './shared';
import type { EditorInspectorLayerEffectActions } from './types';

export type LayerEffectControlsProps = Pick<
  EditorInspectorLayerEffectActions,
  | 'applyLayerEffect'
  | 'updateLayerEffect'
  | 'previewLayerEffect'
  | 'resetLayerEffectPreview'
  | 'removeLayerEffect'
> & { layer: EditorLayerEffectsTarget };

export function useLayerEffectControls(props: LayerEffectControlsProps) {
  const previewing = useRef(false);
  const previewFrame = useRef<number | null>(null);
  const running = useRef(false);
  const reset = useRef(props.resetLayerEffectPreview);
  reset.current = props.resetLayerEffectPreview;
  const [pending, setPending] = useState(false);
  const [failedEdit, setFailedEdit] = useState(0);
  const layerId = props.layer.id;
  const stopPreview = useCallback(() => {
    if (previewFrame.current !== null) {
      cancelAnimationFrame(previewFrame.current);
      previewFrame.current = null;
    }
    if (!previewing.current) return;
    previewing.current = false;
    reset.current(layerId);
  }, [layerId]);
  useEffect(() => stopPreview, [stopPreview]);

  const run = async (action: () => void | Promise<void>) => {
    if (running.current) return;
    stopPreview();
    running.current = true;
    setPending(true);
    try {
      await action();
    } catch {
      // The controller reports the error. Restore fields from the accepted layer values.
      setFailedEdit((attempt) => attempt + 1);
    } finally {
      running.current = false;
      setPending(false);
    }
  };

  return {
    failedEdit,
    pending,
    run,
    stopPreview,
    onPreview(effect: EditorRasterEffect | null) {
      if (!effect) {
        stopPreview();
      } else if (!running.current) {
        if (previewFrame.current !== null) cancelAnimationFrame(previewFrame.current);
        previewFrame.current = requestAnimationFrame(() => {
          previewFrame.current = null;
          previewing.current = true;
          props.previewLayerEffect(layerId, effect);
        });
      }
    },
    onChange(effect: EditorRasterEffect) {
      void run(() =>
        props.layer.effects.some((entry) => entry.id === effect.id)
          ? props.updateLayerEffect(layerId, effect)
          : props.applyLayerEffect(layerId, effect)
      );
    },
  };
}

export type LayerEffectControls = ReturnType<typeof useLayerEffectControls>;
