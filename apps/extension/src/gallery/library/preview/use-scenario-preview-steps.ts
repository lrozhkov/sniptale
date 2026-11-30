import { useEffect, useState } from 'react';
import { readCommittedScenarioPreviewSteps } from '../../../composition/persistence/scenario/store/project-steps/project-step-queries';
import type {
  ScenarioPreviewStep,
  ScenarioProjectSummary,
} from '../../../features/scenario/contracts/types/project';

interface SavedPreview {
  projectId: string;
  revision: number | undefined;
  steps: ScenarioPreviewStep[] | null;
}

type PreviewState =
  | { status: 'loading' | 'unavailable'; recentSteps: [] }
  | { status: 'ready'; recentSteps: ScenarioPreviewStep[] };

export function useScenarioPreviewSteps(project: ScenarioProjectSummary | undefined): PreviewState {
  const projectId = project?.id;
  const revision = project?.workspaceRevision;
  const available = project?.availability === 'available';
  const [preview, setPreview] = useState<SavedPreview>();

  useEffect(() => {
    if (!available || projectId === undefined) return;

    let active = true;
    const settle = (steps: ScenarioPreviewStep[] | null) => {
      if (active) setPreview({ projectId, revision, steps });
    };
    void readCommittedScenarioPreviewSteps(projectId, revision).then(settle, () => settle(null));

    return () => {
      active = false;
    };
  }, [available, projectId, revision]);

  if (!available) return { status: 'unavailable', recentSteps: [] };
  if (!preview || preview.projectId !== projectId || preview.revision !== revision) {
    return { status: 'loading', recentSteps: [] };
  }
  if (!preview.steps) return { status: 'unavailable', recentSteps: [] };
  return { status: 'ready', recentSteps: preview.steps };
}
