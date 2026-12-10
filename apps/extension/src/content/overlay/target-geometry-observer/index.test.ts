// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getParentInComposedTree, observeTargetGeometry } from './index';

type FrameQueue = Map<number, FrameRequestCallback>;

interface FakeMutationInstance {
  callback: MutationCallback;
  disconnected: boolean;
  roots: Node[];
}

interface FakeResizeInstance {
  callback: ResizeObserverCallback;
  disconnected: boolean;
  observed: Set<Element>;
}

interface FakePerformanceInstance {
  callback: PerformanceObserverCallback;
  disconnected: boolean;
}

let frames: FrameQueue;
let nextFrameId: number;
let mutationInstances: FakeMutationInstance[];
let resizeInstances: FakeResizeInstance[];
let performanceInstances: FakePerformanceInstance[];

const OriginalMutationObserver = globalThis.MutationObserver;
const OriginalResizeObserver = globalThis.ResizeObserver;
const OriginalPerformanceObserver = globalThis.PerformanceObserver;

function flushNextFrame(): boolean {
  const first = frames.entries().next();
  if (first.done) return false;
  const [id, callback] = first.value;
  frames.delete(id);
  callback(performance.now());
  return true;
}

function createTransitionEvent(type: string, propertyName: string): Event {
  const event = new Event(type, { bubbles: true, composed: true });
  Object.defineProperty(event, 'propertyName', { value: propertyName });
  return event;
}

function createNodeList(nodes: readonly Node[]): NodeList {
  const items = [...nodes];
  const list: NodeList = Object.assign(items, {
    item: (index: number): Node | null => items[index] ?? null,
    forEach: (
      callbackfn: (value: Node, key: number, parent: NodeList) => void,
      thisArg?: unknown
    ): void => {
      items.forEach((node, index) => {
        callbackfn.call(thisArg, node, index, list);
      });
    },
  });
  return list;
}

function createMutationRecord(
  overrides: Pick<MutationRecord, 'type' | 'target'> & {
    addedNodes?: readonly Node[];
    removedNodes?: readonly Node[];
    attributeName?: string | null;
    attributeNamespace?: string | null;
    nextSibling?: Node | null;
    oldValue?: string | null;
    previousSibling?: Node | null;
  }
): MutationRecord {
  return {
    addedNodes: createNodeList(overrides.addedNodes ?? []),
    attributeName: overrides.attributeName ?? null,
    attributeNamespace: overrides.attributeNamespace ?? null,
    nextSibling: overrides.nextSibling ?? null,
    oldValue: overrides.oldValue ?? null,
    previousSibling: overrides.previousSibling ?? null,
    removedNodes: createNodeList(overrides.removedNodes ?? []),
    target: overrides.target,
    type: overrides.type,
  };
}

beforeEach(() => {
  frames = new Map();
  nextFrameId = 1;
  mutationInstances = [];
  resizeInstances = [];
  performanceInstances = [];

  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    const id = nextFrameId;
    nextFrameId += 1;
    frames.set(id, callback);
    return id;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    frames.delete(id);
  });

  class FakeMutationObserver {
    private readonly record: FakeMutationInstance;
    constructor(callback: MutationCallback) {
      this.record = { callback, disconnected: false, roots: [] };
      mutationInstances.push(this.record);
    }
    observe(target: Node) {
      this.record.roots.push(target);
    }
    disconnect() {
      this.record.disconnected = true;
    }
    takeRecords(): MutationRecord[] {
      return [];
    }
  }

  class FakeResizeObserver {
    private readonly record: FakeResizeInstance;
    constructor(callback: ResizeObserverCallback) {
      this.record = { callback, disconnected: false, observed: new Set() };
      resizeInstances.push(this.record);
    }
    observe(target: Element) {
      this.record.observed.add(target);
    }
    unobserve(target: Element) {
      this.record.observed.delete(target);
    }
    disconnect() {
      this.record.disconnected = true;
      this.record.observed.clear();
    }
  }

  class FakePerformanceObserver {
    private readonly record: FakePerformanceInstance;
    constructor(callback: PerformanceObserverCallback) {
      this.record = { callback, disconnected: false };
      performanceInstances.push(this.record);
    }
    observe() {}
    disconnect() {
      this.record.disconnected = true;
    }
  }

  globalThis.MutationObserver = FakeMutationObserver as unknown as typeof MutationObserver;
  globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
  globalThis.PerformanceObserver = FakePerformanceObserver as unknown as typeof PerformanceObserver;
});

afterEach(() => {
  vi.restoreAllMocks();
  globalThis.MutationObserver = OriginalMutationObserver;
  globalThis.ResizeObserver = OriginalResizeObserver;
  globalThis.PerformanceObserver = OriginalPerformanceObserver;
  document.body.replaceChildren();
});

describe('getParentInComposedTree', () => {
  it('walks across assigned slots and open shadow roots with shadow callbacks', () => {
    const host = document.createElement('div');
    const shadow = host.attachShadow({ mode: 'open' });
    const slot = document.createElement('slot');
    shadow.append(slot);
    const slotted = document.createElement('span');
    host.append(slotted);
    document.body.append(host);

    const seenRoots: ShadowRoot[] = [];
    expect(getParentInComposedTree(slotted)).toBe(slot);
    expect(getParentInComposedTree(slot, (sr) => seenRoots.push(sr))).toBe(host);
    expect(seenRoots).toEqual([shadow]);
  });

  it('supports cross-realm element and shadow-root objects', () => {
    class ForeignElement {
      nodeType = 1;
      parentElement: ForeignElement | null = null;
      parentNode: ForeignShadowRoot | null = null;
      assignedSlot = null;
      ownerDocument = { defaultView: { Element: ForeignElement, ShadowRoot: ForeignShadowRoot } };
      getBoundingClientRect() {
        return { bottom: 0, height: 0, left: 0, right: 0, top: 0, width: 0 };
      }
    }
    class ForeignShadowRoot {
      nodeType = 11;
      host: ForeignElement;
      ownerDocument = { defaultView: { Element: ForeignElement, ShadowRoot: ForeignShadowRoot } };
      constructor(host: ForeignElement) {
        this.host = host;
      }
    }

    const host = new ForeignElement();
    const shadow = new ForeignShadowRoot(host);
    const child = new ForeignElement();
    child.parentNode = shadow;

    const seenRoots: ShadowRoot[] = [];
    const parent = getParentInComposedTree(child as unknown as Element, (sr) => seenRoots.push(sr));
    expect(parent).toBe(host);
    expect(seenRoots).toEqual([shadow as unknown as ShadowRoot]);
  });
});

describe('observeTargetGeometry', () => {
  it('schedules 0 rAF at rest and coalesces scroll, resize, and layout-shift into one frame', () => {
    const target = document.createElement('div');
    document.body.append(target);
    const sample = vi.fn(() => false);

    const stop = observeTargetGeometry({
      targets: [target],
      sample,
      motion: { kind: 'direct-bounded', maxDurationMs: 1200, maxUnchangedFrames: 3 },
    });

    expect(sample).toHaveBeenCalledTimes(1);
    expect(frames.size).toBe(0);

    document.dispatchEvent(new Event('scroll', { bubbles: true }));
    resizeInstances[0]!.callback([{} as ResizeObserverEntry], {} as ResizeObserver);
    performanceInstances[0]!.callback(
      { getEntries: () => [{} as PerformanceEntry] } as PerformanceObserverEntryList,
      {} as PerformanceObserver
    );

    expect(frames.size).toBe(1);
    expect(flushNextFrame()).toBe(true);
    expect(sample).toHaveBeenCalledTimes(2);
    expect(frames.size).toBe(0);

    stop();
  });

  it('suppresses own-overlay events and mutations via isExtraOwnNode', () => {
    const target = document.createElement('div');
    const ownContainer = document.createElement('div');
    const ownChild = document.createElement('button');
    ownContainer.append(ownChild);
    const transient = document.createElement('div');
    transient.setAttribute('data-floating-ui-capture-transient', 'true');
    const transientText = document.createTextNode('label');
    transient.append(transientText);
    document.body.append(target, ownContainer, transient);

    const sample = vi.fn(() => false);
    const stop = observeTargetGeometry({
      targets: [target],
      sample,
      isExtraOwnNode: (node) =>
        node === ownContainer ||
        ownContainer.contains(node) ||
        Boolean(
          (node.nodeType === 1 ? (node as Element) : node.parentElement)?.closest(
            '[data-floating-ui-capture-transient="true"]'
          )
        ),
      motion: { kind: 'direct-and-external', maxUnchangedExternalFrames: 6 },
    });

    ownChild.dispatchEvent(new Event('scroll'));
    transient.dispatchEvent(new Event('scroll', { bubbles: true }));
    mutationInstances[0]!.callback(
      [
        createMutationRecord({
          type: 'childList',
          target: document.body,
          addedNodes: [ownChild, transientText],
        }),
      ],
      {} as MutationObserver
    );
    expect(frames.size).toBe(0);

    target.dispatchEvent(new Event('scroll'));
    expect(frames.size).toBe(1);

    stop();
  });

  it('handles inaccessible iframe frameElement and throwing cleanup fail-softly', () => {
    const target = document.createElement('div');
    document.body.append(target);
    const fakeDoc = {
      defaultView: {
        get frameElement() {
          throw new DOMException('Blocked cross-origin frame', 'SecurityError');
        },
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(() => {
          throw new DOMException('Navigated cross-origin', 'SecurityError');
        }),
      },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(() => {
        throw new DOMException('Navigated cross-origin', 'SecurityError');
      }),
      documentElement: null,
      body: null,
    };
    const crossDocTarget = {
      nodeType: 1,
      isConnected: true,
      assignedSlot: null,
      parentElement: null,
      parentNode: null,
      ownerDocument: fakeDoc,
      getBoundingClientRect: () => ({ bottom: 0, height: 0, left: 0, right: 0, top: 0, width: 0 }),
    } as unknown as Element;

    const sample = vi.fn(() => false);
    const stop = observeTargetGeometry({
      targets: [crossDocTarget, target],
      sample,
      motion: { kind: 'direct-bounded', maxDurationMs: 1200, maxUnchangedFrames: 3 },
    });

    expect(fakeDoc.addEventListener).toHaveBeenCalled();
    expect(() => stop()).not.toThrow();
    expect(fakeDoc.removeEventListener).toHaveBeenCalled();
  });

  it('re-syncs shadow roots and resize targets on ancestry mutations when enabled', () => {
    const oldParent = document.createElement('div');
    const host = document.createElement('div');
    const shadow = host.attachShadow({ mode: 'open' });
    const target = document.createElement('span');
    oldParent.append(target);
    document.body.append(oldParent, host);

    const stop = observeTargetGeometry({
      targets: [target],
      sample: () => false,
      syncContextOnAncestryMutation: true,
      motion: { kind: 'direct-and-external', maxUnchangedExternalFrames: 6 },
    });

    expect(resizeInstances[0]!.observed.has(oldParent)).toBe(true);
    expect(resizeInstances[0]!.observed.has(host)).toBe(false);

    shadow.append(target);
    mutationInstances[0]!.callback(
      [
        createMutationRecord({
          type: 'childList',
          target: document.body,
          addedNodes: [target],
        }),
      ],
      {} as MutationObserver
    );

    expect(resizeInstances[0]!.observed.has(oldParent)).toBe(false);
    expect(resizeInstances[0]!.observed.has(host)).toBe(true);
    expect(mutationInstances.some((inst) => inst.roots.includes(shadow))).toBe(true);

    stop();
  });

  it('enforces direct-bounded maxUnchangedFrames, maxDurationMs, and initial Web Animations', () => {
    let now = 100;
    vi.spyOn(performance, 'now').mockImplementation(() => now);

    const target = document.createElement('div');
    const external = document.createElement('div');
    document.body.append(target, external);

    let running = true;
    Object.defineProperty(target, 'getAnimations', {
      configurable: true,
      value: () => [{ playState: running ? 'running' : 'finished' }],
    });

    const sample = vi.fn(() => false);
    const stop = observeTargetGeometry({
      targets: [target],
      sample,
      motion: { kind: 'direct-bounded', maxDurationMs: 500, maxUnchangedFrames: 2 },
    });

    // Initial running Web Animation schedules a frame and stops after maxUnchangedFrames.
    expect(frames.size).toBe(1);
    flushNextFrame();
    expect(frames.size).toBe(1);
    flushNextFrame();
    expect(frames.size).toBe(0);

    // External motion is ignored in direct-bounded mode.
    running = false;
    external.dispatchEvent(createTransitionEvent('transitionstart', 'width'));
    expect(frames.size).toBe(0);

    // Direct motion stops once deadline is reached even if sample() keeps changing.
    sample.mockReturnValue(true);
    target.dispatchEvent(createTransitionEvent('transitionstart', 'width'));
    expect(frames.size).toBe(1);
    now = 700;
    flushNextFrame();
    expect(frames.size).toBe(0);

    stop();
  });

  it('enforces direct-and-external motion policy and ignores non-layout external transitions', () => {
    const target = document.createElement('div');
    const external = document.createElement('div');
    document.body.append(target, external);

    const sample = vi.fn(() => false);
    const stop = observeTargetGeometry({
      targets: [target],
      sample,
      motion: {
        kind: 'direct-and-external',
        maxUnchangedExternalFrames: 2,
        isIgnoredExternalEvent: (event) =>
          event.type.startsWith('transition') &&
          'propertyName' in event &&
          event.propertyName === 'opacity',
      },
    });

    // Ignored external transition schedules nothing on start or end.
    external.dispatchEvent(createTransitionEvent('transitionstart', 'opacity'));
    external.dispatchEvent(createTransitionEvent('transitionend', 'opacity'));
    expect(frames.size).toBe(0);

    // Layout external transition stops after maxUnchangedExternalFrames.
    external.dispatchEvent(createTransitionEvent('transitionstart', 'width'));
    expect(frames.size).toBe(1);
    flushNextFrame();
    expect(frames.size).toBe(1);
    flushNextFrame();
    expect(frames.size).toBe(0);

    // Direct motion stays active across unchanged frames until transitionend.
    target.dispatchEvent(createTransitionEvent('transitionstart', 'width'));
    expect(frames.size).toBe(1);
    flushNextFrame();
    flushNextFrame();
    flushNextFrame();
    expect(frames.size).toBe(1);

    target.dispatchEvent(createTransitionEvent('transitionend', 'width'));
    flushNextFrame();
    expect(frames.size).toBe(0);

    stop();
  });

  it('cancels pending rAF, disconnects observers, and ignores late callbacks on cleanup', () => {
    const target = document.createElement('div');
    document.body.append(target);
    const sample = vi.fn(() => false);

    const stop = observeTargetGeometry({
      targets: [target],
      sample,
      motion: { kind: 'direct-bounded', maxDurationMs: 1200, maxUnchangedFrames: 3 },
    });

    target.dispatchEvent(new Event('scroll', { bubbles: true }));
    expect(frames.size).toBe(1);

    stop();

    expect(frames.size).toBe(0);
    expect(mutationInstances.every((inst) => inst.disconnected)).toBe(true);
    expect(resizeInstances.every((inst) => inst.disconnected)).toBe(true);
    expect(performanceInstances.every((inst) => inst.disconnected)).toBe(true);

    // Late observer callbacks after dispose must not schedule rAF or sample again.
    mutationInstances[0]!.callback(
      [createMutationRecord({ type: 'attributes', target })],
      {} as MutationObserver
    );
    resizeInstances[0]!.callback([{} as ResizeObserverEntry], {} as ResizeObserver);
    expect(frames.size).toBe(0);
    expect(sample).toHaveBeenCalledTimes(1);
  });
});
