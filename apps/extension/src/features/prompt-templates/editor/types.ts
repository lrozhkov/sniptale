import type React from 'react';

interface PromptTemplateEditorTemplate {
  id?: string;
  name: string;
  content: string;
}

export interface PromptTemplateEditorContainerProps {
  children: React.ReactNode;
  closeTitle: string;
  footer: (args: { requestClose: () => void }) => React.ReactNode;
  hasUnsavedChanges: boolean;
  isLoading: boolean;
  onClose: () => void;
  onKeyDown: (event: Pick<React.KeyboardEvent, 'key' | 'preventDefault'>) => void;
  title: string;
}

export interface PromptTemplateEditorProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (name: string, content: string) => Promise<void>;
  renderContainer?: (props: PromptTemplateEditorContainerProps) => React.ReactNode;
  template?: PromptTemplateEditorTemplate;
  isLoading?: boolean;
  submitError?: string | null;
}

export interface PromptTemplateEditorErrors {
  name?: string;
  content?: string;
}
