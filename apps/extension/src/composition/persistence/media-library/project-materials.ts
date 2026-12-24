import {
  createProjectAssetMediaId,
  createRecordingMediaId,
} from '../../../features/media-hub/media-id';
import { getScenarioResourceReferences } from '../../../features/scenario/project/tour-resources';
import { replayReviewHistory } from '../../../features/video/review/document';
import { parseAssetRef } from '../assets/guards';
import { readStoredImageWorkspace } from '../image-workspaces/read';
import {
  initDB,
  ASSET_REFS_STORE,
  MEDIA_LIBRARY_STORE,
  PROJECT_ASSETS_STORE,
  SCENARIO_ASSETS_STORE,
} from '../infrastructure/indexed-db/core';
import { getVideoProject } from '../projects/index';
import { parseProjectAssetEntry } from '../projects/read-guards';
import { collectReviewAssetReferences } from '../review-workspaces/asset-refs';
import { getAdmittedVideoWorkspaceDocument } from '../review-workspaces/parser';
import { readVideoWorkspace } from '../review-workspaces/store';
import { readCommittedScenarioCurrentDocument } from '../scenario/projects/project';
import { parseScenarioAssetEntry } from '../scenario/read-guards';
import type { MediaAssetProjectUsage } from './contracts';
import { parseMediaLibraryEntry } from './read-guards';
import { activeReviewMedia } from './usage-index-keys';

type Project = Pick<MediaAssetProjectUsage, 'id' | 'kind'>;
type Link = {
  kind: 'media' | 'private' | 'scenario' | 'embedded';
  id: string;
  role?: 'background' | 'icon' | 'source' | undefined;
};
export interface ProjectMaterial {
  key: string;
  role?: Link['role'];
  mediaId?: string;
  filename?: string;
  generatedName?: boolean;
  mimeType?: string;
  size?: number;
  state: 'available' | 'trash' | 'embedded' | 'missing';
}

async function currentLinks({ kind, id }: Project, signal: AbortSignal): Promise<Link[]> {
  const links: Link[] = [];
  if (kind === 'image') {
    const entry = await readStoredImageWorkspace(id, { signal, reportInvalid: false });
    if (!entry) throw new Error('Image workspace unavailable');
    links.push({ kind: 'media', id: entry.sourceMediaId ?? id, role: 'source' });
    for (const asset of entry.document.assets) {
      if (asset.role === 'source-image' || asset.role.startsWith('vector:')) continue;
      links.push({
        kind: 'embedded',
        id: asset.assetId,
        role:
          asset.role === 'frame-background'
            ? 'background'
            : asset.role === 'browser-favicon'
              ? 'icon'
              : undefined,
      });
    }
  } else if (kind === 'scenario') {
    const entry = await readCommittedScenarioCurrentDocument(id);
    if (!entry) throw new Error('Guide unavailable');
    for (const assetId of getScenarioResourceReferences(entry.project).assets)
      links.push({ kind: 'scenario', id: assetId });
  } else if (kind === 'video') {
    const entry = await getVideoProject(id);
    if (entry.status !== 'ready') throw new Error('Video project unavailable');
    const { project } = entry;
    const recording =
      project.baseRecordingId ??
      (project.source.kind === 'recording' ? project.source.recordingId : null);
    if (recording)
      links.push({ kind: 'media', id: createRecordingMediaId(recording), role: 'source' });
    for (const { source } of project.assets) {
      switch (source.kind) {
        case 'library-asset':
          links.push({ kind: 'media', id: source.mediaId });
          break;
        case 'recording':
          links.push({ kind: 'media', id: createRecordingMediaId(source.recordingId) });
          break;
        case 'scenario-asset':
          links.push({ kind: 'scenario', id: source.scenarioAssetId });
          break;
        case 'project-asset':
          if (source.originMediaId) links.push({ kind: 'media', id: source.originMediaId });
          else if (source.originRecordingId)
            links.push({ kind: 'media', id: createRecordingMediaId(source.originRecordingId) });
          else links.push({ kind: 'private', id: source.projectAssetId });
      }
    }
  } else {
    const snapshot = await readVideoWorkspace(id);
    if (!snapshot) throw new Error('Video workspace unavailable');
    const { workspace } = snapshot;
    const current =
      getAdmittedVideoWorkspaceDocument(workspace) ??
      replayReviewHistory(
        workspace.history,
        workspace.cursor,
        workspace.source,
        workspace.baseline
      );
    for (const mediaId of activeReviewMedia(workspace, current))
      links.push({ kind: 'media', id: mediaId, role: 'source' });
    const advanced = { ...current.advancedContent, ui: workspace.advanced.ui };
    const active = new Set(
      advanced.annotationEffects?.instances.map((instance) => instance.snapshotId)
    );
    const refs = collectReviewAssetReferences({
      advanced,
      baseline: current,
      history: [],
      effectSnapshots:
        workspace.effectSnapshots?.filter((snapshot) => active.has(snapshot.id)) ?? [],
    });
    for (const ref of refs)
      if (ref.startsWith('project-asset:'))
        links.push({ kind: 'private', id: ref.slice('project-asset:'.length) });
  }
  return links;
}

/** Resolve only the selected project's current references. Never read payload files or scan the library. */
export async function listProjectMaterials(
  project: Project,
  signal: AbortSignal
): Promise<ProjectMaterial[]> {
  signal.throwIfAborted();
  const links = await currentLinks(project, signal);
  signal.throwIfAborted();
  const db = await initDB();
  async function resolve(link: Link): Promise<ProjectMaterial> {
    const { id, kind, role } = link;
    const key = kind + ':' + id;
    if (kind === 'embedded') {
      const asset = parseAssetRef(await db.get(ASSET_REFS_STORE, id));
      return asset
        ? { key, role, state: 'embedded', mimeType: asset.mimeType, size: asset.size }
        : { key, role, state: 'missing' };
    }
    let mediaId = id;
    let fallback: ProjectMaterial = { key, role, state: 'missing' };
    if (kind === 'private') {
      const asset = parseProjectAssetEntry(await db.get(PROJECT_ASSETS_STORE, id));
      mediaId = asset?.originMediaId ?? createProjectAssetMediaId(id);
      if (asset) fallback = { key, state: 'embedded', mimeType: asset.mimeType, size: asset.size };
    } else if (kind === 'scenario') {
      const child = parseScenarioAssetEntry(await db.get(SCENARIO_ASSETS_STORE, id));
      if (!child || (project.kind === 'scenario' && child.projectId !== project.id))
        return fallback;
      mediaId = child.borrowedMediaId ?? child.galleryAssetId ?? 'scenario-asset:' + id;
      fallback = { key, state: 'embedded', mimeType: child.mimeType, size: child.size };
    }
    const media = parseMediaLibraryEntry(await db.get(MEDIA_LIBRARY_STORE, mediaId));
    if (!media || media.id !== mediaId) return fallback;
    const state =
      media.lifecycle?.trashedAt !== undefined
        ? 'trash'
        : media.savedIndependently === false
          ? 'embedded'
          : 'available';
    return {
      key: 'media:' + media.id,
      role,
      state,
      filename: media.filename,
      generatedName:
        kind === 'scenario' &&
        state === 'embedded' &&
        (media.filename.startsWith('Scenario image ' + id + '.') ||
          media.filename.startsWith('Scenario audio ' + id + '.')),
      mimeType: media.mimeType,
      size: media.size,
      ...(state === 'available' ? { mediaId: media.id } : {}),
    };
  }
  const unique = new Map<string, ProjectMaterial>();
  const distinct = [...new Map(links.map((link) => [link.kind + ':' + link.id, link])).values()];
  for (let i = 0; i < distinct.length; i += 24) {
    signal.throwIfAborted();
    for (const row of await Promise.all(distinct.slice(i, i + 24).map(resolve)))
      if (!unique.has(row.key)) unique.set(row.key, row);
  }
  return [...unique.values()];
}
