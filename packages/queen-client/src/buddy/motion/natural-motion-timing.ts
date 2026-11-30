import {
  QUEENS_HEAD_MOTION_CHANNEL_7,
  QUEENS_HEAD_MOTION_CHANNEL_8,
  QUEENS_HEAD_MOTION_CHANNEL_9,
  QUEENS_HEAD_MOTION_CHANNEL_10,
  QUEENS_HEAD_MOTION_CHANNEL_COUNT,
} from "@cercle/queen-commons/internal/buddy/motion/queens-motion-layout";

export interface QueensScalarFollowerOptions {
  readonly initialValue?: number;
  readonly riseTimeConstantMicroseconds: number;
  readonly fallTimeConstantMicroseconds: number;
}

/** Exact constant-target exponential response evaluated from elapsed time. */
export function queensExponentialApproach(
  initialValue: number,
  target: number,
  elapsedMicroseconds: number,
  timeConstantMicroseconds: number,
): number {
  if (!Number.isFinite(initialValue) || !Number.isFinite(target)) {
    throw new RangeError("exponential response values must be finite");
  }
  validateTimestamp(elapsedMicroseconds);
  validateTimeConstant(timeConstantMicroseconds, "timeConstantMicroseconds");
  if (elapsedMicroseconds === 0) return initialValue;
  if (timeConstantMicroseconds === 0) return target;
  return target +
    (initialValue - target) * Math.exp(-elapsedMicroseconds / timeConstantMicroseconds);
}

/**
 * Exact exponential follower driven by absolute time, not render count.
 *
 * For a constant target, sampling at 24, 30, 60 or 120 fps yields the same
 * value at an equal timestamp. It is suitable for speaking/neutral and mood
 * crossfades whose current implementation changes by a fixed amount per frame.
 */
export class QueensScalarFollower {
  private readonly riseTimeConstantMicroseconds: number;
  private readonly fallTimeConstantMicroseconds: number;
  private lastTimeMicroseconds: number | null = null;
  private currentValue: number;

  constructor(options: QueensScalarFollowerOptions) {
    validateTimeConstant(
      options.riseTimeConstantMicroseconds,
      "riseTimeConstantMicroseconds",
    );
    validateTimeConstant(
      options.fallTimeConstantMicroseconds,
      "fallTimeConstantMicroseconds",
    );
    const initialValue = options.initialValue ?? 0;
    if (!Number.isFinite(initialValue)) {
      throw new RangeError("initialValue must be finite");
    }
    this.riseTimeConstantMicroseconds =
      options.riseTimeConstantMicroseconds;
    this.fallTimeConstantMicroseconds =
      options.fallTimeConstantMicroseconds;
    this.currentValue = initialValue;
  }

  get value(): number {
    return this.currentValue;
  }

  reset(timeMicroseconds: number, value: number): void {
    validateTimestamp(timeMicroseconds);
    if (!Number.isFinite(value)) throw new RangeError("value must be finite");
    this.lastTimeMicroseconds = timeMicroseconds;
    this.currentValue = value;
  }

  sampleAt(timeMicroseconds: number, target: number): number {
    validateTimestamp(timeMicroseconds);
    if (!Number.isFinite(target)) throw new RangeError("target must be finite");

    const previousTime = this.lastTimeMicroseconds;
    this.lastTimeMicroseconds = timeMicroseconds;
    if (previousTime === null || timeMicroseconds <= previousTime) {
      return this.currentValue;
    }

    const timeConstant =
      target >= this.currentValue
        ? this.riseTimeConstantMicroseconds
        : this.fallTimeConstantMicroseconds;
    if (timeConstant === 0) {
      this.currentValue = target;
      return target;
    }

    const elapsed = timeMicroseconds - previousTime;
    this.currentValue = queensExponentialApproach(
      this.currentValue,
      target,
      elapsed,
      timeConstant,
    );
    return this.currentValue;
  }
}

export interface QueensBlinkTimelineOptions {
  readonly seed?: number;
  readonly minimumIntervalMicroseconds?: number;
  readonly maximumIntervalMicroseconds?: number;
  /** Fixed-duration override kept for deterministic diagnostics. */
  readonly closeDurationMicroseconds?: number;
  /** Fixed-duration override kept for deterministic diagnostics. */
  readonly holdDurationMicroseconds?: number;
  /** Fixed-duration override kept for deterministic diagnostics. */
  readonly openDurationMicroseconds?: number;
  readonly minimumCloseDurationMicroseconds?: number;
  readonly maximumCloseDurationMicroseconds?: number;
  readonly minimumHoldDurationMicroseconds?: number;
  readonly maximumHoldDurationMicroseconds?: number;
  readonly minimumOpenDurationMicroseconds?: number;
  readonly maximumOpenDurationMicroseconds?: number;
  readonly minimumClosureAmplitude?: number;
  readonly maximumClosureAmplitude?: number;
}

const DEFAULT_BLINK_OPTIONS = Object.freeze({
  seed: 0x51_55_45_45,
  minimumIntervalMicroseconds: 2_800_000,
  maximumIntervalMicroseconds: 6_400_000,
  minimumCloseDurationMicroseconds: 68_000,
  maximumCloseDurationMicroseconds: 92_000,
  minimumHoldDurationMicroseconds: 12_000,
  maximumHoldDurationMicroseconds: 28_000,
  minimumOpenDurationMicroseconds: 112_000,
  maximumOpenDurationMicroseconds: 155_000,
  minimumClosureAmplitude: 0.9,
  maximumClosureAmplitude: 1,
});

/** Seeded, render-cadence-independent blink scheduler and envelope. */
export class QueensBlinkTimeline {
  readonly minimumIntervalMicroseconds: number;
  readonly maximumIntervalMicroseconds: number;
  private readonly minimumCloseDurationMicroseconds: number;
  private readonly maximumCloseDurationMicroseconds: number;
  private readonly minimumHoldDurationMicroseconds: number;
  private readonly maximumHoldDurationMicroseconds: number;
  private readonly minimumOpenDurationMicroseconds: number;
  private readonly maximumOpenDurationMicroseconds: number;
  private readonly minimumClosureAmplitude: number;
  private readonly maximumClosureAmplitude: number;

  private readonly initialSeed: number;
  private randomState: number;
  private nextBlinkStartMicroseconds = 0;
  private lastSampleTimeMicroseconds = 0;
  private activeBlinkStart = -1;
  private currentCloseDurationMicroseconds = 0;
  private currentHoldDurationMicroseconds = 0;
  private currentOpenDurationMicroseconds = 0;
  private currentClosureAmplitude = 1;

  constructor(options: QueensBlinkTimelineOptions = {}) {
    this.initialSeed = normalizeSeed(options.seed ?? DEFAULT_BLINK_OPTIONS.seed);
    this.randomState = this.initialSeed;
    this.minimumIntervalMicroseconds =
      options.minimumIntervalMicroseconds ??
      DEFAULT_BLINK_OPTIONS.minimumIntervalMicroseconds;
    this.maximumIntervalMicroseconds =
      options.maximumIntervalMicroseconds ??
      DEFAULT_BLINK_OPTIONS.maximumIntervalMicroseconds;
    this.minimumCloseDurationMicroseconds =
      options.minimumCloseDurationMicroseconds ??
      options.closeDurationMicroseconds ??
      DEFAULT_BLINK_OPTIONS.minimumCloseDurationMicroseconds;
    this.maximumCloseDurationMicroseconds =
      options.maximumCloseDurationMicroseconds ??
      options.closeDurationMicroseconds ??
      DEFAULT_BLINK_OPTIONS.maximumCloseDurationMicroseconds;
    this.minimumHoldDurationMicroseconds =
      options.minimumHoldDurationMicroseconds ??
      options.holdDurationMicroseconds ??
      DEFAULT_BLINK_OPTIONS.minimumHoldDurationMicroseconds;
    this.maximumHoldDurationMicroseconds =
      options.maximumHoldDurationMicroseconds ??
      options.holdDurationMicroseconds ??
      DEFAULT_BLINK_OPTIONS.maximumHoldDurationMicroseconds;
    this.minimumOpenDurationMicroseconds =
      options.minimumOpenDurationMicroseconds ??
      options.openDurationMicroseconds ??
      DEFAULT_BLINK_OPTIONS.minimumOpenDurationMicroseconds;
    this.maximumOpenDurationMicroseconds =
      options.maximumOpenDurationMicroseconds ??
      options.openDurationMicroseconds ??
      DEFAULT_BLINK_OPTIONS.maximumOpenDurationMicroseconds;
    this.minimumClosureAmplitude = options.minimumClosureAmplitude ??
      DEFAULT_BLINK_OPTIONS.minimumClosureAmplitude;
    this.maximumClosureAmplitude = options.maximumClosureAmplitude ??
      DEFAULT_BLINK_OPTIONS.maximumClosureAmplitude;

    validateBlinkDurations({
      minimumIntervalMicroseconds: this.minimumIntervalMicroseconds,
      maximumIntervalMicroseconds: this.maximumIntervalMicroseconds,
      minimumCloseDurationMicroseconds: this.minimumCloseDurationMicroseconds,
      maximumCloseDurationMicroseconds: this.maximumCloseDurationMicroseconds,
      minimumHoldDurationMicroseconds: this.minimumHoldDurationMicroseconds,
      maximumHoldDurationMicroseconds: this.maximumHoldDurationMicroseconds,
      minimumOpenDurationMicroseconds: this.minimumOpenDurationMicroseconds,
      maximumOpenDurationMicroseconds: this.maximumOpenDurationMicroseconds,
      minimumClosureAmplitude: this.minimumClosureAmplitude,
      maximumClosureAmplitude: this.maximumClosureAmplitude,
    });
    this.reset(0);
  }

  get closeDurationMicroseconds(): number {
    return this.currentCloseDurationMicroseconds;
  }

  get holdDurationMicroseconds(): number {
    return this.currentHoldDurationMicroseconds;
  }

  get openDurationMicroseconds(): number {
    return this.currentOpenDurationMicroseconds;
  }

  get blinkDurationMicroseconds(): number {
    return this.currentCloseDurationMicroseconds +
      this.currentHoldDurationMicroseconds +
      this.currentOpenDurationMicroseconds;
  }

  get closureAmplitude(): number {
    return this.currentClosureAmplitude;
  }

  reset(originMicroseconds: number): void {
    validateTimestamp(originMicroseconds);
    this.lastSampleTimeMicroseconds = originMicroseconds;
    this.randomState = this.initialSeed;
    this.nextBlinkStartMicroseconds =
      originMicroseconds + this.nextIntervalMicroseconds();
    this.configureBlink();
    this.activeBlinkStart = -1;
  }

  sampleAt(timeMicroseconds: number): number {
    validateTimestamp(timeMicroseconds);
    if (timeMicroseconds < this.lastSampleTimeMicroseconds) {
      // A media seek starts a new deterministic local timeline. This avoids a
      // half-finished blink surviving a rewind and is explicit/reproducible.
      this.reset(timeMicroseconds);
      return 0;
    }
    this.lastSampleTimeMicroseconds = timeMicroseconds;

    let blinkEnd =
      this.nextBlinkStartMicroseconds + this.blinkDurationMicroseconds;
    while (timeMicroseconds >= blinkEnd) {
      this.nextBlinkStartMicroseconds =
        blinkEnd + this.nextIntervalMicroseconds();
      this.configureBlink();
      blinkEnd =
        this.nextBlinkStartMicroseconds + this.blinkDurationMicroseconds;
    }

    if (timeMicroseconds < this.nextBlinkStartMicroseconds) {
      this.activeBlinkStart = -1;
      return 0;
    }
    this.activeBlinkStart = this.nextBlinkStartMicroseconds;
    const elapsed = timeMicroseconds - this.nextBlinkStartMicroseconds;
    if (elapsed < this.closeDurationMicroseconds) {
      return this.currentClosureAmplitude *
        smoothstep(elapsed / this.closeDurationMicroseconds);
    }
    const afterClose = elapsed - this.closeDurationMicroseconds;
    if (afterClose < this.holdDurationMicroseconds) {
      return this.currentClosureAmplitude;
    }
    const opening =
      (afterClose - this.holdDurationMicroseconds) /
      this.openDurationMicroseconds;
    return this.currentClosureAmplitude * (1 - smoothstep(opening));
  }

  /** Exposed for deterministic diagnostics, not needed by the render hot path. */
  get scheduledBlinkStartMicroseconds(): number {
    return this.nextBlinkStartMicroseconds;
  }

  /** Exact start of the event containing the last sample, or null between events. */
  get activeBlinkStartMicroseconds(): number | null {
    return this.activeBlinkStart < 0 ? null : this.activeBlinkStart;
  }

  private nextIntervalMicroseconds(): number {
    // A triangular distribution avoids both metronomic regularity and an
    // implausibly high density of very long gaps.
    const unit = (this.nextUnit() + this.nextUnit()) * 0.5;
    return Math.round(
      this.minimumIntervalMicroseconds +
        (this.maximumIntervalMicroseconds -
          this.minimumIntervalMicroseconds) *
          unit,
    );
  }

  private configureBlink(): void {
    this.currentCloseDurationMicroseconds = this.nextIntegerInRange(
      this.minimumCloseDurationMicroseconds,
      this.maximumCloseDurationMicroseconds,
    );
    this.currentHoldDurationMicroseconds = this.nextIntegerInRange(
      this.minimumHoldDurationMicroseconds,
      this.maximumHoldDurationMicroseconds,
    );
    this.currentOpenDurationMicroseconds = this.nextIntegerInRange(
      this.minimumOpenDurationMicroseconds,
      this.maximumOpenDurationMicroseconds,
    );
    this.currentClosureAmplitude = this.minimumClosureAmplitude +
      (this.maximumClosureAmplitude - this.minimumClosureAmplitude) *
        this.nextUnit();
  }

  private nextIntegerInRange(minimum: number, maximum: number): number {
    return Math.round(minimum + (maximum - minimum) * this.nextUnit());
  }

  private nextUnit(): number {
    let state = this.randomState;
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    this.randomState = state >>> 0;
    return this.randomState / 0x1_0000_0000;
  }
}

/**
 * Prevents idle/mood gestures from competing with the speech compositor.
 * Eye closure is intentionally preserved; only the four mouth-related head
 * channels are cleared.
 */
export function maskIdleMouthChannelsInPlace(
  headMotion: Float32Array,
): Float32Array {
  if (
    !(headMotion instanceof Float32Array) ||
    headMotion.length < QUEENS_HEAD_MOTION_CHANNEL_COUNT
  ) {
    throw new RangeError(
      `head motion must contain at least ${QUEENS_HEAD_MOTION_CHANNEL_COUNT} float32 values`,
    );
  }
  headMotion[QUEENS_HEAD_MOTION_CHANNEL_7] = 0;
  headMotion[QUEENS_HEAD_MOTION_CHANNEL_8] = 0;
  headMotion[QUEENS_HEAD_MOTION_CHANNEL_9] = 0;
  headMotion[QUEENS_HEAD_MOTION_CHANNEL_10] = 0;
  return headMotion;
}

function normalizeSeed(seed: number): number {
  if (!Number.isSafeInteger(seed)) {
    throw new RangeError("blink seed must be a safe integer");
  }
  const normalized = seed >>> 0;
  return normalized === 0 ? DEFAULT_BLINK_OPTIONS.seed : normalized;
}

function validateTimestamp(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError("time must be a non-negative integer number of microseconds");
  }
}

function validateTimeConstant(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative integer`);
  }
}

function validateBlinkDurations(options: {
  readonly minimumIntervalMicroseconds: number;
  readonly maximumIntervalMicroseconds: number;
  readonly minimumCloseDurationMicroseconds: number;
  readonly maximumCloseDurationMicroseconds: number;
  readonly minimumHoldDurationMicroseconds: number;
  readonly maximumHoldDurationMicroseconds: number;
  readonly minimumOpenDurationMicroseconds: number;
  readonly maximumOpenDurationMicroseconds: number;
  readonly minimumClosureAmplitude: number;
  readonly maximumClosureAmplitude: number;
}): void {
  const values = [
    options.minimumIntervalMicroseconds,
    options.maximumIntervalMicroseconds,
    options.minimumCloseDurationMicroseconds,
    options.maximumCloseDurationMicroseconds,
    options.minimumHoldDurationMicroseconds,
    options.maximumHoldDurationMicroseconds,
    options.minimumOpenDurationMicroseconds,
    options.maximumOpenDurationMicroseconds,
  ];
  if (values.some((value) => !Number.isSafeInteger(value) || value < 0)) {
    throw new RangeError("blink intervals and durations must be non-negative integers");
  }
  if (
    options.minimumIntervalMicroseconds >
    options.maximumIntervalMicroseconds
  ) {
    throw new RangeError("minimum blink interval cannot exceed its maximum");
  }
  if (
    options.minimumCloseDurationMicroseconds === 0 ||
    options.minimumOpenDurationMicroseconds === 0
  ) {
    throw new RangeError("blink close/open durations must be positive");
  }
  if (
    options.minimumCloseDurationMicroseconds >
      options.maximumCloseDurationMicroseconds ||
    options.minimumHoldDurationMicroseconds >
      options.maximumHoldDurationMicroseconds ||
    options.minimumOpenDurationMicroseconds >
      options.maximumOpenDurationMicroseconds
  ) {
    throw new RangeError("minimum blink durations cannot exceed their maximums");
  }
  if (
    !Number.isFinite(options.minimumClosureAmplitude) ||
    !Number.isFinite(options.maximumClosureAmplitude) ||
    options.minimumClosureAmplitude <= 0 ||
    options.maximumClosureAmplitude > 1 ||
    options.minimumClosureAmplitude > options.maximumClosureAmplitude
  ) {
    throw new RangeError("blink closure amplitudes must form a range inside (0, 1]");
  }
}

function smoothstep(value: number): number {
  return value * value * (3 - 2 * value);
}
