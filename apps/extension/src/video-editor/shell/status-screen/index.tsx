import React, { useState } from 'react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { openGalleryPage } from '../../../platform/navigation/extension-pages';
import { translate } from '../../../platform/i18n';
import { Skeleton } from '@sniptale/ui/skeleton';
import { VIDEO_EDITOR_PANEL_STYLE } from '../../chrome/styles';

type VideoEditorStatusScreenProps =
  | {
      mode: 'loading';
    }
  | {
      mode: 'error';
      error: string;
    };

/**
 * Renders loading and recovery states for the video editor entrypoint.
 */
export function VideoEditorStatusScreen(props: VideoEditorStatusScreenProps): React.JSX.Element {
  return props.mode === 'loading' ? (
    <VideoEditorLoadingState />
  ) : (
    <VideoEditorErrorState error={props.error} />
  );
}

function VideoEditorLoadingState(): React.JSX.Element {
  return (
    <div
      className={[
        'flex min-h-screen items-center justify-center',
        'bg-[var(--sniptale-color-surface-canvas)]',
        'text-[var(--sniptale-color-text-primary)]',
      ].join(' ')}
    >
      <div
        style={VIDEO_EDITOR_PANEL_STYLE}
        className={[
          'w-[min(28rem,calc(100vw-32px))] rounded-[4px] border',
          'border-[color:var(--sniptale-color-border-soft)] px-6 py-6 shadow-sm',
        ].join(' ')}
      >
        <div className="space-y-4">
          <div className="flex items-start gap-3">
            <Skeleton shape="circle" className="h-10 w-10 shrink-0" />
            <div className="min-w-0 flex-1 space-y-3 pt-1">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-[78%]" />
            </div>
          </div>
          <div className="space-y-2.5">
            <Skeleton className="h-10 w-full rounded-[4px]" />
            <Skeleton className="h-10 w-[62%] rounded-[4px]" />
          </div>
        </div>
        <p className="mt-4 text-sm text-[var(--sniptale-color-text-secondary)]">
          {translate('videoEditor.app.openingProject')}
        </p>
      </div>
    </div>
  );
}

function VideoEditorErrorState({ error }: { error: string }): React.JSX.Element {
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);
  const params = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);
  const mediaId =
    params.has('review') && !params.has('project')
      ? (params.get('reviewOriginalId') ?? params.get('review'))
      : null;
  return (
    <div
      className={[
        'flex min-h-screen items-center justify-center',
        'bg-[var(--sniptale-color-surface-canvas)] px-6',
        'text-[var(--sniptale-color-text-primary)]',
      ].join(' ')}
    >
      <div
        role="alert"
        className={[
          'flex max-w-lg flex-col items-start gap-3 rounded-[4px] border',
          'border-[color:var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-panel)]',
          '!p-6 shadow-sm',
        ].join(' ')}
      >
        <h1 className="text-base leading-6 font-semibold text-[var(--sniptale-color-text-primary-strong)]">
          {translate('videoEditor.app.openFailed')}
        </h1>
        <p className="text-sm leading-5 text-[var(--sniptale-color-text-secondary)]">
          {error || translate('videoEditor.app.projectMissing')}
        </p>
        {mediaId && mediaId.length <= 256 && (
          <div className="flex flex-col items-start gap-2">
            <ProductActionButton
              compact
              tone="primary"
              disabled={opening}
              onClick={async () => {
                setOpening(true);
                setFailed(false);
                try {
                  await openGalleryPage({ mediaId, quickEdit: true });
                } catch {
                  setFailed(true);
                } finally {
                  setOpening(false);
                }
              }}
            >
              {translate('videoEditor.app.returnToReview')}
            </ProductActionButton>
            {failed && <p>{translate('common.errors.actionFailed')}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
