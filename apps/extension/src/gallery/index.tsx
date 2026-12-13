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
renderPageShell({
  element: (
    <CommandPressScope.Provider value={true}>
      <div className="sniptale-compact-workspace sniptale-library-workspace">
        {connection ? (
          <ConnectedReview connection={connection} />
        ) : (
          <GalleryPersistenceAdmission>
            {import.meta.env.MODE === 'standalone' && location.search === '?managed' ? (
              <StandaloneReview />
            ) : (
              <GalleryApp />
            )}
          </GalleryPersistenceAdmission>
        )}
      </div>
    </CommandPressScope.Provider>
  ),
  captureRuntimeLog: !connection,
  namespace: 'GalleryEntrypoint',
});
