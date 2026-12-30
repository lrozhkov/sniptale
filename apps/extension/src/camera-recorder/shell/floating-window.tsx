import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { PictureInPicture2 } from 'lucide-react';
import { translate } from '../../platform/i18n';
import { CameraWindowButton } from './button';

type RequestPiPWindow = DocumentPictureInPicture['requestWindow'];

function getDocumentPiPOpener(): RequestPiPWindow | undefined {
  const api: Partial<DocumentPictureInPicture> | undefined = window.documentPictureInPicture;
  const requestWindow = api?.requestWindow;
  if (typeof requestWindow !== 'function') return undefined;
  return (options) => requestWindow.call(api, options);
}

const rootAttributes = ['data-theme', 'data-ui-platform', 'lang', 'dir', 'class', 'style'];

function copyRecordingAppearance(target: HTMLElement) {
  for (const attribute of rootAttributes) {
    const value = document.documentElement.getAttribute(attribute);
    if (value === null) target.removeAttribute(attribute);
    else target.setAttribute(attribute, value);
  }
}

/** Keeps one React surface alive while its DOM moves into an always-on-top window. */
export function FloatingRecordingWindow({ children }: { children: ReactNode }) {
  const [container] = useState(() => {
    const element = document.createElement('div');
    element.dataset['recordingSurface'] = '';
    return element;
  });
  const dock = useRef<HTMLDivElement>(null);
  const pip = useRef<Window | null>(null);
  const floatButton = useRef<HTMLButtonElement>(null);
  const opening = useRef(false);
  const active = useRef(true);
  const [floating, setFloating] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);

  useLayoutEffect(() => {
    dock.current?.append(container);
    return () => container.remove();
  }, [container]);

  useLayoutEffect(() => {
    const next = pip.current;
    if (!floating || !next) return;
    const sync = () => {
      if (next === pip.current && !next.closed)
        copyRecordingAppearance(next.document.documentElement);
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributeFilter: rootAttributes });
    return () => observer.disconnect();
  }, [floating]);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      pip.current?.close();
      pip.current = null;
    };
  }, []);

  const open = () => {
    if (opening.current || pip.current) return;
    const requestWindow = getDocumentPiPOpener();
    if (!requestWindow) return;
    opening.current = true;
    setPending(true);
    setError(false);
    // requestWindow must run in this user gesture, before any asynchronous work.
    void requestWindow({ width: 480, height: 640 })
      .then((next) => {
        if (!active.current || next.closed) {
          next.close();
          return;
        }
        pip.current = next;
        next.document.title = document.title;
        copyRecordingAppearance(next.document.documentElement);
        document.querySelectorAll('link[rel="stylesheet"], style').forEach((sheet) => {
          next.document.head.append(sheet.cloneNode(true));
        });
        next.document.body.style.margin = '0';
        next.document.body.append(container);
        container.dispatchEvent(new Event('sniptale-recording-surface-change'));
        setFloating(true);
        next.addEventListener(
          'pagehide',
          () => {
            if (pip.current !== next) return;
            pip.current = null;
            if (active.current) {
              dock.current?.append(container);
              container.dispatchEvent(new Event('sniptale-recording-surface-change'));
              floatButton.current?.focus({ preventScroll: true });
              setFloating(false);
            }
          },
          { once: true }
        );
      })
      .catch(() => {
        if (active.current) setError(true);
      })
      .finally(() => {
        opening.current = false;
        if (active.current) setPending(false);
      });
  };

  return (
    <>
      <div ref={dock} />
      {floating ? (
        <p className="p-3 text-sm text-[var(--sniptale-color-text-secondary)]">
          {translate('popup.video.teleprompterFloatingHint')}
        </p>
      ) : null}
      {createPortal(
        <div
          className={[
            'flex h-screen min-h-0 flex-col bg-[var(--sniptale-color-surface-canvas)]',
            'text-[var(--sniptale-color-text-primary)]',
          ].join(' ')}
        >
          <div className="shrink-0 p-3 pb-0">
            <CameraWindowButton
              ref={floatButton}
              icon={PictureInPicture2}
              label={translate(
                floating ? 'popup.video.teleprompterDock' : 'popup.video.teleprompterFloat'
              )}
              disabled={pending || (!floating && !getDocumentPiPOpener())}
              onClick={() => (floating ? pip.current?.close() : open())}
            />
            {!getDocumentPiPOpener() ? (
              <p role="status" className="my-2 text-sm">
                {translate('popup.video.teleprompterUnsupported')}
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="my-2 text-sm">
                {translate('popup.video.teleprompterFloatError')}
              </p>
            ) : null}
          </div>
          <div className="min-h-0 flex-1">{children}</div>
        </div>,
        container
      )}
    </>
  );
}
