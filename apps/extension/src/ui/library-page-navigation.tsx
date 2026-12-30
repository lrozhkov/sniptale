import { ArrowLeft, X } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { translate } from '../platform/i18n';
import { isGallerySenderUrl } from '../platform/navigation/extension-pages/sender-url';

export const libraryPageEvents = {
  ready: 'sniptale-library-ready',
  back: 'sniptale-library-back',
  close: 'sniptale-library-close',
} as const;

// Only a direct, same-extension child can address its host element. No global
// message listener, caller-supplied URL, or navigation option in a copied link.
function libraryFrame(): Element | null {
  try {
    if (window.parent === window || window.parent !== window.top) return null;
    const frame = window.frameElement;
    return frame?.hasAttribute('data-library-page') &&
      isGallerySenderUrl(window.parent.location.href)
      ? frame
      : null;
  } catch {
    return null;
  }
}

export function isLibraryPage(): boolean {
  return libraryFrame() !== null;
}

let releasePage: (() => void) | undefined;

export function registerLibraryPageCleanup(cleanup: () => void): void {
  if (isLibraryPage()) releasePage = cleanup;
}

export function LibraryPageButtons(props: {
  back: boolean;
  disabled: boolean;
  onExit: (destination: 'back' | 'close') => void;
}) {
  return (
    <div className="flex shrink-0 items-center gap-1" data-ui="library.page.navigation">
      {props.back ? (
        <ProductActionButton
          compact
          type="button"
          className="h-8 w-8 !p-0"
          tone="secondary"
          data-ui="library.page.back"
          aria-label={translate('shared.libraryPage.back')}
          title={translate('shared.libraryPage.back')}
          disabled={props.disabled}
          onClick={() => props.onExit('back')}
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        </ProductActionButton>
      ) : null}
      <ProductActionButton
        compact
        type="button"
        className="h-8 w-8 !p-0"
        tone="secondary"
        data-ui="library.page.close"
        aria-label={translate('shared.libraryPage.close')}
        title={translate('shared.libraryPage.close')}
        disabled={props.disabled}
        onClick={() => props.onExit('close')}
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </ProductActionButton>
    </div>
  );
}

export function LibraryPageNavigation(props: {
  prepareExit?: (() => Promise<boolean>) | undefined;
  disabled?: boolean | undefined;
}) {
  const frame = libraryFrame();
  const running = useRef(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    frame?.dispatchEvent(new Event(libraryPageEvents.ready));
  }, [frame]);
  if (!frame) return null;

  async function exit(destination: 'back' | 'close') {
    if (props.disabled || running.current) return;
    running.current = true;
    setPending(true);
    setFailed(false);
    try {
      if (props.prepareExit && !(await props.prepareExit())) return;
      if (!frame || frame !== libraryFrame() || !frame.isConnected) return;
      releasePage?.();
      frame.dispatchEvent(new Event(libraryPageEvents[destination]));
    } catch {
      setFailed(true);
    } finally {
      running.current = false;
      setPending(false);
    }
  }

  return (
    <>
      <LibraryPageButtons
        back={frame.hasAttribute('data-library-back')}
        disabled={pending || Boolean(props.disabled)}
        onExit={(destination) => void exit(destination)}
      />
      {failed ? <span role="alert">{translate('shared.libraryPage.failure')}</span> : null}
    </>
  );
}
