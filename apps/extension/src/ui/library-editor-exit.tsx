import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { resolveThemeSafePortalTarget } from '@sniptale/ui/theme/safe-portal';
import {
  ProductModal,
  ProductModalBody,
  ProductModalFooter,
  ProductModalHeader,
} from '@sniptale/ui/product-modal';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { translate } from '../platform/i18n';
import { LibraryPageNavigation } from './library-page-navigation';

type Choice = 'cancel' | 'discard' | 'save';
type Prompt = { reason: 'manual' | 'failed'; choose: (choice: Choice) => void };

/** Both editors keep the same exit request pending while the user decides about unsaved edits. */
export function LibraryEditorExit(props: {
  disabled: boolean;
  confirmSave: () => boolean;
  prepareExit: () => Promise<boolean>;
}) {
  const [prompt, setPrompt] = useState<Prompt>();
  const active = useRef(false);
  const latest = useRef(props);
  latest.current = props;
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useLayoutEffect(() => () => prompt?.choose('cancel'), [prompt]);

  const available = () => active.current && !latest.current.disabled;
  const ask = async (reason: Prompt['reason']) => {
    const choice = await new Promise<Choice>((choose) => setPrompt({ reason, choose }));
    if (active.current) setPrompt(undefined);
    return available() ? choice : 'cancel';
  };
  const prepareExit = async () => {
    if (latest.current.confirmSave()) {
      const choice = await ask('manual');
      if (choice !== 'save') return choice === 'discard';
    }
    if (!available()) return false;
    const saved = await latest.current.prepareExit().catch(() => false);
    if (!available()) return false;
    return saved || (await ask('failed')) === 'discard';
  };
  return (
    <>
      <LibraryPageNavigation disabled={props.disabled} prepareExit={prepareExit} />
      {prompt &&
        createPortal(
          <ExitChoice {...prompt} disabled={props.disabled} />,
          resolveThemeSafePortalTarget(null)
        )}
    </>
  );
}

function ExitChoice({ reason, choose, disabled }: Prompt & { disabled: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const messageId = useId();
  const stay = () => choose('cancel');
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    cancel.current?.focus({ preventScroll: true });
    return () => node?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      role="alertdialog"
      aria-labelledby={titleId}
      aria-describedby={messageId}
      className="m-0 h-dvh max-h-none w-screen max-w-none border-0 bg-transparent p-0"
      onCancel={(event) => {
        event.preventDefault();
        stay();
      }}
    >
      <ProductModal
        dialogClassName="sniptale-compact-workspace"
        role="presentation"
        onClose={stay}
        width="min(520px, calc(100vw - 32px))"
      >
        <ProductModalHeader
          compact
          title={
            <span id={titleId}>
              {translate(
                reason === 'manual'
                  ? 'shared.libraryExit.saveTitle'
                  : 'shared.libraryExit.failureTitle'
              )}
            </span>
          }
          onClose={stay}
          closeTitle={translate('common.actions.close')}
        />
        <ProductModalBody compact>
          <p id={messageId} className="text-sm text-[var(--sniptale-color-text-secondary)]">
            {translate(
              reason === 'manual'
                ? 'shared.libraryExit.saveMessage'
                : 'shared.libraryExit.failureMessage'
            )}
          </p>
        </ProductModalBody>
        <ProductModalFooter compact className="flex-wrap">
          <ProductActionButton ref={cancel} compact tone="secondary" onClick={stay}>
            {translate('common.actions.cancel')}
          </ProductActionButton>
          <ProductActionButton
            compact
            tone="danger"
            disabled={disabled}
            onClick={() => choose('discard')}
          >
            {translate('shared.libraryExit.discardAction')}
          </ProductActionButton>
          {reason === 'manual' && (
            <ProductActionButton
              compact
              tone="primary"
              disabled={disabled}
              onClick={() => choose('save')}
            >
              {translate('shared.libraryExit.saveAction')}
            </ProductActionButton>
          )}
        </ProductModalFooter>
      </ProductModal>
    </dialog>
  );
}
