import { useState } from 'react';
import { Camera, Image, Info, PanelTop, Zap } from 'lucide-react';
import { CategorizedInspector } from '@sniptale/ui/categorized-inspector';
import { createQuickActionAppearance } from '../../../../contracts/quick-action-appearance';
import { QuickActionHeaderSettings } from './appearance/header';
import { QuickActionBackgroundSettings } from './appearance/background';
import { QuickActionInformationSettings } from './appearance/information';
import { translate } from '../../../../platform/i18n';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ProductModalBody, ProductModalFooter } from '@sniptale/ui/product-modal';
import type { ViewportPreset } from '../../../../contracts/settings';
import {
  QuickActionsEditorIdentityFields,
  QuickActionsEditorPrimaryCaptureFields,
  QuickActionsEditorSecondaryCaptureFields,
} from './editor-fields';
import {
  QuickActionsEditorAdvancedOutputFields,
  QuickActionsEditorPrimaryOutputField,
  QuickActionsEditorToggleRow,
} from './editor-output';
import { type QuickActionsSectionState } from './controller';
import { SettingsEditorDialog } from '../../../section-surface';

type QuickActionsEditorSectionId = 'action' | 'capture' | 'header' | 'background' | 'information';

function resolveQuickActionsEditorTitle(isExisting: boolean) {
  return isExisting
    ? translate('settings.quickActions.editTitle')
    : translate('settings.quickActions.newTitle');
}

function QuickActionsEditorBody(props: {
  activeSectionRequest?: { id: QuickActionsEditorSectionId; token: number } | undefined;
  nameFocusToken: number;
  nameInvalid: boolean;
  state: QuickActionsSectionState;
  viewportPresets: ViewportPreset[] | undefined;
}) {
  const appearance = props.state.editForm?.appearance ?? createQuickActionAppearance();
  const onChange = (value: typeof appearance) => props.state.updateFormField('appearance', value);
  return (
    <ProductModalBody
      compact
      className="sniptale-settings-form flex flex-col overflow-hidden !space-y-0 !p-0"
    >
      <CategorizedInspector
        {...(props.activeSectionRequest === undefined
          ? {}
          : { activeSectionRequest: props.activeSectionRequest })}
        initialSection="action"
        scrollLayout="content"
        showSectionHeading
        singleTabStop
        ariaLabel={translate('settings.quickActions.appearanceNavigation')}
        dataUi="quick-action.appearance.inspector"
        sections={[
          { id: 'action', icon: Zap, label: translate('settings.quickActions.appearanceAction') },
          {
            id: 'capture',
            icon: Camera,
            label: translate('settings.quickActions.appearanceCapture'),
          },
          {
            id: 'header',
            icon: PanelTop,
            label: translate('settings.quickActions.appearanceHeader'),
          },
          {
            id: 'background',
            icon: Image,
            label: translate('settings.quickActions.appearanceBackground'),
          },
          {
            id: 'information',
            icon: Info,
            label: translate('settings.quickActions.appearanceInformation'),
          },
        ]}
        renderSection={(section) => {
          if (section === 'header')
            return <QuickActionHeaderSettings value={appearance} onChange={onChange} />;
          if (section === 'background')
            return <QuickActionBackgroundSettings value={appearance} onChange={onChange} />;
          if (section === 'information')
            return <QuickActionInformationSettings value={appearance} onChange={onChange} />;
          if (section === 'action') {
            return (
              <div className="sniptale-parameter-stack">
                <QuickActionsEditorIdentityFields
                  state={props.state}
                  nameInvalid={props.nameInvalid}
                  nameFocusToken={props.nameFocusToken}
                />
                <QuickActionsEditorPrimaryOutputField state={props.state} />
                <QuickActionsEditorToggleRow
                  state={props.state}
                  includeExitAfterCapture={props.state.editForm?.screenshotMode !== 'desktop'}
                />
              </div>
            );
          }
          const showAdvancedOutput = props.state.editForm?.afterCapture !== 'copy';
          return (
            <div className="space-y-3">
              <div className="sniptale-parameter-stack">
                <QuickActionsEditorPrimaryCaptureFields state={props.state} />
                <QuickActionsEditorSecondaryCaptureFields
                  state={props.state}
                  viewportPresets={props.viewportPresets}
                />
              </div>
              {showAdvancedOutput ? (
                <QuickActionsEditorAdvancedOutputFields state={props.state} />
              ) : null}
            </div>
          );
        }}
      />
    </ProductModalBody>
  );
}

function QuickActionsEditorDialog(props: {
  state: QuickActionsSectionState;
  viewportPresets: ViewportPreset[] | undefined;
}) {
  const { state, viewportPresets } = props;
  const editForm = state.editForm!;
  const [initialSnapshot] = useState(() => JSON.stringify(editForm));
  const [sectionRequest, setSectionRequest] = useState<
    { id: QuickActionsEditorSectionId; token: number } | undefined
  >(undefined);
  const [nameValidationAttempt, setNameValidationAttempt] = useState(0);
  const hasUnsavedChanges = JSON.stringify(editForm) !== initialSnapshot;
  const nameInvalid = nameValidationAttempt > 0 && !editForm.name.trim();
  const isExisting = state.actions.some((action) => action.id === state.editingId);
  const handleSave = () => {
    if (!editForm.name.trim()) {
      setNameValidationAttempt((current) => current + 1);
      setSectionRequest((current) => ({ id: 'action', token: (current?.token ?? 0) + 1 }));
    }
    void state.handleSaveEdit();
  };

  return (
    <SettingsEditorDialog
      isOpen
      title={resolveQuickActionsEditorTitle(isExisting)}
      onClose={state.handleCancelEdit}
      closeDisabled={state.isLoading}
      hasUnsavedChanges={hasUnsavedChanges}
      width="560px"
    >
      {({ requestClose }) => (
        <>
          <QuickActionsEditorBody
            activeSectionRequest={sectionRequest}
            nameFocusToken={nameValidationAttempt}
            nameInvalid={nameInvalid}
            state={state}
            viewportPresets={viewportPresets}
          />
          <QuickActionsEditorFooter state={state} onCancel={requestClose} onSave={handleSave} />
        </>
      )}
    </SettingsEditorDialog>
  );
}

export function QuickActionsEditor(props: {
  state: QuickActionsSectionState;
  viewportPresets: ViewportPreset[] | undefined;
}) {
  const { state, viewportPresets } = props;

  if (!state.editingId || !state.editForm) {
    return null;
  }

  return (
    <QuickActionsEditorDialog
      key={state.editingId}
      state={state}
      viewportPresets={viewportPresets}
    />
  );
}

function QuickActionsEditorFooter(props: {
  state: QuickActionsSectionState;
  onCancel: () => void;
  onSave: () => void;
}) {
  return (
    <ProductModalFooter compact>
      <ProductActionButton
        type="button"
        compact
        disabled={props.state.isLoading}
        onClick={props.onCancel}
        tone="secondary"
      >
        {translate('common.actions.cancel')}
      </ProductActionButton>
      <ProductActionButton
        type="button"
        compact
        disabled={props.state.isLoading}
        onClick={props.onSave}
        tone="primary"
      >
        {translate('common.actions.save')}
      </ProductActionButton>
    </ProductModalFooter>
  );
}
