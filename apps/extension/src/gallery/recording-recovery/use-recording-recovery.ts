import { useCallback, useEffect, useRef, useState } from 'react';
import {
  listRecoverableRecordings,
  deleteRecoveryRecording,
  isRecoveryActionSettled,
  prepareOriginalRecordingDownload,
  recoverRecording,
  type RecoveryRecording,
  type RecordingRecoveryProgress,
} from '../../workflows/video/recording-recovery';
import { downloadGalleryBlob } from '../../platform/media-utils/blob-download';

type RecoveryAction = 'recover' | 'download' | 'delete';
type RecoveryMessage = 'loadFailed' | 'actionFailed' | 'batchFailed' | 'downloadFailed' | null;
interface RecoveryState {
  entries: RecoveryRecording[];
  loading: boolean;
  busy: boolean;
  message: RecoveryMessage;
  progress: { id: string; incarnation: string; value: RecordingRecoveryProgress } | null;
}
interface ActionFeedback {
  isMounted(): boolean;
  report(message: RecoveryMessage): void;
  onProgress(progress: RecordingRecoveryProgress): void;
}

async function downloadOriginal(entry: RecoveryRecording, feedback: ActionFeedback) {
  const resource = await prepareOriginalRecordingDownload(entry);
  if (!feedback.isMounted()) {
    await resource.release();
    return false;
  }
  downloadGalleryBlob(
    resource.file,
    resource.filename,
    resource.release,
    () => feedback.report('actionFailed'),
    (state) => {
      if (state !== 'complete') feedback.report('downloadFailed');
    }
  );
  return true;
}

async function performRecoveryAction(
  entry: RecoveryRecording,
  action: RecoveryAction,
  feedback: ActionFeedback
) {
  if (action === 'download') return downloadOriginal(entry, feedback);
  if (action === 'recover') await recoverRecording(entry, feedback.onProgress);
  else await deleteRecoveryRecording(entry.id, entry.incarnation);
  return true;
}

export function useRecordingRecovery(disabled: boolean) {
  const [state, setState] = useState<RecoveryState>({
    entries: [],
    loading: true,
    busy: false,
    message: null,
    progress: null,
  });
  const alive = useRef(false);
  const pending = useRef(false);
  const revision = useRef(0);
  const report = useCallback((message: RecoveryMessage) => {
    if (alive.current) setState((current) => ({ ...current, message }));
  }, []);
  const refresh = useCallback(async () => {
    const requested = ++revision.current;
    setState((current) => ({ ...current, loading: true }));
    try {
      const entries = await listRecoverableRecordings();
      if (!alive.current || requested !== revision.current) return;
      setState((current) => ({ ...current, entries, message: null }));
    } catch {
      if (alive.current && requested === revision.current) report('loadFailed');
    } finally {
      if (alive.current && requested === revision.current)
        setState((current) => ({ ...current, loading: false }));
    }
  }, [report]);
  useEffect(() => {
    const lifecycle = alive;
    const requestRevision = revision;
    lifecycle.current = true;
    void refresh();
    const onFocus = () => {
      if (!pending.current) void refresh();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      lifecycle.current = false;
      requestRevision.current++;
      window.removeEventListener('focus', onFocus);
    };
  }, [refresh]);

  const run = async (
    entries: readonly RecoveryRecording[],
    action: RecoveryAction,
    failure: 'actionFailed' | 'batchFailed' = 'actionFailed'
  ) => {
    if (pending.current || disabled || !entries.length) return null;
    pending.current = true;
    const actionRevision = ++revision.current;
    setState((current) => ({
      ...current,
      loading: false,
      busy: true,
      message: null,
      progress: null,
    }));
    const completed = new Map<string, string>();
    try {
      for (const entry of entries) {
        if (!alive.current) break;
        try {
          const succeeded = await performRecoveryAction(entry, action, {
            isMounted: () => alive.current,
            report,
            onProgress: (value) => {
              if (!alive.current || !pending.current || revision.current !== actionRevision) return;
              setState((current) => ({
                ...current,
                progress: { id: entry.id, incarnation: entry.incarnation, value },
              }));
            },
          });
          if (succeeded) completed.set(entry.id, entry.incarnation);
        } catch {
          if (
            failure === 'batchFailed' &&
            alive.current &&
            (await isRecoveryActionSettled(entry).catch(() => false))
          )
            completed.set(entry.id, entry.incarnation);
        }
      }
      const remaining = entries.filter(({ id, incarnation }) => completed.get(id) !== incarnation);
      if (alive.current) {
        if (action !== 'download') {
          setState((current) => ({
            ...current,
            entries: current.entries.filter(
              (entry) => completed.get(entry.id) !== entry.incarnation
            ),
          }));
        }
        if (remaining.length) report(failure);
      }
      return remaining;
    } finally {
      pending.current = false;
      if (alive.current) setState((current) => ({ ...current, busy: false, progress: null }));
    }
  };
  return {
    ...state,
    refresh,
    run: async (entry: RecoveryRecording, action: RecoveryAction) =>
      (await run([entry], action))?.length === 0,
    runBatch: (entries: readonly RecoveryRecording[], action: 'recover' | 'delete') =>
      run(entries, action, 'batchFailed'),
  };
}
