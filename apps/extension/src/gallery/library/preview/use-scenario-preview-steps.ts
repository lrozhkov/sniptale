import { useEffect, useState } from 'react';
import { readCommittedScenarioPreviewSteps } from '../../../composition/persistence/scenario/store/project-steps/project-step-queries';
import type {
  ScenarioPreviewStep,
  ScenarioCatalogueSummary,
} from '../../../features/scenario/contracts/types/project';

interface SavedPreview {
  key: string;
  steps: ScenarioPreviewStep[] | null;
}

type PreviewState =
  | { status: 'loading' | 'unavailable'; recentSteps: [] }
  | { status: 'ready'; recentSteps: ScenarioPreviewStep[] };

export function useScenarioPreviewSteps(
  project: ScenarioCatalogueSummary | undefined
): PreviewState {
  const projectId = project?.id;
  const revision = project?.workspaceRevision;
  const updatedAt = project?.updatedAt;
  const lifecycleUpdatedAt = project?.lifecycle?.updatedAt;
  const available = project?.availability === 'available' || project?.availability === 'pending';
  const key =
    available && projectId !== undefined
      ? JSON.stringify([projectId, revision ?? null, updatedAt ?? null, lifecycleUpdatedAt ?? null])
      : null;
  const [preview, setPreview] = useState<SavedPreview>();

  useEffect(() => {
    if (!key || projectId === undefined) return;

    let active = true;
    const settle = (steps: ScenarioPreviewStep[] | null) => {
      if (active) setPreview({ key, steps });
    };
    void readCommittedScenarioPreviewSteps(projectId, revision).then(settle, () => settle(null));

    return () => {
      active = false;
    };
  }, [key, projectId, revision]);

  if (!key) return { status: 'unavailable', recentSteps: [] };
  if (!preview || preview.key !== key) {
    return { status: 'loading', recentSteps: [] };
  }
  if (!preview.steps) return { status: 'unavailable', recentSteps: [] };
  return { status: 'ready', recentSteps: preview.steps };
}
