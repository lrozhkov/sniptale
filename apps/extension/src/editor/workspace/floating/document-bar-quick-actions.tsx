import { createOutputFilename } from '../../../workflows/file-naming';
import { Check, Copy, Download, ArrowLeft, FolderInput, Keyboard, Save, X } from 'lucide-react';
import { useCallback, useRef, useState, type RefObject } from 'react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { FloatingChromeDivider } from '@sniptale/ui/floating-chrome';
import { translate } from '../../../platform/i18n';
import { InteractionSwitches } from '../../../ui/native-hints/preferences';
import { useEditorController } from '../../application/controller-context';
import { useEditorEmbedContext } from '../../application/embed-context/context';
import { fireAndReportEditorAction, runAndReportEditorAction } from '../../runtime/async-actions';
import { useEditorExportSettingsState } from '../../inspector/document-actions/export-settings';
import { useDocumentActionFeedback } from '../../inspector/document-actions/feedback';
import { getDocumentRequiredTitle } from '../toolbar/section-helpers';
import type {
  EditorFloatingDocumentBarProps,
  EditorFloatingDocumentController,
} from './document-bar-types';
import { EditorSaveToFolderDialog } from './save-to-folder-dialog';
import { useEditorStore } from '../../state/useEditorStore';
import { closeEditorPageDocument } from '../../workflows/close-page-document';
import { EditorAnchoredConfirmPopover } from './anchored-feedback';
import type { EditorDocumentMenuAction } from './recent-images';
import { ImageShortcutDialog } from './shortcut-dialog';

const QUICK_ACTION_BUTTON_CLASS_NAME = 'shrink-0';
const COPY_FEEDBACK_BUTTON_CLASS_NAME = [
  QUICK_ACTION_BUTTON_CLASS_NAME,
  'data-[copy-status=saved]:scale-105 data-[copy-status=saved]:text-[var(--sniptale-color-success)]',
].join(' ');
function runDocumentBarAction(label: string, action: () => Promise<void> | void) {
  return fireAndReportEditorAction(`floating-document-bar:${label}`, action);
}

function runFeedbackDocumentBarAction(label: string, action: () => Promise<void> | void) {
  return runAndReportEditorAction(`floating-document-bar:${label}`, action);
}

function useQuickActionState(
  documentController: EditorFloatingDocumentController,
  hasImage: boolean
) {
  const { getActionStatus, runActionFeedback } = useDocumentActionFeedback();
  const exportSettings = useEditorExportSettingsState();
  const copyStatus = getActionStatus('copy-png');
  const canCopy =
    hasImage &&
    !documentController.copyRenderedImageDisabledReason &&
    exportSettings.isClipboardCopySupported;
  return { canCopy, copyStatus, imageFormat: exportSettings.imageFormat, runActionFeedback };
}

export function useDocumentQuickActionsController(args: {
  documentController: EditorFloatingDocumentController;
  hasImage: boolean;
  menuTriggerRef: RefObject<HTMLButtonElement | null>;
}) {
  const { documentController, hasImage, menuTriggerRef } = args;
  const actionState = useQuickActionState(documentController, hasImage);
  const pageTitle = useEditorStore((state) => state.pageTitle);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [saveDialogAnchorSource, setSaveDialogAnchorSource] = useState<'inline' | 'menu'>('inline');
  const [closeConfirmOpen, setCloseConfirmOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const saveToFolderButtonRef = useRef<HTMLButtonElement>(null);
  const [defaultFilename, setDefaultFilename] = useState('');
  const preparingFilename = useRef(false);

  const toggleSaveToFolderDialog = useCallback(
    (source: 'inline' | 'menu') =>
      runDocumentBarAction('prepare-save-name', async () => {
        if (saveDialogOpen) {
          setSaveDialogOpen(false);
          return;
        }
        if (preparingFilename.current) return;
        preparingFilename.current = true;
        try {
          setDefaultFilename(
            await createOutputFilename({
              category: 'images',
              type: 'edited',
              title: pageTitle,
              extension: actionState.imageFormat,
            })
          );
          setSaveDialogAnchorSource(source);
          setSaveDialogOpen(true);
        } finally {
          preparingFilename.current = false;
        }
      }),
    [actionState.imageFormat, pageTitle, saveDialogOpen]
  );

  const getMenuActions = useCallback(
    (includeSaveActions: boolean): EditorDocumentMenuAction[] => {
      const items: EditorDocumentMenuAction[] = [];
      if (includeSaveActions) {
        items.push(
          {
            id: 'save-image',
            dataUi: 'editor.floating.document-bar.menu.save-button',
            label: translate('editor.documentActions.download'),
            icon: <Download size={16} strokeWidth={2} />,
            disabled: !hasImage,
            onSelect: () =>
              runDocumentBarAction('save-image', () => documentController.onSaveImage()),
          },
          {
            id: 'save-image-as',
            dataUi: 'editor.floating.document-bar.menu.save-as-button',
            label: translate('editor.documentActions.downloadAs'),
            icon: <Save size={16} strokeWidth={2} />,
            disabled: !hasImage,
            onSelect: () =>
              runDocumentBarAction('save-image-as', () => documentController.onSaveImageAs()),
          }
        );
        if (actionState.canCopy) {
          items.push({
            id: 'copy-png',
            dataUi: 'editor.floating.document-bar.menu.copy-button',
            label: translate('editor.documentActions.copyPng'),
            icon:
              actionState.copyStatus === 'saved' ? (
                <Check size={16} strokeWidth={2.2} />
              ) : (
                <Copy size={16} strokeWidth={2} />
              ),
            onSelect: () =>
              void actionState
                .runActionFeedback('copy-png', () =>
                  runFeedbackDocumentBarAction('copy-png', () =>
                    documentController.onCopyRenderedImage()
                  )
                )
                .catch(() => undefined),
          });
        }
        if (documentController.savePresets.length > 0) {
          items.push({
            id: 'save-to-folder',
            dataUi: 'editor.floating.document-bar.menu.save-to-folder-button',
            label: translate('editor.documentActions.saveToFolder'),
            icon: <FolderInput size={16} strokeWidth={2} />,
            disabled: !hasImage,
            opensDialog: true,
            onSelect: () => toggleSaveToFolderDialog('menu'),
          });
        }
      }

      items.push({
        id: 'keyboard',
        dataUi: 'editor.floating.document-bar.menu.keyboard',
        label: translate('editor.toolbar.keyboardTitle'),
        icon: <Keyboard size={16} aria-hidden="true" />,
        dividerBefore: items.length > 0,
        opensDialog: true,
        onSelect: () => setShortcutsOpen(true),
        after: <InteractionSwitches mode="image" menu />,
      });
      items.push({
        id: 'close-file',
        dataUi: 'editor.floating.document-bar.close-file-button',
        label: translate('editor.documentActions.closeFile'),
        icon: <X size={16} strokeWidth={2} />,
        danger: true,
        disabled: !hasImage,
        dividerBefore: true,
        opensDialog: true,
        onSelect: () => setCloseConfirmOpen(true),
      });

      return items;
    },
    [actionState, documentController, hasImage, toggleSaveToFolderDialog]
  );

  return {
    actionState,
    closeConfirmOpen,
    defaultFilename,
    getMenuActions,
    menuTriggerRef,
    saveDialogAnchorSource,
    saveDialogOpen,
    saveToFolderButtonRef,
    setCloseConfirmOpen,
    setSaveDialogOpen,
    setShortcutsOpen,
    shortcutsOpen,
    toggleSaveToFolderDialog,
  };
}

export function EditorFloatingDocumentQuickActions({
  actions,
  compactActions = false,
  documentController,
  hasImage,
  onBeforeSelectionAwareAction,
}: Pick<
  EditorFloatingDocumentBarProps,
  'documentController' | 'hasImage' | 'onBeforeSelectionAwareAction'
> & {
  actions: ReturnType<typeof useDocumentQuickActionsController>;
  compactActions?: boolean;
}) {
  const controller = useEditorController();
  const embed = useEditorEmbedContext();
  const standalone = embed.mode !== 'scenario';
  const showInlineSaveActions = !standalone || !compactActions;
  const hasInlineSaveToFolder =
    standalone && showInlineSaveActions && documentController.savePresets.length > 0;
  const liveSaveDialogAnchorEl =
    hasInlineSaveToFolder && actions.saveDialogAnchorSource === 'inline'
      ? (actions.saveToFolderButtonRef.current ?? actions.menuTriggerRef.current)
      : (actions.menuTriggerRef.current ?? actions.saveToFolderButtonRef.current);

  return (
    <>
      <ScenarioQuickActions
        controller={controller}
        embed={embed}
        hasImage={hasImage}
        onBeforeSelectionAwareAction={onBeforeSelectionAwareAction}
      />
      {!standalone && (
        <FloatingChromeDivider
          vertical
          className={`${QUICK_ACTION_BUTTON_CLASS_NAME} !bg-[var(--sniptale-color-border-strong)]`}
        />
      )}
      {showInlineSaveActions ? (
        <DocumentImageQuickActions
          embedded={!standalone}
          actionState={actions.actionState}
          documentController={documentController}
          hasImage={hasImage}
        />
      ) : null}
      {hasInlineSaveToFolder ? (
        <ContentToolbarButton
          ref={actions.saveToFolderButtonRef}
          title={translate('editor.documentActions.saveToFolder')}
          disabled={!hasImage}
          tone="outline"
          active={actions.saveDialogOpen}
          aria-expanded={actions.saveDialogOpen}
          aria-haspopup="dialog"
          className={QUICK_ACTION_BUTTON_CLASS_NAME}
          onClick={() => actions.toggleSaveToFolderDialog('inline')}
          dataUi="editor.floating.document-bar.save-to-folder-button"
        >
          <FolderInput size={18} strokeWidth={2} />
        </ContentToolbarButton>
      ) : null}
      {actions.saveDialogOpen ? (
        <EditorSaveToFolderDialog
          anchorEl={liveSaveDialogAnchorEl}
          controller={documentController}
          defaultFilename={actions.defaultFilename}
          onClose={() => actions.setSaveDialogOpen(false)}
        />
      ) : null}
      {actions.shortcutsOpen ? (
        <ImageShortcutDialog
          onClose={() => {
            actions.setShortcutsOpen(false);
            actions.menuTriggerRef.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}
      {actions.closeConfirmOpen ? (
        <EditorAnchoredConfirmPopover
          anchorEl={actions.menuTriggerRef.current}
          cancelText={translate('common.actions.cancel')}
          confirmText={translate('common.actions.close')}
          dataUi="editor.floating.document-bar.close-confirm"
          message={translate('editor.documentActions.confirmCloseDocument')}
          onCancel={() => actions.setCloseConfirmOpen(false)}
          onConfirm={() =>
            runDocumentBarAction('close-file', async () => {
              await closeEditorPageDocument({
                controller,
                closeSavePicker: () => documentController.setSavePresetPickerOpen(false),
              });
              actions.setCloseConfirmOpen(false);
            })
          }
          title={translate('editor.documentActions.closeFile')}
        />
      ) : null}
    </>
  );
}

function DocumentImageQuickActions(props: {
  actionState: ReturnType<typeof useQuickActionState>;
  documentController: EditorFloatingDocumentController;
  hasImage: boolean;
  embedded: boolean;
}) {
  const { actionState, documentController, hasImage, embedded } = props;
  return (
    <>
      <ContentToolbarButton
        tone={embedded ? 'outline' : 'default'}
        title={getDocumentRequiredTitle(translate('editor.documentActions.download'), hasImage)}
        disabled={!hasImage}
        className={QUICK_ACTION_BUTTON_CLASS_NAME}
        onClick={() => runDocumentBarAction('save-image', () => documentController.onSaveImage())}
        dataUi="editor.floating.document-bar.save-button"
      >
        <Download size={18} strokeWidth={2} />
      </ContentToolbarButton>
      <ContentToolbarButton
        tone={embedded ? 'outline' : 'default'}
        title={getDocumentRequiredTitle(translate('editor.documentActions.downloadAs'), hasImage)}
        disabled={!hasImage}
        className={QUICK_ACTION_BUTTON_CLASS_NAME}
        onClick={() =>
          runDocumentBarAction('save-image-as', () => documentController.onSaveImageAs())
        }
        dataUi="editor.floating.document-bar.save-as-button"
      >
        <Save size={18} strokeWidth={2} />
      </ContentToolbarButton>
      {actionState.canCopy ? (
        <CopyPngQuickAction
          actionState={actionState}
          documentController={documentController}
          embedded={embedded}
        />
      ) : null}
    </>
  );
}

function CopyPngQuickAction(props: {
  embedded: boolean;
  actionState: ReturnType<typeof useQuickActionState>;
  documentController: EditorFloatingDocumentController;
}) {
  const { copyStatus, runActionFeedback } = props.actionState;
  return (
    <ContentToolbarButton
      tone={props.embedded ? 'outline' : 'default'}
      title={translate('editor.documentActions.copyPng')}
      active={copyStatus === 'saved'}
      className={COPY_FEEDBACK_BUTTON_CLASS_NAME}
      data-copy-status={copyStatus}
      onClick={() =>
        void runActionFeedback('copy-png', () =>
          runFeedbackDocumentBarAction('copy-png', () =>
            props.documentController.onCopyRenderedImage()
          )
        ).catch(() => undefined)
      }
      dataUi="editor.floating.document-bar.copy-button"
    >
      {copyStatus === 'saved' ? (
        <Check size={18} strokeWidth={2.2} />
      ) : (
        <Copy size={18} strokeWidth={2} />
      )}
    </ContentToolbarButton>
  );
}

function ScenarioQuickActions(props: {
  controller: ReturnType<typeof useEditorController>;
  embed: ReturnType<typeof useEditorEmbedContext>;
  hasImage: boolean;
  onBeforeSelectionAwareAction: () => void;
}) {
  const { controller, embed, hasImage, onBeforeSelectionAwareAction } = props;
  const [pending, setPending] = useState(false);
  const applying = useRef(false);
  if (embed.mode !== 'scenario') return null;
  const cancel = translate('editor.documentActions.returnToScenario');
  const apply = translate('editor.documentActions.applyToScenario');
  return (
    <>
      <ContentToolbarButton
        type="button"
        tone="outline"
        title={cancel}
        className="max-[1439px]:!w-9 max-[1439px]:!px-0"
        disabled={pending || !embed.onClose}
        onClick={() => runDocumentBarAction('close-scenario-editor', () => embed.onClose?.())}
        dataUi="editor.floating.document-bar.cancel-scenario-button"
      >
        <ArrowLeft size={16} aria-hidden="true" />
        <span className="max-[1439px]:hidden">{cancel}</span>
      </ContentToolbarButton>
      <ContentToolbarButton
        type="button"
        tone="outline"
        title={apply}
        className="max-[1439px]:!w-9 max-[1439px]:!px-0"
        disabled={!hasImage || pending || !embed.onApply}
        aria-busy={pending}
        onClick={() => {
          if (applying.current) return;
          applying.current = true;
          setPending(true);
          runDocumentBarAction('apply-to-scenario', async () => {
            try {
              onBeforeSelectionAwareAction();
              controller.clearSelection();
              await embed.onApply?.();
            } finally {
              applying.current = false;
              setPending(false);
            }
          });
        }}
        dataUi="editor.floating.document-bar.apply-scenario-button"
      >
        <Check size={16} aria-hidden="true" />
        <span className="max-[1439px]:hidden">{apply}</span>
      </ContentToolbarButton>
    </>
  );
}
