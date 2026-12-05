import type { AnnotationTemplateSource } from '@sniptale/runtime-contracts/highlighter/border-preset';
import { translate } from '../../../platform/i18n';
import { SegmentedRow } from '../../../ui/compact-inspector-controls';
import type { TemplateSourceHeaderControl } from './template-source';

export function TemplateSourceRow(props: { control: TemplateSourceHeaderControl }) {
  const label = translate('content.templateFork.sourceLabel');
  return (
    <div
      className="sniptale-settings-popover-source-row"
      data-ui="shared.annotation-template-source"
    >
      <SegmentedRow<AnnotationTemplateSource>
        ariaLabel={label}
        label={label}
        onChange={props.control.onChange}
        options={props.control.options.map((option) => ({
          label: option.label,
          value: option.value,
        }))}
        value={props.control.value}
      />
    </div>
  );
}
