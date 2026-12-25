import { BookOpen, MousePointerClick } from 'lucide-react';
import { ProductModal, ProductModalHeader, ProductModalBody } from '@sniptale/ui/product-modal';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { getRecording } from '../../composition/persistence/recordings';
import {
  getScenarioAsset,
  getScenarioProjectEntry,
} from '../../composition/persistence/scenario/projects';
import { createProjectCoverService } from '../../workflows/project-covers';
import { subscribeToMediaHubEvents } from '../../features/media-hub/events';
import { getVideoProject, getProjectAsset } from '../../composition/persistence/projects';
import { ScenarioEditorIcon } from '@sniptale/ui/editor-chrome';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getMediaAssetBlob } from '../../composition/persistence/media-library';
import {
  listScenarioProjectSummaries,
  getScenarioAssetBlob,
} from '../../composition/persistence/scenario/store/public';
import { formatDateTime, useAppLocale, type AppLocale, type Translate } from '../../platform/i18n';
import { openGalleryPage } from '../../platform/navigation/extension-pages';
import {
  EditorStart,
  type EditorStartSourceItem,
  useEditorStartItems,
} from '../../ui/editor-start';
import { UnsupportedScenarioTourError } from './runtime/open-existing';
import type { useGuidePageState } from './runtime/use-state';

const covers = createProjectCoverService({
  getVideoProject,
  getProjectAsset,
  getMediaAssetBlob,
  getRecording,
  getScenarioAsset,
  getScenarioProjectEntry,
  getScenarioAssetBlob,
});

async function listStartProjects(locale: AppLocale): Promise<EditorStartSourceItem[]> {
  const projects = await listScenarioProjectSummaries();
  return projects
    .filter((item) => item.lifecycle?.trashedAt === undefined)
    .map((item) => ({
      id: item.id,
      title: item.name,
      detail: formatDateTime(item.updatedAt, undefined, locale),
      updatedAt: item.updatedAt,
      loadThumbnail: (signal: AbortSignal) =>
        covers.getCover(
          { kind: 'scenario', id: item.id, workspaceRevision: item.workspaceRevision ?? 0 },
          signal
        ),
      unavailable: item.availability !== 'available',
    }));
}

export function ScenarioEditorStart(props: {
  state: ReturnType<typeof useGuidePageState>;
  t: Translate;
}) {
  const locale = useAppLocale();
  const listProjects = useCallback(() => listStartProjects(locale), [locale]);
  const { items, status, refresh } = useEditorStartItems(listProjects);
  useEffect(
    () =>
      subscribeToMediaHubEvents((event) => {
        if (event.type === 'library-changed') void refresh();
      }),
    [refresh]
  );
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (action: () => Promise<unknown>, failure: string) => {
    if (pendingRef.current || pending) return;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    try {
      const result = await action();
      if (result === false) setError(failure);
    } catch (error) {
      setError(
        error instanceof UnsupportedScenarioTourError
          ? props.t('scenario.editor.tourUnsupportedOpen')
          : failure
      );
      void refresh();
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  };
  const loadError =
    props.state.status === 'missing'
      ? props.t('scenario.editor.guideMissing')
      : props.state.status === 'unsupported'
        ? props.t('scenario.editor.tourUnsupportedOpen')
        : props.state.status === 'unavailable'
          ? props.t('scenario.editor.guideUnavailable')
          : null;
  const [choosing, setChoosing] = useState(false);
  const trigger = useRef<HTMLElement | null>(null);
  const close = () => setChoosing(false);
  useEffect(() => {
    if (choosing) return;
    trigger.current?.focus({ preventScroll: true });
    trigger.current = null;
  }, [choosing]);
  return (
    <>
      <div inert={choosing} className="contents">
        <EditorStart
          title={props.t('scenario.editor.documentTitle')}
          description={props.t('scenario.editor.guideEmpty')}
          createLabel={props.t('scenario.editor.createProject')}
          openLabel={props.t('shared.editorStart.open')}
          recentLabel={props.t('scenario.editor.recentProjects')}
          emptyLabel={props.t('shared.editorStart.empty')}
          loadingLabel={props.t('shared.editorStart.loading')}
          errorLabel={props.t('shared.editorStart.error')}
          retryLabel={props.t('shared.editorStart.retry')}
          searchLabel={props.t('scenario.editor.searchProjects')}
          unavailableLabel={props.t('shared.editorStart.unavailable')}
          items={items}
          status={props.state.status === 'loading' ? 'loading' : status}
          actionError={error ?? loadError}
          pending={pending || props.state.status === 'loading' || props.state.status === 'saving'}
          icon={<ScenarioEditorIcon className="size-6" />}
          browseOnOpen={status !== 'error'}
          onCreate={() => {
            trigger.current =
              document.activeElement instanceof HTMLElement ? document.activeElement : null;
            setChoosing(true);
          }}
          onOpen={() => void openGalleryPage()}
          onSelect={(id) =>
            void run(() => props.state.openExisting(id), props.t('shared.editorStart.openFailed'))
          }
          onRetry={() => {
            void props.state.reload();
            void refresh();
          }}
          {...(loadError ? { onRecover: () => void props.state.reload() } : {})}
        />
      </div>
      {choosing && (
        <ProductModal
          width={440}
          maxHeight="calc(100dvh - 32px)"
          scrollable
          labelledBy="scenario-create-title"
          onClose={close}
          onKeyDown={(event) => {
            if (event.key === 'Escape') close();
            if (event.key !== 'Tab') return;
            const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('button');
            const edge = event.shiftKey ? buttons[0] : buttons[buttons.length - 1];
            if (document.activeElement === edge) {
              event.preventDefault();
              (event.shiftKey ? buttons[buttons.length - 1] : buttons[0])?.focus();
            }
          }}
        >
          <ProductModalHeader
            compact
            title={
              <span id="scenario-create-title">{props.t('scenario.editor.createProject')}</span>
            }
            closeTitle={props.t('scenario.editor.close')}
            onClose={close}
          />
          <ProductModalBody compact className="grid gap-2">
            {(['guide', 'tour'] as const).map((mode) => {
              const Icon = mode === 'guide' ? BookOpen : MousePointerClick;
              const label = props.t(
                mode === 'guide' ? 'scenario.editor.referenceMode' : 'scenario.editor.tourMode'
              );
              return (
                <ProductActionButton
                  tone="secondary"
                  key={mode}
                  aria-label={label}
                  aria-describedby={'scenario-create-' + mode}
                  autoFocus={mode === 'guide'}
                  className="!h-auto !justify-start gap-3 !p-3 text-left"
                  onClick={() => {
                    close();
                    void run(
                      () => props.state.create(label, mode),
                      props.t('shared.editorStart.createFailed')
                    );
                  }}
                >
                  <Icon size={20} aria-hidden="true" />
                  <span className="grid gap-1">
                    <strong>{label}</strong>
                    <span
                      id={'scenario-create-' + mode}
                      className="text-xs font-normal text-[var(--sniptale-color-text-secondary)]"
                    >
                      {props.t(
                        mode === 'guide'
                          ? 'scenario.editor.newGuideInfo'
                          : 'scenario.editor.newTourInfo'
                      )}
                    </span>
                  </span>
                </ProductActionButton>
              );
            })}
          </ProductModalBody>
        </ProductModal>
      )}
    </>
  );
}
