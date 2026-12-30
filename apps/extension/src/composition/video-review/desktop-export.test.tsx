// @vitest-environment jsdom
import { act, type ButtonHTMLAttributes } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { NativeRenderMessage } from '../../contracts/native-app/render';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import {
  BackgroundExportPanels,
  DesktopExportPanel,
  DesktopExportRecovery,
} from './desktop-export';

const calls = vi.hoisted(() => ({
  contains: vi.fn(),
  request: vi.fn(),
  prepare: vi.fn(),
  target: vi.fn(),
  read: vi.fn(),
  verify: vi.fn(),
  send: vi.fn(),
  server: vi.fn(),
}));
vi.mock('../../platform/i18n', () => ({
  translate: (key: string) =>
    key === 'gallery.videoReview.server.destination' ? key + ' {origin}' : key,
}));
vi.mock('@sniptale/platform/browser/permissions', () => ({
  browserPermissions: { contains: calls.contains, request: calls.request },
}));
vi.mock('../persistence/assets', () => ({ readAssetFile: calls.read }));
vi.mock('../persistence/assets/resource-sessions', () => ({
  runWithAssetResourceRead: (run: () => Promise<unknown>) => run(),
}));
vi.mock('../../workflows/video-review/desktop-export', () => ({
  desktopTarget: calls.target,
  prepareDesktopExport: calls.prepare,
}));
vi.mock('../../workflows/video-review/background-recipe', () => ({
  prepareServerExport: calls.prepare,
}));
vi.mock('../../workflows/video-review/server-delivery', () => ({
  verifyServerDelivery: calls.verify,
}));
vi.mock('../../workflows/video-review/desktop-delivery', () => ({
  verifyDesktopDelivery: calls.verify,
}));
vi.mock('./controls', () => ({
  reviewTextButtonClassName: '',
  ReviewButton: ({
    label,
    ...props
  }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) => (
    <button {...props}>{label}</button>
  ),
}));

const key = '00000000-0000-4000-8000-000000000001';
const target = { aggregateId: 'recording:r', revision: 1, generation: key };
const sha256 = 'a'.repeat(64);
const snapshot = {
  draft: null,
  workspace: {
    ...target,
    sourceAssetId: 'original',
    formatVersion: 1 as const,
    source: { duration: 12, width: 160, height: 90, mimeType: 'video/mp4', size: 1024 },
    cursor: 0,
    history: [],
    advanced: createQuickEditAdvancedState(),
    createdAt: 1,
    updatedAt: 1,
  },
};
const save = vi.fn(async () => snapshot);
const open = vi.fn();
const messaging = {
  sendRuntimeMessage: vi.fn((message) =>
    message.type === 'RENDER_SERVER' ? calls.server(message) : calls.send(message)
  ),
};
let host: HTMLDivElement;
let root: Root;

function respond({ action }: NativeRenderMessage) {
  switch (action.op) {
    case 'check':
      return { success: true, offer: {} };
    case 'start':
      return { success: true, view: { phase: 'running', key, progress: 10 } };
    default:
      return { success: true };
  }
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('location', new URL('chrome-extension://extension/gallery/index.html'));
  vi.stubEnv('MODE', 'production');
  host = document.createElement('div');
  root = createRoot(host);
  messaging.sendRuntimeMessage.mockImplementation((message) =>
    message.type === 'RENDER_SERVER' ? calls.server(message) : calls.send(message)
  );
  calls.server.mockResolvedValue({ success: true });
  calls.send.mockImplementation(async (message: NativeRenderMessage) => respond(message));
  calls.contains.mockResolvedValue(true);
  calls.request.mockResolvedValue(true);
  calls.target.mockReturnValue(target);
  calls.prepare.mockResolvedValue({ prepare: { snapshot: { resources: [{ sha256 }] } } });
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function render(show = true, webm = false, preset?: 'size' | 'compact' | 'balanced') {
  await act(async () =>
    root.render(
      <DesktopExportRecovery messaging={messaging}>
        {show && (
          <DesktopExportPanel
            workspace={{ snapshot, save }}
            preset={preset}
            settings={webm ? { format: 'webm', frameRate: 0 } : { frameRate: 0 }}
            disabled={false}
            onOpenResult={open}
          />
        )}
      </DesktopExportRecovery>
    )
  );
}
function findButton(label: string) {
  const button = [...host.querySelectorAll('button')].find(
    (node) => node.textContent === 'gallery.videoReview.' + label
  );
  expect(button).toBeDefined();
  return button!;
}
function click(label: string) {
  findButton(label).click();
}
function description(label: string) {
  const ids = findButton(label).getAttribute('aria-describedby')?.split(' ') ?? [];
  return [...host.querySelectorAll('[id]')]
    .filter((node) => ids.includes(node.id))
    .map((node) => node.textContent)
    .join(' ');
}
function actions() {
  return calls.send.mock.calls.map(([message]) => (message as NativeRenderMessage).action);
}

it.each([
  ['standalone', 'chrome-extension://extension/'],
  ['production', 'http://127.0.0.1/'],
])('never uses the native client in %s at %s', async (mode, url) => {
  vi.stubEnv('MODE', mode);
  vi.stubGlobal('location', new URL(url));
  await render();
  expect(calls.send).not.toHaveBeenCalled();
  expect(calls.contains).not.toHaveBeenCalled();
  expect(host.childElementCount).toBe(0);
});

it('does not request access or show a profile when no host is connected', async () => {
  calls.send.mockResolvedValue({ success: true });
  await render();
  expect(calls.contains).not.toHaveBeenCalled();
  expect(calls.request).not.toHaveBeenCalled();
  expect(host.childElementCount).toBe(0);
});

it('explains an incompatible browser selection without submitting', async () => {
  await render(true, true);
  expect(host.textContent).toContain('desktop.unsupported');
  expect(host.querySelector('button')).toBeNull();
  expect(calls.prepare).not.toHaveBeenCalled();
});

it('requests missing permission synchronously on the click and stops after denial', async () => {
  calls.contains.mockResolvedValue(false);
  let decide!: (granted: boolean) => void;
  calls.request.mockReturnValueOnce(
    new Promise<boolean>((resolve) => {
      decide = resolve;
    })
  );
  await render();
  expect(calls.request).not.toHaveBeenCalled();
  expect(description('desktop.start')).toContain('desktop.consent');
  act(() => {
    click('desktop.start');
    expect(calls.request).toHaveBeenCalledExactlyOnceWith({ origins: ['http://127.0.0.1/*'] });
  });
  expect(host.textContent).toContain('desktop.permission');
  await act(async () => decide(false));
  expect(host.textContent).toContain('desktop.denied');
  expect(description('desktop.start')).toContain('desktop.denied');
  expect(save).not.toHaveBeenCalled();
  expect(calls.prepare).not.toHaveBeenCalled();
  expect(actions()).not.toContainEqual(expect.objectContaining({ op: 'start' }));
  await act(async () => click('desktop.start'));
  expect(actions().at(-1)).toEqual({ op: 'start', target, sha256 });
});

it('uses an existing loopback grant and sends only the saved identity after source inspection', async () => {
  await render();
  expect(save).not.toHaveBeenCalled();
  await act(async () => click('desktop.start'));
  expect(calls.request).not.toHaveBeenCalled();
  expect(save).toHaveBeenCalledOnce();
  expect(calls.prepare).toHaveBeenCalledExactlyOnceWith(
    snapshot,
    expect.any(String),
    expect.any(AbortSignal),
    true
  );
  expect(actions().at(-1)).toEqual({ op: 'start', target, sha256 });
  expect(host.textContent).toContain('desktop.running');
  expect(description('cancelExport')).toContain('desktop.running');
});

it('does not submit when saving yields another project', async () => {
  save.mockResolvedValueOnce({
    ...snapshot,
    workspace: { ...snapshot.workspace, aggregateId: 'other' },
  });
  await render();
  await act(async () => click('desktop.start'));
  expect(host.textContent).toContain('desktop.stale');
  expect(calls.prepare).not.toHaveBeenCalled();
});

it.each([true, false])(
  'checks a restored result before acknowledging it in Gallery, valid=%s',
  async (valid) => {
    const token = crypto.randomUUID();
    const file = new File(['mp4'], 'Desktop.mp4');
    const receipt = { bytes: file.size };
    const delivery = { token, receipt, assetId: crypto.randomUUID() };
    calls.read.mockResolvedValue(file);
    if (!valid) calls.verify.mockRejectedValue(new Error('integrity'));
    calls.send
      .mockResolvedValueOnce({
        success: true,
        view: { key, phase: 'verifying', progress: 1000, delivery },
      })
      .mockResolvedValueOnce(
        valid
          ? { success: true, view: { key, phase: 'saved', progress: 1000, outputId: key } }
          : { success: false, error: 'integrity' }
      );
    await render(false);
    expect(calls.verify).toHaveBeenCalledExactlyOnceWith(file, receipt, expect.any(AbortSignal));
    expect(actions()).toEqual([{ op: 'resume' }, { op: 'confirm', key, token, accepted: valid }]);
    await render();
    if (valid) {
      expect(host.textContent).toContain('desktop.saved');
      act(() => click('openExportInLibrary'));
      expect(open).toHaveBeenCalledExactlyOnceWith('recording:' + key);
    } else {
      expect(host.textContent).toContain('desktop.integrity');
      expect(open).not.toHaveBeenCalled();
    }
  }
);

it('identifies a connected legacy host without requesting access or offering the action', async () => {
  calls.send.mockImplementation(async ({ action }: NativeRenderMessage) =>
    action.op === 'check' ? { success: false, error: 'unsupported' } : { success: true }
  );
  await render();
  expect(host.textContent).toBe('gallery.videoReview.desktop.unavailable');
  expect(calls.contains).not.toHaveBeenCalled();
  expect(calls.request).not.toHaveBeenCalled();
  expect(host.querySelector('button')).toBeNull();
});

it('keeps the first grant when a saved source fails inspection and the user immediately retries', async () => {
  calls.contains.mockResolvedValue(false);
  calls.prepare.mockRejectedValueOnce(new Error('unsupported'));
  await render();
  await act(async () => click('desktop.start'));
  expect(host.textContent).toContain('desktop.unsupported');
  await act(async () => click('desktop.start'));
  expect(calls.request).toHaveBeenCalledOnce();
  expect(actions().at(-1)).toEqual({ op: 'start', target, sha256 });
});

it('preserves an unsuccessful submission when there is no durable job to resume', async () => {
  await render();
  calls.send.mockResolvedValueOnce({ success: false, error: 'failed' });
  await act(async () => click('desktop.start'));
  expect(actions().at(-1)).toEqual({ op: 'resume' });
  expect(host.textContent).toContain('desktop.failed');
});

const cancelled = { success: true, view: { key, phase: 'cancelled', progress: 10 } };

it('cancels verification before confirm and ignores delayed completion', async () => {
  const decoded = Promise.withResolvers<void>();
  const file = new File(['mp4'], 'Desktop.mp4');
  const delivery = {
    token: crypto.randomUUID(),
    receipt: { bytes: file.size },
    assetId: crypto.randomUUID(),
  };
  calls.read.mockResolvedValue(file);
  calls.verify.mockReturnValue(decoded.promise);
  calls.send.mockImplementation(async (message: NativeRenderMessage) => {
    if (message.action.op === 'resume')
      return { success: true, view: { key, phase: 'verifying', progress: 1000, delivery } };
    if (message.action.op === 'cancel') return cancelled;
    return respond(message);
  });
  await render();
  expect(calls.verify).toHaveBeenCalledOnce();
  const signal: AbortSignal = calls.verify.mock.calls[0]![2];
  await act(async () => click('cancelExport'));
  expect(signal.aborted).toBe(true);
  await act(async () => decoded.resolve());
  expect(actions().at(-1)).toEqual({ op: 'cancel', key });
  expect(host.textContent).toContain('desktop.cancelled');
});

it('shows the active transfer while the initial start is still pending', async () => {
  vi.useFakeTimers();
  const transfer = Promise.withResolvers<unknown>();
  calls.send.mockImplementation(async (message: NativeRenderMessage) => {
    if (message.action.op === 'start') return transfer.promise;
    if (message.action.op === 'inspect')
      return { success: true, view: { key, phase: 'preparing', progress: 0 } };
    if (message.action.op === 'cancel') return cancelled;
    return respond(message);
  });
  await render();
  await act(async () => click('desktop.start'));
  expect(host.textContent).toContain('desktop.waiting');
  await act(async () => {
    await vi.advanceTimersByTimeAsync(500);
  });
  expect(host.textContent).toContain('desktop.preparing');
  await act(async () => click('cancelExport'));
  expect(actions().at(-1)).toEqual({ op: 'cancel', key });
  await act(async () => transfer.resolve({ success: false, error: 'failed' }));
  expect(host.textContent).toContain('desktop.cancelled');
});

it('accepts cancellation while a status reply is delayed', async () => {
  vi.useFakeTimers();
  const poll = Promise.withResolvers<unknown>();
  await render();
  await act(async () => click('desktop.start'));
  calls.send.mockReturnValueOnce(poll.promise).mockResolvedValueOnce(cancelled);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1200);
  });
  expect(actions().at(-1)).toEqual({ op: 'resume' });
  await render(true, false, 'compact');
  await act(async () => click('cancelExport'));
  expect(actions().at(-1)).toEqual({ op: 'cancel', key });
  await act(async () =>
    poll.resolve({ success: true, view: { phase: 'running', key, progress: 20 } })
  );
  expect(host.textContent).toContain('desktop.cancelled');
});

it('offers local recovery controls for a stale delivery on open', async () => {
  calls.send.mockImplementation(async (message: NativeRenderMessage) => {
    if (message.action.op === 'resume') return { success: false, error: 'stale' };
    if (message.action.op === 'inspect')
      return { success: true, view: { key, phase: 'paused', progress: 1000 } };
    return respond(message);
  });
  await render();
  expect(host.textContent).toContain('desktop.stale');
  expect(host.textContent).not.toContain('cancelExport');
  expect(description('desktop.retry')).toContain('desktop.stale');
  expect(description('desktop.forget')).toContain('desktop.stale');
  await act(async () => click('desktop.forget'));
  expect(actions().at(-1)).toEqual({ op: 'forget', key });
  await act(async () => click('desktop.start'));
  expect(actions().at(-1)).toEqual({ op: 'start', target, sha256 });
  expect(host.textContent).toContain('desktop.running');
});

it('offers the measured Desktop profile only for its approved preset', async () => {
  await render(true, false, 'compact');
  expect(host.textContent).toContain('desktop.unsupported');
  await render(true, false, 'size');
  expect(host.querySelector('button')).toBeNull();
  expect(calls.prepare).not.toHaveBeenCalled();
  await render(true, false, 'balanced');
  expect(host.textContent).toContain('desktop.start');
});

it('submits only an explicit server operation for the verified binding and frame rate', async () => {
  const binding = crypto.randomUUID();
  calls.send.mockResolvedValue({ success: true });
  calls.server.mockImplementation(async ({ action }) => {
    if (action.op === 'render') return respond({ action: action.action } as NativeRenderMessage);
    return {
      success: true,
      connection: {
        state: action.op === 'probe' ? 'connected' : 'configured',
        binding,
        port: 3113,
      },
    };
  });
  const panels = (frameRate: 24 | 30) => (
    <DesktopExportRecovery messaging={messaging}>
      <BackgroundExportPanels
        workspace={{ snapshot, save }}
        settings={{ format: 'webm', frameRate }}
        disabled={false}
        onOpenResult={open}
      />
    </DesktopExportRecovery>
  );
  await act(async () => root.render(panels(24)));
  expect(host.textContent).toContain('server.unsupported');
  expect(calls.prepare).not.toHaveBeenCalled();
  await act(async () => root.render(panels(30)));
  expect(host.textContent).toContain('server.consent');
  expect(calls.prepare).not.toHaveBeenCalled();
  save.mockResolvedValueOnce({
    ...snapshot,
    workspace: { ...snapshot.workspace, source: { ...snapshot.workspace.source, size: 2048 } },
  });
  await act(async () => click('server.start'));
  expect(calls.prepare).not.toHaveBeenCalled();
  expect(host.textContent).toContain('server.stale');
  expect(host.textContent).toContain('server.consent');
  await act(async () => click('server.start'));
  expect(calls.server).toHaveBeenCalledWith(
    expect.objectContaining({
      action: { op: 'render', action: { op: 'start', target, sha256, binding, fps: 30 } },
    })
  );
  expect(calls.send.mock.calls.some(([message]) => message.action.op === 'start')).toBe(false);
  expect(calls.request).not.toHaveBeenCalled();
});

it('checks server MP4 only on demand and requires another action to send the source', async () => {
  const binding = crypto.randomUUID();
  calls.send.mockResolvedValue({ success: true });
  let supported = false;
  calls.server.mockImplementation(async ({ action }) => {
    if (action.op !== 'render')
      return {
        success: true,
        connection: {
          state: action.op === 'probe' ? 'connected' : 'configured',
          binding,
          port: 3113,
        },
      };
    if (action.action.op === 'probe-mp4')
      return supported
        ? { success: true, mp4Until: Date.now() + 10000 }
        : { success: false, error: 'unsupported' };
    if (action.action.op === 'start')
      return { success: true, view: { phase: 'running', key, progress: 250 } };
    return { success: true };
  });
  const panels = (frameRate: 0 | 30) => (
    <DesktopExportRecovery messaging={messaging}>
      <BackgroundExportPanels
        workspace={{ snapshot, save }}
        settings={{ format: 'mp4', frameRate }}
        preset="balanced"
        disabled={false}
        onOpenResult={open}
      />
    </DesktopExportRecovery>
  );
  await act(async () => root.render(panels(30)));
  expect(host.textContent).not.toContain('server.mp4Check');
  await act(async () => root.render(panels(0)));
  expect(host.textContent).toContain('server.mp4Check');
  expect(host.textContent).not.toContain('server.start');
  expect(calls.server.mock.calls.some(([m]) => m.action?.action?.op === 'probe-mp4')).toBe(false);
  await act(async () => click('server.mp4Check'));
  expect(host.textContent).toContain('server.mp4Unavailable');
  expect(description('server.mp4Check')).toContain('server.mp4Unavailable');
  expect(host.textContent).not.toContain('server.mp4Start');
  supported = true;
  await act(async () => click('server.mp4Check'));
  expect(host.textContent).toContain('server.mp4Profile');
  expect(description('server.mp4Start')).toContain('server.consent');
  expect(description('server.mp4Start')).toContain('server.mp4Profile');
  expect(calls.prepare).not.toHaveBeenCalled();
  await act(async () => click('server.mp4Start'));
  expect(calls.prepare).toHaveBeenCalledWith(
    snapshot,
    expect.any(String),
    expect.anything(),
    true,
    10,
    'mp4'
  );
  expect(calls.server).toHaveBeenCalledWith(
    expect.objectContaining({
      action: {
        op: 'render',
        action: { op: 'start', target, sha256, binding, fps: 10, mp4: true },
      },
    })
  );
  expect(host.textContent).toContain('server.running');
  expect(description('cancelExport')).toContain('server.running');
});

it('checks a staged MP4 against the local source before sending confirmation', async () => {
  const original = new File(['source'], 'source.mp4');
  const result = new File(['result'], 'result.mp4');
  const receipt = { container: 'mp4', bytes: 6 };
  const source = { assetId: 'original', bytes: 6, sha256 };
  const delivery = { token: 'verification', assetId: 'result', fps: 10, receipt, source };
  calls.read.mockResolvedValueOnce(result).mockResolvedValueOnce(original);
  calls.server.mockImplementation(async ({ action }) =>
    action.action?.op === 'resume'
      ? { success: true, view: { phase: 'verifying', key, progress: 1000, delivery } }
      : { success: true }
  );
  await render(false);
  expect(calls.verify).toHaveBeenCalledExactlyOnceWith(
    result,
    receipt,
    10,
    expect.anything(),
    original,
    undefined
  );
  expect(calls.server).toHaveBeenCalledWith(
    expect.objectContaining({
      action: {
        op: 'render',
        action: { op: 'confirm', key, token: 'verification', accepted: true },
      },
    })
  );
});

it('requires a new size check after a one byte edit and submits the exact approved project separately', async () => {
  const binding = crypto.randomUUID();
  const initial = {
    profileId: 'webcodecs-avc-aac',
    width: 1920,
    height: 1080,
    durationUs: 30000000,
    fps: { numerator: 30, denominator: 1 },
    videoMode: 'render',
    audioMode: 'copy',
    preset: 'size',
    presetVersion: 1,
    targetBytes: 8874171,
  } as const;
  const inspect = vi.fn();
  const reply = vi.fn();
  calls.send.mockResolvedValue({ success: true });
  calls.server.mockImplementation(async ({ action }) => {
    if (action.op !== 'render')
      return {
        success: true,
        connection: {
          state: action.op === 'probe' ? 'connected' : 'configured',
          binding,
          port: 3113,
        },
      };
    if (action.action.op === 'probe-size') return reply();
    if (action.action.op === 'start')
      return { success: true, view: { phase: 'running', key, progress: 250 } };
    return { success: true };
  });
  const panels = (targetBytes: number, format: 'mp4' | 'webm' = 'mp4') => {
    const plan = { ...initial, targetBytes };
    inspect.mockResolvedValue({ op: 'probe-size', plan, bitrate: 2190973 });
    return (
      <DesktopExportRecovery messaging={messaging}>
        <BackgroundExportPanels
          workspace={{ snapshot, save, size: { target, plan, inspect } }}
          settings={{ frameRate: 30, format }}
          preset="size"
          disabled={false}
          onOpenResult={open}
        />
      </DesktopExportRecovery>
    );
  };
  await act(async () => root.render(panels(initial.targetBytes, 'webm')));
  expect(host.textContent).not.toContain('server.sizeCheck');
  await act(async () => root.render(panels(initial.targetBytes)));
  expect(host.textContent).toContain('server.sizeCheck');
  expect(inspect).not.toHaveBeenCalled();
  reply.mockResolvedValueOnce({ success: false, error: 'unsupported' });
  await act(async () => click('server.sizeCheck'));
  expect(host.textContent).toContain('server.sizeUnavailable');
  reply.mockResolvedValue({ success: true, sizeUntil: Date.now() + 45000 });
  await act(async () => click('server.sizeCheck'));
  expect(host.textContent).toContain('server.mp4Start');
  await act(async () => root.render(panels(initial.targetBytes + 1)));
  expect(host.textContent).not.toContain('server.mp4Start');
  await act(async () => click('server.sizeCheck'));
  expect(calls.prepare).not.toHaveBeenCalled();
  expect(host.textContent).toContain('server.sizeConsent');
  expect(description('server.mp4Start')).toContain('server.sizeConsent');
  expect(description('server.mp4Start')).toContain('server.sizeReady');
  const size = {
    op: 'probe-size',
    plan: { ...initial, targetBytes: initial.targetBytes + 1 },
    bitrate: 2190973,
  };
  expect(calls.server).toHaveBeenCalledWith(
    expect.objectContaining({
      action: { op: 'render', action: { op: 'probe-size', target, binding, size } },
    })
  );
  await act(async () => click('server.mp4Start'));
  expect(calls.prepare).toHaveBeenCalledWith(
    snapshot,
    expect.any(String),
    expect.anything(),
    true,
    30,
    size
  );
  expect(calls.server).toHaveBeenCalledWith(
    expect.objectContaining({
      action: { op: 'render', action: { op: 'start', target, binding, size, fps: 30, sha256 } },
    })
  );
  expect(host.textContent).toContain('server.running');
});

it('shows the remote recipient before submission and sends only the verified binding to the worker', async () => {
  const httpsOrigin = 'https://render.example:9443';
  const binding = crypto.randomUUID();
  calls.send.mockResolvedValue({ success: true });
  calls.server.mockImplementation(async ({ action }) => {
    if (action.op === 'render') return respond({ action: action.action } as NativeRenderMessage);
    return {
      success: true,
      connection: {
        state: action.op === 'probe' ? 'connected' : 'configured',
        binding,
        port: 3113,
        httpsOrigin,
      },
    };
  });
  await act(async () =>
    root.render(
      <DesktopExportRecovery messaging={messaging}>
        <BackgroundExportPanels
          workspace={{ snapshot, save }}
          settings={{ format: 'webm', frameRate: 30 }}
          disabled={false}
          onOpenResult={open}
        />
      </DesktopExportRecovery>
    )
  );
  expect(host.textContent).toContain(httpsOrigin);
  expect(host.textContent).toContain('server.destination');
  expect(host.textContent).toContain('server.consent');
  expect(description('server.start')).toContain(httpsOrigin);
  expect(description('server.start')).toContain('server.consent');
  expect(calls.prepare).not.toHaveBeenCalled();
  await act(async () => click('server.start'));
  expect(calls.server).toHaveBeenCalledWith(
    expect.objectContaining({
      action: { op: 'render', action: { op: 'start', target, binding, fps: 30, sha256 } },
    })
  );
});
