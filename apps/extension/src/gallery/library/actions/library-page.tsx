import { createContext, useContext } from 'react';
import { browserTabs } from '@sniptale/platform/browser/tabs';
import { buildEditorUrl } from '../../../platform/navigation/extension-pages/editor';
import { buildScenarioEditorUrl } from '../../../platform/navigation/extension-pages/scenario-editor';
import {
  buildWebSnapshotViewerUrl,
  openScenarioEditorPage,
  openWebSnapshotViewerPage,
} from '../../../platform/navigation/extension-pages';
import type { GalleryItem } from '../items';

export type LibraryTarget =
  | { kind: 'archive'; snapshotId: string }
  | { kind: 'scenario'; projectId: string; stepId?: string }
  | { kind: 'image'; assetId: string; originalId?: string }
  | { kind: 'image'; bootstrapId: string };

export interface LibraryPage {
  target: LibraryTarget;
  previewId?: string;
  openerId?: string;
}

export type LaunchLibraryPage = (target: LibraryTarget, tab?: boolean) => Promise<void>;

export function libraryTargetUrl(target: LibraryTarget): string {
  if (target.kind === 'archive') return buildWebSnapshotViewerUrl(target.snapshotId);
  if (target.kind === 'scenario') return buildScenarioEditorUrl(target);
  const { kind: _kind, ...image } = target;
  return buildEditorUrl(image);
}

export const openLibraryTab: LaunchLibraryPage = async (target) => {
  if (target.kind === 'archive') return openWebSnapshotViewerPage(target.snapshotId);
  if (target.kind === 'scenario') {
    if (target.stepId) return openScenarioEditorPage(target.projectId, target.stepId);
    return openScenarioEditorPage(target.projectId);
  }
  await browserTabs.create({ url: libraryTargetUrl(target) });
};

export const LibraryPageContext = createContext<{
  launch: LaunchLibraryPage;
  edit: (item: GalleryItem, tab?: boolean) => void;
  screenshot: (tab?: boolean) => void;
} | null>(null);

export function useLibraryPage() {
  return useContext(LibraryPageContext);
}
