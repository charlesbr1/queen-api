import assert from "node:assert/strict";
import { test } from "node:test";

import {
  HEAD_VECTOR_INDEX_0,
  HEAD_VECTOR_INDEX_1,
  HEAD_VECTOR_INDEX_2,
  HEAD_VECTOR_INDEX_3,
  HEAD_VECTOR_INDEX_4,
  HEAD_VECTOR_INDEX_5,
  HEAD_VECTOR_INDEX_6,
  HEAD_VECTOR_INDEX_7,
  HEAD_VECTOR_INDEX_8,
  HEAD_VECTOR_INDEX_15,
  HEAD_VECTOR_INDEX_16,
  HEAD_VECTOR_INDEX_17,
  HEAD_VECTOR_LENGTH,
  PresenceResponseTimeline,
  createPresenceController,
  makePresenceVector,
  type PresenceControllerEnvironment,
} from "../../src/buddy/motion/presence-controller.ts";

const EPSILON = 1e-12;

function assertClose(actual: number, expected: number, epsilon = EPSILON): void {
  assert.equal(
    Math.abs(actual - expected) <= epsilon,
    true,
    `expected ${String(actual)} to be within ${String(epsilon)} of ${String(expected)}`,
  );
}

function cadenceSamples(hertz: number, endMilliseconds: number): number[] {
  const samples: number[] = [];
  const frameCount = Math.floor((endMilliseconds * hertz) / 1_000);
  for (let frame = 1; frame <= frameCount; frame += 1) {
    samples.push((frame * 1_000) / hertz);
  }
  if (samples.at(-1) !== endMilliseconds) samples.push(endMilliseconds);
  return samples;
}

function sampleResponseAt(
  samples: readonly number[],
  endMilliseconds: number,
): readonly number[] {
  const timeline = new PresenceResponseTimeline(0);
  timeline.setTargetAt(0, 0.8, -0.65);
  const stableReference = timeline.current;
  for (const time of samples) {
    assert.equal(timeline.sampleAt(time), stableReference);
  }
  const result = timeline.sampleAt(endMilliseconds);
  return [result.headX, result.headY, result.eyeX, result.eyeY];
}

test("presence vector affects only bounded gaze/head channels", () => {
  const centered = makePresenceVector(0, 0);
  assert.equal(centered.length, HEAD_VECTOR_LENGTH);
  assert.deepEqual([...centered], new Array<number>(HEAD_VECTOR_LENGTH).fill(0));

  const vector = makePresenceVector(10, -10);
  assertClose(vector[HEAD_VECTOR_INDEX_3] ?? NaN, -6.4);
  assertClose(vector[HEAD_VECTOR_INDEX_4] ?? NaN, -4.4);
  assertClose(vector[HEAD_VECTOR_INDEX_5] ?? NaN, -0.216);
  assertClose(vector[HEAD_VECTOR_INDEX_1] ?? NaN, -0.24);
  assertClose(vector[HEAD_VECTOR_INDEX_2] ?? NaN, 0.14);

  const activeChannels = new Set<number>([
    HEAD_VECTOR_INDEX_1,
    HEAD_VECTOR_INDEX_2,
    HEAD_VECTOR_INDEX_3,
    HEAD_VECTOR_INDEX_4,
    HEAD_VECTOR_INDEX_5,
  ]);
  for (let index = 0; index < vector.length; index += 1) {
    if (!activeChannels.has(index)) assert.equal(vector[index], 0);
  }
  assert.equal(vector[HEAD_VECTOR_INDEX_0], 0);
  assert.equal(vector[HEAD_VECTOR_INDEX_6], 0);
  assert.equal(vector[HEAD_VECTOR_INDEX_7], 0);
  assert.equal(vector[HEAD_VECTOR_INDEX_8], 0);
  assert.equal(vector[HEAD_VECTOR_INDEX_15], 0);
  assert.equal(vector[HEAD_VECTOR_INDEX_16], 0);
  assert.equal(vector[HEAD_VECTOR_INDEX_17], 0);
});

test("eyes lead the head, then retain only the bounded residual ratio", () => {
  const timeline = new PresenceResponseTimeline(0, 190, 85, {
    leadRatio: 0.85,
    residualRatio: 0.55,
  });
  timeline.setTargetAt(0, 0.8, -0.65);

  const leading = timeline.sampleAt(80);
  assert.equal(Math.abs(leading.eyeX) > Math.abs(leading.headX), true);
  assert.equal(Math.abs(leading.eyeY) > Math.abs(leading.headY), true);
  assert.equal(Math.sign(leading.eyeX), Math.sign(leading.headX));
  assert.equal(Math.sign(leading.eyeY), Math.sign(leading.headY));

  const settled = timeline.sampleAt(10_000);
  assertClose(settled.headX, 0.8);
  assertClose(settled.headY, -0.65);
  assertClose(settled.eyeX, settled.headX * 0.55);
  assertClose(settled.eyeY, settled.headY * 0.55);
  assert.equal(timeline.eyeLeadRatio, 0.85);
  assert.equal(timeline.eyeResidualRatio, 0.55);

  assert.throws(
    () => new PresenceResponseTimeline(0, 190, 85, { leadRatio: 1.01 }),
    /leadRatio must be in \[0, 1\]/,
  );
  assert.throws(
    () => new PresenceResponseTimeline(0, 190, 85, { residualRatio: -0.01 }),
    /residualRatio must be in \[0, 1\]/,
  );
});

test("eyes recenter first and the coordinated response returns to zero", () => {
  const timeline = new PresenceResponseTimeline(0);
  timeline.setTargetAt(0, 0.9, -0.7);
  timeline.sampleAt(5_000);
  timeline.setTargetAt(5_000, 0, 0);

  const returning = timeline.sampleAt(5_080);
  assert.equal(Math.abs(returning.eyeX) < Math.abs(returning.headX), true);
  assert.equal(Math.abs(returning.eyeY) < Math.abs(returning.headY), true);

  const centered = timeline.sampleAt(25_000);
  assertClose(centered.headX, 0);
  assertClose(centered.headY, 0);
  assertClose(centered.eyeX, 0);
  assertClose(centered.eyeY, 0);
  assert.equal(timeline.needsFrame(), false);
});

test("presence response is identical at a timestamp at 30, 60 and 120 Hz", () => {
  const endMilliseconds = 1_000;
  const direct = sampleResponseAt([], endMilliseconds);
  for (const hertz of [30, 60, 120]) {
    const sampled = sampleResponseAt(
      cadenceSamples(hertz, endMilliseconds),
      endMilliseconds,
    );
    assert.equal(sampled.length, direct.length);
    for (let index = 0; index < direct.length; index += 1) {
      assertClose(sampled[index] ?? NaN, direct[index] ?? NaN);
    }
  }
});

test("presence response remains deterministic across target changes and time jumps", () => {
  const sparse = new PresenceResponseTimeline(0);
  sparse.setTargetAt(0, 0.9, -0.4);
  sparse.setTargetAt(475, -0.35, 0.7);
  const sparseResult = sparse.sampleAt(8_000);

  const dense = new PresenceResponseTimeline(0);
  dense.setTargetAt(0, 0.9, -0.4);
  for (const time of cadenceSamples(120, 475)) dense.sampleAt(time);
  dense.setTargetAt(475, -0.35, 0.7);
  for (const time of cadenceSamples(30, 8_000).filter((time) => time > 475)) {
    dense.sampleAt(time);
  }
  const denseResult = dense.sampleAt(8_000);

  assertClose(denseResult.headX, sparseResult.headX);
  assertClose(denseResult.headY, sparseResult.headY);
  assertClose(denseResult.eyeX, sparseResult.eyeX);
  assertClose(denseResult.eyeY, sparseResult.eyeY);
  assert.equal(dense.needsFrame(), false);

  dense.resetAt(9_000);
  assert.deepEqual(dense.current, { headX: 0, headY: 0, eyeX: 0, eyeY: 0 });
  assert.deepEqual(dense.target, { x: 0, y: 0 });
});

class ListenerTarget {
  private readonly listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();

  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
  ): void {
    if (listener === null) return;
    let listenersForType = this.listeners.get(type);
    if (listenersForType === undefined) {
      listenersForType = new Set<EventListenerOrEventListenerObject>();
      this.listeners.set(type, listenersForType);
    }
    listenersForType.add(listener);
  }

  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
  ): void {
    if (listener !== null) this.listeners.get(type)?.delete(listener);
  }

  dispatch(type: string, event: Event): void {
    for (const listener of this.listeners.get(type) ?? []) {
      if (typeof listener === "function") listener(event);
      else listener.handleEvent(event);
    }
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

class ResizeObserverDouble {
  static latest: ResizeObserverDouble | undefined;

  observed = 0;
  disconnected = 0;

  constructor(_callback: ResizeObserverCallback) {
    ResizeObserverDouble.latest = this;
  }

  observe(_target: Element): void {
    this.observed += 1;
  }

  unobserve(_target: Element): void {}

  disconnect(): void {
    this.disconnected += 1;
  }
}

test("presence controller recycles hot-path objects and destroy is complete/idempotent", async () => {
  let now = 0;
  let nextFrameHandle = 1;
  const frames = new Map<number, FrameRequestCallback>();
  const cancelledFrames = new Set<number>();
  const pointerTarget = new ListenerTarget();
  const windowTarget = new ListenerTarget();
  const documentTarget = new ListenerTarget();
  const orientationTarget = new ListenerTarget();
  const vectorReferences = new Set<Float64Array<ArrayBuffer>>();
  const vectorSnapshots: number[][] = [];

  const runtimeWindow = Object.assign(windowTarget, {
    innerWidth: 1_280,
    innerHeight: 720,
    matchMedia: (query: string) => ({
      matches: query === "(pointer: fine)",
    }),
    DeviceOrientationEvent: class {
      static async requestPermission(): Promise<string> {
        return "granted";
      }
    },
  });
  const runtimeDocument = Object.assign(documentTarget, { hidden: false });
  const runtimeScreen = {
    orientation: Object.assign(orientationTarget, { angle: 0 }),
  };
  const environment: PresenceControllerEnvironment = {
    window: runtimeWindow as unknown as Window,
    document: runtimeDocument as unknown as Document,
    screen: runtimeScreen as unknown as Screen,
    performance: { now: () => now },
    requestAnimationFrame(callback): number {
      const handle = nextFrameHandle;
      nextFrameHandle += 1;
      frames.set(handle, callback);
      return handle;
    },
    cancelAnimationFrame(handle): void {
      if (frames.delete(handle)) cancelledFrames.add(handle);
    },
    ResizeObserver: ResizeObserverDouble as unknown as typeof ResizeObserver,
  };
  const element = {
    getBoundingClientRect: () => ({
      left: 100,
      top: 50,
      width: 512,
      height: 512,
      right: 612,
      bottom: 562,
      x: 100,
      y: 50,
      toJSON: () => ({}),
    }),
  } as unknown as Element;
  const controller = createPresenceController({
    element,
    environment,
    pointerTarget: pointerTarget as unknown as EventTarget,
    respectReducedMotion: false,
    onMotion(vector): void {
      vectorReferences.add(vector);
      vectorSnapshots.push([...vector]);
    },
  });

  assert.equal(pointerTarget.listenerCount("pointermove"), 1);
  assert.equal(windowTarget.listenerCount("resize"), 1);
  assert.equal(windowTarget.listenerCount("scroll"), 1);
  assert.equal(windowTarget.listenerCount("blur"), 1);
  assert.equal(documentTarget.listenerCount("visibilitychange"), 1);
  assert.equal(ResizeObserverDouble.latest?.observed, 1);
  assert.equal(await controller.requestMotionPermission(), "granted");
  assert.equal(controller.state.orientationActive, true);
  assert.equal(windowTarget.listenerCount("deviceorientation"), 1);
  assert.equal(orientationTarget.listenerCount("change"), 1);

  controller.setTarget(0.8, -0.6);
  const stateSnapshot = controller.state;
  assert.deepEqual(stateSnapshot.target, { x: 0.8, y: -0.6 });
  (stateSnapshot.target as { x: number }).x = -1;
  assert.deepEqual(controller.state.target, { x: 0.8, y: -0.6 });
  assert.equal(frames.size, 1);
  const firstFrame = [...frames.entries()][0];
  if (firstFrame === undefined) assert.fail("expected a scheduled frame");
  frames.delete(firstFrame[0]);
  now = 40;
  firstFrame[1](now);
  assert.equal(vectorSnapshots.length, 1);
  assert.equal(frames.size, 1);
  assert.equal(controller.state.current.headX > 0, true);

  const pendingFrame = [...frames.keys()][0];
  if (pendingFrame === undefined) assert.fail("expected a continuation frame");
  const messagesBeforeDestroy = vectorSnapshots.length;
  controller.destroy();
  assert.equal(cancelledFrames.has(pendingFrame), true);
  assert.equal(frames.size, 0);
  assert.equal(pointerTarget.listenerCount("pointermove"), 0);
  assert.equal(windowTarget.listenerCount("resize"), 0);
  assert.equal(windowTarget.listenerCount("scroll"), 0);
  assert.equal(windowTarget.listenerCount("blur"), 0);
  assert.equal(windowTarget.listenerCount("deviceorientation"), 0);
  assert.equal(orientationTarget.listenerCount("change"), 0);
  assert.equal(documentTarget.listenerCount("visibilitychange"), 0);
  assert.equal(ResizeObserverDouble.latest?.disconnected, 1);
  assert.equal(vectorSnapshots.length, messagesBeforeDestroy + 1);
  assert.deepEqual(
    vectorSnapshots.at(-1),
    new Array<number>(HEAD_VECTOR_LENGTH).fill(0),
  );
  assert.equal(controller.state.enabled, false);

  controller.destroy();
  controller.setTarget(-1, 1);
  controller.setEnabled(true);
  assert.equal(await controller.requestMotionPermission(), "destroyed");
  assert.equal(vectorSnapshots.length, messagesBeforeDestroy + 1);
  assert.equal(frames.size, 0);
  assert.equal(vectorReferences.size, 1);
});
