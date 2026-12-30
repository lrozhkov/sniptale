import { useCallback, useEffect, useRef, useState } from 'react';
import { Server } from 'lucide-react';
import { ProductInput } from '@sniptale/ui/product-form-controls';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { browserPermissions } from '@sniptale/platform/browser/permissions';
import { renderHttpsOriginSchema } from '@sniptale/runtime-contracts/video/render-server';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import {
  renderServerPermission,
  type ServerAction,
  type ServerConnection,
} from '../../contracts/native-app/render';
import {
  createRuntimeMessagingTransport,
  type RuntimeMessagingTransport,
} from '../../platform/runtime-messaging';
import { translate } from '../../platform/i18n';

type Props = {
  messaging?: Pick<RuntimeMessagingTransport, 'sendRuntimeMessage'>;
  onVerified?: (binding: string | undefined, httpsOrigin?: string) => void;
};

function externalOrigin(value: string) {
  const result = renderHttpsOriginSchema.safeParse(value.replace(/\/$/, ''));
  return result.success ? result.data : undefined;
}
const empty: ServerConnection = { state: 'unconfigured' };

function Settings({
  messaging,
  onVerified,
}: Required<Pick<Props, 'messaging'>> & Pick<Props, 'onVerified'>) {
  const [current, setCurrent] = useState<ServerConnection>(empty);
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState(false);
  const [external, setExternal] = useState(false);
  const [allowed, setAllowed] = useState<string>();
  const address =
    current.state === 'unconfigured'
      ? external
        ? externalOrigin(draft)
        : undefined
      : current.httpsOrigin;
  const permission =
    current.state === 'unconfigured' && external && !address
      ? undefined
      : renderServerPermission(address);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const sequence = useRef(0);
  const prompt = useRef<string | undefined>(undefined);

  const send = useCallback(
    async (action: ServerAction) => {
      const reply = await messaging.sendRuntimeMessage({
        type: MessageType.RENDER_SERVER,
        requestId: crypto.randomUUID(),
        action,
      });
      if (!reply.success) throw new Error(reply.error);
      if (!('connection' in reply)) throw new Error('offline');
      return reply.connection;
    },
    [messaging]
  );
  const show = useCallback(
    (value: ServerConnection) => {
      setCurrent(value);
      prompt.current = value.state === 'pairing' ? value.binding : undefined;
      if (value.state !== 'unconfigured') {
        setDraft(value.httpsOrigin ?? String(value.port));
        setExternal(!!value.httpsOrigin);
      }
      if (value.state === 'connected' && value.httpsOrigin)
        onVerified?.(value.binding, value.httpsOrigin);
      else onVerified?.(value.state === 'connected' ? value.binding : undefined);
    },
    [onVerified]
  );

  // A new comparison can expire while an older installation is still configured.
  // Read that installation again. Only the next live probe can make it usable.
  const restore = useCallback(
    async (visible: () => boolean) => {
      const saved = await send({ op: 'connection' }).catch(() => undefined);
      if (!visible()) return;
      if (saved?.state === 'configured') {
        show(saved);
        setEditing(false);
      } else {
        show(empty);
        setEditing(true);
      }
    },
    [send, show]
  );

  const perform = useCallback(
    async (action: ServerAction, requestAccess?: string) => {
      const id = ++sequence.current;
      const visible = () => sequence.current === id;
      const checking = action.op === 'connection' || action.op === 'probe';
      if (!checking) {
        setBusy(true);
        setProblem(undefined);
        onVerified?.(undefined);
      }
      try {
        if (requestAccess) {
          const accepted = await browserPermissions.request({ origins: [requestAccess] });
          if (!visible()) return;
          if (!accepted) throw new Error('denied');
          setAllowed(requestAccess);
        }
        const response = await send(action);
        if (!visible()) {
          if (response.state === 'pairing')
            void send({ op: 'decline', binding: response.binding }).catch(() => undefined);
          return;
        }
        show(response);
        if (!checking) {
          setEditing(false);
          if (response.state === 'unconfigured') {
            setDraft('');
            setExternal(false);
          }
        }
        if (response.state === 'configured') {
          const active = await send({ op: 'probe' });
          if (visible()) show(active);
        }
        if (visible()) setProblem(undefined);
      } catch (error) {
        if (!visible()) return;
        const code = error instanceof Error ? error.message : '';
        if (action.op === 'approve' || action.op === 'decline' || code === 'stale') {
          await restore(visible);
          if (!visible()) return;
        } else if (checking) {
          onVerified?.(undefined);
          setCurrent((value) =>
            value.state === 'connected' || value.state === 'configured'
              ? { ...value, state: 'offline' }
              : value
          );
        }
        setProblem(
          translate(
            code === 'denied'
              ? 'common.renderServer.denied'
              : code === 'busy'
                ? 'common.renderServer.busy'
                : code === 'stale'
                  ? 'common.renderServer.stale'
                  : 'common.renderServer.offline'
          )
        );
      } finally {
        if (visible()) setBusy(false);
      }
    },
    [send, show, onVerified, restore]
  );

  const dismiss = useCallback(() => {
    sequence.current++;
    const binding = prompt.current;
    prompt.current = undefined;
    if (binding) void send({ op: 'decline', binding }).catch(() => undefined);
  }, [send]);

  useEffect(() => {
    void perform({ op: 'connection' });
    return dismiss;
  }, [perform, dismiss]);

  useEffect(() => {
    let live = true;
    setAllowed(undefined);
    if (!permission) return;
    void browserPermissions
      .contains({ origins: [permission] })
      .then((value) => {
        if (live && value) setAllowed(permission);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [permission]);

  useEffect(() => {
    if (busy || editing) return;
    if (current.state === 'pairing') {
      const timer = setTimeout(
        () => {
          const id = ++sequence.current;
          const visible = () => sequence.current === id;
          setProblem(translate('common.renderServer.expired'));
          void restore(visible);
        },
        Math.max(0, current.expiresAt - Date.now())
      );
      return () => clearTimeout(timer);
    }
    if (current.state === 'unconfigured') return;
    const timer = setTimeout(() => void perform({ op: 'probe' }), 5000);
    return () => clearTimeout(timer);
  }, [busy, current, editing, perform, restore]);

  function pair() {
    const request = allowed === permission ? undefined : permission;
    if (external) {
      if (!address) {
        setProblem(translate('common.renderServer.invalidAddress'));
        return;
      }
      void perform({ op: 'pair', httpsOrigin: address }, request);
      return;
    }
    const port = current.state === 'unconfigured' ? Number(draft) : current.port;
    if (!/^[1-9][0-9]{3,4}$/.test(draft) || port < 1024 || port > 65535) {
      setProblem(translate('common.renderServer.invalid'));
      return;
    }
    void perform({ op: 'pair', port }, request);
  }

  return (
    <section
      className="min-w-0 space-y-2 text-xs"
      data-ui="common.renderServer"
      data-render-connection={current.state}
    >
      <div className="flex flex-wrap items-center gap-1.5 font-medium">
        <Server size={16} aria-hidden />
        <span>{translate('common.renderServer.title')}</span>
        {current.state === 'unconfigured' && !editing ? (
          <ProductActionButton
            compact
            tone="secondary"
            disabled={busy}
            onClick={() => {
              sequence.current++;
              setEditing(true);
              setProblem(undefined);
            }}
          >
            {translate('common.renderServer.connect')}
          </ProductActionButton>
        ) : null}
        {current.state !== 'unconfigured' ? (
          <span className="min-w-0 select-text break-all font-normal tabular-nums">
            {current.httpsOrigin ?? '127.0.0.1:' + current.port}
          </span>
        ) : null}
      </div>
      {current.state === 'pairing' ? (
        <>
          {current.httpsOrigin ? (
            <p className="select-text break-all">
              {translate('common.renderServer.extension').replace('{id}', location.hostname)}
            </p>
          ) : null}
          <p>{translate('common.renderServer.compare')}</p>
          <div className="select-text font-mono text-base font-semibold" data-render-comparison="">
            {current.comparison.match(/.{4}/g)?.join(' ')}
          </div>
          <div className="flex flex-wrap gap-1.5">
            <ProductActionButton
              compact
              tone="secondary"
              disabled={busy}
              onClick={() => void perform({ op: 'approve', binding: current.binding })}
            >
              {translate('common.renderServer.match')}
            </ProductActionButton>
            <ProductActionButton
              compact
              tone="secondary"
              onClick={() => void perform({ op: 'decline', binding: current.binding })}
            >
              {translate('common.renderServer.cancel')}
            </ProductActionButton>
          </div>
        </>
      ) : current.state !== 'unconfigured' ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span role="status">{translate(`common.renderServer.${current.state}`)}</span>
          {current.state === 'offline' || current.state === 'denied' ? (
            <ProductActionButton compact tone="secondary" disabled={busy} onClick={pair}>
              {translate('common.renderServer.reconnect')}
            </ProductActionButton>
          ) : null}
          <ProductActionButton
            compact
            tone="secondary"
            disabled={busy}
            onClick={() => void perform({ op: 'revoke', binding: current.binding })}
          >
            {translate('common.renderServer.revoke')}
          </ProductActionButton>
        </div>
      ) : editing ? (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            <ProductActionButton
              compact
              tone="secondary"
              disabled={busy}
              onClick={() => {
                setExternal(!external);
                setDraft('');
                setProblem(undefined);
              }}
            >
              {translate(
                external ? 'common.renderServer.useLocal' : 'common.renderServer.useHttps'
              )}
            </ProductActionButton>
          </div>
          <p>
            {translate(
              external ? 'common.renderServer.external' : 'common.renderServer.instructions'
            )}
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            <label className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span>
                {translate(external ? 'common.renderServer.address' : 'common.renderServer.port')}
              </span>
              {external ? null : <span className="font-mono">127.0.0.1</span>}
              <ProductInput
                className={
                  external
                    ? 'sniptale-input-compact w-64 max-w-full'
                    : 'sniptale-input-compact w-20 text-right'
                }
                inputMode={external ? 'url' : 'numeric'}
                autoComplete="off"
                spellCheck={false}
                aria-label={translate(
                  external ? 'common.renderServer.address' : 'common.renderServer.port'
                )}
                value={draft}
                disabled={busy}
                onChange={(event) => {
                  setDraft(event.currentTarget.value);
                  setProblem(undefined);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    pair();
                  }
                  if (event.key === 'Escape') {
                    event.stopPropagation();
                    setEditing(false);
                  }
                }}
              />
            </label>
            <ProductActionButton compact tone="secondary" disabled={busy} onClick={pair}>
              {translate('common.renderServer.pair')}
            </ProductActionButton>
            <ProductActionButton
              compact
              tone="secondary"
              disabled={busy}
              onClick={() => {
                setEditing(false);
                setProblem(undefined);
              }}
            >
              {translate('common.renderServer.cancel')}
            </ProductActionButton>
          </div>
        </>
      ) : null}
      {busy ? <p role="status">{translate('common.renderServer.wait')}</p> : null}
      {problem ? (
        <p role="alert" className="text-[var(--sniptale-color-danger)]">
          {problem}
        </p>
      ) : null}
      {editing || current.state !== 'unconfigured' ? (
        <p className="text-[var(--sniptale-color-text-secondary)]">
          {translate('common.renderServer.retention')}
        </p>
      ) : null}
    </section>
  );
}

/** Connection setup is visible only to extension-owned Settings and Gallery. */
export function RenderServerSettings(props: Props) {
  const [messaging] = useState(() => props.messaging ?? createRuntimeMessagingTransport());
  if (import.meta.env.MODE === 'standalone' || location.protocol !== 'chrome-extension:')
    return null;
  return <Settings {...props} messaging={messaging} />;
}
