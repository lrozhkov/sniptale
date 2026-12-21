import { renderPageShell } from '../ui/page-bootstrap';
import { SettingsPage } from './shell/page';
import '@sniptale/ui/styles';
import '@sniptale/ui/styles/ai-modal';
import '@sniptale/ui/styles/glass';
import '@sniptale/ui/styles/toolbar';
import '@sniptale/ui/styles/overlays';
import './section-surface/select.css';

document.documentElement.dataset['sniptalePage'] = 'settings';

renderPageShell({
  element: <SettingsPage />,
  captureRuntimeLog: !Reflect.has(window, 'sniptaleConnectedGallery'),
  namespace: 'SettingsEntrypoint',
});
