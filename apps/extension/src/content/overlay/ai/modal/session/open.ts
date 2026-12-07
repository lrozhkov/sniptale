import { useEffect, useRef } from 'react';

export interface AIModalOpenBootstrapEffectProps {
  bootedWhileOpenRef: React.MutableRefObject<boolean>;
  isOpen: boolean;
  lastPrompt: string;
  prompt: string;
  setPrompt: React.Dispatch<React.SetStateAction<string>>;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
}

function hasFocusWithinAIModalSurface(textarea: HTMLTextAreaElement): boolean {
  const root = textarea.getRootNode();
  const activeElement =
    root instanceof Document || root instanceof ShadowRoot ? root.activeElement : null;
  if (!(activeElement instanceof HTMLElement) || activeElement === textarea) {
    return false;
  }
  const drawer = textarea.closest('[data-ui="content.ai-drawer"]');
  if (drawer && activeElement !== drawer && drawer.contains(activeElement)) {
    return true;
  }
  return Boolean(activeElement.closest('[data-floating-ui-root="true"]'));
}

export function useAIModalOpenBootstrapEffect(args: AIModalOpenBootstrapEffectProps) {
  const { bootedWhileOpenRef, isOpen, lastPrompt, prompt, setPrompt, textareaRef } = args;
  const latestArgsRef = useRef({ lastPrompt, prompt, setPrompt, textareaRef });
  latestArgsRef.current = { lastPrompt, prompt, setPrompt, textareaRef };

  useEffect(() => {
    if (!isOpen || bootedWhileOpenRef.current) return;
    bootedWhileOpenRef.current = true;
    const {
      prompt: currentPrompt,
      lastPrompt: savedPrompt,
      setPrompt: applyPrompt,
    } = latestArgsRef.current;
    if (!currentPrompt && savedPrompt) {
      applyPrompt(savedPrompt);
    }
    const focusTimeout = window.setTimeout(() => {
      const textarea = latestArgsRef.current.textareaRef.current;
      if (!textarea?.isConnected || hasFocusWithinAIModalSurface(textarea)) return;
      textarea.focus();
    }, 100);
    return () => window.clearTimeout(focusTimeout);
  }, [bootedWhileOpenRef, isOpen]);
}
