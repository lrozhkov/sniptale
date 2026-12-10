import { ArrowUpRight, BookOpen, FileText, MousePointerClick } from 'lucide-react';
import { getControlSecondaryButtonClassName } from '@sniptale/ui/control-language';
import { useCallback, useEffect, useRef, useState, type RefCallback, type RefObject } from 'react';
import { readScenarioViewingSnapshot } from '../../../composition/persistence/scenario/projects/viewing';
import { buildScenarioEditorUrl } from '../../../platform/navigation/extension-pages/scenario-editor';
import { createTranslator, useAppLocale } from '../../../platform/i18n';
import { openGalleryScenarioRevision } from '../actions/scenario-open';
import type { ScenarioExportEntry } from '@sniptale/runtime-contracts/scenario/types/session';

const inspectorLinkClassName = [
  'gallery-preview-action',
  getControlSecondaryButtonClassName({ density: 'compact' }),
].join(' ');

const inlineLinkClassName = [
  'rounded-[4px] border border-[var(--sniptale-color-border-soft)]',
  'px-3 py-2 text-sm underline focus-visible:outline',
].join(' ');

function SavedExportLinks({
  entry,
  onOpenSource,
  sourceOpening,
  sourceKey,
  sourceButton,
  savedLink,
  className,
  showIcons,
  t,
}: {
  entry: ScenarioExportEntry;
  onOpenSource: (() => void) | null;
  sourceOpening: boolean;
  sourceKey: string;
  sourceButton: RefCallback<HTMLButtonElement>;
  savedLink: RefObject<HTMLAnchorElement | null>;
  className: string;
  showIcons: boolean;
  t: ReturnType<typeof createTranslator>;
}) {
  return (
    <>
      {entry.format === 'html' &&
        (entry.html ? (
          <a
            ref={savedLink}
            className={className}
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
            <p role="status" className="px-3 text-xs">
              {t('gallery.preview.exportFileUnavailable')}
            </p>
          </>
        ))}
      {onOpenSource && (
        <button
          key={sourceKey}
          ref={sourceButton}
          type="button"
          className={className}
          aria-disabled={sourceOpening || undefined}
          onClick={onOpenSource}
        >
          {showIcons ? <ArrowUpRight className="h-4 w-4 shrink-0" aria-hidden="true" /> : null}
          {t('gallery.preview.openCurrentProject')}
        </button>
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
  const openSource = () => {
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
    void openGalleryScenarioRevision(projectId, source.revision).then(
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
          onOpenSource={source?.status === 'ready' ? openSource : null}
          sourceOpening={openingKey === key}
          sourceKey={key}
          sourceButton={sourceButton}
          savedLink={savedLink}
          t={t}
          showIcons={layout === 'inspector'}
          className={layout === 'inspector' ? inspectorLinkClassName : inlineLinkClassName}
        />
        {source?.status === 'unavailable' ? (
          <p role="status">{t('gallery.preview.exportSourceUnavailable')}</p>
        ) : null}
        {source?.status === 'ready' && source.openFailed ? (
          <p role="status">{t('gallery.app.actionFailed')}</p>
        ) : null}
      </nav>
    );
  if (!canRead) return null;
  if (!result || result.key !== key) return null;
  if (result.status === 'unavailable')
    return <p role="status">{t('gallery.preview.unavailableGuide')}</p>;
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
            {t(mode === 'guide' ? 'scenario.editor.viewGuide' : 'scenario.editor.viewTour')}
          </a>
        ))}
    </nav>
  );
}
