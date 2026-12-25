import { ResourcePresetNameField } from '../preset-name-field';
import { useEffect, useId, useRef, useState } from 'react';
import { serializePaintToCss } from '@sniptale/foundation/paint';
import { ProductModalBody, ProductModalFooter } from '@sniptale/ui/product-modal';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import type { SurfaceStyle } from '@sniptale/runtime-contracts/highlighter/surface-style';
import { translate } from '../../../../../platform/i18n';
import { CompactPaintSelector } from '../../../../../ui/paint-selector';
import {
  canonicalizeSurfaceCss,
  projectCanonicalSurfaceCss,
} from '../../../../../features/highlighter/surface-style/surface-css';
import type { ManagedSurfaceStylePreset } from '../../../../../composition/persistence/surface-style-presets';
import { SettingsEditorDialog, settingsMetaLabelClassName } from '../../../../section-surface';
import { settingsErrorClassName } from '../../../../section-surface/classes';
import { SettingsDraftTextarea } from '../../../../section-surface/draft-textarea';

export function SurfaceStylePresetEditor(props: {
  onClose(): void;
  onSave(name: string, style: SurfaceStyle): Promise<boolean>;
  open: boolean;
  preset: ManagedSurfaceStylePreset | null;
}) {
  const [name, setName] = useState('');
  const nameRef = useRef<HTMLInputElement>(null);
  const [style, setStyle] = useState<SurfaceStyle | null>(null);
  const [initialSnapshot, setInitialSnapshot] = useState<{
    name: string;
    styleJson: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const cssInputId = useId();
  const cssErrorId = useId();
  const cssLabel = translate('content.callout.surfaceStyle.advancedCss');
  useEffect(() => {
    if (!props.open) return;
    const nextName = props.preset?.name ?? '';
    const nextStyle: SurfaceStyle = props.preset
      ? structuredClone(props.preset.style)
      : { fillPaint: { kind: 'solid', color: '#ffffffff' }, surfaceCss: '' };
    setName(nextName);
    setStyle(nextStyle);
    setSaveFailed(false);
    setInitialSnapshot({ name: nextName, styleJson: JSON.stringify(nextStyle) });
  }, [props.open, props.preset]);
  if (!style) return null;
  const hasUnsavedChanges =
    initialSnapshot !== null &&
    (name !== initialSnapshot.name || JSON.stringify(style) !== initialSnapshot.styleJson);
  const canonicalCss = canonicalizeSurfaceCss(style.surfaceCss);
  const save = async () => {
    if (!name.trim() || canonicalCss === null || saving) return;
    setSaving(true);
    setSaveFailed(false);
    try {
      const saved = await props.onSave(name.trim(), { ...style, surfaceCss: canonicalCss });
      if (saved) props.onClose();
      else setSaveFailed(true);
    } catch {
      setSaveFailed(true);
    } finally {
      setSaving(false);
    }
  };
  return (
    <SettingsEditorDialog
      isOpen={props.open}
      onClose={props.onClose}
      closeDisabled={saving}
      hasUnsavedChanges={hasUnsavedChanges}
      footerPlacement="content"
      width="480px"
      title={translate(
        props.preset
          ? 'settings.editor.surfaceStyles.editTitle'
          : 'settings.editor.surfaceStyles.addTitle'
      )}
    >
      {({ requestClose }) => (
        <>
          <ProductModalBody compact>
            <div className="grid gap-3">
              {saveFailed ? (
                <div role="alert" className={settingsErrorClassName}>
                  {translate('content.callout.surfaceStyle.saveError')}
                </div>
              ) : null}
              <div
                aria-hidden="true"
                className="h-14 w-full overflow-hidden rounded-[6px] border border-[var(--sniptale-color-border-soft)]"
                style={{
                  background: serializePaintToCss(style.fillPaint),
                  ...(canonicalCss ? (projectCanonicalSurfaceCss(canonicalCss) ?? {}) : {}),
                }}
              />
              <ResourcePresetNameField
                inputRef={nameRef}
                autoFocus
                value={name}
                disabled={saving}
                onChange={(nextName) => {
                  setName(nextName);
                  setSaveFailed(false);
                }}
                onKeyDown={(event) => {
                  if (
                    event.key === 'Enter' &&
                    !event.nativeEvent.isComposing &&
                    name.trim() &&
                    canonicalCss !== null
                  ) {
                    event.preventDefault();
                    void save();
                  }
                }}
              />
              <div className="[&_.sniptale-parameter-row]:!px-0">
                <CompactPaintSelector
                  disabled={saving}
                  label={translate('content.callout.surfaceStyle.paint')}
                  onChange={(fillPaint) => {
                    setStyle((current) => ({ ...current!, fillPaint }));
                    setSaveFailed(false);
                  }}
                  title={translate('content.callout.surfaceStyle.paint')}
                  value={style.fillPaint}
                />
              </div>
              <div className={`grid gap-1 ${settingsMetaLabelClassName}`}>
                <label htmlFor={cssInputId}>{cssLabel}</label>
                <SettingsDraftTextarea
                  id={cssInputId}
                  label={cssLabel}
                  disabled={saving}
                  invalid={canonicalCss === null}
                  aria-invalid={canonicalCss === null}
                  aria-describedby={canonicalCss === null ? cssErrorId : undefined}
                  maxLength={4000}
                  placeholder={cssLabel}
                  onChange={(event) => {
                    setStyle((current) => ({ ...current!, surfaceCss: event.target.value }));
                    setSaveFailed(false);
                  }}
                  rows={4}
                  value={style.surfaceCss}
                />
              </div>
              {canonicalCss === null ? (
                <p
                  id={cssErrorId}
                  role="alert"
                  className="text-xs text-[var(--sniptale-color-danger)]"
                >
                  {translate('content.callout.surfaceStyle.cssInvalid')}
                </p>
              ) : null}
            </div>
          </ProductModalBody>
          <ProductModalFooter compact>
            <ProductActionButton compact disabled={saving} onClick={requestClose} tone="secondary">
              {translate('common.actions.cancel')}
            </ProductActionButton>
            <ProductActionButton
              compact
              disabled={saving || !name.trim() || canonicalCss === null}
              onClick={() => void save()}
              tone="primary"
            >
              {translate('common.actions.save')}
            </ProductActionButton>
          </ProductModalFooter>
        </>
      )}
    </SettingsEditorDialog>
  );
}
