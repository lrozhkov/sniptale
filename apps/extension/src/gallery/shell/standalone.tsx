import { useEffect, useState } from 'react';
import { createRecordingMediaId } from '../../features/media-hub/media-id';
import { importMediaHubBackup, inspectMediaHubBackup } from '../../workflows/media-hub-backup';
import { inspectMediaHubBackupV6 } from '../../workflows/media-hub-backup/v6/inspect';
import { importMediaFile } from '../library/actions/media-file-import';
import { VideoReview } from '../video-review';
import { GalleryApp } from './app-shell';

type Target = { aggregateId: string; sourceMediaId?: string };

async function restoreProject(file: File): Promise<Target> {
  const summary = await inspectMediaHubBackup(file);
  if (summary.conflicts.length) throw new Error('archive-conflict');
  const inspection = await inspectMediaHubBackupV6(file);
  const projects = [...(inspection.linkedProjectKinds ?? [])].filter(
    ([, kind]) => kind === 'video-review'
  );
  const aggregateId = projects[0]?.[0];
  if (projects.length !== 1 || !aggregateId) throw new Error('single-project-required');
  const result = await importMediaHubBackup(file, 'skip');
  if (result.skipped || !result.imported) throw new Error('archive-incomplete');
  return { aggregateId };
}

async function resolveTarget(input: { projectId: string } | { file: File }): Promise<Target> {
  if ('projectId' in input) return { aggregateId: input.projectId };
  const { file } = input;
  if (/\.zip$/i.test(file.name)) return restoreProject(file);
  const recordingId = await importMediaFile(file, new AbortController().signal);
  if (!recordingId) throw new Error('video-required');
  return {
    aggregateId: 'recording:quick-project:' + crypto.randomUUID(),
    sourceMediaId: createRecordingMediaId(recordingId),
  };
}

/** One host grant opens one editor, only after the normal database admission gate. */
export function StandaloneReview() {
  const [target, setTarget] = useState<Target | null>();
  useEffect(() => {
    let started = false;
    const open = async (input: Parameters<typeof resolveTarget>[0]) => {
      if (started) throw new Error('already-open');
      started = true;
      const next = await resolveTarget(input);
      setTarget(next);
      return next.aggregateId;
    };
    Object.defineProperty(window, 'sniptaleOpenReview', { configurable: true, value: open });
    return () => {
      Reflect.deleteProperty(window, 'sniptaleOpenReview');
    };
  }, []);
  if (target === undefined) return null;
  if (!target) return <GalleryApp />;
  return <VideoReview {...target} onBack={() => setTarget(null)} />;
}
