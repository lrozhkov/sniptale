import { ProductTextarea } from '@sniptale/ui/product-form-controls';
import { translate } from '../../../../platform/i18n';
import { TextWithOverflowHint } from '../../../compact-inspector-controls/overflow-hint';
import { editorResizeHandleClassName } from '../../constants';
import type { EditorState } from '../types';

export function EditorCustomCssField({ state }: { state: EditorState }) {
  const customCssHint = translate('highlighter.editor.customCssHint');
  return (
    <div>
      <div className="mb-1.5 flex items-baseline gap-2">
        <label className="block text-xs text-[var(--sniptale-color-text-secondary)]">
          {translate('highlighter.editor.customCssLabel')}
        </label>
        <TextWithOverflowHint
          className="truncate text-[11px] text-[var(--sniptale-color-text-dim)]"
          text={customCssHint}
        />
      </div>
      <div className="relative">
        <ProductTextarea
          value={state.customCss}
          onChange={(event) => {
            const nextValue = event.target.value;
            state.setCustomCss(nextValue);
            state.setInheritCustomCss(Boolean(nextValue.trim()));
          }}
          placeholder={translate('highlighter.editor.customCssPlaceholder')}
          style={{ height: `${state.textareaHeight}px` }}
          className="min-h-0! resize-none! font-mono!"
        />
        <div
          onMouseDown={state.handleResizeStart}
          style={{ cursor: 'ns-resize' }}
          className={editorResizeHandleClassName}
        />
      </div>
    </div>
  );
}
