import type { RecognitionView, RemoteTake } from '../../composition/video-review/use-session';
import { AudioJobProviderError } from '../../workflows/audio-jobs/failure';
import type { VoiceJob } from './project-voice';

export type VoiceTransport = (
  generation: string,
  version: string,
  input: unknown,
  file?: File,
  signal?: AbortSignal
) => Promise<unknown>;

export function connectedVoice(
  call: (input: unknown, file?: File, signal?: AbortSignal) => Promise<unknown>
) {
  let current: string | undefined;
  async function statusRead(query: unknown, signal: AbortSignal) {
    for (;;) {
      signal.throwIfAborted();
      try {
        return await call(query);
      } catch (error) {
        if (
          !(error instanceof Error) ||
          error.message !== 'closed' ||
          typeof window === 'undefined'
        )
          throw error;
        signal.throwIfAborted();
        await new Promise<void>((resolve, reject) => {
          const finish = () => {
            window.removeEventListener('sniptale-project-resumed', finish);
            signal.removeEventListener('abort', finish);
            if (signal.aborted) reject(signal.reason);
            else resolve();
          };
          window.addEventListener('sniptale-project-resumed', finish);
          signal.addEventListener('abort', finish);
        });
      }
    }
  }
  async function snapshot(signal: AbortSignal) {
    return (await statusRead({ kind: 'voice-status' }, signal)) as {
      active?: string;
      previews: RemoteTake[];
    };
  }
  async function observe(
    id: string,
    signal: AbortSignal,
    progress: (value: number, total: number) => void
  ) {
    current = id;
    try {
      for (;;) {
        signal.throwIfAborted();
        const status = (await statusRead({ kind: 'voice-status', id }, signal)) as VoiceJob;
        progress(status.completed, status.total);
        if (!status.running) return status;
        await new Promise((resolve) => setTimeout(resolve, 450));
      }
    } finally {
      if (current === id) current = undefined;
    }
  }
  return {
    async recognition(
      input: unknown,
      signal: AbortSignal,
      progress: (value: number, total: number) => void
    ) {
      const read = async () =>
        (await statusRead({ kind: 'voice-status', recognition: true }, signal)) as {
          active?: string;
          proposal: RecognitionView;
        };
      let job: string | undefined;
      if (input) {
        job = crypto.randomUUID();
        await call({ action: 'recognize', job, input });
      } else {
        const state = await read();
        if (!state.active) return state.proposal;
        job = state.active;
      }
      const status = await observe(job, signal, progress);
      if (status.reason && status.code) throw new AudioJobProviderError(status.reason, status.code);
      if (status.error) throw Error(status.error);
      signal.throwIfAborted();
      return (await read()).proposal;
    },
    cancel() {
      if (!current) return false;
      void call({ action: 'cancel', job: current }).catch(() => undefined);
      return true;
    },
    discard(ids: string[]) {
      return call({ action: 'discard', ids });
    },
    async run(
      input: Record<string, unknown> | null,
      signal: AbortSignal,
      ids: readonly string[],
      remember: (take: RemoteTake) => void,
      progress: (value: number) => void,
      file?: File,
      direct = false
    ) {
      signal.throwIfAborted();
      let status: VoiceJob | undefined;
      if (input) {
        const job = crypto.randomUUID();
        current = job;
        try {
          await call({ ...input, job }, file, signal);
        } catch (error) {
          if (current === job) current = undefined;
          throw error;
        }
        status = await observe(job, signal, progress);
      }
      let state = await snapshot(signal);
      if (!input && state.active) {
        status = await observe(state.active, signal, progress);
        state = await snapshot(signal);
      }
      signal.throwIfAborted();
      for (const take of state.previews)
        if (!!take.direct === direct && ids.includes(take.textSnapshot.textId))
          remember({ ...take, remote: true });
      if (status?.reason && status.code)
        throw new AudioJobProviderError(status.reason, status.code);
      if (status?.error && status.error !== 'cancelled') throw Error(status.error);
    },
  };
}
