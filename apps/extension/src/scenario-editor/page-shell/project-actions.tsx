import {
  BookOpen,
  FolderOpen,
  MousePointerClick,
  Copy,
  Download,
  Keyboard,
  Menu,
  Trash2,
} from 'lucide-react';
import { useCallback, useRef, useState, type Ref } from 'react';
import { GUIDE_LIMITS, type GuideProject } from '@sniptale/runtime-contracts/scenario/types/guide';
import { InteractionSwitches } from '../../ui/native-hints/preferences';
import type { Translate } from '../../platform/i18n';
import { ProductConfirmDialog } from '@sniptale/ui/product-feedback/confirm-dialog';
import { GuideActionMenu } from './action-menu';
import { GuideShortcutDialog } from './shortcut-dialog';

export type AlternateMode = { target: 'guide' | 'tour'; open: () => void };

export function GuideProjectActions({
  onMaterials,
  alternateMode,
  project,
  disabled,
  onDuplicate,
  onDelete,
  onExport,
  exportLabel,
  exportDisabled = false,
  triggerRef,
  t,
}: {
  onMaterials?: (() => void) | undefined;
  alternateMode?: AlternateMode | undefined;
  project: GuideProject;
  disabled: boolean;
  onDuplicate: (name: string) => Promise<void>;
  onDelete: () => Promise<void>;
  onExport?: (() => void) | undefined;
  exportLabel?: string | undefined;
  exportDisabled?: boolean | undefined;
  triggerRef?: Ref<HTMLButtonElement> | undefined;
  t: Translate;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const setTrigger = useCallback(
    (node: HTMLButtonElement | null) => {
      menuTriggerRef.current = node;
      if (typeof triggerRef === 'function') triggerRef(node);
      else if (triggerRef && 'current' in triggerRef)
        (triggerRef as { current: HTMLButtonElement | null }).current = node;
    },
    [triggerRef]
  );
  const copy = () => {
    const pattern = t('scenario.editor.guideCopyName');
    const available = Math.max(
      0,
      GUIDE_LIMITS.maxLabelLength - pattern.replace('{name}', '').length
    );
    void onDuplicate(pattern.replace('{name}', project.name.slice(0, available)));
  };
  const confirm = async () => {
    await onDelete();
    setConfirmDelete(false);
  };
  const closeShortcuts = () => {
    setShortcutsOpen(false);
    menuTriggerRef.current?.focus({ preventScroll: true });
  };
  const cancelDelete = () => {
    setConfirmDelete(false);
    menuTriggerRef.current?.focus({ preventScroll: true });
  };
  return (
    <div role="group" aria-label={t('scenario.editor.projectLabel')}>
      <GuideActionMenu
        label={t('scenario.editor.projectMenu')}
        tone="utility"
        primary
        triggerRef={setTrigger}
        icon={<Menu size={16} aria-hidden="true" />}
        items={[
          ...(onExport
            ? [
                {
                  accent: true,
                  label: exportLabel ?? t('scenario.editor.guideReaderOpen'),
                  disabled: exportDisabled,
                  icon: <Download size={16} aria-hidden="true" />,
                  onSelect: onExport,
                },
              ]
            : []),
          ...(alternateMode
            ? [
                {
                  section: t('scenario.editor.projectMenuWorkspace'),
                  navigate: true,
                  label: t(
                    alternateMode.target === 'guide'
                      ? 'scenario.editor.switchToGuide'
                      : 'scenario.editor.switchToTour'
                  ),
                  icon:
                    alternateMode.target === 'guide' ? (
                      <BookOpen size={16} aria-hidden="true" />
                    ) : (
                      <MousePointerClick size={16} aria-hidden="true" />
                    ),
                  disabled,
                  onSelect: alternateMode.open,
                },
              ]
            : []),
          ...(onMaterials
            ? [
                {
                  ...(!alternateMode && { section: t('scenario.editor.projectMenuWorkspace') }),
                  label: t('scenario.editor.guideResources'),
                  icon: <FolderOpen size={16} aria-hidden="true" />,
                  onSelect: onMaterials,
                },
              ]
            : []),
          {
            ...(!alternateMode &&
              !onMaterials && { section: t('scenario.editor.projectMenuWorkspace') }),
            label: t('scenario.editor.keyboardTitle'),
            icon: <Keyboard size={16} aria-hidden="true" />,
            opensDialog: true,
            onSelect: () => setShortcutsOpen(true),
            after: <InteractionSwitches mode="scenario" menu />,
          },
          {
            section: t('scenario.editor.projectMenuManage'),
            label: t('scenario.editor.guideDuplicate'),
            disabled,
            icon: <Copy size={16} aria-hidden="true" />,
            onSelect: copy,
          },
          {
            label: t('scenario.editor.guideDelete'),
            disabled,
            icon: <Trash2 size={16} aria-hidden="true" />,
            danger: true,
            dividerBefore: false,
            opensDialog: true,
            onSelect: () => setConfirmDelete(true),
          },
        ]}
      />
      {shortcutsOpen && <GuideShortcutDialog t={t} onClose={closeShortcuts} />}
      <ProductConfirmDialog
        isOpen={confirmDelete}
        isLoading={disabled}
        title={t('scenario.editor.guideDelete')}
        message={t('scenario.editor.guideDeleteMessage')}
        confirmText={t('common.actions.delete')}
        cancelText={t('common.actions.cancel')}
        onCancel={cancelDelete}
        onConfirm={confirm}
      />
    </div>
  );
}
