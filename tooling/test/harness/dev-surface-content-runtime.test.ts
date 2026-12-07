import { CaptureMessageType } from '@sniptale/runtime-contracts/messaging/capture-messages';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import {
  isContentPrivilegedActionActivationKey,
  isContentPrivilegedActionCapability,
  isContentPrivilegedActionRuntimeToken,
  isContentPrivilegedActionTrustedEventProof,
  isRecentCaptureEditorAssetCapability,
} from '@sniptale/runtime-contracts/protocol/content-privileged-action';
import { describe, expect, it, vi } from 'vitest';
import {
  DESIGN_REVIEW_SESSION_PORT,
  parseDesignReviewSessionReply,
  type DesignReviewSessionReply,
  type DesignReviewSessionRequest,
} from '../../../apps/extension/src/contracts/design-review-session';
import {
  createContentDevRuntimeController,
  installContentDevDesignReviewSessionPortMock,
} from './dev-surface-content-runtime';
import { isRuntimeResponseOverrideHandler } from './browser-mocks/browser-mocks.types';

async function invoke(
  controller: ReturnType<typeof createContentDevRuntimeController>,
  message: { type: string } & Record<string, unknown>
): Promise<Record<string, unknown>> {
  const override = controller.responses[message.type];
  expect(override).toBeDefined();
  const result = isRuntimeResponseOverrideHandler(override) ? await override(message) : override;
  return result as Record<string, unknown>;
}

describe('dev-surface-content-runtime', () => {
  it('returns screenshot status, session renewal, and tracks viewport mutations', async () => {
    const controller = createContentDevRuntimeController();
    const initial = await invoke(controller, { type: MessageType.SCREENSHOT_MODE_STATUS });
    expect(initial).toEqual({
      success: true,
      enabled: true,
      pageZoom: 1,
      viewport: null,
    });

    controller.setViewport({
      presetId: 'desktop-hd',
      target: 'window',
      width: 1280,
      height: 720,
    });
    const updated = await invoke(controller, { type: MessageType.SCREENSHOT_MODE_STATUS });
    expect(updated['viewport']).toEqual({
      presetId: 'desktop-hd',
      target: 'window',
      width: 1280,
      height: 720,
    });

    const renew = await invoke(controller, {
      type: CaptureMessageType.RENEW_SCREENSHOT_SURFACE_SESSION,
    });
    expect(renew).toEqual({ success: true });
  });

  it('maintains annotation fork session revisions across read, write, stale check, and clear', async () => {
    const controller = createContentDevRuntimeController();
    const read1 = await invoke(controller, {
      type: MessageType.ANNOTATION_FORK_SESSION,
      operation: 'read',
    });
    expect(read1['success']).toBe(true);
    const rev1 = read1['revision'] as number;

    const write1 = await invoke(controller, {
      type: MessageType.ANNOTATION_FORK_SESSION,
      operation: 'write',
      expectedRevision: rev1,
      payload: '{"frame":{"effectMode":"focus"}}',
    });
    expect(write1).toEqual({ success: true, result: 'written', revision: rev1 + 1 });

    const stale = await invoke(controller, {
      type: MessageType.ANNOTATION_FORK_SESSION,
      operation: 'write',
      expectedRevision: rev1,
      payload: '{"stale":true}',
    });
    expect(stale).toEqual({ success: true, result: 'stale', revision: rev1 + 1 });

    const read2 = await invoke(controller, {
      type: MessageType.ANNOTATION_FORK_SESSION,
      operation: 'read',
    });
    expect(read2['payload']).toBe('{"frame":{"effectMode":"focus"}}');

    const cleared = await invoke(controller, {
      type: MessageType.ANNOTATION_FORK_SESSION,
      operation: 'clear',
      expectedRevision: rev1 + 1,
    });
    expect(cleared).toEqual({ success: true, result: 'cleared', revision: rev1 + 2 });
  });

  it('issues typed privileged-action tokens and handles local gallery/editor workflow', async () => {
    const openEditorUrl = vi.fn();
    const persistImage = vi.fn(async () => ({ assetId: 'asset-local-42' }));
    const controller = createContentDevRuntimeController({
      now: () => 1_700_000_000_000,
      openEditorUrl,
      persistImage,
    });

    const keyRes = await invoke(controller, {
      type: MessageType.REQUEST_CONTENT_PRIVILEGED_ACTION_ACTIVATION_KEY,
    });
    expect(isContentPrivilegedActionActivationKey(keyRes['activationKey'])).toBe(true);

    const tokenRes = await invoke(controller, {
      type: MessageType.REQUEST_CONTENT_PRIVILEGED_ACTION_RUNTIME_TOKEN,
    });
    expect(isContentPrivilegedActionRuntimeToken(tokenRes['runtimeToken'])).toBe(true);

    const proofRes = await invoke(controller, {
      type: MessageType.REQUEST_CONTENT_PRIVILEGED_ACTION_PROOF,
    });
    expect(isContentPrivilegedActionTrustedEventProof(proofRes['trustedEventProof'])).toBe(true);

    const capRes = await invoke(controller, {
      type: MessageType.REQUEST_CONTENT_PRIVILEGED_ACTION_CAPABILITY,
      requestId: 'req-99',
    });
    expect(isContentPrivilegedActionCapability(capRes['contentIntent'])).toBe(true);

    const saveRes = await invoke(controller, {
      type: MessageType.SAVE_SCREENSHOT_TO_GALLERY,
      dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      filename: 'sandbox.png',
    });
    expect(saveRes['success']).toBe(true);
    expect(saveRes['assetId']).toBe('asset-local-42');
    expect(isRecentCaptureEditorAssetCapability(saveRes['editorAssetCapability'])).toBe(true);

    const openRes = await invoke(controller, {
      type: MessageType.OPEN_EDITOR_WITH_IMAGE,
      assetId: 'asset-local-42',
    });
    expect(openRes['success']).toBe(true);
    expect(openEditorUrl).toHaveBeenCalledOnce();
    const openedUrl = openEditorUrl.mock.calls[0]?.[0] as string;
    expect(openedUrl).toContain('/apps/extension/src/editor/index.html');
    expect(openedUrl).toContain('profile=image-editor');
    expect(openedUrl).toContain('assetId=asset-local-42');
  });

  it('validates frame annotation rasterize references and handles lifecycle operations', async () => {
    const controller = createContentDevRuntimeController();

    expect(
      await invoke(controller, {
        type: MessageType.FRAME_ANNOTATION_RASTERIZE,
        operation: 'prepare',
        leaseId: 'lease-1',
      })
    ).toEqual({ success: true, result: 'lease-1' });

    expect(
      await invoke(controller, {
        type: MessageType.FRAME_ANNOTATION_RASTERIZE,
        operation: 'cancel',
        leaseId: 'lease-1',
      })
    ).toEqual({ success: true });

    expect(
      await invoke(controller, {
        type: MessageType.FRAME_ANNOTATION_RASTERIZE,
        operation: 'rasterize',
        reference: { jobId: 'job-1', revision: -1, inputSha256: 'not-a-sha256' },
      })
    ).toEqual({ success: false, error: 'Invalid frame annotation raster reference' });

    expect(
      await invoke(controller, {
        type: MessageType.FRAME_ANNOTATION_RASTERIZE,
        operation: 'rasterize',
        reference: { jobId: 'job-1' },
      })
    ).toEqual({ success: false, error: 'Invalid frame annotation raster reference' });
  });

  it('wires AI settings and session handlers and resets AI sandbox state', async () => {
    const controller = createContentDevRuntimeController({
      aiScenario: 'success',
      aiTiming: { successDelayMs: 0, slowDelayMs: 0, errorDelayMs: 0 },
    });

    expect(controller.getState().ai).toEqual({
      scenario: 'success',
      requestCount: 0,
      cancelledCount: 0,
      lastPrompt: null,
      lastMode: null,
    });

    const catalog = await invoke(controller, {
      type: MessageType.AI_SETTINGS_QUERY,
      operation: 'read-model-selection-bootstrap',
    });
    expect(catalog['success']).toBe(true);
    expect(
      ((catalog['modelSelection'] as { models: unknown[] } | undefined)?.models ?? []).length
    ).toBeGreaterThanOrEqual(2);

    controller.setAiScenario('empty');
    expect(controller.getState().ai.scenario).toBe('empty');
    const emptyCatalog = await invoke(controller, {
      type: MessageType.AI_SETTINGS_QUERY,
      operation: 'read-model-selection-bootstrap',
    });
    expect((emptyCatalog['modelSelection'] as { models: unknown[] } | undefined)?.models).toEqual(
      []
    );

    controller.reset();
    expect(controller.getState().ai.scenario).toBe('success');
  });

  it('handles local DESIGN_REVIEW_SESSION_PORT open, save, stale, clear, and resume lifecycle', async () => {
    const controller = createContentDevRuntimeController();
    const port = controller.designReviewSession.createPort();

    const send = (request: DesignReviewSessionRequest): Promise<DesignReviewSessionReply> =>
      new Promise((resolve) => {
        const listener = (message: unknown) => {
          port.onMessage.removeListener(listener);
          const parsed = parseDesignReviewSessionReply(message);
          expect(parsed).not.toBeNull();
          resolve(parsed!);
        };
        port.onMessage.addListener(listener);
        port.postMessage(request);
      });

    const openReply = await send({
      kind: 'open',
      requestId: '40000000-0000-4000-8000-000000000001',
    });
    expect(openReply.status).toBe('ready');
    expect(openReply.lease).toBeTruthy();
    expect(openReply.revision).toBe(0);
    expect(openReply.available).toBe(false);

    const saveReply = await send({
      kind: 'save',
      requestId: '40000000-0000-4000-8000-000000000002',
      lease: openReply.lease!,
      expectedRevision: 0,
      payload: '{"version":1,"entries":[]}',
    });
    expect(saveReply.status).toBe('ready');
    expect(saveReply.revision).toBe(1);

    const staleReply = await send({
      kind: 'save',
      requestId: '40000000-0000-4000-8000-000000000003',
      lease: openReply.lease!,
      expectedRevision: 0,
      payload: '{"version":1,"entries":["stale"]}',
    });
    expect(staleReply.status).toBe('stale');
    expect(staleReply.revision).toBe(1);

    controller.designReviewSession.setClearDelay(25);
    const pendingClear = send({
      kind: 'clear',
      requestId: '40000000-0000-4000-8000-000000000004',
      lease: openReply.lease!,
      expectedRevision: 1,
      payload: '{"version":1,"entries":[]}',
    });
    expect(controller.getState().designReviewSession.clearCount).toBe(0);
    const clearReply = await pendingClear;
    expect(clearReply.status).toBe('ready');
    expect(clearReply.revision).toBe(2);

    controller.designReviewSession.setPayload(null);
    controller.designReviewSession.setResumablePayload('{"version":1,"resumed":true}');
    const resumeReply = await send({
      kind: 'resume',
      requestId: '40000000-0000-4000-8000-000000000005',
      lease: openReply.lease!,
      expectedRevision: 2,
    });
    expect(resumeReply.status).toBe('ready');
    expect(resumeReply.payload).toBe('{"version":1,"resumed":true}');
    expect(controller.getState().designReviewSession.saveCount).toBe(1);
    expect(controller.getState().designReviewSession.clearCount).toBe(1);
    expect(controller.getState().designReviewSession.resumeCount).toBe(1);

    port.disconnect();
    controller.reset();
    expect(controller.getState().designReviewSession.hasPayload).toBe(false);
    expect(controller.getState().designReviewSession.revision).toBe(0);
  });

  it('intercepts only DESIGN_REVIEW_SESSION_PORT in chrome.runtime.connect', () => {
    const controller = createContentDevRuntimeController();
    const fallbackPort = { name: 'other-port' } as chrome.runtime.Port;
    const baseConnect = vi.fn(() => fallbackPort);
    const fakeHost = { chrome: { runtime: { connect: baseConnect } } };

    installContentDevDesignReviewSessionPortMock(() => controller.designReviewSession, fakeHost);

    const reviewPort = fakeHost.chrome.runtime.connect({ name: DESIGN_REVIEW_SESSION_PORT });
    expect(reviewPort.name).toBe(DESIGN_REVIEW_SESSION_PORT);
    expect(baseConnect).not.toHaveBeenCalled();

    const otherPort = fakeHost.chrome.runtime.connect({ name: 'other-port' });
    expect(otherPort).toBe(fallbackPort);
    expect(baseConnect).toHaveBeenCalledOnce();
  });
});
