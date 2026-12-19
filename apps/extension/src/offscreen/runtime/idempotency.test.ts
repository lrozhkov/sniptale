import { expect, it, vi } from 'vitest';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import { VideoMessageType } from '@sniptale/runtime-contracts/video/messages';
import {
  OFFSCREEN_COMMAND_CORRELATION_KEYS,
  executeOffscreenResponseCommand,
  getOffscreenCommandIdempotencyPolicy,
  markOffscreenSideEffectCommand,
} from './idempotency';
import { handledOffscreenRuntimeMessageTypes } from './message-types';

it('declares idempotency policy for every offscreen side-effect route', () => {
  expect(OFFSCREEN_COMMAND_CORRELATION_KEYS).toEqual([
    'jobId',
    'downloadOperationId',
    'recordingId',
    'desktopMediaRequestId',
    'requestId',
    'sessionId',
    'peerId',
    'runtime',
  ]);

  for (const type of handledOffscreenRuntimeMessageTypes) {
    const policy = getOffscreenCommandIdempotencyPolicy(type);
    expect(policy.reason.length).toBeGreaterThan(0);
  }

  for (const type of [
    MessageType.OFFSCREEN_VOICE_INPUT_STATUS,
    MessageType.OFFSCREEN_VOICE_INPUT_START,
    MessageType.OFFSCREEN_VOICE_INPUT_STOP,
  ] as const) {
    expect(getOffscreenCommandIdempotencyPolicy(type)).toEqual({
      idempotent: true,
      reason: expect.any(String),
    });
  }
});

it('tracks job-correlated raster commands and shares duplicate completion', async () => {
  const first = markOffscreenSideEffectCommand({
    capabilityGeneration: 'generation-1',
    message: {
      reference: { jobId: 'job-1' },
      type: MessageType.OFFSCREEN_FRAME_ANNOTATION_RASTERIZE,
    },
  });
  expect(first).toEqual({ duplicate: false, completeWith: expect.any(Function) });

  const duplicate = markOffscreenSideEffectCommand({
    capabilityGeneration: 'generation-1',
    message: {
      reference: { jobId: 'job-1' },
      type: MessageType.OFFSCREEN_FRAME_ANNOTATION_RASTERIZE,
    },
  });
  expect(duplicate).toEqual({ duplicate: true, completion: expect.any(Promise) });

  const otherJob = markOffscreenSideEffectCommand({
    capabilityGeneration: 'generation-1',
    message: {
      reference: { jobId: 'job-2' },
      type: MessageType.OFFSCREEN_FRAME_ANNOTATION_RASTERIZE,
    },
  });
  expect(otherJob.duplicate).toBe(false);

  if (!('completeWith' in first) || !('completion' in duplicate)) {
    throw new Error('Expected tracked command and duplicate completion');
  }

  await expect(first.completeWith(Promise.resolve())).resolves.toBeUndefined();
  await expect(duplicate.completion).resolves.toBeUndefined();
});

it('namespaces desktop replay by command, request, and authority generation', () => {
  const prepare = markOffscreenSideEffectCommand({
    capabilityGeneration: 'generation-desktop-scope',
    message: { requestId: 'desktop-scope', type: MessageType.OFFSCREEN_PREPARE_DESKTOP_FRAME },
  });
  const capture = markOffscreenSideEffectCommand({
    capabilityGeneration: 'generation-desktop-scope',
    message: { requestId: 'desktop-scope', type: MessageType.OFFSCREEN_CAPTURE_DESKTOP_FRAME },
  });
  const nextGeneration = markOffscreenSideEffectCommand({
    capabilityGeneration: 'generation-desktop-scope-next',
    message: { requestId: 'desktop-scope', type: MessageType.OFFSCREEN_PREPARE_DESKTOP_FRAME },
  });

  expect(prepare).toEqual({ duplicate: false, completeWith: expect.any(Function) });
  expect(capture).toEqual({ duplicate: false, completeWith: expect.any(Function) });
  expect(nextGeneration).toEqual({ duplicate: false, completeWith: expect.any(Function) });
});

it('separates countdown generations while retaining duplicate command completion', async () => {
  const type = VideoMessageType.OFFSCREEN_VIDEO_RECORDING_CAMERA_OFFER;
  const first = markOffscreenSideEffectCommand({
    capabilityGeneration: 'countdown-generation',
    message: { type, peerId: 'countdown:["recording","document",0]' },
  });
  const duplicate = markOffscreenSideEffectCommand({
    capabilityGeneration: 'countdown-generation',
    message: { type, peerId: 'countdown:["recording","document",0]' },
  });
  const next = markOffscreenSideEffectCommand({
    capabilityGeneration: 'countdown-generation',
    message: { type, peerId: 'countdown:["recording","document",1]' },
  });
  expect(first.duplicate).toBe(false);
  expect(duplicate.duplicate).toBe(true);
  expect(next.duplicate).toBe(false);
});

it('shares one camera negotiation per peer without replaying it across peers', async () => {
  const firstPeer = markOffscreenSideEffectCommand({
    capabilityGeneration: 'camera-generation',
    message: {
      peerId: 'camera-peer-1',
      type: VideoMessageType.OFFSCREEN_VIDEO_RECORDING_CAMERA_OFFER,
    },
  });
  const duplicateFirstPeer = markOffscreenSideEffectCommand({
    capabilityGeneration: 'camera-generation',
    message: {
      peerId: 'camera-peer-1',
      type: VideoMessageType.OFFSCREEN_VIDEO_RECORDING_CAMERA_OFFER,
    },
  });
  const secondPeer = markOffscreenSideEffectCommand({
    capabilityGeneration: 'camera-generation',
    message: {
      peerId: 'camera-peer-2',
      type: VideoMessageType.OFFSCREEN_VIDEO_RECORDING_CAMERA_OFFER,
    },
  });

  expect(firstPeer).toEqual({ duplicate: false, completeWith: expect.any(Function) });
  expect(duplicateFirstPeer).toEqual({ duplicate: true, completion: expect.any(Promise) });
  expect(secondPeer).toEqual({ duplicate: false, completeWith: expect.any(Function) });

  if (
    !('completeWith' in firstPeer) ||
    !('completion' in duplicateFirstPeer) ||
    !('completeWith' in secondPeer)
  ) {
    throw new Error('Expected peer-scoped camera negotiation tracking');
  }

  await expect(firstPeer.completeWith(Promise.resolve('peer-1-answer'))).resolves.toBe(
    'peer-1-answer'
  );
  await expect(duplicateFirstPeer.completion).resolves.toBe('peer-1-answer');
  await expect(secondPeer.completeWith(Promise.resolve('peer-2-answer'))).resolves.toBe(
    'peer-2-answer'
  );
});

it('does not mutate idempotency state for commands that are intentionally untracked', () => {
  const first = markOffscreenSideEffectCommand({
    capabilityGeneration: 'generation-1',
    message: {
      type: VideoMessageType.OFFSCREEN_VIDEO_RECORDING_MEDIA_DEVICES,
    },
  });
  const second = markOffscreenSideEffectCommand({
    capabilityGeneration: 'generation-1',
    message: {
      type: VideoMessageType.OFFSCREEN_VIDEO_RECORDING_MEDIA_DEVICES,
    },
  });

  expect(first).toEqual({ duplicate: false, tracked: false });
  expect(second).toEqual({ duplicate: false, tracked: false });
});

it('replays the exact response produced by a signed voice command', async () => {
  const execute = () => ({ success: true as const, snapshot: { phase: 'idle' as const } });
  const message = {
    requestId: 'voice-status-response-replay',
    type: MessageType.OFFSCREEN_VOICE_INPUT_STATUS,
  };
  const first = executeOffscreenResponseCommand({
    capabilityGeneration: 'voice-generation-response-replay',
    execute,
    message,
  });
  const duplicate = executeOffscreenResponseCommand({
    capabilityGeneration: 'voice-generation-response-replay',
    execute,
    message,
  });

  expect(first).toEqual({
    duplicate: false,
    response: { success: true, snapshot: { phase: 'idle' } },
  });
  expect(duplicate).toEqual({ duplicate: true, completion: expect.any(Promise) });
  if (!duplicate.duplicate) throw new Error('Expected duplicate voice command');
  await expect(duplicate.completion).resolves.toEqual({
    success: true,
    snapshot: { phase: 'idle' },
  });
});

it('rechecks data preparation instead of replaying readiness from an old connection', () => {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    expect(
      markOffscreenSideEffectCommand({
        capabilityGeneration: 'page-preparation',
        message: { type: MessageType.OFFSCREEN_PREPARE_PAGE_PACKAGE_DOWNLOAD },
      })
    ).toEqual({ duplicate: false, tracked: false });
  }
});

it('replays workspace admission by request identity without retaining authentication in correlation', async () => {
  const execute = vi.fn(() => ({ success: true, result: 'accepted' }));
  const message = {
    type: MessageType.OFFSCREEN_SYNC_WORKSPACE_START,
    requestId: crypto.randomUUID(),
    source: { kind: 'join', identity: { incarnation: crypto.randomUUID(), revision: 1 } },
    authentication: { kind: 'bearer', accessToken: 'private-workspace-token' },
  };
  const args = { capabilityGeneration: crypto.randomUUID(), message, execute };
  const first = executeOffscreenResponseCommand(args);
  const replay = executeOffscreenResponseCommand(args);
  expect(first.duplicate).toBe(false);
  expect(replay.duplicate).toBe(true);
  if (replay.duplicate)
    expect(await replay.completion).toEqual({ success: true, result: 'accepted' });
  expect(execute).toHaveBeenCalledOnce();
});
