import { useRef, type ReactNode } from 'react';
import { InspectorFieldClear } from '../../compact-inspector-controls/text-field';
import { translate } from '../../../platform/i18n';
import { ProductInput } from '@sniptale/ui/product-form-controls';
import type { EditorState } from './types';
import { EditorPreview } from './sections/sample';
import { BorderStyleInspector } from './inspector';
import { PRESET_EDITOR_INSPECTOR_STYLE } from '../preview-stage';
import type { BorderVisualStylePatch } from '../../../features/highlighter/contracts';
import type { LinkedAnnotationTemplateOptions } from './inspector';

function applyEditorPatch(state: EditorState, patch: BorderVisualStylePatch) {
  if (patch.color !== undefined) state.setColor(patch.color);
  if (patch.fillPaint !== undefined) state.setFillPaint(patch.fillPaint);
  if (patch.effects !== undefined) state.setEffects(patch.effects);
  if (patch.radius !== undefined) state.setRadius(patch.radius);
  if (patch.shadow !== undefined) state.setShadow(patch.shadow);
  if (patch.style !== undefined) state.setStyle(patch.style);
  if (patch.width !== undefined) state.setWidth(patch.width);
  if (patch.inheritCustomCss !== undefined) state.setInheritCustomCss(patch.inheritCustomCss);
  if (patch.customCss !== undefined) state.setCustomCss(patch.customCss);
  if (patch.padding !== undefined) {
    state.setPadding((current) => ({ ...current, ...patch.padding }));
  }
}

export function BorderPresetEditorFields({
  linkedTemplateOptions,
  state,
  tagAssignment,
}: {
  linkedTemplateOptions?: LinkedAnnotationTemplateOptions;
  state: EditorState;
  tagAssignment?: ReactNode;
}) {
  const nameRef = useRef<HTMLInputElement>(null);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start gap-3">
        <div className="min-w-0">
          <label
            className={[
              'mb-1 block text-[13px] leading-[18px] font-normal',
              'text-[var(--sniptale-color-text-secondary)]',
            ].join(' ')}
          >
            {translate('highlighter.editor.nameLabel')}
          </label>
          <div className="sniptale-text-value" data-framed="">
            <ProductInput
              ref={nameRef}
              aria-label={translate('highlighter.editor.nameLabel')}
              type="text"
              value={state.name}
              onChange={(event) => state.setName(event.target.value)}
              placeholder={translate('highlighter.editor.namePlaceholder')}
            />
            {state.name.length > 0 ? (
              <InspectorFieldClear
                label={translate('highlighter.editor.nameLabel')}
                target={nameRef}
              />
            ) : null}
          </div>
        </div>
        {tagAssignment ? <div className="min-w-0">{tagAssignment}</div> : null}
      </div>
      <div
        className="grid grid-cols-[240px_minmax(0,1fr)] items-start gap-3"
        data-ui="shared.border-preset-editor.layout"
      >
        <EditorPreview state={state} />
        <div className="min-w-0" style={PRESET_EDITOR_INSPECTOR_STYLE}>
          <BorderStyleInspector
            cssDraft={state.customCss}
            cssError={state.cssError}
            cssTextareaHeight={state.textareaHeight}
            mode="preset-editor"
            onChange={(patch) => applyEditorPatch(state, patch)}
            onCssDraftChange={(customCss) => {
              state.setCustomCss(customCss);
              state.setInheritCustomCss(Boolean(customCss.trim()));
            }}
            onCssResizeStart={state.handleResizeStart}
            style={state}
            {...(linkedTemplateOptions ? { linkedTemplateOptions } : {})}
          />
        </div>
      </div>
    </div>
  );
}
