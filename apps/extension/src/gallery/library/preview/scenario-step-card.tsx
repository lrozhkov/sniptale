import { useEffect, useRef, useState } from 'react';
import { translate } from '../../../platform/i18n';
import { readCommittedScenarioAssetBlob } from '../../../composition/persistence/scenario/store/public';
import type { ScenarioPreviewStep } from '../../../features/scenario/contracts/types/project';

export function ScenarioPreviewStepCard({ step }: { step: ScenarioPreviewStep }) {
  return (
    <article
      className="overflow-hidden rounded-[6px] border border-[var(--sniptale-color-border-soft)]
        bg-[var(--sniptale-color-surface-panel)] shadow-sm"
    >
      {(step.title || step.numberLabel !== null) && (
        <header className="border-b border-[var(--sniptale-color-border-subtle)] px-3.5 py-2.5">
          {step.numberLabel !== null && (
            <div
              className="break-words text-[11px] leading-4 font-medium tabular-nums
              text-[var(--sniptale-color-text-secondary)]"
            >
              {translate('gallery.app.scenarioStepLabel')} {step.numberLabel}
            </div>
          )}
          {step.title && (
            <h3
              className={`break-words text-[13px] leading-[18px] font-semibold
                text-[var(--sniptale-color-text-primary)]${
                  step.numberLabel !== null ? ' mt-0.5' : ''
                }`}
            >
              {step.title}
            </h3>
          )}
        </header>
      )}
      {step.images.length > 0 && (
        <div className="divide-y divide-[var(--sniptale-color-border-subtle)]">
          {step.images.map((image) => (
            <ScenarioPreviewImage key={`${image.id}:${image.assetId}`} image={image} />
          ))}
        </div>
      )}
    </article>
  );
}

/** Owns viewport-triggered local bytes and their disposable object URL. */
function ScenarioPreviewImage({ image }: { image: ScenarioPreviewStep['images'][number] }) {
  const frame = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    let started = false;
    let objectUrl: string | null = null;
    const load = () => {
      if (started || !active) return;
      started = true;
      void readCommittedScenarioAssetBlob(image.assetId)
        .then((blob) => {
          if (!active) return;
          if (!blob) {
            setFailed(true);
            return;
          }
          objectUrl = URL.createObjectURL(blob);
          setUrl(objectUrl);
        })
        .catch(() => {
          if (active) setFailed(true);
        });
    };
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        load();
      }
    });
    if (frame.current) observer.observe(frame.current);
    return () => {
      active = false;
      observer.disconnect();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [image.assetId]);
  return (
    <figure className="m-0">
      <div
        ref={frame}
        className="relative overflow-hidden bg-[var(--sniptale-color-surface-canvas)]"
        style={{ aspectRatio: `${image.frame.width} / ${image.frame.height}` }}
      >
        {url && !failed ? (
          <img
            src={url}
            alt={image.alt}
            onError={() => setFailed(true)}
            style={{
              width: '100%',
              height: '100%',
              objectFit: image.fit,
              translate: `${image.contentTransform.x * 100}% ${image.contentTransform.y * 100}%`,
              scale: image.contentTransform.scale,
            }}
          />
        ) : (
          <p
            role="status"
            className="flex h-full w-full items-center justify-center p-4 text-center text-xs
              text-[var(--sniptale-color-text-secondary)]"
          >
            {translate(failed ? 'gallery.preview.unavailableGuide' : 'gallery.app.loading')}
          </p>
        )}
      </div>
      {image.caption && (
        <figcaption
          className="break-words border-t border-[var(--sniptale-color-border-subtle)] px-3.5 py-2
            text-xs leading-[18px] text-[var(--sniptale-color-text-secondary)]"
          style={{ textAlign: image.captionAlignment ?? 'center' }}
        >
          {image.caption}
        </figcaption>
      )}
    </figure>
  );
}
