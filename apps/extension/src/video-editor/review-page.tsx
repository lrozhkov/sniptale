import { useCallback, useEffect, useMemo, useState } from 'react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { CommandPressScope } from '@sniptale/ui/control-language/press';
import { EditorResourceAdmission } from '../composition/editor-resource-admission';
import { LibraryAdmission } from '../composition/library-admission';
import { LibraryLoadingPanel } from '../composition/library-loading';
import { VideoReview } from '../composition/video-review';
import { ReviewHostContext } from '../composition/video-review/review-host';
import { ReviewStart } from '../composition/video-review/start';
import { translate, usePageLocaleMetadata } from '../platform/i18n';
import { openGalleryPage } from '../platform/navigation/extension-pages';
import {
  buildVideoEditorUrl,
  parseVideoEditorTarget,
  type VideoEditorTarget,
} from '../platform/navigation/extension-pages/video-editor';
import { localStart, resolveLocalTarget, type LocalReview } from './local-start';

const host = { openResult: (mediaId: string) => openGalleryPage({ mediaId }) };

function replaceTarget(target?: VideoEditorTarget) {
  const url = new URL(buildVideoEditorUrl(target));
  history.replaceState(history.state, '', url.pathname + url.search);
  return url.search;
}

function sessionRoute() {
  let owned = location.search;
  let published: string | undefined;
  return {
    publish(id: string, kind: 'workspace' | 'media') {
      if (location.search !== owned) return;
      owned = replaceTarget({ kind, id });
      published = id;
    },
    clear(id: string) {
      if (published !== id || location.search !== owned) return;
      owned = replaceTarget();
      published = undefined;
    },
  };
}

function LinkFailure(props: {
  reason: 'invalid' | 'legacy' | 'missing';
  home(): void;
  retry?(): void;
}) {
  const message =
    props.reason === 'legacy'
      ? translate('gallery.videoReview.startLegacyLink')
      : props.reason === 'invalid'
        ? translate('gallery.videoReview.startInvalidLink')
        : translate('gallery.videoReview.startFailed');
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <section className="flex max-w-md flex-col items-center gap-4 text-center text-sm">
        <h1 className="font-semibold">{translate('gallery.videoReview.editorTitle')}</h1>
        <p role="alert">{message}</p>
        <div className="flex gap-2">
          {props.retry && (
            <ProductActionButton tone="secondary" onClick={props.retry}>
              {translate('shared.editorStart.retry')}
            </ProductActionButton>
          )}
          <ProductActionButton tone="primary" onClick={props.home}>
            {translate('gallery.videoReview.startGoHome')}
          </ProductActionButton>
        </div>
      </section>
    </main>
  );
}

type Selection = LocalReview | { groupId: string };

function ResolveLink(props: {
  target: VideoEditorTarget;
  select(selection: Selection): void;
  home(): void;
}) {
  const { target, select } = props;
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (failed) return;
    const controller = new AbortController();
    const { signal } = controller;
    void resolveLocalTarget(target, signal).then(
      (selection) => {
        if (!signal.aborted) select(selection);
      },
      () => {
        if (!signal.aborted) setFailed(true);
      }
    );
    return () => controller.abort();
  }, [target, select, failed]);
  return failed ? (
    <LinkFailure reason="missing" home={props.home} retry={() => setFailed(false)} />
  ) : (
    <LibraryLoadingPanel />
  );
}

function ReviewSession({ target, home }: { target: LocalReview; home(): void }) {
  const [route] = useState(sessionRoute);
  return (
    <VideoReview
      {...target}
      requireExisting={!target.sourceMediaId}
      route={route}
      onBack={home}
      onClose={home}
    />
  );
}

function ReviewPageContent({ initial }: { initial: VideoEditorTarget | null }) {
  const [destination, select] = useState<Selection | VideoEditorTarget | null>(() =>
    initial?.kind === 'workspace' ? { aggregateId: initial.id } : initial
  );
  const home = useCallback(() => {
    replaceTarget();
    select(null);
  }, []);
  const source = useMemo(() => localStart(select), []);
  if (destination && 'aggregateId' in destination)
    return <ReviewSession target={destination} home={home} />;
  return (
    <EditorResourceAdmission>
      {!destination ? (
        <ReviewStart source={source} />
      ) : 'groupId' in destination ? (
        <ReviewStart
          key={destination.groupId}
          source={source}
          group={{ id: destination.groupId, close: home }}
        />
      ) : (
        <ResolveLink target={destination} select={select} home={home} />
      )}
    </EditorResourceAdmission>
  );
}

/** Parse old and ambiguous links before mounting any reader or starting recovery. */
export function VideoEditorPage() {
  usePageLocaleMetadata('videoEditor.app.documentTitle');
  const [initial, setInitial] = useState(() => parseVideoEditorTarget(location.search));
  const home = () => {
    replaceTarget();
    setInitial(null);
  };
  return (
    <CommandPressScope.Provider value={true}>
      <ReviewHostContext value={host}>
        <div className="sniptale-compact-workspace h-full w-full overflow-auto">
          {typeof initial === 'string' ? (
            <LinkFailure reason={initial} home={home} />
          ) : (
            <LibraryAdmission>
              <ReviewPageContent initial={initial} />
            </LibraryAdmission>
          )}
        </div>
      </ReviewHostContext>
    </CommandPressScope.Provider>
  );
}
