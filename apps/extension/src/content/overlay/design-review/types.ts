import type { DesignReviewMeasureState } from '../../selection/design-review/measure';
import type { PageStylePatch, PageStyleProperty } from '@sniptale/runtime-contracts/page-style';
import type { VoiceInputErrorCode } from '@sniptale/runtime-contracts/voice-input';
import type { BrowserDesignReviewAction } from '../../parser/page-preparation/annotations';
import type { useDesignReviewTools } from './session/tools';
import type {
  PageStyleDeclarationValueMap,
  PageStyleSelectionSnapshot,
} from '../../selection/design-review/snapshot';

export interface DesignReviewViewState {
  action: BrowserDesignReviewAction;
  valueError?: boolean;
  selectionFrameHidden?: boolean;
  canResetAllValues?: boolean;
  measure?: DesignReviewMeasureState;
  anchor: { x: number; y: number } | null;
  comment: DesignReviewCommentViewState;
  defaultValues: PageStyleDeclarationValueMap;
  draftPatch: PageStylePatch;
  modifiedProperties: PageStyleProperty[];
  selection: PageStyleSelectionSnapshot | null;
  settingsOpen: boolean;
  text: DesignReviewTextViewState;
  treeNavigation: { parent: Element | null; child: Element | null; children?: Element[] };
  sideFieldLinks?: Record<string, boolean>;
  values: PageStyleDeclarationValueMap;
  voice: DesignReviewCommentVoiceViewState;
}

interface DesignReviewCommentViewState {
  commitFailed: boolean;
  draft: string;
  marker: number | null;
}

export interface DesignReviewActions {
  tools?: ReturnType<typeof useDesignReviewTools>;
  close: () => void;
  comment: DesignReviewCommentActions;
  copyElement: () => Promise<boolean>;
  copyPath: () => Promise<void>;
  navigateElement: (target: Element) => void;
  delete: () => void;
  resetValue: (property: PageStyleProperty) => void;
  resetAllValues?: () => void;
  toggleSelectionFrame?: () => void;
  selectAction: (action: BrowserDesignReviewAction) => void;
  setSideFieldLinked?: (fieldKey: string, linked: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  text: { edit: () => void; reset: () => void };
  updateValue: (property: PageStyleProperty, value: string) => void;
  updateValues: (updates: Array<{ property: PageStyleProperty; value: string }>) => void;
  voice: DesignReviewCommentVoiceActions;
}

export interface DesignReviewTextViewState {
  editable: boolean;
  modified: boolean;
  preview: string;
  resettable: boolean;
}

interface DesignReviewCommentActions {
  commit: () => boolean;
  endComposition: (value: string) => void;
  startComposition: () => void;
  updateDraft: (value: string) => void;
}

interface DesignReviewCommentVoiceActions {
  start: (caretPosition: number) => void;
  stop: () => void;
  cancel: () => void;
}

interface DesignReviewCommentVoiceViewState {
  active: boolean;
  pending: boolean;
  audioLevel: number;
  caretPosition: number | null;
  errorCode: VoiceInputErrorCode | 'runtime' | null;
  phase:
    | 'error'
    | 'idle'
    | 'listening'
    | 'starting'
    | 'stopping'
    | 'processing-asr'
    | 'processing-text';
}
