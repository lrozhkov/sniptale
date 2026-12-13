import {
  ProductToolbarMenuItem,
  ProductToolbarMenuItemCopy,
} from '@sniptale/ui/product-menus/toolbar';
import type { VideoProject } from '../../../../features/video/project/types';
import { translate } from '../../../../platform/i18n';
import type { VideoEditorSelection } from '../../../contracts/selection';
import {
  describeIntervalEdit,
  matchesIntervalSource,
} from '../../../project/state/clip-timeline/interval-edit';
import { formatPreciseTime } from '../interaction-state/helpers';

export interface IntervalPreview {
  source: VideoProject;
  next: VideoProject | null;
  label: string;
  tracks: string;
  intervals: string[];
}

interface IntervalProps {
  project: VideoProject;
  selection: VideoEditorSelection;
  time: number;
  preview: IntervalPreview | undefined;
  onPreview: (preview: IntervalPreview) => void;
  onCancel: () => void;
  onApply: (source: VideoProject, next: VideoProject) => void;
}

export function IntervalCommands(props: IntervalProps) {
  const { project, selection, time, preview } = props;
  if (preview) {
    const { source, next } = preview;
    return (
      <>
        <div className="space-y-1 px-2 py-1 text-[13px] break-words">
          <strong>{preview.label}</strong>
          <div>{preview.tracks}</div>
          {preview.intervals.map((range, index) => (
            <div key={index} className="tabular-nums">
              {range}
            </div>
          ))}
          {!next ? <p>{translate('videoEditor.timeline.invalidInterval')}</p> : null}
        </div>
        <ProductToolbarMenuItem onClick={props.onCancel}>
          {translate('common.actions.cancel')}
        </ProductToolbarMenuItem>
        <ProductToolbarMenuItem
          disabled={!next || !matchesIntervalSource(source, project)}
          onClick={() =>
            next && matchesIntervalSource(source, project) && props.onApply(project, next)
          }
        >
          {translate('videoEditor.timeline.applyEdit')}
        </ProductToolbarMenuItem>
      </>
    );
  }
  return (['ripple', 'overwrite'] as const).map((mode) => {
    const plan = describeIntervalEdit(project, selection, mode, time);
    if (!plan) return null;
    const label = translate(
      mode === 'ripple'
        ? 'videoEditor.timeline.rippleDelete'
        : 'videoEditor.timeline.overwriteAtPlayhead'
    );
    const tracks = plan.rows.map((row) => row.name).join(' · ');
    return (
      <ProductToolbarMenuItem
        key={mode}
        disabled={plan.locked}
        onClick={() =>
          props.onPreview({
            label,
            tracks,
            source: project,
            next: plan.prepare(),
            intervals: plan.ranges.map(
              ({ startTime, endTime }) =>
                `${formatPreciseTime(startTime)} – ${formatPreciseTime(endTime)}`
            ),
          })
        }
      >
        <ProductToolbarMenuItemCopy
          label={label}
          hint={plan.locked ? translate('videoEditor.timeline.clipLockedTitle') : undefined}
          showHintInCompact
        />
      </ProductToolbarMenuItem>
    );
  });
}
