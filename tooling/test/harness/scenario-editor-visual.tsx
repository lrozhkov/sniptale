import { GuideLayoutAssistance } from '../../../apps/extension/src/scenario-editor/page-shell/layout-assistance';
import { clearScenarioSavedHistory } from '../../../apps/extension/src/composition/persistence/scenario/retention';
import { createRoot } from 'react-dom/client';
import { harnessReady } from './browser-mocks/browser-mocks';
import { installPcmSpeechFixture } from './pcm-speech';
import { ScenarioEditorPage } from '../../../apps/extension/src/scenario-editor/page-shell/ScenarioEditorPage';
import { seedLibrary, seedGuide } from './scenario-editor-example';
import { getScenarioProject } from '../../../apps/extension/src/composition/persistence/scenario/projects';
import { initializeAppTheme } from '../../../apps/extension/src/ui/theme/index';
import {
  prepareTranslations,
  setLocalePreference,
} from '../../../apps/extension/src/platform/i18n';
import '@sniptale/ui/styles';
import '@sniptale/ui/styles/ai-modal';
import '@sniptale/ui/styles/glass';
import '@sniptale/ui/styles/toolbar';
import '@sniptale/ui/styles/overlays';

async function mountGuideHarness(): Promise<void> {
  await harnessReady;
  if (new URLSearchParams(window.location.search).get('pcmSpeechFixture') === '1')
    installPcmSpeechFixture('scenario');
  const params = new URLSearchParams(window.location.search);
  await seedLibrary(params.get('videoFixture') === '1', params.get('actionFixture') === '1');
  initializeAppTheme(params.get('theme') === 'dark' ? 'dark' : 'light');
  await setLocalePreference(params.get('locale') === 'ru' ? 'ru' : 'en');
  await prepareTranslations('scenario-editor');
  const projectId = params.get('projectId') ?? 'guide-visual';
  if (params.get('skipSeed') !== '1')
    await seedGuide(
      projectId,
      params.get('tourFixture') === '1',
      params.get('accentFixture') === '1',
      params.get('performanceFixture') === '1',
      false,
      params.get('distinctImages') === '1'
    );
  if (params.get('clearHistory') === '1') {
    const project = await getScenarioProject(projectId);
    if (!project) throw new Error('Missing retention fixture');
    await clearScenarioSavedHistory(projectId, project.updatedAt);
    params.delete('clearHistory');
  }
  params.set('projectId', projectId);
  window.history.replaceState({}, '', `${window.location.pathname}?${params}`);
  const root = document.getElementById('root');
  if (!root) throw new Error('Missing guide harness root');
  createRoot(root).render(
    <GuideLayoutAssistance>
      <ScenarioEditorPage />
    </GuideLayoutAssistance>
  );
}

void mountGuideHarness();
