import { useEffect, useState } from 'react';
import { resolveContentShadowRoot } from '../../platform/dom-host';

/** Tracks input intent across the inspector and its owned portaled controls. */
export function useDesignReviewInputModality(): 'keyboard' | 'pointer' {
  const [modality, setModality] = useState<'keyboard' | 'pointer'>('pointer');
  useEffect(() => {
    const useKeyboard = () => setModality('keyboard');
    const usePointer = () => setModality('pointer');
    const shadowRoot = resolveContentShadowRoot();
    const targets = shadowRoot ? [document, shadowRoot] : [document];
    for (const target of targets) {
      target.addEventListener('keydown', useKeyboard, true);
      target.addEventListener('pointerdown', usePointer, true);
      target.addEventListener('mousedown', usePointer, true);
    }
    return () => {
      for (const target of targets) {
        target.removeEventListener('keydown', useKeyboard, true);
        target.removeEventListener('pointerdown', usePointer, true);
        target.removeEventListener('mousedown', usePointer, true);
      }
    };
  }, []);
  return modality;
}
