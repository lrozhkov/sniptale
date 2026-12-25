export function createRecordingMediaId(recordingId: string): string {
  return `recording:${recordingId}`;
}

export function createProjectAssetMediaId(projectAssetId: string): string {
  return `project-asset:${projectAssetId}`;
}

export function createProjectExportMediaId(exportId: string): string {
  return `export:${exportId}`;
}

/** A generated still belongs to the project once its first reference is committed. */
export function createStillRecordingId(): string {
  return 'still-' + crypto.randomUUID();
}

export function isStillRecordingMediaId(id: string): boolean {
  return /^recording:still-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
    id
  );
}
