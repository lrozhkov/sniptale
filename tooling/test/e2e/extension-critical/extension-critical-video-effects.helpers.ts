import { readFile } from 'node:fs/promises';
import { parseAnimationTemplateSource } from '@sniptale/runtime-contracts/animation-template';
import { fileURLToPath } from 'node:url';

export const LOTTIE_ANNOTATION_FIXTURE = fileURLToPath(
  new URL('../fixtures/lottie/neutral.sniptale-animation.json', import.meta.url)
);
/** Isolate shipped Lottie bytes under a test identity without changing embedded resources. */
export async function readAnimationFixtureSource(fixturePath: string, documentId: string) {
  const parsed = parseAnimationTemplateSource(await readFile(fixturePath, 'utf8'));
  if (!parsed.template) throw new Error('Invalid Lottie fixture');
  const template = parsed.template;
  template.id = documentId;
  template.label = { en: `E2E ${documentId}`, ru: `E2E ${documentId}` };
  const source = JSON.stringify(template);
  if (!parseAnimationTemplateSource(source).ok) throw new Error('Invalid authored Lottie fixture');
  return source;
}
