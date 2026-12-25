import { useId } from 'react';
import type { ScenarioCaptureMetadataView } from './types';
import { translate } from '../../../platform/i18n';
import { ProductModal, ProductModalBody, ProductModalHeader } from '@sniptale/ui/product-modal';
import { buildMetadataSections } from './sections';
import { ScenarioMetadataSectionView } from './section';
export type { ScenarioCaptureMetadataView } from './types';

export function ScenarioCaptureMetadataDialog(props: {
  onClose: () => void;
  stepTitle?: string;
  view: ScenarioCaptureMetadataView;
}) {
  const titleId = useId();
  const title = props.stepTitle || translate('scenario.common.metadata.title');
  return (
    <ProductModal
      maxWidth="720px"
      onClose={props.onClose}
      scrollable
      dialogClassName="sniptale-compact-workspace"
      labelledBy={titleId}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault();
          props.onClose();
        }
      }}
    >
      <ProductModalHeader
        title={<span id={titleId}>{title}</span>}
        closeTitle={translate('common.actions.close')}
        onClose={props.onClose}
      />
      <ProductModalBody className="grid gap-3">
        {buildMetadataSections(props.view).map((section) => (
          <ScenarioMetadataSectionView
            key={section.title}
            items={section.items}
            title={section.title}
          />
        ))}
      </ProductModalBody>
    </ProductModal>
  );
}
