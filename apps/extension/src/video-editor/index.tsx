import { renderPageShell } from '../ui/page-bootstrap';
import { VideoEditorPage } from './review-page';
import { initTracer } from '@sniptale/platform/observability/message-tracer';
import '@sniptale/ui/styles';
import '../features/video/composition/draw/annotation-text-fonts.css';
import '@sniptale/ui/styles/ai-modal';
import '@sniptale/ui/styles/glass';
import '@sniptale/ui/styles/toolbar';
import '@sniptale/ui/styles/overlays';
import '../ui/compact-inspector-controls/inspector-surface.css';

initTracer('video-editor');

renderPageShell({
  element: <VideoEditorPage />,
  namespace: 'VideoEditorEntrypoint',
  strictMode: true,
});
