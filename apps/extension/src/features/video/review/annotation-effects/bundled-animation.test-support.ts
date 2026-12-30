import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { ReviewAnnotationEffectSnapshot } from './types';
import { readReviewAnnotationEffectDocument } from './validation';

export function bundledAnimationSource(name: string) {
  return readFileSync(
    name === 'callout'
      ? 'apps/extension/src/features/video/project/effect-bundle/fixtures/retained/callout.sniptale-animation.json'
      : `apps/extension/public/video-effects/animations/${name}.sniptale-animation.json`,
    'utf8'
  );
}

export function prepareAnimationFixture(source: string) {
  const document = readReviewAnnotationEffectDocument(source);
  if (!document) throw new Error('Invalid animation fixture');
  const sha256 = createHash('sha256').update(source).digest('hex');
  const snapshot: ReviewAnnotationEffectSnapshot = {
    id: `effect:${sha256}`,
    sha256,
    source,
    schemaVersion: 'sniptale.animation.v1',
    kind: 'standalone',
    documentId: document.id,
    retainedByteLength: Buffer.byteLength(source),
    assets: [],
  };
  return { document, snapshot };
}

/** Keep only private inputs for this suite. Each caller gets its own editable document. */
export function createBundledAnimationReader() {
  const inputs = new Map<string, ReturnType<typeof prepareAnimationFixture>>();
  return (name: string) => {
    const source = bundledAnimationSource(name);
    let input = inputs.get(name);
    if (input?.snapshot.source !== source) {
      input = prepareAnimationFixture(source);
      // Legacy phases depend on the parser's document identity, which a clone cannot retain.
      if (!input.document.phases) return input;
      inputs.set(name, input);
    }
    return structuredClone(input);
  };
}
