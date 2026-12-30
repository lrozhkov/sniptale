import type { RampFormat } from '../../../features/video/review/speed-ramp-storage';
import {
  abortArchiveRestoreSession,
  createArchiveRestoreSession,
  listArchiveRestoreSessions,
  readArchiveRestoreSession,
  type ArchiveRestoreSession,
  type ArchiveRestoreStrategy,
  type DurableAssetOperationPermit,
} from '../../../composition/persistence/assets';
import {
  initDB,
  SYNC_CAPTURE_STORE,
} from '../../../composition/persistence/infrastructure/indexed-db/core';
import { readEnabledCaptureProfile } from '../../../composition/persistence/sync-capture/capture';
import { inspectMediaHubBackupV6 } from './inspect';
import { recoverAssetPublications } from '../../../composition/persistence/asset-publication-recovery';

export interface RestoreSessionSummary {
  operationId: string;
  archiveFingerprint: string;
  strategy: ArchiveRestoreStrategy;
  status: ArchiveRestoreSession['status'];
  committedRootCount: number;
  conflictedRootCount: number;
  currentRoot: string | null;
  skippedRootCount: number;
}

function summarize(session: ArchiveRestoreSession): RestoreSessionSummary {
  return {
    archiveFingerprint: session.archiveFingerprint,
    committedRootCount: session.committedRoots.length,
    conflictedRootCount: session.conflictedRoots.length,
    currentRoot: session.currentRoot,
    operationId: session.operationId,
    skippedRootCount: session.skippedRoots.length,
    status: session.status,
    strategy: session.strategy,
  };
}

async function inspectForRestore(file: Blob, reader?: RampFormat) {
  const inspection = reader
    ? await inspectMediaHubBackupV6(file, reader)
    : await inspectMediaHubBackupV6(file);
  if (inspection.hasRampProjects) {
    const db = await initDB();
    const tx = db.transaction([SYNC_CAPTURE_STORE], 'readonly');
    const capture = await readEnabledCaptureProfile(tx);
    await tx.done;
    if (capture) throw new Error('Review archive requires compatible sync capture.');
  }
  return inspection;
}

export async function createMediaHubRestoreSession(args: {
  reviewReader?: RampFormat;
  file: Blob;
  strategy: ArchiveRestoreStrategy;
}): Promise<{
  inspection: Awaited<ReturnType<typeof inspectMediaHubBackupV6>>;
  session: ArchiveRestoreSession;
}> {
  await recoverAssetPublications();
  const inspection = await inspectForRestore(args.file, args.reviewReader);
  const session = await createArchiveRestoreSession({
    archiveFingerprint: inspection.fingerprint,
    strategy: args.strategy,
  });
  return { inspection, session };
}

export async function verifyMediaHubRestoreResume(args: {
  reviewReader?: RampFormat;
  file: Blob;
  operationId: string;
  permit?: DurableAssetOperationPermit;
}): Promise<{
  inspection: Awaited<ReturnType<typeof inspectMediaHubBackupV6>>;
  session: ArchiveRestoreSession;
}> {
  await recoverAssetPublications(args.permit);
  const session = await readArchiveRestoreSession(args.operationId);
  if (!session || session.status !== 'pending') {
    throw new Error('Resumable media backup restore session is unavailable.');
  }
  const inspection = await inspectForRestore(args.file, args.reviewReader);
  if (inspection.fingerprint !== session.archiveFingerprint) {
    throw new Error('Selected media backup does not match the resumable restore session.');
  }
  return { inspection, session };
}

export async function listResumableMediaHubRestores(): Promise<RestoreSessionSummary[]> {
  await recoverAssetPublications();
  return (await listArchiveRestoreSessions())
    .filter((session) => session.status === 'pending')
    .map(summarize);
}

export async function readMediaHubRestoreSummary(
  operationId: string
): Promise<RestoreSessionSummary | null> {
  const session = await readArchiveRestoreSession(operationId);
  return session ? summarize(session) : null;
}

export async function abortMediaHubBackupRestore(operationId: string): Promise<void> {
  await abortArchiveRestoreSession(operationId);
}
