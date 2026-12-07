import type { VideoPreviewRenderer } from '../../../features/video/preview/preferences';

import type { VideoProject } from '../../../features/video/project/types';

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (typeof value !== 'object' || value === null) return value;
  if (value instanceof Blob) return { byteLength: value.size, mimeType: value.type };
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const entry = (value as Record<string, unknown>)[key];
    if (entry !== undefined) result[key] = canonicalize(entry);
  }
  return result;
}

function projectVideoPreviewRenderState(project: VideoProject): unknown {
  const { createdAt: _createdAt, name: _name, updatedAt: _updatedAt, ...renderState } = project;
  return {
    ...renderState,
    // Older derived frames can include the excluded picture at a retained source boundary.
    sourceSamplingVersion: 2,
    assets: project.assets.map(({ createdAt, metadata, name: _assetName, ...asset }) => ({
      ...asset,
      createdAt,
      metadata: {
        duration: metadata.duration,
        hasAudio: metadata.hasAudio,
        height: metadata.height,
        mimeType: metadata.mimeType,
        size: metadata.size,
        width: metadata.width,
      },
    })),
    clips: project.clips.map(({ name: _clipName, ...clip }) => clip),
    effectSnapshots: project.effectSnapshots?.map((snapshot) => ({
      assets: snapshot.assets.map(({ id, kind, mimeType, sha256 }) => ({
        id,
        kind,
        mimeType,
        sha256,
      })),
      documentId: snapshot.documentId,
      id: snapshot.id,
      kind: snapshot.kind,
      schemaVersion: snapshot.schemaVersion,
      sha256: snapshot.sha256,
    })),
    tracks: project.tracks.map(({ name: _trackName, ...track }) => track),
  };
}

export function createVideoPreviewRenderIdentity(
  project: VideoProject,
  renderer: VideoPreviewRenderer = 'gpu',
  sourceTimelineFps = project.fps
): string {
  return JSON.stringify(
    canonicalize({
      renderer,
      project: projectVideoPreviewRenderState(project),
      sourceTimelineFps: sourceTimelineFps === project.fps ? undefined : sourceTimelineFps,
    })
  );
}
