import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { projectVoice } from './project-voice';
import { createTextTakeBatchFixture } from '../../workflows/video-review/text-take-batch.test-support';

const io = vi.hoisted(() => ({ job: vi.fn(), publish: vi.fn(), discard: vi.fn() }));
vi.mock('../../workflows/audio-jobs/client', () => ({ runReviewSpeechJob: io.job }));
vi.mock('../../composition/persistence/assets/audio-staging', () => ({
  readAudioStaging: async () => new Blob(['audio'], { type: 'audio/mpeg' }),
  discardAudioStaging: io.discard,
}));
vi.mock('../../workflows/video-review/speech-audio', () => ({
  decodeReviewSpeechDuration: async () => 1,
}));
vi.mock('../../composition/persistence/projects', () => ({
  prepareProjectAsset: async () => ({
    id: 'prepared-1',
    protect: async () => {},
    publish: io.publish,
    cancel: async () => {},
    discard: async () => {},
  }),
}));
vi.mock('../../features/media-hub/events', () => ({ publishMediaHubLibraryChanged: vi.fn() }));
const speech = {
  type: 'audio',
  staged: { id: 'private-staging', mimeType: 'audio/mpeg', size: 5 },
};
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal(
    'AudioContext',
    class {
      async decodeAudioData() {
        return { duration: 1 };
      }
      async close() {}
    }
  );
  io.job.mockResolvedValue(speech);
  io.discard.mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllGlobals());

function setup() {
  const fixture = createTextTakeBatchFixture(1);
  const voice = projectVoice(
    fixture.session,
    (v) => v === 'current',
    () => true
  );
  const generate = {
    action: 'generate',
    job: crypto.randomUUID(),
    ids: ['text-0'],
    profile: { modelId: 'model1', voiceId: 'voice', responseFormat: 'mp3' },
    approved: {
      modelId: 'model1',
      approvedProviderId: 'provider1',
      approvedModelCode: 'code1',
      approvedDestination: 'sha256:' + 'a'.repeat(64),
    },
  };
  const finish = () => vi.waitFor(() => expect(voice.busy()).toBe(false));
  return { fixture, voice, generate, finish };
}
it('keeps a single generation through observer loss', async () => {
  const { voice, generate, finish } = setup();
  const gate = Promise.withResolvers<typeof speech>();
  io.job.mockReturnValueOnce(gate.promise);
  voice.submit('current', generate);
  await vi.waitFor(() => expect(io.job).toHaveBeenCalledOnce());
  expect(voice.summary().active).toEqual(generate.job);
  gate.resolve(speech);
  await finish();
  expect(voice.submit('current', generate)).toMatchObject({ running: false });
  expect(voice.summary().previews).toHaveLength(1);
  expect(JSON.stringify(voice.summary())).not.toContain('private-staging');
  expect(io.job).toHaveBeenCalledOnce();
  voice.close();
  await vi.waitFor(() => expect(io.discard).toHaveBeenCalledOnce());
});
it('cancels the owner and releases stale previews', async () => {
  const { voice, generate, finish } = setup();
  expect(() => voice.submit('previous', generate)).toThrow('stale');
  const gate = Promise.withResolvers<typeof speech>();
  io.job.mockReturnValueOnce(gate.promise);
  voice.submit('current', generate);
  await vi.waitFor(() => expect(io.job).toHaveBeenCalledOnce());
  voice.submit('current', { action: 'cancel', job: generate.job });
  gate.resolve(speech);
  await finish();
  expect(voice.getJob(generate.job).error).toBe('cancelled');
  expect(voice.summary().previews).toHaveLength(0);
  expect(io.discard).toHaveBeenCalledOnce();
  voice.close();
});
it('applies once after reconnect', async () => {
  const { voice, generate, fixture, finish } = setup();
  voice.submit('current', generate);
  await finish();
  const clip = voice.summary().previews[0]!;
  const apply = {
    action: 'apply',
    job: crypto.randomUUID(),
    ids: [clip.clipId],
    muteSource: false,
  };
  voice.submit('current', apply);
  await finish();
  expect(voice.getJob(apply.job).error).toBeUndefined();
  voice.submit('current', apply);
  voice.submit('current', { ...apply, job: crypto.randomUUID() });
  await finish();
  expect(fixture.stored().workspace.history).toHaveLength(1);
  expect(fixture.commit).toHaveBeenCalledOnce();
  expect(io.publish).toHaveBeenCalledOnce();
  expect(io.job).toHaveBeenCalledOnce();
  expect(voice.summary().previews[0]?.accepted).toBe(true);
  voice.close();
});
const dictate = vi.hoisted(() => vi.fn());
vi.mock('../../platform/runtime-messaging/standalone', () => ({ recognizeEditorVoice: dictate }));
it('checks WAV shape and cancels only the matching dictation', async () => {
  const { voice } = setup();
  const input = {
    action: 'dictate',
    job: crypto.randomUUID(),
    durationSeconds: 1,
    preferences: { language: 'en-US', mode: 'local-first', microphoneDeviceId: null },
  };
  const bytes = new Uint8Array(32044);
  const audio = () => new File([bytes], 'sample.wav', { type: 'audio/wav' });
  await expect(voice.dictate(input, new File([], 'empty'))).rejects.toThrow('invalid');
  expect(await voice.dictate(input, audio())).toMatchObject({ error: 'unexpected' });
  const header = new DataView(bytes.buffer);
  header.setUint32(0, 0x52494646);
  header.setUint32(8, 0x57415645);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, 16000, true);
  header.setUint16(34, 16, true);
  header.setUint32(40, 32000, true);
  dictate.mockResolvedValue('hello');
  expect(await voice.dictate(input, audio())).toEqual({ text: 'hello' });
  const pending = voice.dictate(input, audio());
  voice.submit('current', { action: 'stop-dictation', job: input.job });
  expect(await pending).toHaveProperty('error');
  voice.close();
});
it('does not charge again for an outstanding take and releases it on discard', async () => {
  const { voice, generate, finish } = setup();
  expect(() => voice.getJob(generate.job)).toThrow('stale');
  voice.submit('current', generate);
  const repeat = () => voice.submit('current', { ...generate, job: crypto.randomUUID() });
  expect(repeat).toThrow('busy');
  await finish();
  expect(repeat).toThrow('busy');
  const id = voice.summary().previews[0]!.clipId;
  expect(voice.asset(id)?.size).toBe(5);
  voice.submit('current', { action: 'discard', ids: [id] });
  expect(voice.asset(id)).toBeUndefined();
  expect(io.job).toHaveBeenCalledOnce();
  const apply = { action: 'apply', job: crypto.randomUUID(), ids: [id], muteSource: false };
  voice.submit('current', apply);
  await finish();
  expect(voice.getJob(apply.job).error).toBe('stale');
  voice.close();
  expect(repeat).toThrow('stale');
});
it('handles invalid local selections and missing recognition capability', async () => {
  const { voice, finish } = setup();
  for (const fields of [
    { action: 'prepare', textId: 'text-0' },
    { action: 'recognize', input: {} },
  ]) {
    const job = crypto.randomUUID();
    voice.submit('current', { ...fields, job });
    await finish();
    expect(voice.getJob(job).error).toBeTruthy();
  }
  expect(voice.recognition().active).toBeUndefined();
  voice.close();
});

it('retains the first direct line after provider failure and disallows cross-mode apply', async () => {
  const { voice, generate, fixture, finish } = setup();
  const { ids: _ids, ...settings } = generate;
  const direct = { at: 1, end: 3, subtitles: true };
  const lines = ['One', 'Two'].map((text) => ({ id: crypto.randomUUID(), text }));
  const request = { ...settings, action: 'generate-direct', direct, lines, muteSource: false };
  io.job.mockResolvedValueOnce(speech).mockRejectedValueOnce(Error('failed'));
  voice.submit('current', request);
  await finish();
  expect(voice.getJob(request.job)).toMatchObject({ completed: 1, error: 'failed' });
  expect(voice.submit('current', request)).toMatchObject({ running: false });
  const result = voice.summary().previews;
  expect(result).toHaveLength(1);
  expect(result[0]).toMatchObject({ direct: true, textSnapshot: { text: 'One' } });
  expect(() => voice.submit('current', { ...request, job: crypto.randomUUID() })).toThrow('busy');
  const apply = {
    action: 'apply',
    job: crypto.randomUUID(),
    ids: [result[0]!.clipId],
    muteSource: false,
  };
  voice.submit('current', apply);
  await finish();
  expect(voice.getJob(apply.job).error).toBe('failed');
  expect(fixture.stored().workspace.history).toHaveLength(0);
  voice.submit('current', { ...apply, direct, job: crypto.randomUUID() });
  await finish();
  expect(fixture.stored().workspace.history).toHaveLength(1);
  expect(io.job).toHaveBeenCalledTimes(2);
  voice.close();
});
