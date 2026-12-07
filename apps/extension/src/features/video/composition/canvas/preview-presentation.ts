import type { GpuPreviewRenderer, GpuPreviewPresentationSurface } from './gpu-preview';

/** A completed destination retains its GPU provider until the frontend releases it. */
export interface GpuPreviewOutput {
  readonly canvas: HTMLCanvasElement;
  release(): void;
}

/** The producer exclusively owns this destination through GPU completion. */
export interface GpuPreviewTarget extends GpuPreviewOutput {
  readonly surface: GpuPreviewPresentationSurface;
}

/** Acquires a hidden exclusive destination bound to the supplied backend. */
export type GpuPreviewTargetFactory = (
  size: { width: number; height: number },
  renderer: GpuPreviewRenderer
) => GpuPreviewTarget;

/** Visibility and matching geometry commit together in the mounted frontend. */
export interface GpuPreviewFramePresenter {
  /** Number of exclusive outputs this owner can retain in addition to the visible front. */
  readonly maximumPendingFrames?: number;
  acquire: GpuPreviewTargetFactory;
  publish(output: GpuPreviewOutput | null, acceptGeometry: () => void, time?: number): void;
}

interface PresentationOptions {
  fallback: () => HTMLElement | null;
  host: () => HTMLDivElement | null;
  role?: 'stage' | 'inspector';
  background?: 'black' | 'transparent';
  maximumPendingFrames?: number;
}
interface Destination {
  canvas: HTMLCanvasElement;
  surface: GpuPreviewPresentationSurface;
  renderer: GpuPreviewRenderer;
  width: number;
  height: number;
  leased: boolean;
  retired: boolean;
}

/** Owns frontend destinations and accepted publication, never the GPU device or project model. */
class PreviewPresentationSession implements GpuPreviewFramePresenter {
  private readonly destinations = new Set<Destination>();
  readonly maximumPendingFrames: number;
  private readonly role: 'stage' | 'inspector';
  private readonly marker: 'data-preview-stage-canvas' | 'data-preview-inspector-canvas';
  private mounted = false;
  private disposed = false;
  private host: HTMLDivElement | null = null;
  private fallback: HTMLElement | null = null;
  private originalFallback: { opacity: string; pointerEvents: string; active: boolean } | null =
    null;
  private front: GpuPreviewOutput | null = null;

  constructor(private options: PresentationOptions) {
    this.role = options.role ?? 'stage';
    this.maximumPendingFrames = options.maximumPendingFrames ?? 2;
    if (
      !Number.isSafeInteger(this.maximumPendingFrames) ||
      this.maximumPendingFrames < 1 ||
      this.maximumPendingFrames > 7
    )
      throw new Error('Invalid preview presentation capacity.');
    this.marker =
      this.role === 'inspector' ? 'data-preview-inspector-canvas' : 'data-preview-stage-canvas';
  }

  mount(): void {
    if (this.disposed) throw new Error('Preview presentation is disposed.');
    if (this.mounted) return;
    const host = this.options.host(),
      fallback = this.options.fallback();
    if (!host || !fallback) throw new Error('Preview presentation host is unavailable.');
    this.host = host;
    this.fallback = fallback;
    this.originalFallback = {
      opacity: fallback.style.opacity,
      pointerEvents: fallback.style.pointerEvents,
      active: fallback.hasAttribute(this.marker),
    };
    this.mounted = true;
    this.show(null);
  }

  private currentHost(): HTMLDivElement {
    if (
      !this.mounted ||
      this.disposed ||
      !this.host ||
      this.options.host() !== this.host ||
      this.options.fallback() !== this.fallback
    )
      throw new Error('Preview presentation host is unavailable.');
    return this.host;
  }

  private clear(destination: Destination): void {
    if (!this.destinations.delete(destination)) return;
    try {
      destination.surface.dispose();
    } finally {
      destination.canvas.remove();
    }
  }

  private retire(destination: Destination): void {
    destination.retired = true;
    if (!destination.leased) this.clear(destination);
  }

  private show(output: GpuPreviewOutput | null): void {
    const fallback = this.fallback;
    if (fallback) {
      fallback.style.opacity = output ? '0' : '1';
      fallback.style.pointerEvents = output ? 'none' : (this.originalFallback?.pointerEvents ?? '');
      if (!output && fallback.tagName === 'CANVAS') fallback.setAttribute(this.marker, '');
      else fallback.removeAttribute(this.marker);
    }
    for (const destination of this.destinations) {
      const visible = output?.canvas === destination.canvas;
      destination.canvas.style.opacity = visible ? '1' : '0';
      destination.canvas.style.pointerEvents = visible && this.role === 'stage' ? 'auto' : 'none';
      if (visible) destination.canvas.setAttribute(this.marker, '');
      else destination.canvas.removeAttribute(this.marker);
    }
  }

  acquire: GpuPreviewTargetFactory = (size, renderer) => {
    const host = this.currentHost();
    if (
      !renderer.createSurface ||
      !Number.isSafeInteger(size.width) ||
      !Number.isSafeInteger(size.height) ||
      size.width < 1 ||
      size.height < 1 ||
      size.width > 0xffffffff ||
      size.height > 0xffffffff
    )
      throw new Error('Preview presentation destination is unavailable.');
    const pending = [...this.destinations].filter(
      (destination) => destination.leased && destination.canvas !== this.front?.canvas
    );
    if (pending.length >= this.maximumPendingFrames)
      throw new Error('Preview presentation destinations are busy.');
    for (const destination of this.destinations)
      if (
        !destination.leased &&
        (destination.renderer !== renderer ||
          destination.width !== size.width ||
          destination.height !== size.height)
      )
        this.retire(destination);
    let destination = [...this.destinations].find(
      (candidate) =>
        !candidate.leased &&
        !candidate.retired &&
        candidate.renderer === renderer &&
        candidate.width === size.width &&
        candidate.height === size.height
    );
    if (!destination) {
      if (this.destinations.size >= this.maximumPendingFrames + (this.role === 'stage' ? 1 : 0))
        throw new Error('Preview presentation destinations are busy.');
      const canvas = host.ownerDocument.createElement('canvas');
      let surface: GpuPreviewPresentationSurface | undefined;
      try {
        canvas.width = size.width;
        canvas.height = size.height;
        canvas.className = 'absolute inset-0 h-full w-full';
        canvas.style.backgroundColor = this.options.background ?? '#000';
        canvas.style.opacity = '0';
        canvas.style.pointerEvents = 'none';
        canvas.style.willChange = 'opacity';
        if (this.role === 'inspector') canvas.setAttribute('aria-hidden', 'true');
        host.appendChild(canvas);
        surface = renderer.createSurface(canvas, { offscreen: true });
        if (surface.canvas !== canvas)
          throw new Error('Preview presentation destination does not match.');
        destination = { canvas, surface, renderer, ...size, leased: false, retired: false };
        this.destinations.add(destination);
      } catch (error) {
        try {
          surface?.dispose();
        } finally {
          canvas.remove();
        }
        throw error;
      }
    }
    const leased = destination;
    if (leased.canvas.parentElement !== host)
      throw new Error('Preview presentation destination was detached.');
    leased.leased = true;
    let released = false;
    return {
      canvas: leased.canvas,
      surface: leased.surface,
      release: () => {
        if (released) return;
        released = true;
        try {
          leased.surface.releaseImage?.();
        } finally {
          leased.leased = false;
          if (leased.retired || this.disposed) this.clear(leased);
        }
      },
    };
  };

  publish = (output: GpuPreviewOutput | null, acceptGeometry: () => void, time?: number): void => {
    const host = this.currentHost();
    if (
      output &&
      ![...this.destinations].some(
        (destination) =>
          destination.canvas === output.canvas &&
          destination.leased &&
          !destination.retired &&
          destination.canvas.parentElement === host
      )
    )
      throw new Error('Preview presentation output is not owned.');
    const previous = this.front;
    this.show(output);
    try {
      acceptGeometry();
      if (this.disposed) throw new Error('Preview presentation is disposed.');
    } catch (error) {
      if (!this.disposed) this.show(previous);
      throw error;
    }
    this.front = output;
    if (previous && previous !== output) previous.release();
    const canvas = output?.canvas ?? this.fallback;
    if (this.role === 'stage')
      canvas?.dispatchEvent(
        new CustomEvent('sniptale-preview-frame', {
          bubbles: true,
          ...(time === undefined ? {} : { detail: { time } }),
        })
      );
  };

  dispose = (): void => {
    if (this.disposed) return;
    this.disposed = true;
    for (const destination of this.destinations) {
      destination.canvas.style.opacity = '0';
      destination.canvas.style.pointerEvents = 'none';
      destination.canvas.removeAttribute(this.marker);
      destination.retired = true;
    }
    const previous = this.front;
    this.front = null;
    previous?.release();
    for (const destination of this.destinations) this.retire(destination);
    if (this.fallback && this.originalFallback) {
      this.fallback.style.opacity = this.originalFallback.opacity;
      this.fallback.style.pointerEvents = this.originalFallback.pointerEvents;
      if (this.originalFallback.active) this.fallback.setAttribute(this.marker, '');
      else this.fallback.removeAttribute(this.marker);
    }
  };
}

/** Construction is inert; the mounted stage explicitly begins and ends this owner lifetime. */
export function createPreviewPresentationSession(options: PresentationOptions) {
  return new PreviewPresentationSession(options);
}

/** Mount a transparent inspector destination while retaining live frontend identity checks. */
export function createInspectorPreviewPresentationSession(
  options: Pick<PresentationOptions, 'fallback' | 'host'>
) {
  const session = createPreviewPresentationSession({
    ...options,
    role: 'inspector',
    background: 'transparent',
  });
  session.mount();
  return session;
}

/** Measure inspector pixels at paint time with the existing two-times display-density cap. */
export function inspectorPreviewBackingSize(target: HTMLElement) {
  const box = target.getBoundingClientRect();
  const scale = Math.min(2, window.devicePixelRatio || 1);
  return {
    width: Math.max(1, Math.round(box.width * scale)),
    height: Math.max(1, Math.round(box.height * scale)),
  };
}
