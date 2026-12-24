import './drawer.css';
import { useEffect, useRef, useState } from 'react';
import { ProductInput } from '@sniptale/ui/product-form-controls';
import {
  useFormatMode,
  isEyedropperSessionActive,
} from '@sniptale/ui/color-selector/popover-state';
import type { Gradient, Paint } from '@sniptale/foundation/paint';
import { translate } from '../../../../../platform/i18n';
import type { GradientTemplateResources } from '../../../../../composition/gradient-preset-resources/use-gradient-preset-catalog';
import { usePickerPreferences } from '../../../../../composition/picker-preferences/use-picker-preferences';
import { PaintSelectorPopup } from '../../../../../ui/paint-selector/popup';
import { usePaintHistory } from '../../../../../ui/paint-selector/history';
import {
  usePaintModeState,
  type PaintModeDrafts,
} from '../../../../../ui/paint-selector/mode-state';
import { getOwnedFloatingInteractionLayers } from '@sniptale/ui/floating-interactions/ownership';
import { InspectorFieldClear } from '../../../../../ui/compact-inspector-controls/text-field';
import type { StoredGradientPreset } from '../../../../../composition/persistence/gradient-presets';
import { SettingsEditorDialog } from '../../../../section-surface';
import { settingsErrorClassName } from '../../../../section-surface/classes';
import type { SettingsEditorDialogControls } from '../../../../section-surface/editor-dialog';
import {
  resolveInitialFocusTarget,
  restoreFocusIfAvailable,
  trapTabKeyInContainers,
} from '../../../../section-surface/focus-trap';

function getOwnedLayers(ownerScope: HTMLElement | null): HTMLElement[] {
  if (!ownerScope) return [];
  const composedRoot = ownerScope.getRootNode();
  if (!(composedRoot instanceof Document || composedRoot instanceof ShadowRoot)) return [];
  return getOwnedFloatingInteractionLayers(ownerScope, composedRoot);
}

function fallbackGradient(): Gradient {
  return {
    angle: 135,
    interpolation: 'oklab',
    repeat: { enabled: false, span: 1 },
    stops: [
      { color: '#f97316ff', id: 'settings-gradient-start', midpoint: 0.5, position: 0 },
      { color: '#ec4899ff', id: 'settings-gradient-end', midpoint: 0.5, position: 1 },
    ],
    type: 'linear',
  };
}

type EditorProps = {
  resources: GradientTemplateResources;
  palette: readonly string[];
  onClose(): void;
  onSave(name: string, gradient: Gradient): Promise<boolean>;
  open: boolean;
  preset: StoredGradientPreset | null;
};

function PresetName(props: {
  name: string;
  onChange(name: string): void;
  onSubmit(): void;
  disabled: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const label = translate('settings.editor.presetName');
  return (
    <div className="sniptale-text-value" data-framed="">
      <ProductInput
        ref={input}
        className="h-7! min-h-7! rounded-[4px]! py-0!"
        aria-label={label}
        placeholder={label}
        maxLength={80}
        disabled={props.disabled}
        value={props.name}
        onChange={(event) => props.onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing && props.name.trim()) {
            event.preventDefault();
            props.onSubmit();
          }
        }}
      />
      {!props.disabled && props.name.length > 0 ? (
        <InspectorFieldClear label={label} target={input} />
      ) : null}
    </div>
  );
}

function useGradientSession(preset: StoredGradientPreset | null) {
  const [original] = useState<Paint>(() => ({
    kind: 'gradient',
    gradient: structuredClone(preset?.gradient ?? fallbackGradient()),
  }));
  const [draft, setDraft] = useState(original);
  const [selectedStopId, selectStop] = useState<string | null>(
    original.kind === 'gradient' ? (original.gradient.stops[0]?.id ?? null) : null
  );
  const modeDrafts = useRef<PaintModeDrafts>({});
  const history = usePaintHistory({
    modeDrafts,
    draft,
    open: true,
    selected: selectedStopId,
    preview: setDraft,
    select: selectStop,
  });
  const createId = () => crypto.randomUUID();
  const setMode = usePaintModeState({
    modeDrafts,
    createId,
    draft,
    externalValue: original,
    open: true,
    preview: history.preview,
    selectStop,
  });
  return { original, draft, selectedStopId, selectStop, history, createId, setMode };
}

function GradientPresetSession(props: EditorProps) {
  const initialName = props.preset?.name ?? '';
  const [name, setName] = useState(initialName);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const pending = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const dialogControlsRef = useRef<SettingsEditorDialogControls | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const active = document.activeElement;
    opener.current = active instanceof HTMLElement ? active : null;
    return () => {
      restoreFocusIfAvailable(opener.current);
    };
  }, []);
  const eyedropper = useRef(false);
  const [section, setSection] = useState<'paint' | 'templates'>('paint');
  const session = useGradientSession(props.preset);
  const preferences = usePickerPreferences();
  const format = useFormatMode();
  const hasUnsavedChanges =
    name !== initialName || JSON.stringify(session.draft) !== JSON.stringify(session.original);
  const canDismiss = () => !pending.current && !eyedropper.current && !isEyedropperSessionActive();
  const closeImmediately = () => {
    if (canDismiss()) props.onClose();
  };
  const requestClose = () => {
    if (canDismiss()) dialogControlsRef.current?.requestClose();
  };
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const dialog = root.current?.querySelector<HTMLElement>('[role="dialog"]') ?? root.current;
      if (!dialog) return;
      resolveInitialFocusTarget(dialog).focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      const dialogRoot = root.current?.closest<HTMLElement>('.sniptale-settings-editor-dialog');
      const discardDialog = dialogRoot?.querySelector<HTMLElement>('[role="alertdialog"]') ?? null;
      if (event.key === 'Escape') {
        if (!canDismiss()) return;
        if (discardDialog) {
          event.preventDefault();
          event.stopImmediatePropagation();
          dialogControlsRef.current?.handleEscape();
          return;
        }
        if (
          root.current?.querySelector(
            '[data-picker-local-layer], [aria-expanded="true"][aria-haspopup]'
          )
        )
          return;
        if (getOwnedLayers(root.current).length > 0) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        dialogControlsRef.current?.handleEscape();
        return;
      }
      if (event.key !== 'Tab') return;
      if (discardDialog) {
        trapTabKeyInContainers(event, [discardDialog], discardDialog, { stopPropagation: true });
        return;
      }
      const scope = dialogRoot ?? root.current;
      if (!scope) return;
      const ownedLayers = getOwnedLayers(root.current);
      trapTabKeyInContainers(event, [scope, ...ownedLayers], scope);
    };
    document.addEventListener('keydown', keyboard, true);
    return () => {
      document.removeEventListener('keydown', keyboard, true);
    };
  }, []);
  const save = async () => {
    if (!name.trim() || session.draft.kind !== 'gradient' || pending.current) return;
    pending.current = true;
    setSaving(true);
    setSaveFailed(false);
    try {
      if (await props.onSave(name.trim(), session.draft.gradient)) props.onClose();
      else setSaveFailed(true);
    } catch {
      // Keep the local draft available for retry after a refused write.
      setSaveFailed(true);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };
  const title = translate(
    props.preset ? 'settings.editor.gradients.editTitle' : 'settings.editor.gradients.addTitle'
  );
  return (
    <SettingsEditorDialog
      isOpen
      onClose={closeImmediately}
      closeDisabled={saving}
      hasUnsavedChanges={hasUnsavedChanges}
      controlsRef={dialogControlsRef}
      restoreFocus={false}
      role="presentation"
      dialogClassName="sniptale-settings-gradient-drawer"
      title={title}
      width="620px"
      maxWidth="calc(100vw - 24px)"
    >
      <div ref={root} className="flex h-full min-h-0 flex-1 flex-col" aria-busy={saving}>
        {saveFailed ? (
          <div role="alert" className={`${settingsErrorClassName} mx-4 mt-2`}>
            {translate('highlighter.paintPicker.saveError')}
          </div>
        ) : null}
        <fieldset
          disabled={saving}
          inert={saving}
          className="m-0 flex h-full max-h-[inherit] min-h-0 min-w-0 flex-1 flex-col border-0 p-0"
        >
          <PaintSelectorPopup
            resources={props.resources}
            allowedModes={['linear', 'radial', 'conic']}
            nameField={
              <PresetName
                name={name}
                onChange={(nextName) => {
                  setName(nextName);
                  setSaveFailed(false);
                }}
                onSubmit={() => void save()}
                disabled={saving}
              />
            }
            apply={() => void save()}
            applyLabel={translate('common.actions.save')}
            applyDisabled={saving || !name.trim()}
            showSaveTemplate={false}
            cancel={requestClose}
            createId={session.createId}
            draft={session.draft}
            original={session.original}
            catalogMode={preferences.catalogMode}
            onCatalogModeChange={preferences.setCatalogMode}
            compact={preferences.compact}
            onToggleCompact={() => preferences.setCompact(!preferences.compact)}
            history={session.history}
            formatMode={format.formatMode}
            onCycleFormatMode={format.cycleFormatMode}
            onEyedropperStateChange={(active) => {
              eyedropper.current = active;
            }}
            onModeChange={(mode) => {
              setSaveFailed(false);
              session.setMode(mode);
            }}
            palette={props.palette}
            preview={(next) => {
              setSaveFailed(false);
              session.history.preview(next);
            }}
            recentColors={preferences.recentColors}
            selectedStopId={session.selectedStopId}
            selectStop={session.selectStop}
            section={section}
            setSection={setSection}
            title={translate(
              props.preset
                ? 'settings.editor.gradients.editTitle'
                : 'settings.editor.gradients.addTitle'
            )}
          />
        </fieldset>
      </div>
    </SettingsEditorDialog>
  );
}

export function GradientPresetEditor(props: EditorProps) {
  return props.open ? <GradientPresetSession key={props.preset?.id ?? 'new'} {...props} /> : null;
}
