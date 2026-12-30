import { expect, expectTypeOf, it } from 'vitest';
import { NATIVE_RECORDING_SETS_V1 } from './platform-types';

import type {
  AppControllerLeaseMessage,
  AppHelloMessage,
  ExtensionControllerAcquireMessage,
  ExtensionPingMessage,
} from './handshake-message-types';
import type {
  NativeAppCapabilities,
  NativeCaptureMode,
  NativeRecordingMode,
} from './platform-types';
import type { NativeEffectiveQualitySettings, NativeTrayActionKind } from './settings-types';
import type { NativeAppError, NativeRecordingStatus } from './status-types';

it('keeps native handshake messages discriminated by direction and purpose', () => {
  expectTypeOf<AppHelloMessage['type']>().toEqualTypeOf<'app.hello'>();
  expectTypeOf<
    ExtensionControllerAcquireMessage['type']
  >().toEqualTypeOf<'extension.controller.acquire'>();
  expectTypeOf<AppControllerLeaseMessage['status']>().toEqualTypeOf<
    'granted' | 'owned-by-other-profile' | 'rejected'
  >();
  expectTypeOf<ExtensionPingMessage>().toMatchTypeOf<{ nonce: string; sentAtEpochMs: number }>();
});

it('keeps native platform, settings, and status restrictions explicit', () => {
  expectTypeOf<Exclude<NativeCaptureMode, NativeRecordingMode>>().toEqualTypeOf<'all-screens'>();
  expectTypeOf<NativeAppCapabilities['codecs']['containers'][number]>().toEqualTypeOf<'mp4'>();
  expectTypeOf<NativeEffectiveQualitySettings['encoder']>().toEqualTypeOf<
    'hardware' | 'software'
  >();
  expectTypeOf<NativeTrayActionKind>().not.toEqualTypeOf<'unknown'>();
  expectTypeOf<NativeRecordingStatus['status']>().not.toEqualTypeOf<'stopped'>();
  expectTypeOf<NativeAppError>().toMatchTypeOf<{ recoverable: boolean }>();
});

it('keeps recording sets optional and bounds the complete delivery', () => {
  expectTypeOf<AppHelloMessage['capabilities']['recordingSets']>().toEqualTypeOf<
    typeof NATIVE_RECORDING_SETS_V1 | undefined
  >();
  expectTypeOf<'recording-set-v1'>().toMatchTypeOf<
    import('./handshake-message-types').ExtensionHelloMessage['capabilities'][number]
  >();
  expect(NATIVE_RECORDING_SETS_V1).toEqual({
    version: 1,
    maxMembers: 4,
    maxSegmentsPerStream: 256,
    maxSessionUs: 43_200_000_000,
    maxTotalBytes: 8_589_934_592,
  });
});

it('keeps render negotiation optional on the v2 capture handshake', () => {
  expectTypeOf<AppHelloMessage['capabilities']['renderJobs']>().toEqualTypeOf<
    import('../video/render-jobs').RenderOffer | undefined
  >();
  expectTypeOf<'render-jobs-v1'>().toMatchTypeOf<
    import('./handshake-message-types').ExtensionHelloMessage['capabilities'][number]
  >();
});
