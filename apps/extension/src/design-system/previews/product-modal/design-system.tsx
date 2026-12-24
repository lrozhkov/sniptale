import { useState } from 'react';
import type { AppLocale } from '../../../platform/i18n';
import {
  DesignSystemFloatingPreviewFrame,
  DialogExample,
  designSystemPreview,
  type DesignSystemVariantPreview,
} from '../support/provider';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ProductInput } from '@sniptale/ui/product-form-controls';
import {
  ProductModal,
  ProductModalBody,
  ProductModalFooter,
  ProductModalHeader,
} from '@sniptale/ui/product-modal';
import { getProductPreviewCopy } from '../support/product';

function buildDefaultModalPreview(
  locale: AppLocale,
  copy: ReturnType<typeof getProductPreviewCopy>
) {
  return (
    <DesignSystemFloatingPreviewFrame minHeight={210}>
      <DialogExample locale={locale}>
        {(close) => (
          <ProductModal
            onClose={close}
            onKeyDown={(e) => {
              if (e.key === 'Escape') close();
            }}
            width="100%"
            maxWidth="420px"
            dialogClassName="sniptale-compact-workspace"
          >
            <ProductModalHeader onClose={close} title={copy.modalShellDefaultTitle} />
            <ProductModalBody>
              <div className="text-sm text-[var(--sniptale-color-text-secondary)]">
                {copy.modalShellDefaultBody}
              </div>
            </ProductModalBody>
            <ProductModalFooter compact>
              <ProductActionButton onClick={close} tone="secondary">
                {copy.cancel}
              </ProductActionButton>
              <ProductActionButton onClick={close} tone="primary">
                {copy.continue}
              </ProductActionButton>
            </ProductModalFooter>
          </ProductModal>
        )}
      </DialogExample>
    </DesignSystemFloatingPreviewFrame>
  );
}

function buildCompactModalPreview(
  locale: AppLocale,
  copy: ReturnType<typeof getProductPreviewCopy>
) {
  return (
    <DesignSystemFloatingPreviewFrame minHeight={220}>
      <DialogExample locale={locale}>
        {(close) => (
          <ProductModal
            onClose={close}
            onKeyDown={(e) => {
              if (e.key === 'Escape') close();
            }}
            width="100%"
            maxWidth="420px"
            dialogClassName="sniptale-compact-workspace"
          >
            <ProductModalHeader onClose={close} title={copy.modalShellCompactTitle} compact />
            <form
              onSubmit={(event) => {
                event.preventDefault();
                close();
              }}
            >
              <ProductModalBody compact>
                <ProductInput
                  required
                  pattern=".*\S.*"
                  defaultValue={copy.modalShellCompactValue}
                  aria-label={copy.modalShellCompactTitle}
                />
              </ProductModalBody>
              <ProductModalFooter compact>
                <ProductActionButton tone="secondary" compact onClick={close}>
                  {copy.cancel}
                </ProductActionButton>
                <ProductActionButton type="submit" tone="primary" compact>
                  {copy.save}
                </ProductActionButton>
              </ProductModalFooter>
            </form>
          </ProductModal>
        )}
      </DialogExample>
    </DesignSystemFloatingPreviewFrame>
  );
}

function LayoutChoice({ copy }: { copy: ReturnType<typeof getProductPreviewCopy> }) {
  const [grid, setGrid] = useState(true);
  return (
    <div className="flex w-full gap-2">
      <ProductActionButton
        tone="toggle"
        active={grid}
        aria-pressed={grid}
        onClick={() => setGrid(true)}
      >
        {copy.grid}
      </ProductActionButton>
      <ProductActionButton
        tone="toggle"
        active={!grid}
        aria-pressed={!grid}
        onClick={() => setGrid(false)}
      >
        {copy.list}
      </ProductActionButton>
    </div>
  );
}

function buildModalActionsPreview(copy: ReturnType<typeof getProductPreviewCopy>) {
  return {
    primary: (
      <DesignSystemFloatingPreviewFrame minHeight={112} className="justify-start">
        <div className="w-full">
          <ProductActionButton tone="primary">{copy.run}</ProductActionButton>
        </div>
      </DesignSystemFloatingPreviewFrame>
    ),
    secondary: (
      <DesignSystemFloatingPreviewFrame minHeight={112} className="justify-start">
        <div className="w-full">
          <ProductActionButton tone="secondary">{copy.cancel}</ProductActionButton>
        </div>
      </DesignSystemFloatingPreviewFrame>
    ),
    danger: (
      <DesignSystemFloatingPreviewFrame minHeight={112} className="justify-start">
        <div className="w-full">
          <ProductActionButton tone="danger">{copy.delete}</ProductActionButton>
        </div>
      </DesignSystemFloatingPreviewFrame>
    ),
    toggle: (
      <DesignSystemFloatingPreviewFrame minHeight={112} className="justify-start">
        <LayoutChoice copy={copy} />
      </DesignSystemFloatingPreviewFrame>
    ),
  };
}

export function buildProductModalPreviews(locale: AppLocale): DesignSystemVariantPreview[] {
  const copy = getProductPreviewCopy(locale);
  const modalActions = buildModalActionsPreview(copy);

  return [
    designSystemPreview(
      'product.ui.modal-shell',
      'default',
      buildDefaultModalPreview(locale, copy)
    ),
    designSystemPreview(
      'product.ui.modal-shell',
      'compact',
      buildCompactModalPreview(locale, copy)
    ),
    designSystemPreview('product.ui.modal-actions', 'primary', modalActions.primary),
    designSystemPreview('product.ui.modal-actions', 'secondary', modalActions.secondary),
    designSystemPreview('product.ui.modal-actions', 'danger', modalActions.danger),
    designSystemPreview('product.ui.modal-actions', 'toggle', modalActions.toggle),
  ];
}
