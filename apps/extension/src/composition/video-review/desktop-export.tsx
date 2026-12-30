import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import type { ReviewPreset } from './use-review-export-settings';
import { RenderServerSettings } from '../render-server/settings';
import { prepareServerExport } from '../../workflows/video-review/background-recipe';
import { verifyServerDelivery } from '../../workflows/video-review/server-delivery';
import { ExternalLink, FileSearch, FileVideo, Monitor, RefreshCw, Square, X } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { browserPermissions } from '@sniptale/platform/browser/permissions';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import type { gallerySizeChoice } from './size-export';
import {
  isolatedRenderProfile,
  type SizeProbe,
} from '@sniptale/runtime-contracts/video/render-jobs';
import { VideoResolutionPreset } from '@sniptale/runtime-contracts/video/types/types';
import {
  RENDER_ORIGIN_PERMISSION,
  type NativeRenderAction,
  type ServerRenderAction,
  type NativeRenderResponse,
  type NativeRenderView,
} from '../../contracts/native-app/render';
import { translate } from '../../platform/i18n';
import type { RuntimeMessagingTransport } from '../../platform/runtime-messaging';
import { readAssetFile } from '../persistence/assets';
import { runWithAssetResourceRead } from '../persistence/assets/resource-sessions';
import type { VideoWorkspaceSnapshot } from '../persistence/review-workspaces/contracts';
import type { ReviewRenderSettings } from '../../workflows/video-review/media-index';
import { desktopTarget, prepareDesktopExport } from '../../workflows/video-review/desktop-export';
import { verifyDesktopDelivery } from '../../workflows/video-review/desktop-delivery';
import { ReviewButton, reviewTextButtonClassName } from './controls';

type Workspace = {
  snapshot: VideoWorkspaceSnapshot;
  size?: ReturnType<typeof gallerySizeChoice>;
  save(): Promise<VideoWorkspaceSnapshot>;
};
type Messaging = Pick<RuntimeMessagingTransport, 'sendRuntimeMessage'>;
type Problem = Extract<NativeRenderResponse, { success: false }>['error'];
type Remote = { binding: string; fps: 10 | 30; mp4?: true; size?: SizeProbe };
type Submission = {
  server?: Remote;
  op: 'submit';
  workspace: Workspace;
  requestAccess?: () => Promise<boolean>;
};
type Operation = NativeRenderAction | Submission;
type Pending = 'permission' | 'saving' | 'checking' | 'waiting' | 'cancelling';
type Send = (action: NativeRenderAction | ServerRenderAction) => Promise<NativeRenderResponse>;

async function submit(
  { workspace, requestAccess, server }: Submission,
  signal: AbortSignal,
  pending: (phase: Pending) => void
): Promise<NativeRenderAction | ServerRenderAction> {
  if (requestAccess) {
    // Request missing access in the original click. The worker checks live access before use.
    pending('permission');
    const allowed = await requestAccess();
    signal.throwIfAborted();
    if (!allowed) throw new Error('denied');
  }
  pending('saving');
  const saved = await workspace.save();
  signal.throwIfAborted();
  pending('checking');
  const target = server?.size ? workspace.size?.target : desktopTarget(saved);
  const displayed = workspace.snapshot.workspace;
  if (
    !target ||
    saved.workspace.aggregateId !== displayed.aggregateId ||
    (server?.size &&
      (saved.draft ||
        saved.workspace.revision !== target.revision ||
        saved.workspace.generation !== target.generation ||
        saved.workspace.aggregateId !== target.aggregateId)) ||
    (server &&
      (saved.workspace.sourceAssetId !== displayed.sourceAssetId ||
        saved.workspace.generation !== displayed.generation ||
        saved.workspace.source.size !== displayed.source.size))
  )
    throw new Error('stale');
  return runWithAssetResourceRead(async () => {
    const { prepare } = server
      ? await prepareServerExport(
          saved,
          crypto.randomUUID(),
          signal,
          true,
          server.fps,
          server.size ?? (server.mp4 ? 'mp4' : 'webm')
        )
      : await prepareDesktopExport(saved, crypto.randomUUID(), signal, true);
    const source = prepare.snapshot.resources[0];
    if (!source) throw new Error('unsupported');
    return { op: 'start' as const, target, sha256: source.sha256, ...server };
  });
}

async function verify(
  delivery: NonNullable<NativeRenderView['delivery']>,
  signal: AbortSignal,
  server: boolean
) {
  try {
    await runWithAssetResourceRead(async () => {
      const webm = delivery.receipt.container === 'webm';
      const file = await readAssetFile(
        {
          assetId: delivery.assetId,
          mimeType: webm ? 'video/webm' : 'video/mp4',
          size: delivery.receipt.bytes,
        },
        webm ? 'Server.webm' : 'Export.mp4'
      );
      if (!server) return verifyDesktopDelivery(file, delivery.receipt, signal);
      const original =
        delivery.source &&
        (await readAssetFile(
          {
            assetId: delivery.source.assetId,
            mimeType: 'video/mp4',
            size: delivery.source.bytes,
          },
          'Source.mp4'
        ));
      await verifyServerDelivery(
        file,
        delivery.receipt,
        delivery.fps,
        signal,
        original,
        delivery.size
      );
    });
    return true;
  } catch {
    return false;
  }
}

/** Observe an in-flight transfer without starting another host command. */
function watchTransfer(send: Send, signal: AbortSignal, show: (view: NativeRenderView) => void) {
  let stopped = false;
  const inspect = async () => {
    if (signal.aborted || stopped) return;
    const reply = await send({ op: 'inspect' }).catch(() => undefined);
    if (signal.aborted || stopped) return;
    if (reply?.success && reply.view && reply.view.phase !== 'paused') {
      show(reply.view);
      return;
    }
    timer = setTimeout(() => void inspect(), 500);
  };
  let timer = setTimeout(() => void inspect(), 250);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

function useBackgroundRecovery(messaging: Messaging, server: boolean) {
  const [view, setView] = useState<NativeRenderView>();
  const [error, setError] = useState<Problem>();
  const [pending, setPending] = useState<Pending>();
  const [attempt, setAttempt] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const send: Send = useCallback(
    async (action: NativeRenderAction | ServerRenderAction) => {
      const requestId = crypto.randomUUID();
      if (server) {
        if (action.op === 'start' && !('binding' in action)) throw new Error('stale');
        const reply = await messaging.sendRuntimeMessage({
          type: MessageType.RENDER_SERVER,
          requestId,
          action: { op: 'render', action },
        });
        if ('connection' in reply || 'mp4Until' in reply || 'sizeUntil' in reply)
          throw new Error('stale');
        return reply;
      }
      return messaging.sendRuntimeMessage({
        type: MessageType.NATIVE_APP_RENDER,
        requestId,
        action,
      });
    },
    [messaging, server]
  );

  const run = useCallback(
    async (operation: Operation) => {
      if (controller.current && operation.op !== 'cancel') return;
      controller.current?.abort();
      const request = new AbortController();
      controller.current = request;
      const { signal } = request;
      const manual = operation.op !== 'resume';
      if (manual) setError(undefined);
      try {
        const action =
          operation.op === 'submit' ? await submit(operation, signal, setPending) : operation;
        signal.throwIfAborted();
        if (manual) setPending(action.op === 'cancel' ? 'cancelling' : 'waiting');
        const stop =
          action.op === 'resume' || action.op === 'start' || action.op === 'retry'
            ? watchTransfer(send, signal, setView)
            : undefined;
        let reply = await send(action).finally(stop);
        signal.throwIfAborted();
        // A lost prepare reply can leave a claim. Recover that key without creating another one.
        if (
          operation.op === 'submit' &&
          !reply.success &&
          (reply.error === 'offline' || reply.error === 'failed')
        ) {
          const recovery = await send({ op: 'resume' });
          signal.throwIfAborted();
          if (!recovery.success || recovery.view) reply = recovery;
        }
        const received = reply.success && !!reply.view?.delivery;
        if (reply.success && reply.view?.delivery) {
          const { delivery, key, progress } = reply.view;
          setPending(undefined);
          setView({ phase: 'verifying', key, progress });
          const accepted = await verify(delivery, signal, server);
          signal.throwIfAborted();
          reply = await send({ op: 'confirm', key, token: delivery.token, accepted });
          signal.throwIfAborted();
        }
        if (reply.success) {
          setError(undefined);
          setView(reply.view);
        } else {
          if (
            reply.error !== 'busy' &&
            !received &&
            (action.op === 'resume' || (action.op === 'start' && reply.error === 'stale'))
          ) {
            // A failed ACK after a local deletion must leave a way to stop recovery.
            const local = await send({ op: 'inspect' });
            signal.throwIfAborted();
            if (local.success) setView(local.view);
          }
          setError(reply.error);
          if (reply.error === 'busy') setAttempt((value) => value + 1);
        }
      } catch (reason) {
        if (signal.aborted) return;
        const code = reason instanceof Error ? reason.message : '';
        setError(
          code === 'unsupported' || code === 'denied' || code === 'stale' ? code : 'offline'
        );
      } finally {
        if (controller.current === request) {
          controller.current = null;
          if (manual) setPending(undefined);
        }
      }
    },
    [send, server]
  );

  useEffect(() => {
    void run({ op: 'resume' });
    return () => {
      controller.current?.abort();
      controller.current = null;
    };
  }, [run]);

  useEffect(() => {
    if (pending || (error && error !== 'busy')) return;
    if (!error && (!view || ['saved', 'failed', 'cancelled', 'expired'].includes(view.phase)))
      return;
    const timer = setTimeout(
      () => void run({ op: 'resume' }),
      view?.phase === 'paused' ? 4000 : 1200
    );
    return () => clearTimeout(timer);
  }, [view, error, pending, run, attempt]);

  return { view, error, pending, run, send, messaging };
}

type Recovery = ReturnType<typeof useBackgroundRecovery>;
const DesktopContext = createContext<Recovery | null>(null);
const ServerContext = createContext<Recovery | null>(null);

type RecoveryProps = { messaging: Messaging; children: ReactNode };
function ExtensionRecovery({ messaging, children }: RecoveryProps) {
  const desktop = useBackgroundRecovery(messaging, false);
  const server = useBackgroundRecovery(messaging, true);
  return (
    <DesktopContext value={desktop}>
      <ServerContext value={server}>{children}</ServerContext>
    </DesktopContext>
  );
}

/** Recovery is owned by the extension library, including when no editor is mounted. */
export function DesktopExportRecovery(props: RecoveryProps) {
  if (import.meta.env.MODE === 'standalone' || location.protocol !== 'chrome-extension:')
    return props.children;
  return <ExtensionRecovery {...props} />;
}

function supportsSettings(settings: ReviewRenderSettings, server: boolean, mp4 = false) {
  const webm = server && !mp4;
  return (
    (!settings.format || settings.format === (webm ? 'webm' : 'mp4')) &&
    (!settings.codec || settings.codec === (webm ? 'vp9' : 'avc')) &&
    (!settings.resolution || settings.resolution === VideoResolutionPreset.SOURCE) &&
    (!settings.frameRate || (!mp4 && settings.frameRate === 30)) &&
    (settings.frameRateMode === undefined || settings.frameRateMode === 'constant') &&
    !settings.quality &&
    settings.videoBitrate === undefined &&
    (!settings.detailEnhancement || settings.detailEnhancement === 'off')
  );
}

function phaseMessage(view: NativeRenderView, server: boolean) {
  const phase = view.phase;
  const message = server
    ? translate(`gallery.videoReview.server.${phase}`)
    : translate(`gallery.videoReview.desktop.${phase}`);
  return message.replace('{progress}', String(Math.floor(view.progress / 10)));
}

type PanelProps = {
  workspace: Workspace;
  preset?: ReviewPreset | undefined;
  settings: ReviewRenderSettings;
  disabled: boolean;
  onOpenResult: ((mediaId: string) => void) | undefined;
};

export function DesktopExportPanel(props: PanelProps) {
  const state = useContext(DesktopContext);
  const [connection, setConnection] = useState<{ granted: boolean } | 'unsupported'>();
  const connected = !!connection && connection !== 'unsupported';
  const send = state?.send;
  const requestAccess = async () => {
    const allowed = await browserPermissions.request({ origins: [RENDER_ORIGIN_PERMISSION] });
    if (allowed)
      setConnection((current) =>
        current && current !== 'unsupported' ? { granted: true } : current
      );
    return allowed;
  };
  useEffect(() => {
    if (!send) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      const reply = await send({ op: 'check' }).catch(() => null);
      if (!live) return;
      if (reply?.success && reply.offer) {
        const granted = await browserPermissions
          .contains({ origins: [RENDER_ORIGIN_PERMISSION] })
          .catch(() => false);
        if (!live) return;
        setConnection({ granted });
      } else if (reply && !reply.success && reply.error === 'unsupported') {
        setConnection('unsupported');
      } else if (!reply || reply.success || reply.error !== 'busy') {
        setConnection(undefined);
      }
      timer = setTimeout(() => void refresh(), 5000);
    };
    void refresh();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [send]);
  if (!state) return null;
  if (!connected && !state.view && !state.pending)
    return connection === 'unsupported' ? (
      <p className="text-xs text-[var(--sniptale-color-text-secondary)]">
        {translate('gallery.videoReview.desktop.unavailable')}
      </p>
    ) : null;
  return (
    <JobPanel
      {...props}
      state={state}
      connected={connected}
      server={false}
      requestAccess={connected && !connection.granted ? requestAccess : undefined}
    />
  );
}

export function BackgroundExportPanels(props: PanelProps) {
  const state = useContext(ServerContext);
  const [binding, setBinding] = useState<string>();
  const [httpsOrigin, setOrigin] = useState<string>();
  const verified = useCallback((key: string | undefined, origin?: string) => {
    setBinding(key);
    setOrigin(origin);
  }, []);
  const fps = props.settings.frameRate === 30 ? 30 : 10;
  return (
    <>
      <DesktopExportPanel {...props} />
      {state ? (
        <div className="space-y-2">
          <RenderServerSettings messaging={state.messaging} onVerified={verified} />
          {binding || state.view || state.pending ? (
            <JobPanel
              {...props}
              state={state}
              connected={!!binding}
              server
              httpsOrigin={httpsOrigin}
              remote={binding ? { binding, fps } : undefined}
            />
          ) : null}
        </div>
      ) : null}
    </>
  );
}

function ServerMp4Action({
  binding,
  state,
  workspace,
  disabled,
  statusId,
}: {
  binding: string;
  state: Recovery;
  workspace: Workspace;
  disabled: boolean;
  statusId: string;
}) {
  type Approval = { until: number; size?: SizeProbe };
  const checkId = useId();
  const [check, setCheck] = useState<Approval | 'checking' | 'refused'>();
  const pending = useRef<AbortController | null>(null);
  const choice = workspace.size;
  const ActionIcon = typeof check === 'object' ? FileVideo : FileSearch;
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (typeof check !== 'object') return;
    const timer = setTimeout(() => setCheck(undefined), Math.max(0, check.until - Date.now()));
    return () => clearTimeout(timer);
  }, [check]);

  async function activate() {
    if (pending.current) return;
    if (typeof check === 'object' && Date.now() < check.until) {
      const server: Remote = check.size
        ? { binding, fps: 30, size: check.size }
        : { binding, fps: 10, mp4: true };
      await state.run({ op: 'submit', workspace, server });
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setCheck('checking');
    const { signal } = controller;
    try {
      const size = choice && (await runWithAssetResourceRead(() => choice.inspect(signal)));
      signal.throwIfAborted();
      if (choice && !size) throw new Error('unsupported');
      const reply = await state.messaging.sendRuntimeMessage({
        type: MessageType.RENDER_SERVER,
        requestId: crypto.randomUUID(),
        action: {
          op: 'render',
          action:
            size && choice
              ? { op: 'probe-size', binding, target: choice.target, size }
              : { op: 'probe-mp4', binding },
        },
      });
      signal.throwIfAborted();
      if (!reply.success) throw new Error('unsupported');
      const until = size
        ? 'sizeUntil' in reply
          ? reply.sizeUntil
          : 0
        : 'mp4Until' in reply
          ? reply.mp4Until
          : 0;
      if (until <= Date.now()) throw new Error('unsupported');
      setCheck({ until, ...(size ? { size } : {}) });
    } catch {
      if (!signal.aborted) setCheck('refused');
    } finally {
      pending.current = null;
    }
  }

  return (
    <div className="space-y-1.5">
      <div id={checkId} role="status" className="text-[var(--sniptale-color-text-secondary)]">
        {choice ? (
          <p>
            {translate('gallery.videoReview.server.sizeProfile').replace(
              '{target}',
              String(choice.plan.targetBytes)
            )}
          </p>
        ) : null}
        {typeof check === 'object'
          ? translate(
              choice
                ? 'gallery.videoReview.server.sizeReady'
                : 'gallery.videoReview.server.mp4Profile'
            )
          : check === 'refused'
            ? translate(
                choice
                  ? 'gallery.videoReview.server.sizeUnavailable'
                  : 'gallery.videoReview.server.mp4Unavailable'
              )
            : check === 'checking'
              ? translate('gallery.videoReview.server.mp4Checking')
              : null}
      </div>
      <ProductActionButton
        compact
        tone="secondary"
        aria-describedby={typeof check === 'object' ? `${statusId} ${checkId}` : checkId}
        disabled={disabled || check === 'checking'}
        onClick={() => void activate()}
      >
        <ActionIcon size={15} aria-hidden />
        {translate(
          typeof check === 'object'
            ? 'gallery.videoReview.server.mp4Start'
            : choice
              ? 'gallery.videoReview.server.sizeCheck'
              : 'gallery.videoReview.server.mp4Check'
        )}
      </ProductActionButton>
    </div>
  );
}

function JobPanel(
  props: PanelProps & {
    state: Recovery;
    connected: boolean;
    server: boolean;
    remote?: Remote | undefined;
    httpsOrigin?: string | undefined;
    requestAccess?: (() => Promise<boolean>) | undefined;
  }
) {
  const { server, state, connected, remote, requestAccess } = props;
  const statusId = useId();
  const { view, error, pending, run } = state;
  const finished = view?.phase === 'saved' || view?.phase === 'cancelled';
  const idle = !view || finished;
  const transferring =
    view?.phase === 'preparing' || view?.phase === 'running' || view?.phase === 'verifying';
  const displayPending = pending === 'waiting' && transferring ? undefined : pending;
  const disabled = props.disabled || !!pending;
  const compatible =
    (!props.preset || props.preset === 'balanced') && !!desktopTarget(props.workspace.snapshot);
  const canStart = compatible && supportsSettings(props.settings, server);
  const size = server && props.preset === 'size' ? props.workspace.size : undefined;
  const canCheckMp4 =
    server &&
    (size
      ? supportsSettings(props.settings, false)
      : compatible && supportsSettings(props.settings, true, true));
  const retry = view && !finished && (error || view.phase === 'paused' || view.phase === 'expired');
  return (
    <section
      className="space-y-1.5 text-xs"
      data-ui={server ? 'gallery.videoReview.server' : 'gallery.videoReview.desktop'}
    >
      {server ? null : (
        <div className="flex items-center gap-1.5 font-medium">
          <Monitor size={16} aria-hidden />
          <span>
            {translate(
              connected
                ? 'gallery.videoReview.desktop.connected'
                : 'gallery.videoReview.desktop.offline'
            )}
          </span>
        </div>
      )}
      {!server || (remote && idle && canStart) ? (
        <p className="text-[var(--sniptale-color-text-secondary)]">
          {server
            ? translate('gallery.videoReview.server.profile').replace('{fps}', String(remote?.fps))
            : translate('gallery.videoReview.desktop.profile')}
        </p>
      ) : null}
      <div
        id={statusId}
        role="status"
        data-desktop-render={server ? undefined : (displayPending ?? view?.phase)}
        data-server-render={server ? (displayPending ?? view?.phase) : undefined}
      >
        {displayPending
          ? server
            ? translate(`gallery.videoReview.server.${displayPending}`)
            : translate(`gallery.videoReview.desktop.${displayPending}`)
          : error
            ? server
              ? translate(`gallery.videoReview.server.${error}`)
              : translate(`gallery.videoReview.desktop.${error}`)
            : view
              ? phaseMessage(view, server)
              : server
                ? canStart || canCheckMp4
                  ? null
                  : translate(
                      props.preset === 'size'
                        ? 'gallery.videoReview.server.sizeUnsupported'
                        : 'gallery.videoReview.server.unsupported'
                    )
                : translate(
                    canStart
                      ? 'gallery.videoReview.desktop.consent'
                      : 'gallery.videoReview.desktop.unsupported'
                  )}
        {server && idle && connected && (canStart || canCheckMp4) && !pending ? (
          <p>
            {translate(
              size ? 'gallery.videoReview.server.sizeConsent' : 'gallery.videoReview.server.consent'
            )
              .replace('{bytes}', String(props.workspace.snapshot.workspace.source.size))
              .replace('{extra}', String(isolatedRenderProfile.maxRecipe))}
            {props.httpsOrigin ? (
              <span className="block break-words font-medium [overflow-wrap:anywhere]">
                {translate('gallery.videoReview.server.destination').replace(
                  '{origin}',
                  props.httpsOrigin
                )}
              </span>
            ) : null}
          </p>
        ) : null}
      </div>
      {view?.outputId && props.onOpenResult ? (
        <ReviewButton
          label={translate('gallery.videoReview.openExportInLibrary')}
          leadingIcon={ExternalLink}
          className={reviewTextButtonClassName}
          onClick={() => props.onOpenResult?.('recording:' + view.outputId)}
        />
      ) : null}
      {idle && connected && canStart ? (
        <ProductActionButton
          compact
          tone="secondary"
          aria-describedby={statusId}
          disabled={disabled}
          onClick={() =>
            void run({
              op: 'submit',
              workspace: props.workspace,
              ...(requestAccess ? { requestAccess } : {}),
              ...(remote ? { server: remote } : {}),
            })
          }
        >
          <FileVideo size={15} aria-hidden />
          {translate(
            server ? 'gallery.videoReview.server.start' : 'gallery.videoReview.desktop.start'
          )}
        </ProductActionButton>
      ) : null}
      {idle && canCheckMp4 && remote && !pending ? (
        <ServerMp4Action
          key={size ? JSON.stringify([remote.binding, size.target, size.plan]) : remote.binding}
          binding={remote.binding}
          statusId={statusId}
          state={state}
          workspace={props.workspace}
          disabled={disabled}
        />
      ) : null}
      {view && !finished ? (
        <div className="flex flex-wrap gap-1">
          {retry &&
          connected &&
          view.phase !== 'failed' &&
          (!server || view.phase !== 'expired') ? (
            <ReviewButton
              className={reviewTextButtonClassName}
              label={translate('gallery.videoReview.desktop.retry')}
              leadingIcon={RefreshCw}
              aria-describedby={statusId}
              disabled={disabled}
              onClick={() => void run({ op: 'retry', key: view.key })}
            />
          ) : null}
          {connected && (transferring || view.canCancel) ? (
            <ReviewButton
              className={reviewTextButtonClassName}
              label={translate('gallery.videoReview.cancelExport')}
              leadingIcon={X}
              aria-describedby={statusId}
              disabled={props.disabled || pending === 'cancelling'}
              onClick={() => void run({ op: 'cancel', key: view.key })}
            />
          ) : null}
          {retry || view.phase === 'failed' ? (
            <ReviewButton
              className={reviewTextButtonClassName}
              label={translate('gallery.videoReview.desktop.forget')}
              leadingIcon={Square}
              aria-describedby={statusId}
              disabled={disabled}
              onClick={() => void run({ op: 'forget', key: view.key })}
            />
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
