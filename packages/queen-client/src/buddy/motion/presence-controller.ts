import { queensExponentialApproach } from "./natural-motion-timing.js";
import {
  QUEENS_HEAD_MOTION_CHANNEL_0,
  QUEENS_HEAD_MOTION_CHANNEL_1,
  QUEENS_HEAD_MOTION_CHANNEL_2,
  QUEENS_HEAD_MOTION_CHANNEL_3,
  QUEENS_HEAD_MOTION_CHANNEL_4,
  QUEENS_HEAD_MOTION_CHANNEL_5,
  QUEENS_HEAD_MOTION_CHANNEL_6,
  QUEENS_HEAD_MOTION_CHANNEL_7,
  QUEENS_HEAD_MOTION_CHANNEL_8,
  QUEENS_HEAD_MOTION_CHANNEL_9,
  QUEENS_HEAD_MOTION_CHANNEL_10,
  QUEENS_HEAD_MOTION_CHANNEL_11,
  QUEENS_HEAD_MOTION_CHANNEL_12,
  QUEENS_HEAD_MOTION_CHANNEL_13,
  QUEENS_HEAD_MOTION_CHANNEL_14,
  QUEENS_HEAD_MOTION_CHANNEL_15,
  QUEENS_HEAD_MOTION_CHANNEL_16,
  QUEENS_HEAD_MOTION_CHANNEL_17,
  QUEENS_HEAD_MOTION_CHANNEL_18,
  QUEENS_HEAD_MOTION_CHANNEL_COUNT,
} from "@cercle/queen-commons/internal/buddy/motion/queens-motion-layout";

export const HEAD_VECTOR_LENGTH = QUEENS_HEAD_MOTION_CHANNEL_COUNT;
const DEFAULT_EYE_LEAD_RATIO = 0.85;
const DEFAULT_EYE_RESIDUAL_RATIO = 0.55;

export const HEAD_VECTOR_INDEX_0 = QUEENS_HEAD_MOTION_CHANNEL_0; // eyeClose
export const HEAD_VECTOR_INDEX_1 = QUEENS_HEAD_MOTION_CHANNEL_1; // eyeHorizontal
export const HEAD_VECTOR_INDEX_2 = QUEENS_HEAD_MOTION_CHANNEL_2; // eyeVertical
export const HEAD_VECTOR_INDEX_3 = QUEENS_HEAD_MOTION_CHANNEL_3; // yaw
export const HEAD_VECTOR_INDEX_4 = QUEENS_HEAD_MOTION_CHANNEL_4; // pitch
export const HEAD_VECTOR_INDEX_5 = QUEENS_HEAD_MOTION_CHANNEL_5; // roll
export const HEAD_VECTOR_INDEX_6 = QUEENS_HEAD_MOTION_CHANNEL_6; // brow
export const HEAD_VECTOR_INDEX_7 = QUEENS_HEAD_MOTION_CHANNEL_7; // mouthOpen
export const HEAD_VECTOR_INDEX_8 = QUEENS_HEAD_MOTION_CHANNEL_8; // mouthWiden
export const HEAD_VECTOR_INDEX_9 = QUEENS_HEAD_MOTION_CHANNEL_9; // mouthCornerVertical
export const HEAD_VECTOR_INDEX_10 = QUEENS_HEAD_MOTION_CHANNEL_10; // lipVerticalStretch
export const HEAD_VECTOR_INDEX_11 = QUEENS_HEAD_MOTION_CHANNEL_11; // translateX
export const HEAD_VECTOR_INDEX_12 = QUEENS_HEAD_MOTION_CHANNEL_12; // translateY
export const HEAD_VECTOR_INDEX_13 = QUEENS_HEAD_MOTION_CHANNEL_13; // scale
export const HEAD_VECTOR_INDEX_14 = QUEENS_HEAD_MOTION_CHANNEL_14; // bodyTilt
export const HEAD_VECTOR_INDEX_15 = QUEENS_HEAD_MOTION_CHANNEL_15; // left wink; not driven by presence
export const HEAD_VECTOR_INDEX_16 = QUEENS_HEAD_MOTION_CHANNEL_16; // right wink; not driven by presence
export const HEAD_VECTOR_INDEX_17 = QUEENS_HEAD_MOTION_CHANNEL_17; // left corner; not driven by presence
export const HEAD_VECTOR_INDEX_18 = QUEENS_HEAD_MOTION_CHANNEL_18; // right corner; not driven by presence

export interface PresenceVectorOptions {
  readonly deadZone?: number;
  readonly yawAmplitude?: number;
  readonly pitchAmplitude?: number;
  readonly eyeHorizontalAmplitude?: number;
  readonly eyeVerticalAmplitude?: number;
  readonly rollAmplitude?: number;
}

export interface PresenceEyeCoordinationOptions {
  /** Share of the fast eye response kept while the head is still catching up. */
  readonly leadRatio?: number;
  /** Share of the target retained by the eyes after the head has caught up. */
  readonly residualRatio?: number;
}

interface ResolvedPresenceVectorOptions {
  readonly deadZone: number;
  readonly yawAmplitude: number;
  readonly pitchAmplitude: number;
  readonly eyeHorizontalAmplitude: number;
  readonly eyeVerticalAmplitude: number;
  readonly rollAmplitude: number;
}

export interface PresenceResponseValues {
  headX: number;
  headY: number;
  eyeX: number;
  eyeY: number;
}

export interface PresenceTarget {
  x: number;
  y: number;
}

interface DeviceOrientationConstructorWithPermission {
  requestPermission?: () => Promise<string>;
}

export interface PresenceControllerEnvironment {
  readonly window: Window;
  readonly document: Document;
  readonly screen: Screen;
  readonly performance: Pick<Performance, "now">;
  readonly requestAnimationFrame: (callback: FrameRequestCallback) => number;
  readonly cancelAnimationFrame: (handle: number) => void;
  readonly ResizeObserver: typeof ResizeObserver | undefined;
}

export interface PresenceControllerOptions {
  readonly element: Element;
  /** Receives a reused 19-channel offset buffer; copy it if retaining it. */
  readonly onMotion: (values: Float64Array<ArrayBuffer>) => void;
  readonly pointerTarget?: EventTarget;
  readonly maxUpdateRate?: number;
  readonly headResponseMs?: number;
  readonly eyeResponseMs?: number;
  readonly orientationRangeDegrees?: number;
  readonly orientationDirection?: number;
  readonly respectReducedMotion?: boolean;
  readonly vectorOptions?: Readonly<PresenceVectorOptions>;
  readonly eyeCoordination?: Readonly<PresenceEyeCoordinationOptions>;
  /** Reuse permission requested by the host during an earlier user gesture. */
  readonly orientationPermission?: Promise<string>;
  /** Test/platform seam. Production callers use browser globals. */
  readonly environment?: PresenceControllerEnvironment;
}

export interface PresenceControllerState {
  readonly enabled: boolean;
  readonly reducedMotion: boolean;
  readonly finePointer: boolean;
  readonly orientationActive: boolean;
  readonly target: Readonly<PresenceTarget>;
  readonly current: Readonly<PresenceResponseValues>;
  readonly lastVector: readonly number[];
}

export interface PresenceController {
  requestMotionPermission(): Promise<string>;
  resetOrientationBaseline(): void;
  setEnabled(value: boolean): void;
  setTarget(x: number, y: number): void;
  readonly state: PresenceControllerState;
  destroy(): void;
}

function clamp(value: number, min = -1, max = 1): number {
  const finiteValue = Number.isFinite(value) ? value : 0;
  return Math.min(max, Math.max(min, finiteValue));
}

function deadZone(value: number, threshold: number): number {
  const magnitude = Math.abs(value);
  if (magnitude <= threshold) return 0;
  return (Math.sign(value) * (magnitude - threshold)) / (1 - threshold);
}

function soften(value: number): number {
  return Math.sign(value) * Math.abs(value) ** 1.18;
}

function finiteOption(
  value: number | undefined,
  fallback: number,
  name: string,
): number {
  const resolved = value ?? fallback;
  if (!Number.isFinite(resolved)) {
    throw new RangeError(`${name} must be finite`);
  }
  return resolved;
}

function boundedRatio(
  value: number | undefined,
  fallback: number,
  name: string,
): number {
  const resolved = finiteOption(value, fallback, name);
  if (resolved < 0 || resolved > 1) {
    throw new RangeError(`${name} must be in [0, 1]`);
  }
  return resolved;
}

function resolvePresenceVectorOptions(
  options: Readonly<PresenceVectorOptions>,
): ResolvedPresenceVectorOptions {
  const inputDeadZone = finiteOption(options.deadZone, 0.035, "deadZone");
  if (inputDeadZone < 0 || inputDeadZone >= 1) {
    throw new RangeError("deadZone must be in [0, 1)");
  }
  return {
    deadZone: inputDeadZone,
    yawAmplitude: finiteOption(options.yawAmplitude, 6.4, "yawAmplitude"),
    pitchAmplitude: finiteOption(
      options.pitchAmplitude,
      4.4,
      "pitchAmplitude",
    ),
    eyeHorizontalAmplitude: finiteOption(
      options.eyeHorizontalAmplitude,
      0.24,
      "eyeHorizontalAmplitude",
    ),
    eyeVerticalAmplitude: finiteOption(
      options.eyeVerticalAmplitude,
      0.14,
      "eyeVerticalAmplitude",
    ),
    rollAmplitude: finiteOption(
      options.rollAmplitude,
      0.216,
      "rollAmplitude",
    ),
  };
}

function writePresenceVector(
  vector: Float64Array<ArrayBuffer>,
  headInputX: number,
  headInputY: number,
  eyeInputX: number,
  eyeInputY: number,
  options: ResolvedPresenceVectorOptions,
): Float64Array<ArrayBuffer> {
  const headX = soften(deadZone(clamp(headInputX), options.deadZone));
  const headY = soften(deadZone(clamp(headInputY), options.deadZone));
  const eyeX = soften(deadZone(clamp(eyeInputX), options.deadZone));
  const eyeY = soften(deadZone(clamp(eyeInputY), options.deadZone));
  vector.fill(0);

  // Verified visually on Vesper: positive yaw turns toward screen-left,
  // while positive eyeHorizontal moves the gaze toward screen-right.
  if (headX !== 0) {
    vector[HEAD_VECTOR_INDEX_3] = -headX * options.yawAmplitude;
    vector[HEAD_VECTOR_INDEX_5] = -headX * options.rollAmplitude;
  }
  if (eyeX !== 0) {
    vector[HEAD_VECTOR_INDEX_1] = -eyeX * options.eyeHorizontalAmplitude;
  }
  if (headY !== 0) {
    vector[HEAD_VECTOR_INDEX_4] = headY * options.pitchAmplitude;
  }
  if (eyeY !== 0) {
    vector[HEAD_VECTOR_INDEX_2] = -eyeY * options.eyeVerticalAmplitude;
  }
  return vector;
}

export function makePresenceVector(
  inputX: number,
  inputY: number,
  options: Readonly<PresenceVectorOptions> = {},
): Float64Array<ArrayBuffer> {
  return writePresenceVector(
    new Float64Array(HEAD_VECTOR_LENGTH),
    inputX,
    inputY,
    inputX,
    inputY,
    resolvePresenceVectorOptions(options),
  );
}

function writeScreenAdjustedTilt(
  output: PresenceTarget,
  betaDelta: number,
  gammaDelta: number,
  screenAngle: number | undefined,
): void {
  const angle = (((screenAngle ?? 0) % 360) + 360) % 360;
  if (angle === 90) {
    output.x = -betaDelta;
    output.y = gammaDelta;
  } else if (angle === 180) {
    output.x = -gammaDelta;
    output.y = -betaDelta;
  } else if (angle === 270) {
    output.x = betaDelta;
    output.y = -gammaDelta;
  } else {
    output.x = gammaDelta;
    output.y = betaDelta;
  }
}

function vectorDistance(
  left: Float64Array<ArrayBuffer>,
  right: Float64Array<ArrayBuffer>,
): number {
  let maximum = 0;
  for (let index = 0; index < HEAD_VECTOR_LENGTH; index += 1) {
    maximum = Math.max(
      maximum,
      Math.abs((left[index] ?? 0) - (right[index] ?? 0)),
    );
  }
  return maximum;
}

function validateTimestamp(milliseconds: number): void {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) {
    throw new RangeError("timestamp must be finite and non-negative");
  }
}

function toTimeConstantMicroseconds(milliseconds: number, name: string): number {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) {
    throw new RangeError(`${name} must be finite and non-negative`);
  }
  return Math.round(milliseconds * 1_000);
}

/**
 * Analytic, allocation-free response to a piecewise-constant pointer target.
 * Sampling the same segment at the same timestamp always produces the same
 * value, independently of intermediate calls and render cadence.
 */
export class PresenceResponseTimeline {
  readonly current: PresenceResponseValues = {
    headX: 0,
    headY: 0,
    eyeX: 0,
    eyeY: 0,
  };

  readonly target: PresenceTarget = { x: 0, y: 0 };

  private readonly transitionStart = {
    headX: 0,
    headY: 0,
    eyeLeadX: 0,
    eyeLeadY: 0,
  };

  private readonly headResponseMicroseconds: number;
  private readonly eyeResponseMicroseconds: number;
  readonly eyeLeadRatio: number;
  readonly eyeResidualRatio: number;
  private eyeLeadX = 0;
  private eyeLeadY = 0;
  private transitionStartedAtMilliseconds: number;

  constructor(
    startAtMilliseconds: number,
    headResponseMilliseconds = 190,
    eyeResponseMilliseconds = 85,
    eyeCoordination: Readonly<PresenceEyeCoordinationOptions> = {},
  ) {
    validateTimestamp(startAtMilliseconds);
    this.transitionStartedAtMilliseconds = startAtMilliseconds;
    this.headResponseMicroseconds = toTimeConstantMicroseconds(
      headResponseMilliseconds,
      "headResponseMilliseconds",
    );
    this.eyeResponseMicroseconds = toTimeConstantMicroseconds(
      eyeResponseMilliseconds,
      "eyeResponseMilliseconds",
    );
    this.eyeLeadRatio = boundedRatio(
      eyeCoordination.leadRatio,
      DEFAULT_EYE_LEAD_RATIO,
      "eyeCoordination.leadRatio",
    );
    this.eyeResidualRatio = boundedRatio(
      eyeCoordination.residualRatio,
      DEFAULT_EYE_RESIDUAL_RATIO,
      "eyeCoordination.residualRatio",
    );
  }

  sampleAt(nowMilliseconds: number): Readonly<PresenceResponseValues> {
    validateTimestamp(nowMilliseconds);
    const elapsedMicroseconds = Math.max(
      0,
      Math.round(
        (nowMilliseconds - this.transitionStartedAtMilliseconds) * 1_000,
      ),
    );
    const headX = queensExponentialApproach(
      this.transitionStart.headX,
      this.target.x,
      elapsedMicroseconds,
      this.headResponseMicroseconds,
    );
    const headY = queensExponentialApproach(
      this.transitionStart.headY,
      this.target.y,
      elapsedMicroseconds,
      this.headResponseMicroseconds,
    );
    const eyeLeadX = queensExponentialApproach(
      this.transitionStart.eyeLeadX,
      this.target.x,
      elapsedMicroseconds,
      this.eyeResponseMicroseconds,
    );
    const eyeLeadY = queensExponentialApproach(
      this.transitionStart.eyeLeadY,
      this.target.y,
      elapsedMicroseconds,
      this.eyeResponseMicroseconds,
    );
    this.eyeLeadX = eyeLeadX;
    this.eyeLeadY = eyeLeadY;
    this.current.headX = headX;
    this.current.headY = headY;
    // The fast-minus-slow term creates the initial eye lead. It vanishes as
    // the head catches up, leaving only the bounded residual target share.
    this.current.eyeX = clamp(
      (eyeLeadX - headX) * this.eyeLeadRatio
        + headX * this.eyeResidualRatio,
    );
    this.current.eyeY = clamp(
      (eyeLeadY - headY) * this.eyeLeadRatio
        + headY * this.eyeResidualRatio,
    );
    return this.current;
  }

  setTargetAt(nowMilliseconds: number, x: number, y: number): void {
    this.sampleAt(nowMilliseconds);
    this.transitionStart.headX = this.current.headX;
    this.transitionStart.headY = this.current.headY;
    this.transitionStart.eyeLeadX = this.eyeLeadX;
    this.transitionStart.eyeLeadY = this.eyeLeadY;
    this.target.x = clamp(x);
    this.target.y = clamp(y);
    this.transitionStartedAtMilliseconds = nowMilliseconds;
  }

  resetAt(nowMilliseconds: number): void {
    validateTimestamp(nowMilliseconds);
    this.current.headX = 0;
    this.current.headY = 0;
    this.current.eyeX = 0;
    this.current.eyeY = 0;
    this.transitionStart.headX = 0;
    this.transitionStart.headY = 0;
    this.transitionStart.eyeLeadX = 0;
    this.transitionStart.eyeLeadY = 0;
    this.eyeLeadX = 0;
    this.eyeLeadY = 0;
    this.target.x = 0;
    this.target.y = 0;
    this.transitionStartedAtMilliseconds = nowMilliseconds;
  }

  needsFrame(epsilon = 0.001): boolean {
    if (!Number.isFinite(epsilon) || epsilon < 0) {
      throw new RangeError("epsilon must be finite and non-negative");
    }
    return (
      Math.abs(this.target.x - this.current.headX) > epsilon ||
      Math.abs(this.target.y - this.current.headY) > epsilon ||
      Math.abs(this.target.x - this.eyeLeadX) > epsilon ||
      Math.abs(this.target.y - this.eyeLeadY) > epsilon
    );
  }
}

function browserEnvironment(): PresenceControllerEnvironment {
  return {
    window,
    document,
    screen,
    performance,
    requestAnimationFrame: globalThis.requestAnimationFrame.bind(globalThis),
    cancelAnimationFrame: globalThis.cancelAnimationFrame.bind(globalThis),
    ResizeObserver: globalThis.ResizeObserver,
  };
}

export function createPresenceController(
  options: PresenceControllerOptions,
): PresenceController {
  if (!options || typeof options !== "object") {
    throw new TypeError("Presence controller options are required");
  }
  const environment = options.environment ?? browserEnvironment();
  const {
    element,
    onMotion,
    maxUpdateRate = 30,
    headResponseMs = 190,
    eyeResponseMs = 85,
    orientationRangeDegrees = 16,
    orientationDirection = -1,
    respectReducedMotion = true,
    vectorOptions = {},
    eyeCoordination = {},
  } = options;
  const pointerTarget = options.pointerTarget ?? environment.window;
  if (!element?.getBoundingClientRect) {
    throw new TypeError("A canvas/element is required");
  }
  if (typeof onMotion !== "function") {
    throw new TypeError("A presence onMotion callback is required");
  }
  if (!Number.isFinite(maxUpdateRate) || maxUpdateRate <= 0) {
    throw new RangeError("maxUpdateRate must be finite and positive");
  }

  const runtimeWindow = environment.window;
  const runtimeDocument = environment.document;
  const runtimeScreen = environment.screen;
  const reducedMotion =
    respectReducedMotion &&
    runtimeWindow.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const finePointer =
    runtimeWindow.matchMedia?.("(pointer: fine)").matches ?? true;
  const response = new PresenceResponseTimeline(
    environment.performance.now(),
    headResponseMs,
    eyeResponseMs,
    eyeCoordination,
  );
  const resolvedVectorOptions = resolvePresenceVectorOptions(vectorOptions);
  const resolvedOrientationRangeDegrees = Math.max(
    1,
    finiteOption(
      orientationRangeDegrees,
      16,
      "orientationRangeDegrees",
    ),
  );
  const resolvedOrientationDirection = finiteOption(
    orientationDirection,
    -1,
    "orientationDirection",
  );
  const tilt: PresenceTarget = { x: 0, y: 0 };
  const pointerGeometry = { centerX: 0, centerY: 0, rangeX: 1, rangeY: 1 };
  const zeroVector = new Float64Array(HEAD_VECTOR_LENGTH);
  const headVector = new Float64Array(HEAD_VECTOR_LENGTH);
  const lastVector = new Float64Array(HEAD_VECTOR_LENGTH);
  const sendIntervalMilliseconds = 1_000 / maxUpdateRate;
  let enabled = !reducedMotion;
  let destroyed = false;
  let frameRequest = 0;
  let lastSentAt = 0;
  let orientationBaselineReady = false;
  let orientationBaselineBeta = 0;
  let orientationBaselineGamma = 0;
  let orientationActive = false;

  function updatePointerGeometry(): void {
    const rect = element.getBoundingClientRect();
    pointerGeometry.centerX = rect.left + rect.width / 2;
    pointerGeometry.centerY = rect.top + rect.height / 2;
    pointerGeometry.rangeX = Math.max(
      rect.width * 0.7,
      runtimeWindow.innerWidth * 0.42,
      1,
    );
    pointerGeometry.rangeY = Math.max(
      rect.height * 0.7,
      runtimeWindow.innerHeight * 0.42,
      1,
    );
  }

  updatePointerGeometry();
  const resizeObserver = environment.ResizeObserver
    ? new environment.ResizeObserver(updatePointerGeometry)
    : null;
  resizeObserver?.observe(element);

  function postOffset(vector: Float64Array<ArrayBuffer>): void {
    if (vector !== headVector) headVector.set(vector);
    onMotion(headVector);
  }

  function requestFrame(): void {
    if (destroyed || !enabled || frameRequest) return;
    frameRequest = environment.requestAnimationFrame(update);
  }

  function update(now: number): void {
    frameRequest = 0;
    if (destroyed || !enabled) return;
    const current = response.sampleAt(now);

    writePresenceVector(
      headVector,
      current.headX,
      current.headY,
      current.eyeX,
      current.eyeY,
      resolvedVectorOptions,
    );

    if (
      now - lastSentAt >= sendIntervalMilliseconds &&
      vectorDistance(headVector, lastVector) >= 0.00035
    ) {
      postOffset(headVector);
      lastVector.set(headVector);
      lastSentAt = now;
    }

    if (response.needsFrame()) requestFrame();
  }

  function setTarget(x: number, y: number): void {
    if (destroyed) return;
    response.setTargetAt(environment.performance.now(), x, y);
    requestFrame();
  }

  function handlePointer(input: Event): void {
    const event = input as PointerEvent;
    if (!finePointer || orientationActive || event.pointerType === "touch") {
      return;
    }
    setTarget(
      (event.clientX - pointerGeometry.centerX) / pointerGeometry.rangeX,
      (event.clientY - pointerGeometry.centerY) / pointerGeometry.rangeY,
    );
  }

  function resetOrientationBaseline(): void {
    if (destroyed) return;
    orientationBaselineReady = false;
    setTarget(0, 0);
  }

  function handleOrientation(input: Event): void {
    const event = input as DeviceOrientationEvent;
    if (!enabled || event.beta == null || event.gamma == null) return;
    if (!orientationBaselineReady) {
      orientationBaselineBeta = event.beta;
      orientationBaselineGamma = event.gamma;
      orientationBaselineReady = true;
      return;
    }
    const windowOrientation = (runtimeWindow as Window & {
      readonly orientation?: number;
    }).orientation;
    writeScreenAdjustedTilt(
      tilt,
      event.beta - orientationBaselineBeta,
      event.gamma - orientationBaselineGamma,
      runtimeScreen.orientation?.angle ?? windowOrientation,
    );
    setTarget(
      (resolvedOrientationDirection * tilt.x) /
        resolvedOrientationRangeDegrees,
      (resolvedOrientationDirection * tilt.y) /
        resolvedOrientationRangeDegrees,
    );
  }

  async function requestMotionPermission(): Promise<string> {
    if (destroyed) return "destroyed";
    if (reducedMotion) return "reduced-motion";
    if (orientationActive) return "granted";
    const OrientationEvent = (runtimeWindow as Window & {
      readonly DeviceOrientationEvent?: typeof DeviceOrientationEvent &
        DeviceOrientationConstructorWithPermission;
    }).DeviceOrientationEvent;
    if (!OrientationEvent) return "unsupported";
    try {
      const request = options.orientationPermission ?? OrientationEvent.requestPermission?.();
      const permission = request ? await request : "granted";
      if (permission !== "granted" || destroyed) {
        return destroyed ? "destroyed" : permission;
      }
      orientationActive = true;
      orientationBaselineReady = false;
      runtimeWindow.addEventListener("deviceorientation", handleOrientation, {
        passive: true,
      });
      runtimeScreen.orientation?.addEventListener(
        "change",
        resetOrientationBaseline,
      );
      return "granted";
    } catch (error: unknown) {
      console.warn("Device orientation permission failed", error);
      return "error";
    }
  }

  function setEnabled(value: boolean): void {
    if (destroyed) return;
    enabled = value && !reducedMotion;
    if (enabled) {
      requestFrame();
      return;
    }
    environment.cancelAnimationFrame(frameRequest);
    frameRequest = 0;
    response.resetAt(environment.performance.now());
    postOffset(zeroVector);
    lastVector.fill(0);
  }

  function handleVisibility(): void {
    if (runtimeDocument.hidden) setTarget(0, 0);
  }

  function handleBlur(): void {
    setTarget(0, 0);
  }

  pointerTarget.addEventListener("pointermove", handlePointer, {
    passive: true,
  });
  runtimeWindow.addEventListener("resize", updatePointerGeometry, {
    passive: true,
  });
  runtimeWindow.addEventListener("scroll", updatePointerGeometry, {
    passive: true,
    capture: true,
  });
  runtimeWindow.addEventListener("blur", handleBlur);
  runtimeDocument.addEventListener("visibilitychange", handleVisibility);

  return {
    requestMotionPermission,
    resetOrientationBaseline,
    setEnabled,
    setTarget,
    get state(): PresenceControllerState {
      return {
        enabled,
        reducedMotion,
        finePointer,
        orientationActive,
        target: { ...response.target },
        current: { ...response.current },
        lastVector: [...lastVector],
      };
    },
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      enabled = false;
      environment.cancelAnimationFrame(frameRequest);
      frameRequest = 0;
      pointerTarget.removeEventListener("pointermove", handlePointer);
      runtimeWindow.removeEventListener("resize", updatePointerGeometry);
      runtimeWindow.removeEventListener("scroll", updatePointerGeometry, true);
      resizeObserver?.disconnect();
      runtimeWindow.removeEventListener("blur", handleBlur);
      runtimeDocument.removeEventListener("visibilitychange", handleVisibility);
      runtimeWindow.removeEventListener("deviceorientation", handleOrientation);
      runtimeScreen.orientation?.removeEventListener(
        "change",
        resetOrientationBaseline,
      );
      response.resetAt(environment.performance.now());
      postOffset(zeroVector);
      lastVector.fill(0);
    },
  };
}
