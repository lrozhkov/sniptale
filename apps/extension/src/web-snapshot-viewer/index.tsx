import { renderPageShell } from '../ui/page-bootstrap';
import { registerLibraryPageCleanup } from '../ui/library-page-navigation';
import '@sniptale/ui/styles';
import '@sniptale/ui/styles/toolbar';
import '../ui/compact-inspector-controls/inspector-surface.css';
import { WebSnapshotViewerApp } from './shell/app';

const root = renderPageShell({
  element: <WebSnapshotViewerApp />,
  namespace: 'WebSnapshotViewerEntrypoint',
});

registerLibraryPageCleanup(() => root?.unmount());
