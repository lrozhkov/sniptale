import { useLayoutEffect, useRef, useState } from 'react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { translate } from '../../../platform/i18n';
import { LibraryPageButtons, libraryPageEvents } from '../../../ui/library-page-navigation';
import { libraryTargetUrl, type LibraryPage } from '../../library/actions/library-page';
import { useGalleryFavicon } from '../../library/use-gallery-favicon';

const pageIcons = { image: 'image-editor', scenario: 'guides-tours', archive: 'icon' } as const;

export function LibraryPageDialog(props: {
  page: LibraryPage;
  onExit: (destination: 'back' | 'close') => void;
}) {
  useGalleryFavicon(pageIcons[props.page.target.kind]);
  const dialog = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState(false);
  const [delayed, setDelayed] = useState(false);
  const onExit = useRef(props.onExit);
  onExit.current = props.onExit;

  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);

  useLayoutEffect(() => {
    const node = frame.current;
    if (!node) return;
    let active = true;
    const timeout = window.setTimeout(() => setDelayed(true), 10000);
    function ready() {
      window.clearTimeout(timeout);
      setReady(true);
      node?.focus({ preventScroll: true });
    }
    function exit(event: Event) {
      if (!active || event.target !== node) return;
      active = false;
      onExit.current(event.type === libraryPageEvents.back ? 'back' : 'close');
    }
    node.addEventListener(libraryPageEvents.ready, ready, { once: true });
    node.addEventListener(libraryPageEvents.back, exit);
    node.addEventListener(libraryPageEvents.close, exit);
    return () => {
      active = false;
      window.clearTimeout(timeout);
      node.removeEventListener(libraryPageEvents.ready, ready);
      node.removeEventListener(libraryPageEvents.back, exit);
      node.removeEventListener(libraryPageEvents.close, exit);
    };
  }, [attempt]);

  const title = translate(
    props.page.target.kind === 'image'
      ? 'shared.libraryPage.image'
      : props.page.target.kind === 'scenario'
        ? 'shared.libraryPage.scenario'
        : 'shared.libraryPage.archive'
  );
  return (
    <dialog
      ref={dialog}
      role="dialog"
      data-ui="gallery.libraryPage.dialog"
      aria-label={title}
      className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden border-0
        bg-[var(--sniptale-color-surface-panel)] p-0 text-[var(--sniptale-color-text-primary)] outline-none"
      onCancel={(event) => event.preventDefault()}
    >
      <iframe
        key={attempt}
        ref={frame}
        title={title}
        className="block h-full w-full border-0"
        data-library-page={props.page.target.kind}
        data-library-back={props.page.previewId ? 'true' : undefined}
        src={libraryTargetUrl(props.page.target)}
      />
      {!ready ? (
        <div className="absolute left-3 top-3 flex items-center gap-2">
          <LibraryPageButtons
            back={Boolean(props.page.previewId)}
            disabled={false}
            onExit={props.onExit}
          />
          {delayed ? (
            <ProductActionButton
              compact
              type="button"
              tone="secondary"
              onClick={() => {
                setDelayed(false);
                setAttempt((previous) => previous + 1);
              }}
            >
              {translate('shared.libraryPage.retry')}
            </ProductActionButton>
          ) : null}
        </div>
      ) : null}
    </dialog>
  );
}
