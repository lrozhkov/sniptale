import { EditorIconButton } from '@sniptale/ui/editor-chrome';
import { Link2, Unlink2 } from 'lucide-react';
import { InspectorParameterRow } from './layout';
import { NumericValueField } from './numeric';
import { cx } from './shared';

type LinkProps = {
  locked: boolean;
  lockLabel: string;
  lockDataUi?: string;
  onToggleLock: () => void;
};

/** The owning tool decides which ratio to lock and how to constrain both axes. */
export function DimensionLink(props: LinkProps) {
  const Icon = props.locked ? Link2 : Unlink2;
  return (
    <EditorIconButton
      variant="property"
      title={props.lockLabel}
      active={props.locked}
      aria-pressed={props.locked}
      {...(props.lockDataUi ? { 'data-ui': props.lockDataUi } : {})}
      onClick={props.onToggleLock}
    >
      <Icon size={16} aria-hidden />
    </EditorIconButton>
  );
}

type DimensionProps = {
  width: number;
  height: number;
  maxWidth?: number | undefined;
  maxHeight?: number | undefined;
  widthLabel: string;
  heightLabel: string;
  widthInputDataUi?: string;
  heightInputDataUi?: string;
  onWidthChange: (value: number) => void;
  onHeightChange: (value: number) => void;
  dataUi?: string;
  dataSizePanelDimensions?: boolean;
  className?: string;
};

/** One pair of integer fields. Editing a draft never submits the other axis. */
export function LinkedDimensions(props: DimensionProps & LinkProps) {
  return (
    <div
      data-ui={props.dataUi}
      data-size-panel-dimensions={props.dataSizePanelDimensions ? '' : undefined}
      className={cx('sniptale-linked-dimensions', props.className)}
    >
      {(['width', 'height'] as const).map((axis) => {
        const width = axis === 'width';
        const label = width ? props.widthLabel : props.heightLabel;
        const id = width ? props.widthInputDataUi : props.heightInputDataUi;
        return (
          <InspectorParameterRow key={axis} label={label} {...(id ? { dataUi: id } : {})}>
            <NumericValueField
              label={label}
              className="!w-full"
              value={props[axis]}
              min={1}
              max={width ? props.maxWidth : props.maxHeight}
              precision={0}
              unit="px"
              normalizeValue={normalizeDimension}
              onPreviewValue={ignorePreview}
              onCommitValue={width ? props.onWidthChange : props.onHeightChange}
            />
          </InspectorParameterRow>
        );
      })}
      <div className="sniptale-dimension-link">
        <DimensionLink {...props} />
      </div>
    </div>
  );
}

function normalizeDimension(value: number) {
  return Math.max(1, Math.round(value));
}

function ignorePreview() {}
