import { renderProjectSearchField } from '../../../../ui/compact-inspector-controls/text-field';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import inspectorStyles from '../../../../ui/compact-inspector-controls/inspector-surface.css?inline';
import selectStyles from '../../../../ui/compact-inspector-controls/inspector-select.css?inline';
import controlStyles from '@sniptale/ui/styles?inline';
import {
  normalizeContentEntrypointRemUnits,
  resolveContentEntrypointStyleUrls,
} from '../../../platform/dom-host/shadow-styles';
import { registerPrivateContentInputRoot } from '../../../platform/dom-host/ui-roots';
import { isTrustedDomEvent } from '../../../platform/trusted-events';
import { isBridgedMouseEvent } from '../../../platform/trusted-events/synthetic-mouse';
import { SearchableProjectPicker } from '@sniptale/ui/searchable-project-picker';
import { translate } from '../../../../platform/i18n';
import { emptyFolderSnapshot } from '../../../../features/media-hub/folders/model';
import {
  PickerDirectories,
  PickerFolderBar,
  PickerResultPath,
  useFolderNavigation,
} from '../../../../ui/library-folders';
import { listScenarioRecordingTargets } from '../../scenario/runtime/transport/projects';

type ProjectRow = Parameters<
  NonNullable<ComponentProps<typeof SearchableProjectPicker>['renderProjectRow']>
>[0];

export type ScenarioSidebarControlsProps = {
  byClickDisabled: boolean;
  captureMode: 'manual' | 'by-click';
  onCreateProject: (name: string) => Promise<void>;
  onProjectSelect: (projectId: string) => Promise<void>;
  onSetCaptureMode: (mode: 'manual' | 'by-click') => Promise<void>;
  projectId: string | null;
  projects: Array<{ id: string; name: string }>;
};

export function ScenarioSidebarCaptureMode(props: ScenarioSidebarControlsProps) {
  return (
    <fieldset className="grid min-w-0 gap-1.5" data-ui="content.scenario.sidebar.capture-mode">
      <legend className="mb-1 text-[13px] leading-[18px] font-normal text-[var(--sniptale-color-text-muted-strong)]">
        {translate('scenario.content.captureMode')}
      </legend>
      <div className="grid grid-cols-2 gap-1">
        {(['manual', 'by-click'] as const).map((mode) => {
          const disabled = mode === 'by-click' && props.byClickDisabled;
          const label = translate(
            mode === 'manual' ? 'scenario.content.modeManual' : 'scenario.content.modeByClick'
          );
          return (
            <ProductActionButton
              tone="toggle"
              active={props.captureMode === mode}
              key={mode}
              type="button"
              aria-pressed={props.captureMode === mode}
              data-ui={`content.scenario.sidebar.capture-mode.${mode}`}
              disabled={disabled}
              title={translate(
                disabled
                  ? 'scenario.content.modeByClickDisabledHint'
                  : mode === 'manual'
                    ? 'scenario.content.modeManualHint'
                    : 'scenario.content.modeByClickHint'
              )}
              onClick={({ nativeEvent }) => {
                if (isTrustedDomEvent(nativeEvent) || isBridgedMouseEvent(nativeEvent))
                  void props.onSetCaptureMode(mode);
              }}
              className="min-w-0 disabled:opacity-50"
            >
              {label}
            </ProductActionButton>
          );
        })}
      </div>
      {props.byClickDisabled ? (
        <p className="text-xs leading-4 text-[var(--sniptale-color-text-muted)]">
          {translate('scenario.content.modeByClickDisabledHint')}
        </p>
      ) : null}
    </fieldset>
  );
}

/** Mounted only while the project menu is open. The page has no direct access to the Library. */
function useRecordingTargets() {
  const [targets, setTargets] =
    useState<Awaited<ReturnType<typeof listScenarioRecordingTargets>>>();
  const [failed, setFailed] = useState(false);
  const request = useRef<(mode?: boolean) => void>(() => {});
  useEffect(() => {
    let active = true;
    let turn = 0;
    let writes = Promise.resolve();
    request.current = (mode) => {
      const current = ++turn;
      const read =
        mode === undefined
          ? listScenarioRecordingTargets()
          : writes.then(() => listScenarioRecordingTargets(mode));
      if (mode !== undefined)
        writes = read.then(
          () => undefined,
          () => undefined
        );
      void read.then(
        (value) => {
          if (!active || turn !== current) return;
          setTargets(value);
          setFailed(value.snapshot.incomplete);
        },
        () => {
          if (active && turn === current) setFailed(true);
        }
      );
    };
    request.current();
    return () => {
      active = false;
    };
  }, []);
  const source =
    targets || failed
      ? {
          enabled: targets?.enabled ?? false,
          snapshot: targets?.snapshot ?? emptyFolderSnapshot(),
          failed,
          retry: () => request.current(),
          change: (enabled: boolean) => request.current(enabled),
        }
      : undefined;
  return { source, projects: targets?.projects };
}

type ProjectPickerProps = ScenarioSidebarControlsProps & {
  onClose: () => void;
  finishBusy: boolean;
};

function mountProjectMenu(host: HTMLDivElement) {
  const root = host.attachShadow({ mode: 'closed', clonable: false, serializable: false });
  // The outer content root is page-readable and mutable. Only install bundled styles here.
  const style = host.ownerDocument.createElement('style');
  style.textContent = normalizeContentEntrypointRemUnits(
    resolveContentEntrypointStyleUrls([inspectorStyles, selectStyles, controlStyles].join('\n'))
  );
  root.append(style);
  return root;
}

function showPrivateListboxes(records: MutationRecord[]) {
  // The sidebar scale establishes a containing block and clips fixed descendants.
  // Keep the select's viewport coordinates and DOM ownership in the browser top layer.
  for (const record of records) {
    for (const node of record.addedNodes) {
      if (
        node instanceof HTMLElement &&
        node.matches('[role="listbox"]') &&
        node.isConnected &&
        typeof node.showPopover === 'function'
      ) {
        node.popover = 'manual';
        node.style.margin = '0';
        node.showPopover();
      }
    }
  }
}

export function ScenarioSidebarProjectPicker(props: ProjectPickerProps) {
  const host = useRef<HTMLDivElement>(null);
  const privateRoot = useRef<ShadowRoot | null>(null);
  const [target, setTarget] = useState<ShadowRoot | null>(null);
  useLayoutEffect(() => {
    if (!host.current) return;
    const root = (privateRoot.current ??= mountProjectMenu(host.current));
    const unregister = registerPrivateContentInputRoot(root);
    const observer = new MutationObserver(showPrivateListboxes);
    observer.observe(root, { childList: true });
    setTarget(root);
    return () => {
      unregister();
      observer.disconnect();
    };
  }, []);
  return (
    <div
      ref={host}
      data-ui="content.scenario.sidebar.project-picker"
      className="flex min-h-0 min-w-0 flex-col"
      inert={props.finishBusy}
    >
      {target &&
        createPortal(
          <fieldset className="contents" disabled={props.finishBusy}>
            <ProjectMenuContents {...props} />
          </fieldset>,
          target
        )}
    </div>
  );
}

function ProjectMenuContents(props: ProjectPickerProps) {
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const targets = useRecordingTargets();
  const projects = targets.projects ?? props.projects;
  const folders = useFolderNavigation(
    targets.source,
    projects,
    query,
    () => setQuery(''),
    'scenario-project'
  );
  const visible = projects.filter(folders.accepts);
  const needle = query.trim().toLocaleLowerCase();
  const duplicate = projects.some((row) => row.name.trim().toLocaleLowerCase() === needle);
  const noMatches = !visible.some((row) => row.name.toLocaleLowerCase().includes(needle));

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
      props.onClose();
    } catch {
      // Mutation owner displays the error; retain the query so the user can retry.
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      onClickCapture={(event) => {
        if (isTrustedDomEvent(event.nativeEvent) || isBridgedMouseEvent(event.nativeEvent)) return;
        event.preventDefault();
        event.stopPropagation();
      }}
      onMouseDown={(event) => {
        // At document scope the private host replaces the select and its portal in the event path.
        if (
          event.target instanceof Element &&
          event.target.closest('[role="listbox"],[aria-haspopup="listbox"][aria-expanded="true"]')
        )
          event.stopPropagation();
      }}
      className={`sniptale-compact-workspace min-h-0 overflow-auto rounded-[var(--sniptale-radius-md)]
        border border-[var(--sniptale-control-edge)]
        bg-[var(--sniptale-color-surface-panel)] p-2 [&_[data-ui$='project-list']]:max-h-[148px]
        ${duplicate ? "[&_[data-ui$='create-button']]:hidden" : ''}`}
    >
      <PickerFolderBar compact first="all" navigation={folders} />
      <SearchableProjectPicker
        activeProjectId={props.projectId}
        allProjectsLabel={translate('scenario.content.allProjects')}
        createButtonLabel={translate('scenario.content.createProject')}
        dataUiPrefix="content.scenario.sidebar.project-picker"
        disabled={busy}
        emptyLabel={translate('scenario.content.noProject')}
        noResultsLabel={translate('scenario.content.noProjectResults')}
        onCreateProject={() => {
          if (!duplicate) return run(() => props.onCreateProject(query));
        }}
        renderSearchField={(input) => (
          <>
            {renderProjectSearchField(input)}
            {folders.enabled && (
              <div className="min-w-0 max-h-32 overflow-auto">
                <PickerDirectories navigation={folders} empty={noMatches} />
              </div>
            )}
          </>
        )}
        onSearchQueryChange={setQuery}
        onSelectProject={(projectId) => void run(() => props.onProjectSelect(projectId))}
        presentation="compact"
        projects={visible}
        {...(folders.searching && {
          renderProjectRow: ({ active, onSelect, project, dataUi }: ProjectRow) => (
            <div className="grid min-w-0">
              <ProductActionButton
                tone="toggle"
                active={active}
                aria-pressed={active}
                disabled={busy}
                onClick={onSelect}
                title={project.name}
                data-ui={dataUi}
                className="min-w-0 w-full !justify-start"
              >
                <span className="min-w-0 flex-1 truncate text-left">{project.name}</span>
              </ProductActionButton>
              <PickerResultPath navigation={folders} item={project} />
            </div>
          ),
        })}
        recentProjectsLabel={translate('scenario.content.recentProjects')}
        searchPlaceholder={translate('scenario.content.projectSearchPlaceholder')}
        searchQuery={query}
      />
    </div>
  );
}
