import { useState, type CSSProperties } from 'react';
import { AlertCircle } from 'lucide-react';
import { translate } from '../../../../platform/i18n';
import { CompactSegmentedSelector } from '../../../compact-inspector-controls/control-renderers';
import { getEditorPreviewFrameClassName } from '../helpers';
import { PresetEditorPreviewStage, type PreviewBackdrop } from '../../preview-stage';
import type { EditorState } from '../types';

type BorderPreviewMode = 'border' | 'blur' | 'focus';

function getBlurOverlayStyle(state: EditorState, backdrop: PreviewBackdrop): CSSProperties {
  const { amount, blurType } = state.effects.blur;
  if (blurType === 'solid') {
    return {
      background: backdrop === 'dark' ? 'rgba(24, 24, 27, 0.92)' : 'rgba(148, 163, 184, 0.92)',
    };
  }
  if (blurType === 'distortion') {
    const blurPx = Math.max(1, Math.round(amount * 0.55));
    return {
      backdropFilter: `blur(${blurPx}px) contrast(1.18)`,
      background:
        'repeating-linear-gradient(125deg, rgba(255,255,255,0.16) 0 4px, rgba(0,0,0,0.08) 4px 8px)',
    };
  }
  return {
    backdropFilter: `blur(${amount}px)`,
    background: backdrop === 'dark' ? 'rgba(24, 24, 27, 0.24)' : 'rgba(255, 255, 255, 0.24)',
  };
}

export function EditorPreview({ state }: { state: EditorState }) {
  const [backdrop, setBackdrop] = useState<PreviewBackdrop>('light');
  const [previewMode, setPreviewMode] = useState<BorderPreviewMode>('border');
  const focusOpacity = Math.max(0, Math.min(1, state.effects.focus.opacity));
  const focusBlur = Math.max(0, state.effects.focus.blurAmount);

  return (
    <PresetEditorPreviewStage
      backdrop={backdrop}
      controls={
        <CompactSegmentedSelector<BorderPreviewMode>
          ariaLabel={translate('highlighter.editor.effectsSection')}
          columns={3}
          onChange={setPreviewMode}
          options={[
            { label: translate('content.interactiveFrame.effectBorder'), value: 'border' },
            { label: translate('content.interactiveFrame.effectBlur'), value: 'blur' },
            { label: translate('content.interactiveFrame.effectFocus'), value: 'focus' },
          ]}
          value={previewMode}
        />
      }
      dataUi="shared.border-preset-editor.preview"
      footer={
        state.cssError ? (
          <div className="flex items-start gap-1.5" role="alert">
            <AlertCircle
              size={12}
              className="mt-0.5 flex-shrink-0 text-[var(--sniptale-color-danger)]"
            />
            <p className="text-xs leading-tight text-[var(--sniptale-color-danger)]">
              {state.cssError}
            </p>
          </div>
        ) : null
      }
      onBackdropChange={setBackdrop}
      stageClassName={`p-3 ${getEditorPreviewFrameClassName(state.cssError)}`}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-3 flex flex-col justify-between opacity-35"
        style={
          previewMode === 'focus' && focusBlur > 0
            ? { filter: `blur(${Math.min(focusBlur * 0.4, 8)}px)` }
            : undefined
        }
      >
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-12 rounded-sm bg-current opacity-40" />
          <span className="h-2.5 w-20 rounded-sm bg-current opacity-25" />
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="h-2 w-24 rounded-sm bg-current opacity-25" />
          <span className="h-2 w-10 rounded-sm bg-current opacity-35" />
        </div>
      </div>
      <div
        aria-hidden="true"
        className={[
          'relative z-[1] flex h-[84px] w-[148px] items-center overflow-hidden rounded-[6px] px-3 py-2',
          backdrop === 'dark' ? 'bg-[#27272a]/90 text-[#e4e4e7]' : 'bg-white/95 text-[#334155]',
        ].join(' ')}
        data-ui="shared.border-preset-editor.preview-target"
        style={{ borderRadius: `${state.radius}px` }}
      >
        <p className="m-0 line-clamp-3 select-none text-[11px] leading-4 opacity-85">
          {translate('highlighter.editor.previewSampleText')}
        </p>
      </div>
      {previewMode === 'focus' ? (
        <div
          aria-hidden="true"
          className={[
            'pointer-events-none absolute left-1/2 top-1/2 z-[2]',
            'h-[84px] w-[148px] -translate-x-1/2 -translate-y-1/2',
          ].join(' ')}
          data-preview-effect="focus"
          style={{
            borderRadius: `${state.radius}px`,
            boxShadow: `0 0 0 9999px rgba(15, 23, 42, ${focusOpacity})`,
          }}
        />
      ) : null}
      {previewMode === 'blur' ? (
        <div
          aria-hidden="true"
          className={[
            'pointer-events-none absolute left-1/2 top-1/2 z-[2]',
            'h-[84px] w-[148px] -translate-x-1/2 -translate-y-1/2',
          ].join(' ')}
          data-preview-effect="blur"
          style={{
            borderRadius: `${state.radius}px`,
            ...getBlurOverlayStyle(state, backdrop),
          }}
        />
      ) : null}
      <div
        aria-hidden="true"
        data-preview-mode={previewMode}
        style={{
          ...state.previewStyle,
          height: '84px',
          width: '148px',
          ...(previewMode === 'focus' ? { background: 'transparent' } : {}),
        }}
        className={[
          'pointer-events-none absolute left-1/2 top-1/2 z-[3]',
          '-translate-x-1/2 -translate-y-1/2 transition-all duration-200',
        ].join(' ')}
      />
    </PresetEditorPreviewStage>
  );
}
