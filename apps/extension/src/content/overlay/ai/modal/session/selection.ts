import type React from 'react';
import type { AIModalTemplateDraft } from '../shell/types';
import { insertPromptText, normalizePromptText } from './native-prompt-edit';

export function createTemplateSelectHandler(props: {
  selectTemplate: (template: AIModalTemplateDraft) => Promise<string>;
  setPrompt: React.Dispatch<React.SetStateAction<string>>;
  stopVoiceInput(): void;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
}) {
  return async (template: AIModalTemplateDraft) => {
    props.stopVoiceInput();
    const content = normalizePromptText(await props.selectTemplate(template));
    props.stopVoiceInput();
    const textarea = props.textareaRef.current;

    const root = textarea?.getRootNode() as Document | ShadowRoot | undefined;
    if (textarea) {
      const before = textarea.value;
      const active = root?.activeElement === textarea;
      const start = active ? textarea.selectionStart : 0;
      const end = active ? textarea.selectionEnd : 0;
      const inserted = active || !before ? content : `${content}\n\n`;
      if (insertPromptText(textarea, start, end, inserted)) {
        props.setPrompt(textarea.value);
        return;
      }
      // The native editor was unavailable/refused without changing its value.
      // Base this fallback on the captured source, not a later state update.
      props.setPrompt(before.slice(0, start) + inserted + before.slice(end));
      return;
    }

    props.setPrompt((currentPrompt) => {
      return currentPrompt ? `${content}\n\n${currentPrompt}` : content;
    });
  };
}

export function createResizeStartHandler(props: {
  setIsResizing: React.Dispatch<React.SetStateAction<boolean>>;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
}) {
  return (event: Pick<React.MouseEvent, 'clientY' | 'preventDefault'>) => {
    event.preventDefault();
    const textarea = props.textareaRef.current;
    if (!textarea) {
      return;
    }

    props.setIsResizing(true);
    const startY = event.clientY;
    const startHeight = textarea.clientHeight;
    const handleMouseMove = (moveEvent: MouseEvent) => {
      const nextHeight = Math.max(56, startHeight + (moveEvent.clientY - startY));
      textarea.style.height = `${nextHeight}px`;
    };
    const handleMouseUp = () => {
      props.setIsResizing(false);
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  };
}
