import { useEffect, useState, type RefObject } from 'react';
import { useFloatingEscapeLayer } from '@sniptale/ui/floating-interactions/dismissal';
import type { ScenarioRecorderSidebarStep } from './types';

export function useScenarioRecorderSidebarTransientState(
  projectId: string | null,
  pendingProjectSelection: boolean,
  sidebarRef: RefObject<HTMLElement | null>
) {
  const [deleteStepId, setDeleteStepId] = useState<string | null>(null);
  const [inspectedStep, setInspectedStep] = useState<ScenarioRecorderSidebarStep | null>(null);
  const [previewStep, setPreviewStep] = useState<ScenarioRecorderSidebarStep | null>(null);
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);

  useEffect(() => {
    setDeleteStepId(null);
    setInspectedStep(null);
    setPreviewStep(null);
    setProjectMenuOpen(false);
  }, [projectId]);

  useEffect(() => {
    if (pendingProjectSelection) setProjectMenuOpen(true);
  }, [pendingProjectSelection]);

  const closeProjectMenu = () => {
    setProjectMenuOpen(false);
    sidebarRef.current
      ?.querySelector<HTMLButtonElement>('[data-ui="content.scenario.sidebar.project-button"]')
      ?.focus();
  };
  // The listbox registers on the same stack when it opens inside the private menu.
  useFloatingEscapeLayer({ enabled: projectMenuOpen, onEscape: closeProjectMenu });

  useEffect(() => {
    if (!projectMenuOpen) return;
    const handleOutsidePointer = (event: PointerEvent) => {
      const path = event.composedPath();
      const trigger = sidebarRef.current?.querySelector(
        '[data-ui="content.scenario.sidebar.project-button"]'
      );
      const picker = sidebarRef.current?.querySelector(
        '[data-ui="content.scenario.sidebar.project-picker"]'
      );
      if ((trigger && path.includes(trigger)) || (picker && path.includes(picker))) return;
      setProjectMenuOpen(false);
    };
    document.addEventListener('pointerdown', handleOutsidePointer, true);
    return () => document.removeEventListener('pointerdown', handleOutsidePointer, true);
  }, [projectMenuOpen, sidebarRef]);

  return {
    closeInspectedStep: () => setInspectedStep(null),
    closePreviewStep: () => setPreviewStep(null),
    closeProjectMenu,
    deleteStepId,
    inspectedStep,
    openDeleteStep: (stepId: string) => {
      setProjectMenuOpen(false);
      setDeleteStepId(stepId);
    },
    openInspectedStep: (step: ScenarioRecorderSidebarStep) => {
      setProjectMenuOpen(false);
      setInspectedStep(step);
    },
    openPreviewStep: (step: ScenarioRecorderSidebarStep) => {
      setProjectMenuOpen(false);
      setPreviewStep(step);
    },
    previewStep,
    projectMenuOpen,
    setDeleteStepId,
    setProjectMenuOpen,
  };
}
