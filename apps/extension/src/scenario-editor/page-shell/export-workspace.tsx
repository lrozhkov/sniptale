import { EditorBackButton } from '@sniptale/ui/editor-chrome';
import { InspectorDisclosurePreferences } from '../../composition/inspector-disclosures/state';
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { WorkspacePanelHeader } from '../../ui/workspace-panel-header';
import './export-workspace.css';

/**
 * Shared export chrome: one central preview surface and one full-height inspector.
 * The shell owns only layout, Escape dismissal and initial back focus; each export
 * mode keeps its own job, preparation and artifact state.
 */
export function GuideExportWorkspace({
  className,
  preferenceScope = 'export',
  title,
  backLabel,
  headingMeta,
  stageLabel,
  stage,
  inspector,
  status,
  actions,
  onClose,
}: {
  className?: string;
  preferenceScope?: string;
  title: string;
  backLabel: string;
  headingMeta?: ReactNode;
  stageLabel: string;
  stage: ReactNode;
  inspector: ReactNode;
  status?: ReactNode;
  actions: ReactNode;
  onClose: () => void;
}) {
  const back = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    back.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      const target = event.target instanceof Element ? event.target : document.activeElement;
      if (
        target instanceof Element &&
        target.closest(
          [
            'input, textarea, select, [contenteditable="true"], [contenteditable=""]',
            ' [role="combobox"][aria-expanded="true"], [role="listbox"], [role="menu"]',
            ' [role="dialog"]',
          ].join(',')
        )
      ) {
        return;
      }
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);
  return (
    <main className={`guide-export-workspace${className ? ` ${className}` : ''}`}>
      <section className="guide-export-stage" aria-label={stageLabel}>
        {stage}
      </section>
      <aside
        className="guide-export-inspector guide-export-controls sniptale-inspector-surface sniptale-inspector-fields"
        aria-label={title}
      >
        <WorkspacePanelHeader className="guide-export-heading" actions={headingMeta}>
          <div className="guide-export-title">
            <EditorBackButton ref={back} label={backLabel} onBack={onClose} />
            <h1 title={title}>{title}</h1>
          </div>
        </WorkspacePanelHeader>
        <InspectorDisclosurePreferences scope={`scenario:${preferenceScope}`}>
          <div className="guide-export-inspector-body">{inspector}</div>
        </InspectorDisclosurePreferences>
        <footer className="guide-export-actions">
          {status}
          {actions}
        </footer>
      </aside>
    </main>
  );
}
