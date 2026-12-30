import { ArrowUpRight, BookOpen, FileText, MousePointerClick } from 'lucide-react';
import { IrisGuidesTours } from '../../../ui/application-icons';
import { getControlSecondaryButtonClassName } from '@sniptale/ui/control-language';
import { useCallback, useEffect, useRef, useState, type RefCallback, type RefObject } from 'react';
import { readScenarioViewingSnapshot } from '../../../composition/persistence/scenario/projects/viewing';
import { buildScenarioEditorUrl } from '../../../platform/navigation/extension-pages/scenario-editor';
import { createTranslator, useAppLocale } from '../../../platform/i18n';
import { useLibraryPage } from '../actions/library-page';
import { ReviewActionPair } from './review-actions';
import { openGalleryScenarioRevision } from '../actions/scenario-open';
import type { ScenarioExportEntry } from '@sniptale/runtime-contracts/scenario/types/session';

const inspectorLinkClassName = [
  'gallery-preview-action',
  getControlSecondaryButtonClassName({ density: 'compact' }),
].join(' ');

const inspectorPrimaryLinkClassName = [
  inspectorLinkClassName,
  '!justify-center bg-[var(--sniptale-color-surface-hover)] text-[var(--sniptale-color-text-primary)]',
  'hover:bg-[color:color-mix(in_srgb,var(--sniptale-color-text-secondary)_18%,var(--sniptale-color-surface-panel))]',
].join(' ');

const inlineLinkClassName = [
  getControlSecondaryButtonClassName({ density: 'compact' }),
  'h-8 min-h-8 rounded-[4px] px-2.5 text-[13px]',
].join(' ');

function SavedExportLinks({
  entry,
  onOpenSource,
  openSourceTab,
  sourceOpening,
  sourceKey,
  sourceButton,
  savedLink,
  className,
  primaryClassName,
  showIcons,
  t,
}: {
  entry: ScenarioExportEntry;
  onOpenSource: (() => void) | null;
  openSourceTab?: (() => Promise<void>) | undefined;
  sourceOpening: boolean;
  sourceKey: string;
  sourceButton: RefCallback<HTMLButtonElement>;
  savedLink: RefObject<HTMLAnchorElement | null>;
  className: string;
  primaryClassName: string;
  showIcons: boolean;
  t: ReturnType<typeof createTranslator>;
}) {
  const SourceIcon = openSourceTab ? IrisGuidesTours : ArrowUpRight;
  return (
    <>
      {entry.format === 'html' &&
        (entry.html ? (
          <a
            ref={savedLink}
            className={primaryClassName}
            href={buildScenarioEditorUrl({ exportId: entry.id, view: 'export' })}
            target="_blank"
            rel="noopener noreferrer"
          >
            {showIcons ? <FileText className="h-4 w-4 shrink-0" aria-hidden="true" /> : null}
            {t('gallery.preview.openExport')}
          </a>
        ) : (
          <>
            <button type="button" className={className} disabled>
              {showIcons ? <FileText className="h-4 w-4 shrink-0" aria-hidden="true" /> : null}
              {t('gallery.preview.openExport')}
            </button>
            <p role="status" className="px-1 text-xs text-[var(--sniptale-color-text-secondary)]">
              {t('gallery.preview.exportFileUnavailable')}
            </p>
          </>
        ))}
      {onOpenSource && (
        <ReviewActionPair library pending={sourceOpening} openTab={openSourceTab}>
          <button
            key={sourceKey}
            ref={sourceButton}
            type="button"
            className={sourceOpening ? `${className} cursor-wait opacity-60` : className}
            aria-disabled={sourceOpening || undefined}
            aria-busy={sourceOpening || undefined}
            onClick={onOpenSource}
          >
            {showIcons ? <SourceIcon className="h-4 w-4 shrink-0" aria-hidden="true" /> : null}
            {t('gallery.preview.openCurrentProject')}
          </button>
        </ReviewActionPair>
      )}
    </>
  );
}

/** Chosen immutable files are available independently of the current project representation. */
export function ScenarioViewingActions({
  projectId,
  exportEntry,
  revision,
  availability = 'available',
  sourceInTrash = false,
  sourceLifecycleUpdatedAt,
  layout = 'inline',
}: {
  projectId: string;
  exportEntry?: ScenarioExportEntry;
  revision?: number;
  availability?: 'available' | 'pending' | 'unsupported' | 'invalid' | 'unavailable';
  sourceInTrash?: boolean;
  sourceLifecycleUpdatedAt?: number | undefined;
  layout?: 'inline' | 'inspector';
}) {
  const library = useLibraryPage();
  const canRead = !sourceInTrash && (availability === 'available' || availability === 'pending');
  const exactSourceRevision = exportEntry !== undefined;
  const t = createTranslator(useAppLocale());
  const [result, setResult] = useState<{
    key: string;
    status: 'ready' | 'unavailable';
    tour: boolean;
    revision?: number | undefined;
    openFailed?: boolean;
  } | null>(null);
  const [openingKey, setOpeningKey] = useState<string | null>(null);
  const savedLink = useRef<HTMLAnchorElement>(null);
  const exportActions = useRef<HTMLElement>(null);
  const sourceButton = useCallback<RefCallback<HTMLButtonElement>>((button) => {
    if (!button) return;
    return () => {
      const ownerDocument = button.ownerDocument;
      const fallback = savedLink.current ?? exportActions.current;
      if (ownerDocument.activeElement !== button || !fallback) return;
      // Ref cleanup precedes removal. Recover only focus lost by that removal.
      queueMicrotask(() => {
        if (
          !button.isConnected &&
          fallback.isConnected &&
          ownerDocument.activeElement === ownerDocument.body
        )
          fallback.focus();
      });
    };
  }, []);
  const key = JSON.stringify([
    projectId,
    revision ?? null,
    sourceLifecycleUpdatedAt ?? null,
    canRead,
    exactSourceRevision,
  ]);
  useEffect(() => {
    setResult(null);
    if (!canRead) return;
    let active = true;
    void readScenarioViewingSnapshot(projectId)
      .then((snapshot) => {
        const current =
          snapshot &&
          (!exactSourceRevision || revision === undefined || snapshot.revision === revision);
        if (active)
          setResult({
            key,
            status: current ? 'ready' : 'unavailable',
            tour: Boolean(current && snapshot.project.tour),
            revision: current ? snapshot.revision : undefined,
          });
      })
      .catch(() => {
        if (active) setResult({ key, status: 'unavailable', tour: false });
      });
    return () => {
      active = false;
    };
  }, [canRead, exactSourceRevision, key, projectId, revision]);
  const source = canRead && result?.key === key ? result : null;
  const openSource = async (tab = false) => {
    if (source?.status !== 'ready' || openingKey === key) return;
    setOpeningKey(key);
    const finish = (outcome: 'opened' | 'refused' | 'failed') => {
      setResult((active) => {
        if (active !== source) return active;
        return outcome === 'refused'
          ? { ...source, status: 'unavailable' }
          : { ...source, openFailed: outcome === 'failed' };
      });
      setOpeningKey((active) => (active === key ? null : active));
    };
    await openGalleryScenarioRevision(
      projectId,
      source.revision,
      library ? (target) => library.launch(target, tab) : undefined
    ).then(
      (opened) => finish(opened ? 'opened' : 'refused'),
      () => finish('failed')
    );
  };
  if (exportEntry)
    return (
      <nav
        ref={exportActions}
        tabIndex={-1}
        className={layout === 'inspector' ? 'flex flex-col gap-1' : 'flex flex-wrap gap-3'}
        aria-label={t('scenario.editor.previewTitle')}
      >
        <SavedExportLinks
          entry={exportEntry}
          onOpenSource={source?.status === 'ready' ? () => void openSource() : null}
          openSourceTab={library ? () => openSource(true) : undefined}
          sourceOpening={openingKey === key}
          sourceKey={key}
          sourceButton={sourceButton}
          savedLink={savedLink}
          t={t}
          showIcons={layout === 'inspector'}
          className={layout === 'inspector' ? inspectorLinkClassName : inlineLinkClassName}
          primaryClassName={
            layout === 'inspector' ? inspectorPrimaryLinkClassName : inlineLinkClassName
          }
        />
        {source?.status === 'unavailable' ? (
          <p role="status" className="px-1 text-xs text-[var(--sniptale-color-text-secondary)]">
            {t('gallery.preview.exportSourceUnavailable')}
          </p>
        ) : null}
        {source?.status === 'ready' && source.openFailed ? (
          <p role="status" className="px-1 text-xs text-[var(--sniptale-color-danger)]">
            {t('gallery.app.actionFailed')}
          </p>
        ) : null}
      </nav>
    );
  if (!canRead) return null;
  if (!result || result.key !== key) return null;
  if (result.status === 'unavailable')
    return (
      <p role="status" className="px-1 text-xs text-[var(--sniptale-color-text-secondary)]">
        {t('gallery.preview.unavailableGuide')}
      </p>
    );
  return (
    <nav
      className={layout === 'inspector' ? 'flex flex-col gap-1' : 'flex flex-wrap gap-3'}
      aria-label={t('scenario.editor.previewTitle')}
    >
      {(['guide', 'tour'] as const)
        .filter((mode) => mode === 'guide' || result.tour)
        .map((mode) => (
          <a
            key={mode}
            className={layout === 'inspector' ? inspectorLinkClassName : inlineLinkClassName}
            href={buildScenarioEditorUrl({ projectId, view: mode })}
            target="_blank"
            rel="noopener noreferrer"
          >
            {layout === 'inspector' ? (
              mode === 'guide' ? (
                <BookOpen className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <MousePointerClick className="h-4 w-4 shrink-0" aria-hidden="true" />
              )
            ) : null}
            <span className={layout === 'inspector' ? 'min-w-0 flex-1' : undefined}>
              {t(mode === 'guide' ? 'scenario.editor.viewGuide' : 'scenario.editor.viewTour')}
            </span>
            {layout === 'inspector' ? (
              <ArrowUpRight
                className="ml-auto h-3.5 w-3.5 shrink-0 text-[var(--sniptale-color-text-secondary)]"
                aria-hidden="true"
              />
            ) : null}
          </a>
        ))}
    </nav>
  );
}
