import type { CSSProperties, ReactNode } from 'react';
import { Eye } from 'lucide-react';
import { translate } from '../../platform/i18n';
import { CompactSegmentedSelector } from '../compact-inspector-controls/control-renderers';
import './preset-editor.css';

export const PRESET_EDITOR_DIALOG_WIDTH = '720px';

export const PRESET_EDITOR_INSPECTOR_STYLE = {
  '--sniptale-parameter-label-width': '156px',
  '--sniptale-parameter-value-width': '252px',
  '--sniptale-parameter-row-height': '32px',
} as CSSProperties;

export type PreviewBackdrop = 'light' | 'dark';

export interface PreviewFramePreset {
  readonly borderColor: string;
  readonly borderWidth: number;
  readonly fillColor: string;
  readonly fillOpacity: number;
  readonly id: string;
}

export const PREVIEW_FRAME_SWATCHES: readonly PreviewFramePreset[] = [
  {
    borderColor: '#f97316',
    borderWidth: 4,
    fillColor: '#fff7ed',
    fillOpacity: 0.18,
    id: 'orange',
  },
  {
    borderColor: '#2563eb',
    borderWidth: 4,
    fillColor: '#eff6ff',
    fillOpacity: 0.18,
    id: 'blue',
  },
  {
    borderColor: '#16a34a',
    borderWidth: 4,
    fillColor: '#f0fdf4',
    fillOpacity: 0.18,
    id: 'green',
  },
  {
    borderColor: '#111827',
    borderWidth: 4,
    fillColor: '#e2e8f0',
    fillOpacity: 0.22,
    id: 'slate',
  },
] as const;

function getPreviewBackdropClasses(backdrop: PreviewBackdrop): string {
  return backdrop === 'dark' ? 'bg-[#18181b] text-[#e4e4e7]' : 'bg-[#f8fafc] text-[#334155]';
}

export function PresetEditorPreviewStage(props: {
  backdrop: PreviewBackdrop;
  children: ReactNode;
  controls?: ReactNode;
  dataUi?: string;
  footer?: ReactNode;
  onBackdropChange: (backdrop: PreviewBackdrop) => void;
  stageClassName?: string;
}) {
  return (
    <div
      className="sticky top-0 flex w-[240px] flex-shrink-0 flex-col gap-2 self-start"
      data-preview-backdrop={props.backdrop}
      data-ui={props.dataUi ?? 'shared.preset-editor.preview-stage'}
    >
      <div
        className={[
          'flex items-center gap-1.5 text-[12px] leading-4 font-medium',
          'text-[var(--sniptale-color-text-secondary)]',
        ].join(' ')}
      >
        <Eye aria-hidden="true" size={13} />
        <span>{translate('highlighter.editor.previewLabel')}</span>
      </div>
      <div
        className={[
          'relative flex h-[184px] w-[240px] items-center justify-center overflow-hidden rounded-[8px]',
          'border border-solid border-[var(--sniptale-color-border-soft)] transition-colors',
          getPreviewBackdropClasses(props.backdrop),
          props.stageClassName ?? '',
        ].join(' ')}
        data-ui="shared.preset-editor.preview-canvas"
      >
        {props.children}
      </div>
      <div className="grid gap-2" data-ui="shared.preset-editor.preview-controls">
        <CompactSegmentedSelector<PreviewBackdrop>
          ariaLabel={translate('highlighter.editor.previewLabel')}
          columns={2}
          onChange={props.onBackdropChange}
          options={[
            { label: translate('highlighter.editor.previewBackdropLight'), value: 'light' },
            { label: translate('highlighter.editor.previewBackdropDark'), value: 'dark' },
          ]}
          value={props.backdrop}
        />
        {props.controls}
      </div>
      {props.footer}
    </div>
  );
}

export function PreviewFrameColorSwatches(props: {
  onSelect: (swatch: PreviewFramePreset) => void;
  selectedId: string;
}) {
  return (
    <div
      aria-label={translate('highlighter.editor.previewFrameColor')}
      className="flex items-center justify-between gap-2"
      data-ui="shared.preset-editor.preview-frame-swatches"
      role="group"
    >
      <span className="text-[12px] leading-4 text-[var(--sniptale-color-text-secondary)]">
        {translate('highlighter.editor.previewFrameColor')}
      </span>
      <div className="flex items-center gap-1.5">
        {PREVIEW_FRAME_SWATCHES.map((swatch) => {
          const active = swatch.id === props.selectedId;
          return (
            <button
              key={swatch.id}
              aria-label={swatch.borderColor}
              aria-pressed={active}
              className={[
                'h-5 w-5 cursor-pointer rounded-full border-2 border-solid transition-transform',
                active
                  ? 'border-[var(--sniptale-color-text-primary)] scale-110'
                  : 'border-[var(--sniptale-color-border-soft)] hover:scale-105',
              ].join(' ')}
              data-preview-frame-swatch={swatch.id}
              onClick={() => props.onSelect(swatch)}
              style={{ backgroundColor: swatch.borderColor }}
              title={swatch.borderColor}
              type="button"
            />
          );
        })}
      </div>
    </div>
  );
}
