import type { KeyboardEventHandler, ReactNode } from 'react';
import { ProductModal, ProductModalBody, ProductModalHeader } from '@sniptale/ui/product-modal';
import { translate } from '../../../platform/i18n';

interface GalleryModalFrameProps {
  title: ReactNode;
  description: string;
  maxWidthClassName: string;
  panelClassName?: string;
  onClose: () => void;
  labelledBy?: string;
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>;
  children: ReactNode;
}

export function GalleryModalFrame(props: GalleryModalFrameProps) {
  return (
    <ProductModal
      onClose={props.onClose}
      {...(props.labelledBy ? { labelledBy: props.labelledBy } : {})}
      {...(props.onKeyDown ? { onKeyDown: props.onKeyDown } : {})}
      maxHeight="calc(100vh - 40px)"
      scrollable
      dialogClassName={[
        'sniptale-compact-workspace gallery-library-modal',
        props.maxWidthClassName,
        props.panelClassName,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <ProductModalHeader
        compact
        title={props.title}
        onClose={props.onClose}
        closeTitle={translate('common.actions.close')}
      />
      <ProductModalBody compact className="sniptale-modal-scroll overflow-y-auto">
        <p className="text-sm leading-5 font-normal text-[var(--sniptale-color-text-secondary)]">
          {props.description}
        </p>
        {props.children}
      </ProductModalBody>
    </ProductModal>
  );
}
