import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, Clapperboard, Plus } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { browserTabs } from '@sniptale/platform/browser/tabs';
import { createSecureRandomUuid } from '@sniptale/platform/security/secure-random-id';
import { buildEditorUrl } from '../../../platform/navigation/extension-pages/editor';
import { listImageProjectsForEditing } from '../../../composition/persistence/image-workspaces/read';
import { openVideoEditorPage } from '../../../platform/navigation/extension-pages';
import { videoProjects, type ReviewChoice as ProjectChoice } from '../review-target';
import { reviewPlacementLabel } from '../../../composition/video-review/start-source';
import { ReviewActionPair } from './review-actions';
import { translate, type TranslationKey } from '../../../platform/i18n';
import { formatDate } from '../ui';

function ProjectActions(props: {
  label: TranslationKey;
  newLabel: TranslationKey;
  icon: ReactNode;
  dataUi?: string;
  request?: string | undefined;
  onRequested?: ((request: string) => void) | undefined;
  load: () => Promise<ProjectChoice[]>;
  onOpenTab?: (id?: string) => Promise<void>;
  onOpenExisting: (id: string) => void | Promise<void>;
  onOpenNew: () => void | Promise<void>;
}) {
  const [choices, setChoices] = useState<ProjectChoice[] | null>(null);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<'load' | 'tab' | null>(null);
  const active = useRef(false);
  const running = useRef(false);
  const consumedRequest = useRef<string | undefined>(undefined);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  async function run(action: () => void | Promise<void>, tab = false) {
    if (running.current) return;
    running.current = true;
    setPending(true);
    setFailure(null);
    try {
      await action();
    } catch {
      if (active.current) setFailure(tab ? 'tab' : 'load');
    } finally {
      running.current = false;
      if (active.current) setPending(false);
    }
  }

  async function showProjects(tab = false) {
    const result = await props.load();
    if (!active.current) return;
    if (result.length) setChoices(result);
    else if (tab && props.onOpenTab) await props.onOpenTab();
    else await props.onOpenNew();
  }

  useEffect(() => {
    if (!props.request || consumedRequest.current === props.request) return;
    consumedRequest.current = props.request;
    props.onRequested?.(props.request);
    void run(showProjects);
  });

  return (
    <>
      <ReviewActionPair
        pending={pending}
        openTab={
          props.onOpenTab && !choices ? () => run(() => showProjects(true), true) : undefined
        }
      >
        <ProductActionButton
          compact
          tone="secondary"
          type="button"
          data-ui={props.dataUi}
          className="gallery-preview-action"
          disabled={pending}
          aria-expanded={choices !== null}
          aria-busy={pending}
          onClick={() => (choices ? setChoices(null) : void run(showProjects))}
        >
          {props.icon}
          {translate(props.label)}
        </ProductActionButton>
      </ReviewActionPair>
      {choices?.map((project) => (
        <ReviewActionPair
          key={project.id}
          name={project.name}
          pending={pending}
          openTab={
            props.onOpenTab ? () => run(() => props.onOpenTab?.(project.id), true) : undefined
          }
        >
          <ProductActionButton
            compact
            tone="secondary"
            type="button"
            className="gallery-preview-related"
            disabled={pending}
            title={project.name}
            onClick={() => void run(() => props.onOpenExisting(project.id))}
          >
            {props.icon}
            <span className="min-w-0">
              <span className="block truncate">{project.name}</span>
              <span className="block text-xs">{reviewPlacementLabel(project)}</span>
            </span>
            <span className="shrink-0 text-xs">{formatDate(project.updatedAt)}</span>
          </ProductActionButton>
        </ReviewActionPair>
      ))}
      {choices ? (
        <ReviewActionPair
          name={translate(props.newLabel)}
          pending={pending}
          openTab={props.onOpenTab ? () => run(() => props.onOpenTab?.(), true) : undefined}
        >
          <ProductActionButton
            compact
            tone="secondary"
            type="button"
            className="gallery-preview-action"
            disabled={pending}
            onClick={() => void run(props.onOpenNew)}
          >
            <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
            {translate(props.newLabel)}
          </ProductActionButton>
        </ReviewActionPair>
      ) : null}
      {pending ? <p role="status">{translate('gallery.preview.projectsLoading')}</p> : null}
      {failure ? (
        <p role="alert">
          {translate(
            failure === 'tab'
              ? 'gallery.preview.reviewTabFailed'
              : 'gallery.preview.projectsUnavailable'
          )}
        </p>
      ) : null}
    </>
  );
}

export function ImageEditorActions({
  mediaId,
  request,
  onRequested,
}: {
  mediaId: string;
  request?: string | undefined;
  onRequested?: ((request: string) => void) | undefined;
}) {
  return (
    <ProjectActions
      label="gallery.preview.openInEditor"
      newLabel="gallery.preview.newImageProject"
      icon={<ArrowUpRight className="h-4 w-4 shrink-0" aria-hidden="true" />}
      request={request}
      onRequested={onRequested}
      load={() => listImageProjectsForEditing(mediaId)}
      onOpenExisting={async (assetId) => {
        await browserTabs.create({ url: buildEditorUrl({ assetId }) });
      }}
      onOpenNew={async () => {
        await browserTabs.create({
          url: buildEditorUrl({ assetId: createSecureRandomUuid(), originalId: mediaId }),
        });
      }}
    />
  );
}

export function VideoReviewActions({
  mediaId,
  onOpen,
  request,
  onRequested,
}: {
  mediaId: string;
  onOpen: (projectId?: string) => void;
  request?: string | undefined;
  onRequested?: ((id: string) => void) | undefined;
}) {
  return (
    <ProjectActions
      key={mediaId}
      request={request}
      onRequested={onRequested}
      label="gallery.videoReview.enter"
      newLabel="videoEditor.app.newProjectAction"
      dataUi="gallery.videoReview.enter"
      icon={<Clapperboard className="h-4 w-4 shrink-0" aria-hidden="true" />}
      load={() => videoProjects(mediaId)}
      onOpenExisting={onOpen}
      onOpenNew={() => onOpen()}
      onOpenTab={(id) =>
        openVideoEditorPage(id ? { kind: 'workspace', id } : { kind: 'media', id: mediaId })
      }
    />
  );
}
