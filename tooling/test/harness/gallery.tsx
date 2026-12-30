import { harnessReady } from './browser-mocks/browser-mocks';
import { createRoot } from 'react-dom/client';
import '@sniptale/ui/styles';
import '@sniptale/ui/styles/ai-modal';
import '@sniptale/ui/styles/glass';
import '@sniptale/ui/styles/toolbar';
import '@sniptale/ui/styles/overlays';
import '../../../apps/extension/src/gallery/library/library-surface.css';
import { initializeAppTheme } from '../../../apps/extension/src/ui/theme/index';
import { installPcmSpeechFixture } from './pcm-speech';
import { GalleryApp } from '../../../apps/extension/src/gallery/shell/app-shell';
import { galleryReviewHost } from '../../../apps/extension/src/gallery/shell/review-host';
import { ReviewHostContext } from '../../../apps/extension/src/composition/video-review/review-host';
import { prepareTranslations } from '../../../apps/extension/src/platform/i18n';

initializeAppTheme(new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light');

void harnessReady.then(async () => {
  await prepareTranslations('gallery');
  if (new URLSearchParams(location.search).get('clickLensOverflowFixture') === '1') {
    const { installClickLensOverflowFixture } = await import('./click-lens-overflow');
    installClickLensOverflowFixture();
    return;
  }
  if (new URLSearchParams(location.search).get('gpuWindowJoinFixture') === '1') {
    const { installGpuWindowJoinFixture } = await import('./gpu-window-join');
    installGpuWindowJoinFixture();
    return;
  }
  if (new URLSearchParams(location.search).get('pcmSpeechFixture') === '1')
    installPcmSpeechFixture();
  createRoot(document.getElementById('root')!).render(
    <ReviewHostContext value={galleryReviewHost('extension')}>
      <GalleryApp />
    </ReviewHostContext>
  );
});
