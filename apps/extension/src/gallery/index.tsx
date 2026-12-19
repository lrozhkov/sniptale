import { installSettingsBridge } from '../platform/runtime-messaging/standalone';
import { renderPageShell } from '../ui/page-bootstrap';
import '@sniptale/ui/styles';
import '@sniptale/ui/styles/ai-modal';
import '@sniptale/ui/styles/glass';
import '@sniptale/ui/styles/toolbar';
import '@sniptale/ui/styles/overlays';
import { CommandPressScope } from '@sniptale/ui/control-language/press';
import '../ui/compact-inspector-controls/inspector-surface.css';
import './library/library-surface.css';
import { StandaloneReview } from './shell/standalone';
import { ReviewHostContext } from '../composition/video-review/review-host';
import { galleryReviewHost } from './shell/review-host';
import { GalleryApp } from './shell/app-shell';
import { GalleryPersistenceAdmission } from './shell/app-shell/persistence-admission';

import { connectedResources } from './video-review/project-resources';
import { connectedReview } from './video-review/connected-session';
import { ConnectedReview, type GalleryConnection } from './shell/connected-review';

const connection =
  import.meta.env.MODE === 'standalone'
    ? (Reflect.get(globalThis, 'sniptaleConnectedGallery') as GalleryConnection | undefined)
    : undefined;

if (connection) {
  Object.assign(
    connection,
    connectedResources(
      connection.read,
      () => connection.current()?.resource.session.getSnapshot().snapshot.workspace
    )
  );
  installSettingsBridge((message, _settings, frame) => connection.settingsMessage(message, frame));
  connection.install(connectedReview);
}
const standalone = import.meta.env.MODE === 'standalone';
const mode = connection
  ? 'connected'
  : !standalone
    ? 'extension'
    : location.search === '?managed'
      ? 'managed'
      : 'local';
renderPageShell({
  element: (
    <CommandPressScope.Provider value={true}>
      <ReviewHostContext value={galleryReviewHost(mode)}>
        <div className="sniptale-compact-workspace sniptale-library-workspace">
          {connection ? (
            <ConnectedReview connection={connection} />
          ) : (
            <GalleryPersistenceAdmission>
              {mode === 'managed' ? <StandaloneReview /> : <GalleryApp />}
            </GalleryPersistenceAdmission>
          )}
        </div>
      </ReviewHostContext>
    </CommandPressScope.Provider>
  ),
  captureRuntimeLog: !connection,
  namespace: 'GalleryEntrypoint',
});
