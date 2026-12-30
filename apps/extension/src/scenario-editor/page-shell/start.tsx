import { BookOpen, MousePointerClick } from 'lucide-react';
import { ProductModal, ProductModalHeader, ProductModalBody } from '@sniptale/ui/product-modal';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { getAggregatePresentation } from '../../composition/persistence/aggregate-presentations';
import { pickerProjects, readPickerRemote } from '../../composition/library-preview/catalog';
import { usePickerFolders } from '../../composition/library-preview/folders';
import { subscribeToMediaHubEvents } from '../../features/media-hub/events';
import { ApplicationMark } from '../../ui/application-mark';
import { useCallback, useEffect, useRef, useState } from 'react';
import { listScenarioProjectSummaries } from '../../composition/persistence/scenario/store/public';
import { formatDateTime, useAppLocale, type AppLocale, type Translate } from '../../platform/i18n';
import { openGalleryPage } from '../../platform/navigation/extension-pages';
import { LibraryPageNavigation } from '../../ui/library-page-navigation';
import {
  EditorStart,
  type EditorStartSourceItem,
  useEditorStartItems,
} from '../../ui/editor-start';
import { UnsupportedScenarioTourError } from './runtime/open-existing';
import type { useGuidePageState } from './runtime/use-state';

async function listStartProjects(locale: AppLocale): Promise<EditorStartSourceItem[]> {
  const [projects, cards] = await Promise.all([listScenarioProjectSummaries(), readPickerRemote()]);
  const local = projects
    .filter((item) => item.lifecycle?.trashedAt === undefined)
    .map((item) => ({
      id: item.id,
      title: item.name,
      detail: formatDateTime(item.updatedAt, undefined, locale),
      updatedAt: item.updatedAt,
      async loadThumbnail(signal: AbortSignal) {
        const presentation = await getAggregatePresentation(
          { kind: 'scenario', id: item.id },
          { signal }
        );
        return presentation?.presentationRevision === (item.workspaceRevision ?? 0)
          ? presentation.thumbnailBlob
          : undefined;
      },
      unavailable: item.availability !== 'available',
    }));
  const remote = pickerProjects(
    cards,
    'scenario-project',
    local.map((project) => project.id)
  );
  return [
    ...local,
    ...remote.map((item) => ({
      ...item,
      detail: formatDateTime(item.updatedAt, undefined, locale),
    })),
  ];
}

export function ScenarioEditorStart(props: {
  state: ReturnType<typeof useGuidePageState>;
  t: Translate;
}) {
  const locale = useAppLocale();
  const listProjects = useCallback(() => listStartProjects(locale), [locale]);
  const { items, status, refresh } = useEditorStartItems(listProjects);
  const folders = usePickerFolders('scenario-start');
  const opening = useRef<AbortController | null>(null);
  useEffect(() => () => opening.current?.abort(), []);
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
        <div className="absolute left-3 top-3 z-50">
          <LibraryPageNavigation
            disabled={pending || props.state.status === 'saving'}
            prepareExit={props.state.prepareExit}
          />
        </div>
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
          folders={folders}
          folderKind="scenario-project"
          status={props.state.status === 'loading' ? 'loading' : status}
          actionError={error ?? loadError}
          pending={pending || props.state.status === 'loading' || props.state.status === 'saving'}
          icon={<ApplicationMark name="guides-tours" />}
          browseOnOpen={status !== 'error'}
          onCreate={() => {
            trigger.current =
              document.activeElement instanceof HTMLElement ? document.activeElement : null;
            setChoosing(true);
          }}
          onOpen={() => void openGalleryPage()}
          onSelect={(id) =>
            void run(async () => {
              const item = items.find((item) => item.id === id);
              if (!item || item.unavailable) throw Error('Project unavailable');
              const request = new AbortController();
              opening.current = request;
              const target = item.prepare ? await item.prepare(request.signal) : id;
              request.signal.throwIfAborted();
              return props.state.openExisting(target);
            }, props.t('shared.editorStart.openFailed'))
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
